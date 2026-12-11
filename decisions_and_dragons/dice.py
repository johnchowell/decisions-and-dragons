#!/usr/bin/env python3
"""Real D&D 5e dice roller using secrets.SystemRandom().

Reads one JSON object on stdin and writes one JSON object on stdout.
"""

from __future__ import annotations

import json
import re
import secrets
import sys
from typing import Any

RNG = secrets.SystemRandom()
TERM_RE = re.compile(r"([+-]?)\s*(\d*d\d+|\d+)")
EXPR_RE = re.compile(r"^\s*([+-]?\s*(\d*d\d+|\d+)\s*)+$", re.IGNORECASE)


def ability_modifier(score: int) -> int:
    """Standard D&D 5e modifier: floor((score - 10) / 2)."""
    return (score - 10) // 2


def fmt_mod(value: int) -> str:
    return f"+{value}" if value >= 0 else str(value)


def parse_and_roll_expression(expr: str, double_dice: bool = False) -> tuple[list[dict[str, Any]], int, int]:
    """Safely parse and roll a dice expression like '1d8', '2d6+1d4+2'.

    Returns (dice_groups, flat_constant, dice_sum).
    """
    cleaned = expr.strip()
    if not cleaned:
        return [], 0, 0
    if not EXPR_RE.match(cleaned):
        raise ValueError(f"Invalid dice expression: {expr!r}")

    groups: list[dict[str, Any]] = []
    flat = 0
    dice_sum = 0

    for match in TERM_RE.finditer(cleaned):
        sign = -1 if match.group(1) == "-" else 1
        token = match.group(2).lower()
        if "d" in token:
            count_s, sides_s = token.split("d", 1)
            count = int(count_s) if count_s else 1
            sides = int(sides_s)
            if count < 1 or count > 50:
                raise ValueError(f"Dice count out of range (1..50): {token}")
            if sides < 2 or sides > 1000:
                raise ValueError(f"Dice sides out of range (2..1000): {token}")
            effective_count = count * 2 if double_dice else count
            rolls = [RNG.randint(1, sides) for _ in range(effective_count)]
            subtotal = sign * sum(rolls)
            dice_sum += subtotal
            groups.append({
                "term": f"{'-' if sign < 0 else ''}{effective_count}d{sides}",
                "sides": sides,
                "sign": sign,
                "rolls": rolls,
                "subtotal": subtotal,
            })
        else:
            flat += sign * int(token)

    return groups, flat, dice_sum


