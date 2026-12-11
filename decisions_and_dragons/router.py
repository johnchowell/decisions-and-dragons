"""Decision 3.0 NPC routing, hidden physical-state pre-pass, 5e dice execution, and sandboxed playtest runner."""

from __future__ import annotations

import copy
import math
import re
import time
from typing import Any

from .d3_engine import BaseD3Engine
from .dice import ability_modifier, roll_request
from .store import JsonLoreStore

WEAPON_RE = re.compile(r"\b(fire|shoot|swing|draw|pull out|aim|slash|stab|blast|holster|unholster|reload).{0,30}\b(gun|ray ?gun|sword|blade|weapon|bow|coil|zapper|flask)\b", re.IGNORECASE)
MOVEMENT_RE = re.compile(r"\b(dive|lunge|advance|flee|scurry|leap|jump|run|charge|stride|dart|bolt|escape|enter combat|sneak|climb|pickpocket|sleight of hand|acrobatics|athletics)\b", re.IGNORECASE)
HANDS_RE = re.compile(r"\b(backpack|bag|pack|rummage|reach into|grab|hand over|patch|repair|fix|lend a helping hand|carry|lift|open|unlock|pickpocket|search|throw|toss|drink|sip|holster|check allies)\b", re.IGNORECASE)

HIDDEN_THRESHOLDS: list[tuple[str, float]] = [
    ("restrained", 0.55),
    ("disarmed", 0.55),
    ("incapacitated", 0.65),
    ("silenced", 0.55),
    ("prone", 0.65),
]

SKILL_STAT_MAP: list[tuple[str, str, str]] = [
    ("athletics", "Athletics", "STR"),
    ("acrobatics", "Acrobatics", "DEX"),
    ("sleight of hand", "Sleight of Hand", "DEX"),
    ("stealth", "Stealth", "DEX"),
    ("arcana", "Arcana", "INT"),
    ("history", "History", "INT"),
    ("investigation", "Investigation", "INT"),
    ("nature", "Nature", "INT"),
    ("religion", "Religion", "INT"),
    ("animal handling", "Animal Handling", "WIS"),
    ("insight", "Insight", "WIS"),
    ("medicine", "Medicine", "WIS"),
    ("perception", "Perception", "WIS"),
    ("survival", "Survival", "WIS"),
    ("deception", "Deception", "CHA"),
    ("intimidation", "Intimidation", "CHA"),
    ("performance", "Performance", "CHA"),
    ("persuasion", "Persuasion", "CHA"),
    ("seduction", "Persuasion", "CHA"),
    ("charm", "Persuasion", "CHA"),
    ("endurance", "Constitution", "CON"),
    ("fortitude", "Constitution", "CON"),
]