def roll_request(req: dict[str, Any]) -> dict[str, Any]:
    kind = str(req.get("kind") or "ability_check").strip().lower()
    label = str(req.get("label") or "").strip()
    stat = str(req.get("stat") or "STR").strip().upper()
    stat_score = int(req.get("statScore") if req.get("statScore") is not None else 10)
    proficiency_bonus = int(req.get("proficiencyBonus") if req.get("proficiencyBonus") is not None else 2)
    proficient = bool(req.get("proficient", False))
    advantage = str(req.get("advantage") or "normal").strip().lower()
    if advantage not in ("normal", "advantage", "disadvantage"):
        advantage = "normal"
    bonus = int(req.get("bonus") or 0)
    dice_expression = str(req.get("diceExpression") or "1d20").strip()
    damage_expression = str(req.get("damageExpression") or "").strip()
    damage_type = str(req.get("damageType") or "").strip()
    add_stat_to_damage = bool(req.get("addStatToDamage", False))
    flat_damage_bonus = int(req.get("flatDamageBonus") or 0)

    ab_mod = ability_modifier(stat_score)
    prof_applied = proficiency_bonus if proficient else 0

    d20_rolls: list[int] = []
    d20_kept: int | None = None
    is_crit = False
    is_fumble = False
    total_mod = 0
    total = 0
    formula = ""

    if kind in ("attack", "ability_check", "saving_throw", "initiative"):
        if advantage in ("advantage", "disadvantage"):
            d20_rolls = [RNG.randint(1, 20), RNG.randint(1, 20)]
            d20_kept = max(d20_rolls) if advantage == "advantage" else min(d20_rolls)
        else:
            d20_rolls = [RNG.randint(1, 20)]
            d20_kept = d20_rolls[0]

        is_crit = d20_kept == 20
        is_fumble = d20_kept == 1
        total_mod = ab_mod + prof_applied + bonus
        total = d20_kept + total_mod

        parts: list[str] = [f"{stat} {fmt_mod(ab_mod)}"]
        if prof_applied != 0:
            parts.append(f"Prof {fmt_mod(prof_applied)}")
        if bonus != 0:
            parts.append(f"Bonus {fmt_mod(bonus)}")
        mod_detail = ", ".join(parts)

        if advantage == "advantage":
            roll_part = f"2d20kh1({d20_rolls[0]}, {d20_rolls[1]})"
        elif advantage == "disadvantage":
            roll_part = f"2d20kl1({d20_rolls[0]}, {d20_rolls[1]})"
        else:
            roll_part = f"1d20({d20_rolls[0]})"

        if total_mod >= 0:
            formula = f"{roll_part} + {total_mod} [{mod_detail}] = {total}"
        else:
            formula = f"{roll_part} - {abs(total_mod)} [{mod_detail}] = {total}"
        if is_crit:
            formula += " (CRIT)"
        elif is_fumble:
            formula += " (FUMBLE)"

    elif kind == "damage":
        # Damage-only roll handled below; keep total aligned with damageTotal.
        pass
    elif kind == "healing":
        expr = damage_expression or dice_expression or "2d4+2"
        groups, flat, dice_sum = parse_and_roll_expression(expr, double_dice=False)
        stat_heal = ab_mod if add_stat_to_damage else 0
        total_mod = stat_heal + flat + bonus + flat_damage_bonus
        total = max(1, dice_sum + total_mod)
        terms_txt = " + ".join(
            f"{g['term']}({', '.join(str(x) for x in g['rolls'])})" for g in groups
        )
        if terms_txt:
            if total_mod > 0:
                formula = f"{terms_txt} + {total_mod} = {total} HP healed"
            elif total_mod < 0:
                formula = f"{terms_txt} - {abs(total_mod)} = {total} HP healed"
            else:
                formula = f"{terms_txt} = {total} HP healed"
        else:
            formula = f"{total} HP healed"
    else:
        # Custom expression roll
        groups, flat, dice_sum = parse_and_roll_expression(dice_expression, double_dice=False)
        total_mod = ab_mod + prof_applied + bonus + flat
        total = dice_sum + total_mod
        terms_txt = " + ".join(
            f"{g['term']}({', '.join(str(x) for x in g['rolls'])})" for g in groups
        ) or "0"
        formula = f"{terms_txt} {fmt_mod(total_mod)} = {total}"

    damage_dice_rolls: list[int] = []
    damage_modifier = 0
    damage_total: int | None = None
    damage_formula = ""

    if damage_expression and (kind == "attack" or kind == "damage"):
        crit_double = is_crit and kind == "attack"
        groups, flat, dice_sum = parse_and_roll_expression(damage_expression, double_dice=crit_double)
        for g in groups:
            damage_dice_rolls.extend(g["rolls"])
        stat_dmg = ab_mod if add_stat_to_damage else 0
        damage_modifier = stat_dmg + flat_damage_bonus + flat
        raw_damage = dice_sum + damage_modifier
        damage_total = max(1, raw_damage) if (groups or damage_modifier > 0) else max(0, raw_damage)

        dmg_terms = " + ".join(
            f"{g['term']}({', '.join(str(x) for x in g['rolls'])})" for g in groups
        )
        dmg_parts: list[str] = []
        if add_stat_to_damage:
            dmg_parts.append(f"{stat} {fmt_mod(stat_dmg)}")
        if flat_damage_bonus + flat != 0:
            dmg_parts.append(f"Bonus {fmt_mod(flat_damage_bonus + flat)}")
        detail_suffix = f" [{', '.join(dmg_parts)}]" if dmg_parts else ""
        type_suffix = f" {damage_type}" if damage_type else ""

        if dmg_terms:
            if damage_modifier > 0:
                damage_formula = f"{dmg_terms} + {damage_modifier}{detail_suffix} = {damage_total}{type_suffix}"
            elif damage_modifier < 0:
                damage_formula = f"{dmg_terms} - {abs(damage_modifier)}{detail_suffix} = {damage_total}{type_suffix}"
            else:
                damage_formula = f"{dmg_terms} = {damage_total}{type_suffix}"
        else:
            damage_formula = f"{damage_total}{type_suffix}"
        if crit_double:
            damage_formula += " (CRIT)"

        if kind == "damage":
            total = damage_total
            formula = damage_formula

    title = label or f"{stat} {kind.replace('_', ' ')}"
    if damage_formula and kind == "attack":
        summary = f"{title}: {formula} | Damage: {damage_formula}"
    else:
        summary = f"{title}: {formula}"

    return {
        "kind": kind,
        "label": title,
        "stat": stat,
        "statScore": stat_score,
        "abilityModifier": ab_mod,
        "proficiencyApplied": prof_applied,
        "bonus": bonus,
        "advantage": advantage,
        "d20Rolls": d20_rolls,
        "d20Kept": d20_kept,
        "totalModifier": total_mod,
        "total": total,
        "isCrit": is_crit,
        "isFumble": is_fumble,
        "formula": formula,
        "damageDiceRolls": damage_dice_rolls,
        "damageModifier": damage_modifier,
        "damageTotal": damage_total,
        "damageType": damage_type,
        "damageFormula": damage_formula,
        "summary": summary,
        "engine": "python3",
    }


def main() -> int:
    try:
        raw = sys.stdin.read()
        req = json.loads(raw) if raw.strip() else {}
        if not isinstance(req, dict):
            raise ValueError("Input must be a JSON object.")
        result = roll_request(req)
        sys.stdout.write(json.dumps(result, ensure_ascii=False))
        return 0
    except Exception as exc:  # noqa: BLE001
        sys.stderr.write(f"roll_dice error: {exc}\n")
        return 2


if __name__ == "__main__":
    sys.exit(main())