def _truncate(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[: max(0, limit - 3)] + "..."


def _stat_score(sb: dict[str, Any], stat: str) -> int:
    key = (stat or "STR").strip().lower()
    return int(sb.get(key, 10))


def _is_involuntary_status_edge(d: dict[str, Any]) -> bool:
    lbl = (d.get("label") or "").strip().lower()
    return lbl in ("knocked prone", "pinned / restrained")


def _is_decision_eligible(d: dict[str, Any], inv_by_id: dict[int, dict[str, Any]], hp_pct: int) -> bool:
    max_hp = int(d.get("maxHpPercent") or 100)
    if max_hp < 100 and hp_pct > max_hp:
        return False
    req_item = int(d.get("requiredItemId") or 0)
    if req_item > 0:
        item = inv_by_id.get(req_item)
        if not item or int(item.get("quantity", 0)) < max(1, int(d.get("requiredItemMinQty") or 1)):
            return False
    return True


def _is_decision_allowed_by_conditions(d: dict[str, Any], tool: dict[str, Any] | None, conds: set[str]) -> bool:
    if not conds:
        return True
    if "incapacitated" in conds:
        return False
    text = f"{d.get('label', '')} {d.get('description', '')} {d.get('triggerWhen', '')}"
    mech = (d.get("mechanicKind") or "").lower()
    if "restrained" in conds:
        if any(k in text.lower() for k in ("break free", "slip free", "plead", "bargain", "stall", "speak")):
            return True
        if mech in ("attack", "flee", "heal", "defend"):
            return False
        if WEAPON_RE.search(text) or MOVEMENT_RE.search(text) or HANDS_RE.search(text):
            return False
    if "disarmed" in conds:
        if tool and tool.get("kind") in ("melee_attack", "ranged_attack", "spell_attack"):
            return False
        if mech == "attack" or WEAPON_RE.search(text):
            return False
    return True


def _is_tool_allowed_by_conditions(tool: dict[str, Any], conds: set[str]) -> bool:
    if "incapacitated" in conds or "restrained" in conds:
        return False
    if "disarmed" in conds and tool.get("kind") in ("melee_attack", "ranged_attack", "spell_attack"):
        return False
    return True


def _format_physical_constraints(conds: set[str]) -> str:
    if not conds:
        return ""
    ordered = sorted(conds)
    lines = [f"CHARACTER PHYSICAL STATE (PRE-PASS): {', '.join(ordered)}"]
    lines.append("PHYSICAL CONSTRAINTS (MANDATORY — obey strictly):")
    if "restrained" in conds:
        lines.append("- RESTRAINED: Cannot move freely, use weapons, or grab items; only Break/Slip Free, Speak, or Wait.")
    if "disarmed" in conds:
        lines.append("- DISARMED: Weapon is gone; cannot make weapon attacks.")
    if "incapacitated" in conds:
        lines.append("- INCAPACITATED: Cannot take actions or speak; must choose No Action / Wait.")
    if "silenced" in conds:
        lines.append("- SILENCED: Cannot speak aloud.")
    if "prone" in conds:
        lines.append("- PRONE: Knocked flat on the ground; melee/ranged attacks suffer disadvantage until standing up.")
    return "\n".join(lines)


class NpcRouterService:
    """Core Decision 3.0 routing engine backed by JsonLoreStore and local 5e Python dice."""

    def __init__(self, store: JsonLoreStore, engine: BaseD3Engine) -> None:
        self.store = store
        self.engine = engine

    def decide(self, char_id: int, req: dict[str, Any], *, timeline_scene_id: int | None = None, auto_log_timeline: bool = False) -> dict[str, Any]:
        ch = self.store.get_character(char_id)
        if ch is None:
            raise KeyError(f"Character {char_id} not found.")
        situation = str(req.get("situation") or "").strip()
        if not situation:
            raise ValueError("Situation must not be empty.")

        # Persist inline one-time options first
        for inline in req.get("inlineOneTimeOptions") or []:
            lbl = str(inline.get("label") or "").strip()
            if lbl:
                self.store.create_one_time_option(char_id, {"label": lbl, "description": inline.get("description") or ""})

        nodes = self.store.list_nodes(char_id)
        node_by_id = {n["id"]: n for n in nodes}
        before_ts = self.store.get_tree_state(char_id)
        current_node = node_by_id.get(before_ts["currentNodeId"]) or next((n for n in nodes if n.get("isRoot")), nodes[0] if nodes else None)

        sb = self.store.get_or_create_stat_block(char_id)
        root_node = next((n for n in nodes if n.get("isRoot")), None)
        combat_node = next((n for n in nodes if not n.get("isRoot") and "combat" in n["name"].lower()), None)
        prone_node = next((n for n in nodes if n["name"].lower() == "prone"), None)
        restrained_node = next((n for n in nodes if "restrained" in n["name"].lower() or "grappled" in n["name"].lower()), None)

        in_combat_subtree = bool(
            current_node and not current_node.get("isRoot")
            and any(k in current_node["name"].lower() for k in ("combat", "retreat", "escape", "pursuit"))
            or (current_node and current_node["name"].lower() == "prone")
        )
        combat_mode = bool(req.get("combatMode", False))
        forced_tool_id = req.get("forcedToolId")

        active_conds, prepass_ms, combat_ended = self._evaluate_character_state_pass(
            ch,
            situation,
            sb.get("conditions") or [],
            check_combat_exit=in_combat_subtree and not combat_mode and forced_tool_id is None,
        )

        if (
            combat_ended
            and root_node
            and current_node
            and current_node["id"] != root_node["id"]
            and "restrained" not in active_conds
            and "incapacitated" not in active_conds
        ):
            active_conds.discard("prone")
            before_ts = self.store.set_tree_state(char_id, root_node["id"], reset_path=False)
            current_node = root_node

        if set(sb.get("conditions") or []) != active_conds:
            sb = self.store.update_conditions(char_id, sorted(active_conds)) or sb

        # Auto-sync Restrained / Prone nodes
        if "restrained" in active_conds and restrained_node and (not current_node or current_node["id"] != restrained_node["id"]) and "incapacitated" not in active_conds:
            before_ts = self.store.set_tree_state(char_id, restrained_node["id"], reset_path=False)
            current_node = restrained_node
        elif "prone" in active_conds and prone_node and current_node and ((combat_node and current_node["id"] == combat_node["id"]) or combat_mode) and current_node["id"] != prone_node["id"]:
            before_ts = self.store.set_tree_state(char_id, prone_node["id"], reset_path=False)
            current_node = prone_node
        elif "restrained" not in active_conds and restrained_node and current_node and current_node["id"] == restrained_node["id"]:
            ret = combat_node or root_node or current_node
            if ret["id"] != current_node["id"]:
                before_ts = self.store.set_tree_state(char_id, ret["id"], reset_path=False)
                current_node = ret
        elif "prone" not in active_conds and prone_node and current_node and current_node["id"] == prone_node["id"]:
            ret = combat_node or root_node or current_node
            if ret["id"] != current_node["id"]:
                before_ts = self.store.set_tree_state(char_id, ret["id"], reset_path=False)
                current_node = ret

        inventory = self.store.list_inventory(char_id)
        inv_by_id = {i["id"]: i for i in inventory}
        hp_pct = round(sb["currentHp"] * 100.0 / sb["maxHp"]) if sb["maxHp"] > 0 else 100

        all_tools = [t for t in self.store.list_tools(char_id) if t.get("enabled", True)]
        tool_by_id = {t["id"]: t for t in all_tools}

        all_enabled = [d for d in self.store.list_decisions(char_id) if d.get("enabled", True)]
        eligible = [
            d for d in all_enabled
            if _is_decision_eligible(d, inv_by_id, hp_pct)
            and _is_decision_allowed_by_conditions(d, tool_by_id.get(d.get("toolId", 0)), active_conds)
            and not _is_involuntary_status_edge(d)
        ]
        standing = eligible if current_node is None else [d for d in eligible if d.get("nodeId", 0) in (0, current_node["id"])]
        if combat_ended:
            combat_target_ids = {
                n["id"] for n in nodes
                if not n.get("isRoot") and any(k in n["name"].lower() for k in ("combat", "pursuit", "retreat", "escape"))
            }
            if combat_target_ids:
                standing = [d for d in standing if d.get("targetNodeId", 0) not in combat_target_ids]

        one_time = self.store.list_one_time_options(char_id, consumed=False)
        is_combat = combat_mode or forced_tool_id is not None
        linked_tool_ids = {d["toolId"] for d in standing if d.get("toolId", 0) > 0}
        tools = [t for t in all_tools if t["id"] not in linked_tool_ids and _is_tool_allowed_by_conditions(t, active_conds)] if is_combat else []

        forced_tool = None
        if forced_tool_id is not None:
            forced_tool = self.store.get_tool(int(forced_tool_id))
            if forced_tool is None or forced_tool["characterId"] != char_id:
                raise ValueError(f"Tool {forced_tool_id} does not belong to character {char_id}.")
            if not any(t["id"] == forced_tool["id"] for t in tools):
                tools.append(forced_tool)
            tool_by_id[forced_tool["id"]] = forced_tool

        candidates: list[dict[str, Any]] = []
        used_keys: set[str] = set()

        def add_cand(cid_str: str, label: str, kind: str, desc: str, trigger: str, *, tool: dict[str, Any] | None = None, target_node_id: int = 0, req_item_id: int = 0, consume_qty: int = 0, mech: str = "", weight: float = 1.0) -> None:
            base_k = label.strip() or cid_str
            k = base_k
            suf = 2
            while k.lower() in used_keys:
                k = f"{base_k} ({suf})"
                suf += 1
            used_keys.add(k.lower())
            candidates.append({
                "id": cid_str, "d3Key": k, "label": label, "kind": kind,
                "description": desc, "triggerWhen": trigger, "tool": tool,
                "targetNodeId": target_node_id, "requiredItemId": req_item_id,
                "consumeItemQty": consume_qty, "mechanicKind": mech, "weight": weight,
            })

        for t in tools:
            meta = f"{t['kind']}, {t['stat']}" + (f", {t['damageDice']} {t['damageType']}".rstrip() if t.get("damageDice") else "")
            desc = f"{meta}. {t['description']}".strip() if t.get("description") else meta
            add_cand(f"tool:{t['id']}", t["name"], "tool", desc, "", tool=t, mech="attack", weight=1.0)

        for d in standing:
            add_cand(
                f"standing:{d['id']}", d["label"], "standing", d.get("description", ""), d.get("triggerWhen", ""),
                tool=tool_by_id.get(d.get("toolId", 0)), target_node_id=int(d.get("targetNodeId") or 0),
                req_item_id=int(d.get("requiredItemId") or 0), consume_qty=int(d.get("consumeItemQty") or 0),
                mech=d.get("mechanicKind", ""), weight=float(d.get("weight") or 1.0),
            )

        for o in one_time:
            add_cand(f"onetime:{o['id']}", o["label"], "onetime", o.get("description", ""), "", weight=2.5)

        if forced_tool is None:
            phys_limited = "restrained" in active_conds or "disarmed" in active_conds
            if "silenced" not in active_conds and "incapacitated" not in active_conds:
                s_desc = (
                    "Respond in-character with spoken dialogue and facial expression only, staying put without moving freely or using weapons."
                    if phys_limited
                    else "React emotionally or reply in-character to unexpected personal news, family or relationship drama, or a personal insult."
                )
                s_trig = (
                    f"{ch['name']} is restrained or disarmed and can only react verbally"
                    if phys_limited
                    else f"Someone delivers personal or family news, leaves {ch['name']}, or hurls a personal insult at {ch['name']}"
                )
                add_cand("builtin:speak", "Speak / React", "builtin", s_desc, s_trig, weight=1.5 if phys_limited else 0.70)
            w_weight = 2.0 if ("incapacitated" in active_conds or "silenced" in active_conds) else (1.0 if phys_limited else 0.25)
            add_cand(
                "builtin:wait", "No Action / Wait", "builtin",
                "Take no physical action and stay put where you are.",
                "ONLY when the NPC is incapacitated, stunned, unconscious, gagged, or explicitly refuses to act",
                weight=w_weight,
            )

        if not candidates:
            raise ValueError("No eligible decisions available for this character.")

        key_map = {c["d3Key"].lower(): c for c in candidates}
        lore_ctx = self.store.list_lore(character_id=char_id)[:12]
        history = self.store.list_history(char_id, limit=40)
        campaign_ctx = self._build_campaign_timeline_context(char_id, timeline_scene_id)
        constraint_banner = _format_physical_constraints(active_conds)
        state_text = self._build_npc_state(ch, situation, history, sb, inventory, campaign_ctx, constraint_banner)

        questions: list[dict[str, Any]] = [{
            "type": "choice",
            "name": "action",
            "instructions": (
                f"Based strictly on CURRENT SITUATION, select the single best combat tool or tactical action for NPC {ch['name']} on this turn."
                if is_combat
                else f"Based strictly on CURRENT SITUATION, select the single D&D action choice for NPC {ch['name']} whose WHEN trigger best matches what just happened."
            ),
            "choices": [{"value": c["d3Key"], "description": self._format_candidate_desc(c)} for c in candidates],
        }]
        if is_combat:
            spd = sb["speedFt"]
            questions.append({
                "type": "choice", "name": "combat_movement",
                "instructions": f"Pick the best tactical movement for {ch['name']} (Speed {spd} ft) this turn.",
                "choices": [
                    {"value": "hold_position", "description": "Hold current ground or choke point without spending full movement."},
                    {"value": "advance_engage", "description": f"Advance up to {spd} ft to close into melee reach or pressure the nearest threat."},
                    {"value": "take_cover", "description": f"Move up to {spd} ft behind cover, furniture, pillars, or walls."},
                    {"value": "retreat_disengage", "description": f"Fall back up to {spd} ft toward a safer exit or defensive line."},
                    {"value": "flank_reposition", "description": f"Reposition up to {spd} ft for a clearer line of sight or flank."},
                ],
            })
        if len(lore_ctx) >= 2:
            questions.append({
                "type": "choice", "name": "relevant_lore",
                "instructions": "Pick the single lore entry most relevant to the current situation.",
                "choices": [{"value": f"lore:{l['id']}", "description": f"{l['title']} ({l['category']}) — {_truncate(l['content'], 160)}"} for l in lore_ctx],
            })

        t0 = time.perf_counter()
        d3_res = self.engine.decide(state_text, questions)
        d3_ms = int((time.perf_counter() - t0) * 1000)

        ans_by_name = {a.get("name"): a for a in d3_res.get("answers") or []}
        action_ans = ans_by_name.get("action") or {}
        raw_probs: dict[str, float] = {}
        for p in action_ans.get("probabilities") or []:
            mapped = key_map.get(str(p.get("value", "")).lower())
            if mapped:
                raw_probs[mapped["id"]] = float(p.get("probability", 0.0))

        chosen = candidates[0]
        if forced_tool is not None:
            chosen = next((c for c in candidates if c["id"] == f"tool:{forced_tool['id']}"), candidates[0])
        else:
            weighted: list[tuple[dict[str, Any], float]] = []
            for c in candidates:
                raw = raw_probs.get(c["id"], 0.0)
                w = max(0.1, min(10.0, float(c["weight"])))
                weighted.append((c, (max(raw, 1e-6) ** 0.8) * w))
            total_w = sum(s for _, s in weighted) or 1.0
            weighted.sort(key=lambda x: x[1], reverse=True)
            chosen = weighted[0][0]
            probabilities = [
                {"id": c["id"], "label": c["label"], "kind": c["kind"], "probability": s / total_w}
                for c, s in weighted
            ]

        if forced_tool is not None:
            probabilities = [
                {"id": c["id"], "label": c["label"], "kind": c["kind"], "probability": 1.0 if c["id"] == chosen["id"] else 0.0}
                for c in candidates
            ]

        top_prob = next((p["probability"] for p in probabilities if p["id"] == chosen["id"]), 0.0)

        # Consume one-time option if chosen
        if chosen["kind"] == "onetime" and chosen["id"].startswith("onetime:"):
            self.store.consume_one_time_option(int(chosen["id"].split(":", 1)[1]))

        # Consume required item if configured
        consumed_item = None
        if chosen["requiredItemId"] > 0 and chosen["consumeItemQty"] > 0:
            consumed_item = self.store.adjust_inventory_quantity(chosen["requiredItemId"], -chosen["consumeItemQty"])

        # Execute 5e dice roll when tool, attack, heal, flee, or stat_check applies
        roll_res = None
        move_text = None
        healed_hp: int | None = None
        adv = str(req.get("advantage") or "normal").strip().lower()
        if "prone" in active_conds and (chosen["mechanicKind"] == "attack" or (chosen["tool"] and chosen["tool"].get("kind") in ("melee_attack", "ranged_attack", "spell_attack"))):
            adv = "disadvantage"

        is_heal = chosen["mechanicKind"] == "heal"
        is_builtin = chosen["kind"] == "builtin"
        if not is_builtin:
            if is_heal:
                heal_item = inv_by_id.get(chosen["requiredItemId"])
                expr = (heal_item.get("effectDice") if heal_item else "") or "2d4+2"
                roll_res = roll_request({
                    "kind": "healing", "label": chosen["label"], "stat": "CON",
                    "statScore": _stat_score(sb, "CON"), "proficiencyBonus": sb["proficiencyBonus"],
                    "damageExpression": expr,
                })
                hp_before_heal = sb["currentHp"]
                sb = self.store.adjust_character_hp(char_id, delta=int(roll_res["total"])) or sb
                healed_hp = max(0, sb["currentHp"] - hp_before_heal)
            elif chosen["tool"]:
                t = chosen["tool"]
                rk = "attack" if t["kind"] in ("melee_attack", "ranged_attack", "spell_attack") else ("saving_throw" if t["kind"] == "saving_throw" else "ability_check")
                roll_res = roll_request({
                    "kind": rk, "label": t["name"], "stat": t["stat"],
                    "statScore": _stat_score(sb, t["stat"]), "proficiencyBonus": sb["proficiencyBonus"],
                    "proficient": bool(t.get("proficient", True)), "advantage": adv,
                    "bonus": int(t.get("attackBonus") or 0), "diceExpression": "1d20",
                    "damageExpression": t.get("damageDice") or "", "damageType": t.get("damageType") or "",
                    "addStatToDamage": bool(t.get("addStatToDamage", True)), "flatDamageBonus": int(t.get("damageBonus") or 0),
                })
            elif chosen["mechanicKind"] in ("attack", "flee", "stat_check") or is_combat:
                stat, skill_name, proficient = self._infer_skill_and_stat(chosen["label"], sb)
                rk = "initiative" if "initiative" in chosen["label"].lower() else ("attack" if chosen["mechanicKind"] == "attack" else "ability_check")
                roll_res = roll_request({
                    "kind": rk, "label": f"{chosen['label']} ({skill_name})" if skill_name else chosen["label"],
                    "stat": stat, "statScore": _stat_score(sb, stat),
                    "proficiencyBonus": sb["proficiencyBonus"], "proficient": proficient,
                    "advantage": adv, "diceExpression": "1d20",
                })

            if is_combat and ans_by_name.get("combat_movement"):
                mv_key = ans_by_name["combat_movement"].get("choice") or "hold_position"
                move_text = self._format_movement(mv_key, sb["speedFt"])

        # Handle tree transition & Stand Up prone clearing
        after_ts = before_ts
        if "stand up" in chosen["label"].lower() and "prone" in active_conds:
            active_conds.discard("prone")
            sb = self.store.update_conditions(char_id, sorted(active_conds)) or sb
        if chosen["targetNodeId"] > 0 and chosen["targetNodeId"] in node_by_id:
            after_ts = self.store.set_tree_state(char_id, chosen["targetNodeId"], reset_path=False)

        matched_lore_id = 0
        rel_lore_ans = ans_by_name.get("relevant_lore")
        if rel_lore_ans and str(rel_lore_ans.get("choice", "")).startswith("lore:"):
            try:
                matched_lore_id = int(str(rel_lore_ans["choice"]).split(":", 1)[1])
            except ValueError:
                pass

        action_desc = chosen["description"] or chosen["label"]
        if roll_res:
            action_desc = f"{chosen['label']} — {roll_res.get('formula', '')}" + (f" | {roll_res['damageFormula']}" if roll_res.get("damageFormula") else "")

        log_entry = self.store.add_decision_log({
            "characterId": char_id,
            "situation": situation,
            "chosenOptionId": chosen["id"],
            "chosenLabel": chosen["label"],
            "chosenKind": chosen["kind"],
            "confidenceBp": int(round(top_prob * 10000)),
            "probabilities": probabilities,
            "routedToLm": False,
            "lmReason": "d3_only",
            "lmModel": "",
            "dialogue": "",
            "loreDecision": "",
            "loreEntryId": matched_lore_id,
            "d3LatencyMs": d3_ms + prepass_ms,
            "lmLatencyMs": 0,
            "roll": roll_res,
            "movementChoice": move_text,
            "fromNodeId": current_node["id"] if current_node else 0,
            "fromNodeName": current_node["name"] if current_node else "Default State",
            "toNodeId": after_ts["currentNodeId"],
            "toNodeName": after_ts["currentNodeName"],
        })

        if auto_log_timeline and timeline_scene_id:
            desc_parts = [f"Chose: {chosen['label']}"]
            if after_ts["currentNodeName"] != (current_node["name"] if current_node else ""):
                desc_parts.append(f"State: {current_node['name'] if current_node else ''} -> {after_ts['currentNodeName']}")
            if roll_res:
                desc_parts.append(f"Roll: {roll_res.get('formula', '')}")
            self.store.create_timeline_event({
                "sceneId": timeline_scene_id,
                "kind": "combat" if is_combat else "npc_action",
                "title": f"{ch['name']}: {chosen['label']}",
                "description": " | ".join(desc_parts),
                "actorCharacterId": char_id,
                "decisionLogId": log_entry["id"],
            })

        matched_lore_entries = [l for l in lore_ctx if l["id"] == matched_lore_id] if matched_lore_id else []
        matched_lore_title = matched_lore_entries[0]["title"] if matched_lore_entries else None
        consumed_summary = (
            f"Used {chosen['consumeItemQty']}x {consumed_item['name']} ({consumed_item['quantity']} remaining)"
            if consumed_item
            else None
        )

        return {
            "log": log_entry,
            "trace": {
                "needsDialogueProbability": 0.0,
                "needsLoreProbability": 0.0,
                "lmRoute": "d3_only",
                "relevantLoreId": str(matched_lore_id) if matched_lore_id else None,
                "relevantLoreTitle": matched_lore_title,
                "statePrePassLatencyMs": prepass_ms,
            },
            "matchedLore": matched_lore_entries,
            "createdLoreEntry": None,
            "lmWarning": None,
            "roll": roll_res,
            "movementChoice": move_text,
            "treeState": after_ts,
            "consumedItemSummary": consumed_summary,
            "healedHp": healed_hp,
            "activeConditions": sorted(active_conds),
            "actionDescription": action_desc,
        }

    def _evaluate_character_state_pass(
        self,
        ch: dict[str, Any],
        situation: str,
        existing_conds: list[str],
        *,
        check_combat_exit: bool = False,
    ) -> tuple[set[str], int, bool]:
        npc = ch["name"]
        prev = sorted({c.strip().lower() for c in existing_conds if c and c.strip()})
        questions: list[dict[str, Any]] = [
            {
                "type": "choice",
                "name": "state_change",
                "instructions": f"Classify what physical state or condition applies to {npc} in this scene.",
                "choices": [
                    {"value": "none", "description": f"{npc} is not newly restrained, disarmed, paralyzed, gagged, or knocked prone."},
                    {"value": "restrained", "description": f"{npc} is tied down, strapped, bound, shackled, pinned, or grappled."},
                    {"value": "disarmed", "description": f"{npc} is disarmed or has their weapon knocked away or taken."},
                    {"value": "incapacitated", "description": f"{npc} is unconscious, paralyzed, stunned, petrified, or knocked out."},
                    {"value": "silenced", "description": f"{npc} is gagged, has something stuffed in their mouth, or is silenced so they cannot speak."},
                    {"value": "prone", "description": f"{npc} is knocked prone, tripped, or slammed flat onto the floor."},
                    {"value": "freed", "description": f"{npc} is untied, freed from restraints, re-armed with their weapon, woken up, or stands back up."},
                ],
            },
            {"type": "predicate", "name": "add_restrained", "instructions": f"Does the text describe {npc} as tied down, strapped, bound, shackled, or restrained?"},
            {"type": "predicate", "name": "add_disarmed", "instructions": f"Does the text describe {npc} losing a weapon, being disarmed, or having a weapon taken?"},
            {"type": "predicate", "name": "add_incapacitated", "instructions": f"Does the text describe {npc} as paralyzed, stunned, unconscious, or knocked out?"},
            {"type": "predicate", "name": "add_silenced", "instructions": f"Does this scene gag {npc}, stuff something in {npc}'s mouth, or silence {npc} from speaking?"},
            {"type": "predicate", "name": "add_prone", "instructions": f"Does the text describe {npc} being knocked down or flat on the floor?"},
        ]
        if check_combat_exit:
            questions.append({
                "type": "choice",
                "name": "combat_status",
                "instructions": "Classify whether this scene is active physical combat/threat or non-combat/peaceful/aftermath.",
                "choices": [
                    {"value": "active_combat", "description": "Active physical fight, weapon threat, ambush, robbery, or hostile attackers currently attacking."},
                    {"value": "out_of_combat", "description": "Threat has left, harmless prank, time skipped to later or another day, peaceful conversation, shopping, or heading home."},
                ],
            })
        clear_prompts = {
            "restrained": f"Does this scene untie, cut the straps or ropes, release, or free {npc} from being restrained?",
            "disarmed": f"Does this scene give, toss, hand back, or let {npc} pick up or retrieve their weapon?",
            "incapacitated": f"Does this scene wake {npc} up, cure paralysis, or end {npc}'s stunned or unconscious state?",
            "silenced": f"Does this scene remove a gag or restore {npc}'s ability to speak?",
            "prone": f"Does this scene have {npc} stand back up or get back to their feet?",
        }
        for c in prev:
            if c in clear_prompts:
                questions.append({"type": "predicate", "name": f"clear_{c}", "instructions": clear_prompts[c]})

        t0 = time.perf_counter()
        res = self.engine.decide(situation.strip(), questions)
        ms = int((time.perf_counter() - t0) * 1000)

        ans_map = {a.get("name"): a for a in res.get("answers") or []}
        sc_ans = ans_map.get("state_change") or {}
        state_choice = str(sc_ans.get("choice") or "none").lower()
        choice_probs = {str(p.get("value", "")).lower(): float(p.get("probability", 0.0)) for p in (sc_ans.get("probabilities") or [])}

        nxt = set(prev)
        cleared_now: set[str] = set()
        for c in prev:
            if float((ans_map.get(f"clear_{c}") or {}).get("probability", 0.0)) >= 0.55:
                nxt.discard(c)
                cleared_now.add(c)

        freed_prob = choice_probs.get("freed", 0.0)
        none_prob = choice_probs.get("none", 0.0)
        strongly_none = state_choice == "none" and none_prob >= 0.40
        if not (state_choice == "freed" and freed_prob >= 0.65):
            for cond, thresh in HIDDEN_THRESHOLDS:
                if cond in nxt or cond in cleared_now:
                    continue
                pred_p = float((ans_map.get(f"add_{cond}") or {}).get("probability", 0.0))
                ch_p = choice_probs.get(cond, 0.0)
                if strongly_none and pred_p < 0.90:
                    continue
                if cond == "restrained" and state_choice != "restrained" and pred_p < 0.65:
                    continue
                if cond == "incapacitated" and state_choice in ("restrained", "prone") and ch_p < 0.15:
                    continue
                if pred_p >= thresh or (state_choice == cond and ch_p >= 0.50 and pred_p >= 0.30):
                    nxt.add(cond)

        combat_ended = False
        if check_combat_exit:
            cs_ans = ans_map.get("combat_status") or {}
            out_p = next((float(p.get("probability", 0.0)) for p in (cs_ans.get("probabilities") or []) if str(p.get("value", "")).lower() == "out_of_combat"), 0.0)
            combat_ended = out_p >= 0.80

        return nxt, ms, combat_ended

    def _build_campaign_timeline_context(self, char_id: int, override_scene_id: int | None = None) -> str:
        scene = self.store.get_scene(override_scene_id) if (override_scene_id and override_scene_id > 0) else self.store.get_active_scene()
        if scene is None:
            return ""
        if override_scene_id is None and char_id not in (scene.get("activeNpcIds") or []):
            return ""

        lines: list[str] = []
        hdr = f"CAMPAIGN SCENE: {scene['title']}"
        if scene.get("location"):
            hdr += f" ({scene['location']})"
        if scene.get("summary"):
            hdr += f" — {_truncate(scene['summary'], 160)}"
        lines.append(hdr)

        cast_parts = []
        for cid in scene.get("activeNpcIds") or []:
            c = self.store.get_character(cid)
            if not c:
                continue
            sb = self.store.get_or_create_stat_block(cid)
            ts = self.store.get_tree_state(cid)
            if cid == char_id:
                cast_parts.append(f"{c['name']} (THIS NPC) [HP {sb['currentHp']}/{sb['maxHp']}]")
            else:
                cast_parts.append(f"{c['name']} [State: {ts['currentNodeName']}, Mood: {c.get('mood','Neutral')}, HP {sb['currentHp']}/{sb['maxHp']}]")
        if cast_parts:
            lines.append(f"NPCS PRESENT IN SCENE ({len(cast_parts)}): {'; '.join(cast_parts)}")

        party = [p for p in self.store.list_party_members() if p.get("active", True)]
        if party:
            graph = self.store.get_campaign_graph_snapshot()
            loc_map = {l["partyMemberId"]: l for l in graph.get("partyLocations") or []}
            p_parts = []
            for p in party:
                ml = loc_map.get(p["id"])
                at = f" @ {ml['currentLocation']}" if (ml and ml.get("currentLocation")) else ""
                p_parts.append(f"{p['name']} ({p['classRole']}, AC {p['armorClass']}, HP {p['currentHp']}/{p['maxHp']}{at})")
            lines.append(f"PARTY PRESENT ({len(party)}): {_truncate('; '.join(p_parts), 300)}")
            active_gn = next((n for n in graph.get("nodes") or [] if n["id"] == graph.get("activeNodeId")), None)
            if active_gn:
                loc_s = f" ({active_gn['locationName']})" if active_gn.get("locationName") else ""
                lines.append(f"CAMPAIGN EVENT NODE: {active_gn['title']}{loc_s}")

        evs = [
            e for e in self.store.list_timeline_events(None, limit=80)
            if not (e.get("kind") == "npc_action" and e.get("actorCharacterId") == char_id and not e.get("pinned"))
        ]
        pinned = [e for e in evs if e.get("pinned")][:4]
        used_ids = {e["id"] for e in pinned}
        recent = [e for e in evs if e.get("sceneId") == scene["id"] and e["id"] not in used_ids][:4]
        chosen_evs = pinned + recent
        if chosen_evs:
            lines.append("CAMPAIGN TIMELINE (pinned milestones + recent events):")
            for e in chosen_evs:
                when = f"[{e['inGameTime']}] " if e.get("inGameTime") else ""
                body = e.get("description") or e.get("title") or ""
                lines.append(f"- {when}{_truncate(body, 140)}")
        return "\n".join(lines)

    @staticmethod
    def _build_npc_state(
        ch: dict[str, Any],
        situation: str,
        history: list[dict[str, Any]],
        sb: dict[str, Any],
        inventory: list[dict[str, Any]],
        campaign_ctx: str,
        constraint_banner: str,
    ) -> str:
        lines = [f"CURRENT SITUATION: {situation.strip()}"]
        if constraint_banner:
            lines.append(constraint_banner)
        if campaign_ctx:
            lines.append(campaign_ctx)
        corrected = [h for h in history if h.get("editedByDm")][:3]
        if corrected:
            lines.append("DM-CORRECTED PRECEDENTS (follow these past rulings when similar situations occur):")
            for h in corrected:
                note = f" — DM note: {_truncate(h['dmNote'], 110)}" if h.get("dmNote") else ""
                lines.append(f"- Scene: \"{_truncate(h['situation'], 130)}\" -> CORRECT CHOICE: {h['chosenLabel']}{note}")
        hp_pct = round(sb["currentHp"] * 100.0 / sb["maxHp"]) if sb["maxHp"] > 0 else 100
        lines.append(f"NPC: {ch['name']} | HP: {sb['currentHp']}/{sb['maxHp']} ({hp_pct}%)")
        stocked = [f"{i['name']} x{i['quantity']}" for i in inventory if i.get("quantity", 0) > 0]
        if stocked:
            lines.append(f"Inventory: {', '.join(stocked)}")
        return "\n".join(lines)

    @staticmethod
    def _format_candidate_desc(c: dict[str, Any]) -> str:
        if c["kind"] == "onetime":
            return f"One-time option. {_truncate(c['description'], 400)}" if c["description"] else "One-time turn option."
        parts = []
        if c["description"]:
            parts.append(c["description"])
        if c["triggerWhen"]:
            parts.append(f"WHEN: {c['triggerWhen']}")
        return " | ".join(parts) or c["label"]

    @staticmethod
    def _infer_skill_and_stat(label: str, sb: dict[str, Any]) -> tuple[str, str, bool]:
        lower = label.lower()
        skills_text = (sb.get("skills") or "").lower()
        for needle, skill_name, stat in SKILL_STAT_MAP:
            if needle in lower:
                return stat, skill_name, (skill_name.lower() in skills_text)
        for st in ("STR", "DEX", "CON", "INT", "WIS", "CHA"):
            if f"({st.lower()})" in lower:
                return st, "", False
        return "DEX", "", False

    @staticmethod
    def _format_movement(key: str, spd: int) -> str:
        mapping = {
            "advance_engage": f"Advance up to {spd} ft into range",
            "take_cover": f"Move up to {spd} ft into cover",
            "retreat_disengage": f"Fall back up to {spd} ft away from melee threat",
            "flank_reposition": f"Reposition up to {spd} ft for a clear angle or flank",
        }
        return mapping.get(key, f"Hold current position (0 ft used of {spd} ft Speed)")

    # =========================================================================
    # Lore Router, Live Scene Listen, Timeline Step, Initiative & Playtest Lab
    # =========================================================================

    def route_lore(self, req: dict[str, Any]) -> dict[str, Any]:
        query = str(req.get("query") or "").strip()
        if not query:
            raise ValueError("Query must not be empty.")
        char_id = req.get("characterId")
        entries = self.store.list_lore(character_id=int(char_id) if char_id else None, scope="all")
        top = entries[:12]
        context = "\n".join(f"- [{l['category']}] {l['title']}: {_truncate(l['content'], 220)}" for l in top)
        questions: list[dict[str, Any]] = [
            {"type": "predicate", "name": "covered_by_canon", "instructions": f"Is this query answered or covered by the canon lore entries? Query: {query}"},
        ]
        if len(top) >= 2:
            questions.append({
                "type": "choice", "name": "best_lore",
                "instructions": "Select the single lore entry most relevant to the query.",
                "choices": [{"value": str(l["id"]), "description": f"{l['title']} ({l['category']}) — {_truncate(l['content'], 180)}"} for l in top],
            })
        t0 = time.perf_counter()
        res = self.engine.decide(f"QUERY: {query}\nCANON LORE:\n{context}", questions)
        ms = int((time.perf_counter() - t0) * 1000)
        ans = {a.get("name"): a for a in res.get("answers") or []}
        cov_p = float((ans.get("covered_by_canon") or {}).get("probability", 0.0))
        ranked = list(top)
        best = ans.get("best_lore")
        if best and best.get("probabilities"):
            order = {str(p["value"]): float(p["probability"]) for p in best["probabilities"]}
            ranked.sort(key=lambda l: order.get(str(l["id"]), 0.0), reverse=True)
        return {
            "query": query,
            "coveredByCanon": cov_p >= 0.5,
            "coveredProbability": cov_p,
            "routedToLm": False,
            "needsLmProbability": 0.0,
            "lmModel": "",
            "relevantEntries": ranked,
            "ruling": None,
            "draftEntry": None,
            "savedEntry": None,
            "d3LatencyMs": ms,
            "lmLatencyMs": 0,
            "lmWarning": None,
        }

    def evaluate_scene_listen(self, req: dict[str, Any]) -> dict[str, Any]:
        latest = str(req.get("latestUtterance") or req.get("transcript") or req.get("eventText") or "").strip()
        if not latest:
            raise ValueError("Latest utterance must not be empty.")
        scene_setting = str(req.get("sceneSetting") or "").strip()
        recent = [str(x).strip() for x in (req.get("recentTranscript") or []) if str(x).strip()][-6:]
        parts = []
        if scene_setting:
            parts.append(f"SCENE: {scene_setting}")
        if recent:
            parts.append("RECENT:\n" + "\n".join(f"- {r}" for r in recent))
        parts.append(f"LATEST: {latest}")
        state_text = "\n".join(parts)

        cids = [int(x) for x in (req.get("characterIds") or [])]
        npcs = [self.store.get_character(c) for c in cids] if cids else self.store.list_characters()
        npcs = [c for c in npcs if c]
        thresh = int(req.get("interjectThresholdBp") or 4500) / 10000.0
        mode = str(req.get("mode") or "auto").strip().lower()
        auto_execute = bool(req.get("autoExecute", True))

        evals: list[dict[str, Any]] = []
        t0 = time.perf_counter()
        for npc in npcs:
            res = self.engine.decide(state_text, [
                {"type": "predicate", "name": "involves_npc", "instructions": f"Does this scene involve or prompt {npc['name']} ({npc.get('role','')}) to react or speak?"},
                {"type": "predicate", "name": "wants_combat", "instructions": f"Does this scene call for {npc['name']} to enter combat or attack?"},
            ])
            ans = {a.get("name"): a for a in res.get("answers") or []}
            score = float((ans.get("involves_npc") or {}).get("probability", 0.0))
            combat_p = float((ans.get("wants_combat") or {}).get("probability", 0.0))
            wants = score >= thresh
            trig_combat = wants and (mode == "combat" or (mode != "roleplay" and combat_p >= 0.55))
            evals.append({
                "characterId": npc["id"],
                "characterName": npc["name"],
                "wantsToInterject": wants,
                "interjectScore": score,
                "involvesNpcProbability": score,
                "combatProbability": combat_p,
                "reactionMode": "combat" if trig_combat else ("speak" if wants else "quiet"),
                "triggeredCombat": trig_combat,
            })
        gate_ms = int((time.perf_counter() - t0) * 1000)

        evals.sort(key=lambda e: e["interjectScore"], reverse=True)
        winner = next((e for e in evals if e["wantsToInterject"]), None)
        turn = None
        if winner and auto_execute:
            turn = self.decide(winner["characterId"], {
                "situation": latest,
                "combatMode": winner["triggeredCombat"],
                "advantage": req.get("advantage") or "normal",
                "routerOnly": True,
            })
        return {
            "latestUtterance": latest,
            "interjected": winner is not None,
            "chosenCharacterId": winner["characterId"] if winner else None,
            "chosenCharacterName": winner["characterName"] if winner else None,
            "triggeredCombat": bool(winner["triggeredCombat"]) if winner else False,
            "evaluations": evals,
            "turn": turn,
            "gateD3LatencyMs": gate_ms,
        }

    def run_campaign_timeline_step(self, req: dict[str, Any]) -> dict[str, Any]:
        text = str(req.get("eventText") or "").strip()
        if not text:
            raise ValueError("EventText must not be empty.")
        scene = self.store.get_scene(int(req["sceneId"])) if req.get("sceneId") else self.store.get_active_scene()
        if scene is None:
            raise KeyError("No active campaign scene found.")

        logged_ev = self.store.create_timeline_event({
            "sceneId": scene["id"],
            "inGameTime": req.get("inGameTime") or "",
            "kind": req.get("kind") or ("combat" if req.get("combatMode") else "narration"),
            "title": req.get("title") or _truncate(text, 72),
            "description": text,
            "presentNpcIds": scene.get("activeNpcIds") or [],
            "pinned": bool(req.get("pinned", False)),
        })

        mode = str(req.get("mode") or "auto").strip().lower()
        present_ids = list(scene.get("activeNpcIds") or [])
        target_ids: list[int] = []
        evals: list[dict[str, Any]] = []
        gate_ms = 0

        if mode == "all":
            target_ids = present_ids
        elif mode == "selected":
            wanted = {int(x) for x in (req.get("targetCharacterIds") or [])}
            target_ids = [cid for cid in present_ids if cid in wanted]
        else:
            listen = self.evaluate_scene_listen({
                "latestUtterance": text,
                "characterIds": present_ids,
                "interjectThresholdBp": req.get("interjectThresholdBp") or 4500,
                "autoExecute": False,
            })
            evals = listen["evaluations"]
            gate_ms = listen["gateD3LatencyMs"]
            target_ids = [e["characterId"] for e in evals if e["wantsToInterject"]][: int(req.get("maxRespondingNpcs") or 3)]

        turns = []
        turn_events = []
        for cid in target_ids:
            t_res = self.decide(
                cid,
                {"situation": text, "combatMode": bool(req.get("combatMode", False)), "advantage": req.get("advantage") or "normal", "routerOnly": True},
                timeline_scene_id=scene["id"],
                auto_log_timeline=True,
            )
            turns.append(t_res)
            latest_evs = self.store.list_timeline_events(scene["id"], limit=1)
            if latest_evs:
                turn_events.append(latest_evs[0])

        return {
            "scene": self.store.get_scene(scene["id"]) or scene,
            "loggedEvent": logged_ev,
            "evaluations": evals,
            "turns": turns,
            "turnEvents": turn_events,
            "gateD3LatencyMs": gate_ms,
        }

    def roll_scene_initiative(self, scene_id: int) -> dict[str, Any]:
        scene = self.store.get_scene(scene_id)
        if scene is None:
            raise KeyError(f"Scene {scene_id} not found.")
        entries = []
        for cid in scene.get("activeNpcIds") or []:
            ch = self.store.get_character(cid)
            if not ch:
                continue
            sb = self.store.get_or_create_stat_block(cid)
            ts = self.store.get_tree_state(cid)
            dex_mod = ability_modifier(sb["dex"])
            r = roll_request({"kind": "initiative", "label": f"{ch['name']} Initiative", "stat": "DEX", "statScore": sb["dex"], "proficiencyBonus": 0, "proficient": False})
            entries.append({
                "kind": "npc", "entityId": ch["id"], "name": ch["name"], "role": ch.get("role", ""),
                "dexMod": dex_mod, "d20Roll": (r["d20Rolls"][0] if r.get("d20Rolls") else r["total"] - dex_mod),
                "total": r["total"], "currentHp": sb["currentHp"], "maxHp": sb["maxHp"],
                "armorClass": sb["armorClass"], "activeNodeName": ts["currentNodeName"], "conditions": sb.get("conditions") or [],
            })
        for pm in self.store.list_party_members():
            if not pm.get("active", True):
                continue
            score = 10 + int(pm.get("dexMod", 0)) * 2
            r = roll_request({"kind": "initiative", "label": f"{pm['name']} Initiative", "stat": "DEX", "statScore": score, "proficiencyBonus": 0, "proficient": False})
            entries.append({
                "kind": "party", "entityId": pm["id"], "name": pm["name"], "role": pm.get("classRole", ""),
                "dexMod": pm["dexMod"], "d20Roll": (r["d20Rolls"][0] if r.get("d20Rolls") else r["total"] - pm["dexMod"]),
                "total": r["total"], "currentHp": pm["currentHp"], "maxHp": pm["maxHp"],
                "armorClass": pm["armorClass"], "activeNodeName": "Party", "conditions": pm.get("conditions") or [],
            })
        entries.sort(key=lambda e: (-e["total"], -e["dexMod"], e["name"].lower()))
        return {"sceneId": scene["id"], "sceneTitle": scene["title"], "order": entries}

    def reset_scene_npcs(self, scene_id: int, req: dict[str, Any]) -> dict[str, Any]:
        scene = self.store.get_scene(scene_id)
        if scene is None:
            raise KeyError(f"Scene {scene_id} not found.")
        count = 0
        for cid in scene.get("activeNpcIds") or []:
            if not self.store.get_character(cid):
                continue
            if req.get("resetToRoot", True):
                root = next((n for n in self.store.list_nodes(cid) if n.get("isRoot")), None)
                if root:
                    self.store.set_tree_state(cid, root["id"], reset_path=True)
            if req.get("clearConditions", True):
                self.store.update_conditions(cid, [])
            if req.get("restoreFullHp", True):
                sb = self.store.get_or_create_stat_block(cid)
                self.store.adjust_character_hp(cid, current_hp=sb["maxHp"])
            count += 1
        return {"sceneId": scene_id, "resetCount": count}

    def seed_lore_playtest_scenario(self) -> dict[str, Any]:
        chars = self.store.list_characters()
        beats: list[dict[str, Any]] = []
        idx = 1
        for ch in chars[:4]:
            nodes = self.store.list_nodes(ch["id"])
            root = next((n for n in nodes if n.get("isRoot")), None)
            combat = next((n for n in nodes if "combat" in n["name"].lower()), None)
            beats.append({
                "id": f"beat-{idx}", "act": "Act I: Passive", "title": f"{ch['name']} passive interaction",
                "mode": "passive", "characterId": ch["id"], "characterName": ch["name"],
                "situation": f"The party greets {ch['name']} peacefully and asks about local news and lore.",
                "startNodeName": root["name"] if root else None, "setupConditions": [],
            })
            idx += 1
            if combat:
                beats.append({
                    "id": f"beat-{idx}", "act": "Act II: Combat", "title": f"{ch['name']} combat reaction",
                    "mode": "combat", "characterId": ch["id"], "characterName": ch["name"],
                    "situation": f"Armed raiders burst in and attack {ch['name']} with drawn weapons!",
                    "combatMode": True, "startNodeName": combat["name"], "setupConditions": [], "expectRoll": True,
                })
                idx += 1
        return self.store.create_playtest_scenario({
            "title": "Local Lore Playtest Suite",
            "description": "Auto-generated passive and combat verification beats for your local campaign characters.",
            "partySummary": ", ".join(p["name"] for p in self.store.list_party_members()) or "Local Adventuring Party",
            "beats": beats,
        })

    def run_playtest(self, req: dict[str, Any]) -> dict[str, Any]:
        scenario = None
        if req.get("scenarioId"):
            scenario = self.store.get_playtest_scenario(int(req["scenarioId"]))
            if scenario is None:
                raise KeyError(f"Playtest scenario {req['scenarioId']} not found.")
        all_beats = req.get("beats") or (scenario["beats"] if scenario else [])
        if not all_beats:
            raise ValueError("No playtest beats provided.")
        if req.get("beatIndex") is not None:
            bi = int(req["beatIndex"])
            if bi < 0 or bi >= len(all_beats):
                raise ValueError(f"BeatIndex {bi} out of range.")
            to_run = [(bi, all_beats[bi])]
        else:
            to_run = list(enumerate(all_beats))

        sandbox = bool(req.get("sandbox", True))
        snapshot_data = copy.deepcopy(self.store._data) if sandbox else None

        results: list[dict[str, Any]] = []
        t_all = time.perf_counter()
        try:
            if sandbox:
                touched = {int(b["characterId"]) for _, b in to_run}
                for cid in touched:
                    for it in self.store.list_inventory(cid):
                        if it["quantity"] < max(it["maxQuantity"], 1):
                            self.store.set_inventory_quantity(it["id"], max(it["maxQuantity"], 1))

            for idx, beat in to_run:
                cid = int(beat["characterId"])
                ch = self.store.get_character(cid)
                if not ch:
                    results.append({
                        "index": idx, "beatId": beat.get("id", f"beat-{idx}"), "act": beat.get("act", ""),
                        "title": beat.get("title", ""), "mode": beat.get("mode", "passive"),
                        "characterId": cid, "characterName": beat.get("characterName", ""),
                        "passed": False, "reason": f"Character {cid} not found.",
                        "fromNodeName": "", "toNodeName": "", "chosenLabel": "", "chosenKind": "",
                        "activeConditions": [], "roll": None, "hpBefore": 0, "hpAfter": 0,
                        "topProbabilities": [], "latencyMs": 0,
                    })
                    continue

                if beat.get("startNodeName"):
                    mn = next((n for n in self.store.list_nodes(cid) if n["name"].lower() == beat["startNodeName"].strip().lower()), None)
                    if mn:
                        self.store.set_tree_state(cid, mn["id"], reset_path=False)
                if beat.get("setupConditions") is not None:
                    self.store.update_conditions(cid, list(beat["setupConditions"]))
                if beat.get("setupHpPercent"):
                    sb0 = self.store.get_or_create_stat_block(cid)
                    target_hp = max(1, min(sb0["maxHp"], round(sb0["maxHp"] * int(beat["setupHpPercent"]) / 100.0)))
                    self.store.adjust_character_hp(cid, current_hp=target_hp)

                hp_before = self.store.get_or_create_stat_block(cid)["currentHp"]
                inline = (
                    [{"label": beat["inlineOneTimeLabel"], "description": beat.get("inlineOneTimeDescription") or ""}]
                    if beat.get("inlineOneTimeLabel")
                    else None
                )
                tb = time.perf_counter()
                res = self.decide(cid, {
                    "situation": beat["situation"],
                    "inlineOneTimeOptions": inline,
                    "combatMode": bool(beat.get("combatMode", False)),
                    "routerOnly": True,
                })
                lat_ms = int((time.perf_counter() - tb) * 1000)
                hp_after = self.store.get_or_create_stat_block(cid)["currentHp"]
                to_node = res["treeState"]["currentNodeName"]
                conds = res.get("activeConditions") or []
                reasons = []
                if beat.get("expectedChoice") and beat["expectedChoice"].strip().lower() not in res["log"]["chosenLabel"].lower():
                    reasons.append(f"Expected choice '{beat['expectedChoice']}', got '{res['log']['chosenLabel']}'")
                if beat.get("expectedNodeName") and to_node.lower() != beat["expectedNodeName"].strip().lower():
                    reasons.append(f"Expected node '{beat['expectedNodeName']}', got '{to_node}'")
                if beat.get("expectRoll") and res.get("roll") is None:
                    reasons.append("Expected a 5e dice roll, got none")
                if beat.get("expectHeal") and hp_after <= hp_before:
                    reasons.append(f"Expected HP heal above {hp_before}, stayed {hp_after}")
                if beat.get("forbiddenCondition") and beat["forbiddenCondition"].strip().lower() in [c.lower() for c in conds]:
                    reasons.append(f"Forbidden condition '{beat['forbiddenCondition']}' triggered")

                results.append({
                    "index": idx, "beatId": beat.get("id", f"beat-{idx}"), "act": beat.get("act", ""),
                    "title": beat.get("title", ""), "mode": beat.get("mode", "passive"),
                    "characterId": cid, "characterName": ch["name"],
                    "passed": len(reasons) == 0, "reason": "OK" if not reasons else "; ".join(reasons),
                    "fromNodeName": res["log"]["fromNodeName"], "toNodeName": to_node,
                    "chosenLabel": res["log"]["chosenLabel"], "chosenKind": res["log"]["chosenKind"],
                    "activeConditions": conds, "roll": res.get("roll"),
                    "hpBefore": hp_before, "hpAfter": hp_after,
                    "topProbabilities": (res["log"].get("probabilities") or [])[:3],
                    "latencyMs": lat_ms,
                })
        finally:
            if sandbox and snapshot_data is not None:
                with self.store._lock:
                    self.store._data = snapshot_data
                    self.store._recompute_counters_locked()
                    self.store._save_locked()

        return {
            "scenarioTitle": scenario["title"] if scenario else "Ad-Hoc Lore Playtest",
            "sandbox": sandbox,
            "passedCount": sum(1 for r in results if r["passed"]),
            "totalCount": len(results),
            "totalLatencyMs": int((time.perf_counter() - t_all) * 1000),
            "results": results,
        }
