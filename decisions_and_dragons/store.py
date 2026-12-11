"""Thread-safe atomic JSON persistence store for Decisions & Dragons."""

from __future__ import annotations

import copy
import json
import os
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _clamp(val: int | float, lo: int | float, hi: int | float) -> Any:
    return max(lo, min(hi, val))


def _norm_stat(stat: str | None) -> str:
    s = (stat or "STR").strip().upper()
    return s if s in ("STR", "DEX", "CON", "INT", "WIS", "CHA") else "STR"


def _norm_tool_kind(kind: str | None) -> str:
    k = (kind or "melee_attack").strip().lower()
    return k if k in ("melee_attack", "ranged_attack", "spell_attack", "ability_check", "saving_throw", "utility") else "melee_attack"


def _norm_inv_kind(kind: str | None) -> str:
    k = (kind or "consumable").strip().lower()
    return k if k in ("healing", "consumable", "ammo", "gear") else "consumable"


def _norm_mech_kind(kind: str | None) -> str:
    k = (kind or "").strip().lower()
    return k if k in ("attack", "flee", "heal", "stat_check", "defend") else ""


def _norm_scene_status(status: str | None, fallback: str = "active") -> str:
    s = (status or fallback).strip().lower()
    return s if s in ("active", "planned", "completed") else fallback


def _norm_timeline_kind(kind: str | None) -> str:
    k = (kind or "narration").strip().lower()
    return k if k in ("narration", "npc_action", "npc_enter", "npc_leave", "combat", "world_event", "dm_note") else "narration"


def _norm_graph_kind(kind: str | None) -> str:
    k = (kind or "event").strip().lower()
    return k if k in ("event", "location", "twist", "combat", "branch", "milestone") else "event"


def _norm_graph_status(status: str | None, fallback: str = "planned") -> str:
    s = (status or fallback).strip().lower()
    return s if s in ("planned", "active", "completed", "skipped") else fallback


def _norm_travel(method: str | None) -> str:
    m = (method or "ship").strip().lower()
    return m if m in ("ship", "shuttle", "walk", "teleport", "captured", "simulation", "other") else "ship"


def _norm_conds(conds: list[str] | None) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for c in conds or []:
        s = str(c).strip().lower()
        if s and s not in seen:
            seen.add(s)
            out.append(s)
    out.sort()
    return out


class JsonLoreStore:
    """Stores all campaign state, characters, trees, lore, event graph, and logs in a single JSON file."""

    def __init__(self, json_path: str | Path, *, seed_if_empty: bool = True) -> None:
        self.path = Path(json_path).expanduser().resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._data: dict[str, Any] = self._empty_state()
        self._counters: dict[str, int] = {}

        if self.path.exists() and self.path.stat().st_size > 0:
            self._load()
        elif seed_if_empty:
            self._seed_default()
            self._save_locked()
        else:
            self._save_locked()

    @staticmethod
    def _empty_state() -> dict[str, Any]:
        return {
            "schemaVersion": 1,
            "updatedUtc": utc_now_iso(),
            "settings": {
                "defaultLmModel": "",
                "lmThresholdBp": 5000,
                "autoTrackLore": True,
                "lmVerifyChoice": False,
            },
            "characters": [],
            "statBlocks": {},
            "conditions": {},
            "nodes": [],
            "treeStates": {},
            "decisions": [],
            "oneTimeOptions": [],
            "tools": [],
            "inventory": [],
            "loreEntries": [],
            "partyMembers": [],
            "campaignGraphNodes": [],
            "partyMovements": [],
            "scenes": [],
            "timelineEvents": [],
            "playtestScenarios": [],
            "history": [],
        }

    def _recompute_counters_locked(self) -> None:
        collections = [
            "characters", "nodes", "decisions", "oneTimeOptions", "tools", "inventory",
            "loreEntries", "partyMembers", "campaignGraphNodes", "partyMovements",
            "scenes", "timelineEvents", "playtestScenarios", "history",
        ]
        self._counters = {}
        for key in collections:
            items = self._data.get(key) or []
            self._counters[key] = max((int(x.get("id", 0)) for x in items), default=0)

    def _next_id_locked(self, key: str) -> int:
        val = self._counters.get(key, 0) + 1
        self._counters[key] = val
        return val

    def _load(self) -> None:
        with self._lock:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            # Support loading an exported lore snapshot directly as a store file
            if "schemaVersion" not in raw and "characters" in raw and isinstance(raw["characters"], list) and raw["characters"] and isinstance(raw["characters"][0], dict) and "character" in raw["characters"][0]:
                self._data = self._empty_state()
                self._recompute_counters_locked()
                self._import_export_bundle_locked(raw)
                self._save_locked()
                return
            merged = self._empty_state()
            for k, v in raw.items():
                if k in merged:
                    merged[k] = v
            self._data = merged
            self._recompute_counters_locked()

    def _save_locked(self) -> None:
        self._data["updatedUtc"] = utc_now_iso()
        tmp_path = self.path.with_suffix(self.path.suffix + ".tmp")
        text = json.dumps(self._data, indent=2, ensure_ascii=False)
        with open(tmp_path, "w", encoding="utf-8") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, self.path)

    # =========================================================================
    # Settings
    # =========================================================================

    def get_settings(self) -> dict[str, Any]:
        with self._lock:
            return copy.deepcopy(self._data["settings"])

    def update_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            s = self._data["settings"]
            if "defaultLmModel" in patch and patch["defaultLmModel"] is not None:
                s["defaultLmModel"] = str(patch["defaultLmModel"]).strip()
            if "lmThresholdBp" in patch and patch["lmThresholdBp"] is not None:
                s["lmThresholdBp"] = int(_clamp(int(patch["lmThresholdBp"]), 0, 10000))
            if "autoTrackLore" in patch and patch["autoTrackLore"] is not None:
                s["autoTrackLore"] = bool(patch["autoTrackLore"])
            if "lmVerifyChoice" in patch and patch["lmVerifyChoice"] is not None:
                s["lmVerifyChoice"] = bool(patch["lmVerifyChoice"])
            elif "verifyChoiceWithLm" in patch and patch["verifyChoiceWithLm"] is not None:
                s["lmVerifyChoice"] = bool(patch["verifyChoiceWithLm"])
            self._save_locked()
            return copy.deepcopy(s)

    # =========================================================================
    # Characters
    # =========================================================================

    def list_characters(self) -> list[dict[str, Any]]:
        with self._lock:
            return copy.deepcopy(sorted(self._data["characters"], key=lambda c: c["id"]))

    def get_character(self, char_id: int) -> dict[str, Any] | None:
        with self._lock:
            for c in self._data["characters"]:
                if c["id"] == char_id:
                    return copy.deepcopy(c)
            return None

    def create_character(self, inp: dict[str, Any], *, seed_trees: bool = True) -> dict[str, Any]:
        with self._lock:
            cid = self._next_id_locked("characters")
            now = utc_now_iso()
            ch = {
                "id": cid,
                "name": str(inp.get("name") or "").strip(),
                "role": str(inp.get("role") or "").strip(),
                "summary": str(inp.get("summary") or "").strip(),
                "personality": str(inp.get("personality") or "").strip(),
                "voiceNotes": str(inp.get("voiceNotes") or inp.get("voiceStyle") or "").strip(),
                "currentLocation": str(inp.get("currentLocation") or inp.get("location") or "").strip(),
                "mood": str(inp.get("mood") or "Neutral").strip(),
                "lmModel": str(inp.get("lmModel") or "").strip(),
                "createdUtc": now,
                "updatedUtc": now,
            }
            self._data["characters"].append(ch)
            self._ensure_stat_block_locked(cid)
            if seed_trees:
                self._ensure_default_trees_locked(cid)
            self._save_locked()
            return copy.deepcopy(ch)

    def update_character(self, char_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            for idx, ch in enumerate(self._data["characters"]):
                if ch["id"] == char_id:
                    upd = dict(ch)
                    if inp.get("name"):
                        upd["name"] = str(inp["name"]).strip()
                    for field in ("role", "summary", "personality", "voiceNotes", "currentLocation", "mood", "lmModel"):
                        if field in inp and inp[field] is not None:
                            upd[field] = str(inp[field]).strip()
                    upd["updatedUtc"] = utc_now_iso()
                    self._data["characters"][idx] = upd
                    self._save_locked()
                    return copy.deepcopy(upd)
            return None

    def delete_character(self, char_id: int) -> bool:
        with self._lock:
            before = len(self._data["characters"])
            self._data["characters"] = [c for c in self._data["characters"] if c["id"] != char_id]
            if len(self._data["characters"]) == before:
                return False
            self._data["statBlocks"].pop(str(char_id), None)
            self._data["conditions"].pop(str(char_id), None)
            self._data["treeStates"].pop(str(char_id), None)
            for key in ("nodes", "decisions", "oneTimeOptions", "tools", "inventory", "history"):
                self._data[key] = [x for x in self._data[key] if x.get("characterId") != char_id]
            for sc in self._data["scenes"]:
                sc["activeNpcIds"] = [x for x in sc.get("activeNpcIds", []) if x != char_id]
            for gn in self._data["campaignGraphNodes"]:
                gn["linkedCharacterIds"] = [x for x in gn.get("linkedCharacterIds", []) if x != char_id]
            self._save_locked()
            return True

    # =========================================================================
    # Stat Blocks & Conditions
    # =========================================================================

    def _ensure_stat_block_locked(self, char_id: int) -> dict[str, Any]:
        key = str(char_id)
        sb = self._data["statBlocks"].get(key)
        if sb is None:
            sb = {
                "characterId": char_id,
                "armorClass": 12,
                "maxHp": 24,
                "currentHp": 24,
                "speedFt": 30,
                "str": 10,
                "dex": 12,
                "con": 12,
                "int": 10,
                "wis": 11,
                "cha": 12,
                "proficiencyBonus": 2,
                "savingThrows": "",
                "skills": "Perception",
                "notes": "",
                "updatedUtc": utc_now_iso(),
            }
            self._data["statBlocks"][key] = sb
        out = copy.deepcopy(sb)
        out["conditions"] = list(self._data["conditions"].get(key) or [])
        return out

    def get_or_create_stat_block(self, char_id: int) -> dict[str, Any]:
        with self._lock:
            return self._ensure_stat_block_locked(char_id)

    def upsert_stat_block(self, char_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            if not any(c["id"] == char_id for c in self._data["characters"]):
                return None
            cur = self._ensure_stat_block_locked(char_id)
            max_hp = int(_clamp(int(inp.get("maxHp", cur["maxHp"])), 1, 9999))
            cur_hp = int(_clamp(int(inp.get("currentHp", cur["currentHp"])), 0, max_hp))
            sb = {
                "characterId": char_id,
                "armorClass": int(_clamp(int(inp.get("armorClass", cur["armorClass"])), 1, 40)),
                "maxHp": max_hp,
                "currentHp": cur_hp,
                "speedFt": int(_clamp(int(inp.get("speedFt", cur["speedFt"])), 0, 200)),
                "str": int(_clamp(int(inp.get("str", cur["str"])), 1, 30)),
                "dex": int(_clamp(int(inp.get("dex", cur["dex"])), 1, 30)),
                "con": int(_clamp(int(inp.get("con", cur["con"])), 1, 30)),
                "int": int(_clamp(int(inp.get("int", cur["int"])), 1, 30)),
                "wis": int(_clamp(int(inp.get("wis", cur["wis"])), 1, 30)),
                "cha": int(_clamp(int(inp.get("cha", cur["cha"])), 1, 30)),
                "proficiencyBonus": int(_clamp(int(inp.get("proficiencyBonus", cur["proficiencyBonus"])), 0, 12)),
                "savingThrows": str(inp.get("savingThrows", cur["savingThrows"]) or "").strip(),
                "skills": str(inp.get("skills", cur["skills"]) or "").strip(),
                "notes": str(inp.get("notes", cur["notes"]) or "").strip(),
                "updatedUtc": utc_now_iso(),
            }
            self._data["statBlocks"][str(char_id)] = sb
            if "conditions" in inp and inp["conditions"] is not None:
                self._data["conditions"][str(char_id)] = _norm_conds(inp["conditions"])
            self._save_locked()
            return self._ensure_stat_block_locked(char_id)

    def adjust_character_hp(self, char_id: int, delta: int | None = None, current_hp: int | None = None) -> dict[str, Any] | None:
        with self._lock:
            if not any(c["id"] == char_id for c in self._data["characters"]):
                return None
            cur = self._ensure_stat_block_locked(char_id)
            if current_hp is not None:
                nxt = int(_clamp(int(current_hp), 0, cur["maxHp"]))
            else:
                nxt = int(_clamp(cur["currentHp"] + int(delta or 0), 0, cur["maxHp"]))
            self._data["statBlocks"][str(char_id)]["currentHp"] = nxt
            self._data["statBlocks"][str(char_id)]["updatedUtc"] = utc_now_iso()
            self._save_locked()
            return self._ensure_stat_block_locked(char_id)

    def update_conditions(self, char_id: int, conditions: list[str]) -> dict[str, Any] | None:
        with self._lock:
            if not any(c["id"] == char_id for c in self._data["characters"]):
                return None
            self._data["conditions"][str(char_id)] = _norm_conds(conditions)
            self._save_locked()
            return self._ensure_stat_block_locked(char_id)

    # =========================================================================
    # Decision Tree Nodes & Tree State
    # =========================================================================

    def list_nodes(self, char_id: int) -> list[dict[str, Any]]:
        with self._lock:
            items = [n for n in self._data["nodes"] if n["characterId"] == char_id]
            items.sort(key=lambda n: (0 if n.get("isRoot") else 1, n.get("sortOrder", 0), n["id"]))
            return copy.deepcopy(items)

    def create_node(self, char_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            if not any(c["id"] == char_id for c in self._data["characters"]):
                return None
            nid = self._next_id_locked("nodes")
            is_root = bool(inp.get("isRoot", False))
            if is_root:
                for n in self._data["nodes"]:
                    if n["characterId"] == char_id:
                        n["isRoot"] = False
            node = {
                "id": nid,
                "characterId": char_id,
                "parentNodeId": 0 if is_root else int(inp.get("parentNodeId") or 0),
                "name": str(inp.get("name") or "New State").strip(),
                "description": str(inp.get("description") or "").strip(),
                "moodOverride": str(inp.get("moodOverride") or "").strip(),
                "isRoot": is_root,
                "sortOrder": int(inp.get("sortOrder") or 0),
                "createdUtc": utc_now_iso(),
            }
            self._data["nodes"].append(node)
            if is_root and str(char_id) not in self._data["treeStates"]:
                self._data["treeStates"][str(char_id)] = {
                    "characterId": char_id,
                    "currentNodeId": nid,
                    "visitedNodeIds": [nid],
                    "updatedUtc": utc_now_iso(),
                }
            self._save_locked()
            return copy.deepcopy(node)

    def update_node(self, node_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            for idx, n in enumerate(self._data["nodes"]):
                if n["id"] == node_id:
                    upd = dict(n)
                    if inp.get("name"):
                        upd["name"] = str(inp["name"]).strip()
                    if "description" in inp and inp["description"] is not None:
                        upd["description"] = str(inp["description"]).strip()
                    if "moodOverride" in inp and inp["moodOverride"] is not None:
                        upd["moodOverride"] = str(inp["moodOverride"]).strip()
                    if "parentNodeId" in inp and inp["parentNodeId"] is not None and not upd["isRoot"]:
                        upd["parentNodeId"] = int(inp["parentNodeId"])
                    if "sortOrder" in inp and inp["sortOrder"] is not None:
                        upd["sortOrder"] = int(inp["sortOrder"])
                    self._data["nodes"][idx] = upd
                    self._save_locked()
                    return copy.deepcopy(upd)
            return None

    def delete_node(self, node_id: int) -> bool:
        with self._lock:
            target = next((n for n in self._data["nodes"] if n["id"] == node_id), None)
            if target is None or target.get("isRoot"):
                return False
            cid = target["characterId"]
            root = next((n for n in self._data["nodes"] if n["characterId"] == cid and n.get("isRoot")), None)
            fallback_id = root["id"] if root else 0
            self._data["nodes"] = [n for n in self._data["nodes"] if n["id"] != node_id]
            for n in self._data["nodes"]:
                if n["characterId"] == cid and n.get("parentNodeId") == node_id:
                    n["parentNodeId"] = fallback_id
            for d in self._data["decisions"]:
                if d["characterId"] == cid:
                    if d.get("nodeId") == node_id:
                        d["nodeId"] = fallback_id
                    if d.get("targetNodeId") == node_id:
                        d["targetNodeId"] = 0
            ts = self._data["treeStates"].get(str(cid))
            if ts and ts.get("currentNodeId") == node_id:
                ts["currentNodeId"] = fallback_id
            self._save_locked()
            return True

    def get_tree_state(self, char_id: int) -> dict[str, Any]:
        with self._lock:
            nodes = [n for n in self._data["nodes"] if n["characterId"] == char_id]
            node_map = {n["id"]: n for n in nodes}
            root = next((n for n in nodes if n.get("isRoot")), nodes[0] if nodes else None)
            ts = self._data["treeStates"].get(str(char_id))
            if ts is None or ts.get("currentNodeId") not in node_map:
                cur_id = root["id"] if root else 0
                ts = {
                    "characterId": char_id,
                    "currentNodeId": cur_id,
                    "visitedNodeIds": [cur_id] if cur_id else [],
                    "updatedUtc": utc_now_iso(),
                }
                self._data["treeStates"][str(char_id)] = ts
            cur = node_map.get(ts["currentNodeId"])
            out = copy.deepcopy(ts)
            out["currentNodeName"] = cur["name"] if cur else "Default State"
            return out

    def set_tree_state(self, char_id: int, node_id: int, reset_path: bool = False) -> dict[str, Any]:
        with self._lock:
            nodes = [n for n in self._data["nodes"] if n["characterId"] == char_id]
            node_map = {n["id"]: n for n in nodes}
            root = next((n for n in nodes if n.get("isRoot")), nodes[0] if nodes else None)
            target_id = node_id if node_id in node_map else (root["id"] if root else 0)
            prev = self._data["treeStates"].get(str(char_id))
            visited = [target_id] if (reset_path or not prev) else list(prev.get("visitedNodeIds") or [])
            if target_id and (not visited or visited[-1] != target_id):
                visited.append(target_id)
                if len(visited) > 40:
                    visited = visited[-40:]
            ts = {
                "characterId": char_id,
                "currentNodeId": target_id,
                "visitedNodeIds": [v for v in visited if v],
                "updatedUtc": utc_now_iso(),
            }
            self._data["treeStates"][str(char_id)] = ts
            self._save_locked()
            out = copy.deepcopy(ts)
            out["currentNodeName"] = node_map[target_id]["name"] if target_id in node_map else "Default State"
            return out

    # =========================================================================
    # Standing Decisions & One-Time Options
    # =========================================================================

    def list_decisions(self, char_id: int) -> list[dict[str, Any]]:
        with self._lock:
            items = [d for d in self._data["decisions"] if d["characterId"] == char_id]
            items.sort(key=lambda d: (d.get("sortOrder", 0), d["id"]))
            return copy.deepcopy(items)

    def create_decision(self, char_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            if not any(c["id"] == char_id for c in self._data["characters"]):
                return None
            did = self._next_id_locked("decisions")
            weight = float(_clamp(float(inp.get("weight") if inp.get("weight") is not None else 1.0), 0.1, 10.0))
            max_hp_pct = int(inp.get("maxHpPercent") if inp.get("maxHpPercent") is not None else 100)
            max_hp_pct = 100 if max_hp_pct <= 0 else int(_clamp(max_hp_pct, 1, 100))
            dec = {
                "id": did,
                "characterId": char_id,
                "label": str(inp.get("label") or "").strip(),
                "description": str(inp.get("description") or "").strip(),
                "category": str(inp.get("category") or "Action").strip(),
                "needsLm": bool(inp.get("needsLm", False)),
                "enabled": bool(inp.get("enabled", True)),
                "sortOrder": int(inp.get("sortOrder") or 0),
                "createdUtc": utc_now_iso(),
                "triggerWhen": str(inp.get("triggerWhen") or "").strip(),
                "nodeId": int(inp.get("nodeId") or 0),
                "targetNodeId": int(inp.get("targetNodeId") or 0),
                "setStateNote": str(inp.get("setStateNote") or "").strip(),
                "toolId": int(inp.get("toolId") or 0),
                "requiredItemId": int(inp.get("requiredItemId") or 0),
                "requiredItemMinQty": max(1, int(inp.get("requiredItemMinQty") or 1)),
                "consumeItemQty": max(0, int(inp.get("consumeItemQty") or 0)),
                "mechanicKind": _norm_mech_kind(inp.get("mechanicKind")),
                "maxHpPercent": max_hp_pct,
                "weight": round(weight, 2),
            }
            self._data["decisions"].append(dec)
            self._save_locked()
            return copy.deepcopy(dec)

    def update_decision(self, dec_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            for idx, d in enumerate(self._data["decisions"]):
                if d["id"] == dec_id:
                    upd = dict(d)
                    for str_field in ("label", "description", "category", "triggerWhen", "setStateNote"):
                        if str_field in inp and inp[str_field] is not None:
                            upd[str_field] = str(inp[str_field]).strip()
                    for bool_field in ("needsLm", "enabled"):
                        if bool_field in inp and inp[bool_field] is not None:
                            upd[bool_field] = bool(inp[bool_field])
                    for int_field in ("sortOrder", "nodeId", "targetNodeId", "toolId", "requiredItemId"):
                        if int_field in inp and inp[int_field] is not None:
                            upd[int_field] = int(inp[int_field])
                    if "requiredItemMinQty" in inp and inp["requiredItemMinQty"] is not None:
                        upd["requiredItemMinQty"] = max(1, int(inp["requiredItemMinQty"]))
                    if "consumeItemQty" in inp and inp["consumeItemQty"] is not None:
                        upd["consumeItemQty"] = max(0, int(inp["consumeItemQty"]))
                    if "mechanicKind" in inp and inp["mechanicKind"] is not None:
                        upd["mechanicKind"] = _norm_mech_kind(inp["mechanicKind"])
                    if "maxHpPercent" in inp and inp["maxHpPercent"] is not None:
                        v = int(inp["maxHpPercent"])
                        upd["maxHpPercent"] = 100 if v <= 0 else int(_clamp(v, 1, 100))
                    if "weight" in inp and inp["weight"] is not None:
                        upd["weight"] = round(float(_clamp(float(inp["weight"]), 0.1, 10.0)), 2)
                    self._data["decisions"][idx] = upd
                    self._save_locked()
                    return copy.deepcopy(upd)
            return None

    def delete_decision(self, dec_id: int) -> bool:
        with self._lock:
            before = len(self._data["decisions"])
            self._data["decisions"] = [d for d in self._data["decisions"] if d["id"] != dec_id]
            if len(self._data["decisions"]) == before:
                return False
            self._save_locked()
            return True

    def list_one_time_options(self, char_id: int, consumed: bool | None = None) -> list[dict[str, Any]]:
        with self._lock:
            items = [
                o for o in self._data["oneTimeOptions"]
                if o["characterId"] == char_id and (consumed is None or o["consumed"] == consumed)
            ]
            items.sort(key=lambda o: o["id"], reverse=True)
            return copy.deepcopy(items)

    def create_one_time_option(self, char_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            if not any(c["id"] == char_id for c in self._data["characters"]):
                return None
            oid = self._next_id_locked("oneTimeOptions")
            opt = {
                "id": oid,
                "characterId": char_id,
                "label": str(inp.get("label") or "").strip(),
                "description": str(inp.get("description") or "").strip(),
                "consumed": False,
                "consumedAtUtc": None,
                "createdUtc": utc_now_iso(),
            }
            self._data["oneTimeOptions"].append(opt)
            self._save_locked()
            return copy.deepcopy(opt)

    def update_one_time_option(self, opt_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            for idx, o in enumerate(self._data["oneTimeOptions"]):
                if o["id"] == opt_id:
                    upd = dict(o)
                    if inp.get("label"):
                        upd["label"] = str(inp["label"]).strip()
                    if "description" in inp and inp["description"] is not None:
                        upd["description"] = str(inp["description"]).strip()
                    if "consumed" in inp and inp["consumed"] is not None:
                        upd["consumed"] = bool(inp["consumed"])
                        upd["consumedAtUtc"] = utc_now_iso() if upd["consumed"] else None
                    self._data["oneTimeOptions"][idx] = upd
                    self._save_locked()
                    return copy.deepcopy(upd)
            return None

    def consume_one_time_option(self, opt_id: int) -> None:
        with self._lock:
            for o in self._data["oneTimeOptions"]:
                if o["id"] == opt_id:
                    o["consumed"] = True
                    o["consumedAtUtc"] = utc_now_iso()
                    self._save_locked()
                    return

    def delete_one_time_option(self, opt_id: int) -> bool:
        with self._lock:
            before = len(self._data["oneTimeOptions"])
            self._data["oneTimeOptions"] = [o for o in self._data["oneTimeOptions"] if o["id"] != opt_id]
            if len(self._data["oneTimeOptions"]) == before:
                return False
            self._save_locked()
            return True

    # =========================================================================
    # Tools & Inventory
    # =========================================================================

    def list_tools(self, char_id: int) -> list[dict[str, Any]]:
        with self._lock:
            items = [t for t in self._data["tools"] if t["characterId"] == char_id]
            items.sort(key=lambda t: t["id"])
            return copy.deepcopy(items)

    def get_tool(self, tool_id: int) -> dict[str, Any] | None:
        with self._lock:
            for t in self._data["tools"]:
                if t["id"] == tool_id:
                    return copy.deepcopy(t)
            return None

    def create_tool(self, char_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            if not any(c["id"] == char_id for c in self._data["characters"]):
                return None
            tid = self._next_id_locked("tools")
            tool = {
                "id": tid,
                "characterId": char_id,
                "name": str(inp.get("name") or "").strip(),
                "kind": _norm_tool_kind(inp.get("kind")),
                "stat": _norm_stat(inp.get("stat")),
                "proficient": bool(inp.get("proficient", True)),
                "attackBonus": int(inp.get("attackBonus") or 0),
                "damageDice": str(inp.get("damageDice") or "").strip(),
                "damageType": str(inp.get("damageType") or "").strip(),
                "addStatToDamage": bool(inp.get("addStatToDamage", True)),
                "damageBonus": int(inp.get("damageBonus") or 0),
                "rangeText": str(inp.get("rangeText") or "5 ft").strip(),
                "movementHint": str(inp.get("movementHint") or "").strip(),
                "description": str(inp.get("description") or "").strip(),
                "enabled": bool(inp.get("enabled", True)),
                "createdUtc": utc_now_iso(),
            }
            self._data["tools"].append(tool)
            self._save_locked()
            return copy.deepcopy(tool)

    def update_tool(self, tool_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            for idx, t in enumerate(self._data["tools"]):
                if t["id"] == tool_id:
                    upd = dict(t)
                    for sf in ("name", "damageDice", "damageType", "rangeText", "movementHint", "description"):
                        if sf in inp and inp[sf] is not None:
                            upd[sf] = str(inp[sf]).strip()
                    if "kind" in inp and inp["kind"] is not None:
                        upd["kind"] = _norm_tool_kind(inp["kind"])
                    if "stat" in inp and inp["stat"] is not None:
                        upd["stat"] = _norm_stat(inp["stat"])
                    for bf in ("proficient", "addStatToDamage", "enabled"):
                        if bf in inp and inp[bf] is not None:
                            upd[bf] = bool(inp[bf])
                    for inf in ("attackBonus", "damageBonus"):
                        if inf in inp and inp[inf] is not None:
                            upd[inf] = int(inp[inf])
                    self._data["tools"][idx] = upd
                    self._save_locked()
                    return copy.deepcopy(upd)
            return None

    def delete_tool(self, tool_id: int) -> bool:
        with self._lock:
            before = len(self._data["tools"])
            self._data["tools"] = [t for t in self._data["tools"] if t["id"] != tool_id]
            if len(self._data["tools"]) == before:
                return False
            for d in self._data["decisions"]:
                if d.get("toolId") == tool_id:
                    d["toolId"] = 0
            self._save_locked()
            return True

    def list_inventory(self, char_id: int) -> list[dict[str, Any]]:
        with self._lock:
            items = [i for i in self._data["inventory"] if i["characterId"] == char_id]
            items.sort(key=lambda i: i["id"])
            return copy.deepcopy(items)

    def create_inventory_item(self, char_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            if not any(c["id"] == char_id for c in self._data["characters"]):
                return None
            iid = self._next_id_locked("inventory")
            qty = max(0, int(inp.get("quantity") if inp.get("quantity") is not None else 1))
            max_qty = max(qty, int(inp.get("maxQuantity") if inp.get("maxQuantity") is not None else max(1, qty)))
            now = utc_now_iso()
            item = {
                "id": iid,
                "characterId": char_id,
                "name": str(inp.get("name") or "").strip(),
                "quantity": qty,
                "maxQuantity": max_qty,
                "kind": _norm_inv_kind(inp.get("kind")),
                "effectDice": str(inp.get("effectDice") or inp.get("healDice") or "").strip(),
                "notes": str(inp.get("notes") or inp.get("description") or "").strip(),
                "createdUtc": now,
                "updatedUtc": now,
            }
            self._data["inventory"].append(item)
            self._save_locked()
            return copy.deepcopy(item)

    def update_inventory_item(self, item_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            for idx, it in enumerate(self._data["inventory"]):
                if it["id"] == item_id:
                    upd = dict(it)
                    if inp.get("name"):
                        upd["name"] = str(inp["name"]).strip()
                    if "quantity" in inp and inp["quantity"] is not None:
                        upd["quantity"] = max(0, int(inp["quantity"]))
                    if "maxQuantity" in inp and inp["maxQuantity"] is not None:
                        upd["maxQuantity"] = max(upd["quantity"], int(inp["maxQuantity"]))
                    if "kind" in inp and inp["kind"] is not None:
                        upd["kind"] = _norm_inv_kind(inp["kind"])
                    if "effectDice" in inp and inp["effectDice"] is not None:
                        upd["effectDice"] = str(inp["effectDice"]).strip()
                    if "notes" in inp and inp["notes"] is not None:
                        upd["notes"] = str(inp["notes"]).strip()
                    upd["updatedUtc"] = utc_now_iso()
                    self._data["inventory"][idx] = upd
                    self._save_locked()
                    return copy.deepcopy(upd)
            return None

    def adjust_inventory_quantity(self, item_id: int, delta: int) -> dict[str, Any] | None:
        with self._lock:
            for it in self._data["inventory"]:
                if it["id"] == item_id:
                    it["quantity"] = max(0, it["quantity"] + int(delta))
                    it["maxQuantity"] = max(it["maxQuantity"], it["quantity"])
                    it["updatedUtc"] = utc_now_iso()
                    self._save_locked()
                    return copy.deepcopy(it)
            return None

    def set_inventory_quantity(self, item_id: int, quantity: int) -> dict[str, Any] | None:
        with self._lock:
            for it in self._data["inventory"]:
                if it["id"] == item_id:
                    it["quantity"] = max(0, int(quantity))
                    it["updatedUtc"] = utc_now_iso()
                    self._save_locked()
                    return copy.deepcopy(it)
            return None

    def restock_inventory(self, char_id: int) -> list[dict[str, Any]]:
        with self._lock:
            now = utc_now_iso()
            for it in self._data["inventory"]:
                if it["characterId"] == char_id:
                    it["quantity"] = max(it["maxQuantity"], it["quantity"])
                    it["updatedUtc"] = now
            self._save_locked()
            return self.list_inventory(char_id)

    def delete_inventory_item(self, item_id: int) -> bool:
        with self._lock:
            before = len(self._data["inventory"])
            self._data["inventory"] = [i for i in self._data["inventory"] if i["id"] != item_id]
            if len(self._data["inventory"]) == before:
                return False
            for d in self._data["decisions"]:
                if d.get("requiredItemId") == item_id:
                    d["requiredItemId"] = 0
            self._save_locked()
            return True

    # =========================================================================
    # Lore Tracker
    # =========================================================================

    def list_lore(
        self,
        *,
        character_id: int | None = None,
        scope: str | None = None,
        category: str | None = None,
        q: str | None = None,
        pinned: bool | None = None,
    ) -> list[dict[str, Any]]:
        with self._lock:
            items = list(self._data["loreEntries"])
            sc = (scope or "").strip().lower()
            if sc == "world":
                items = [l for l in items if l.get("characterId", 0) == 0]
            elif sc == "character" and character_id:
                items = [l for l in items if l.get("characterId") == character_id]
            elif character_id is not None and sc != "all":
                items = [l for l in items if l.get("characterId", 0) in (0, character_id)]
            if category:
                cat_l = category.strip().lower()
                items = [l for l in items if (l.get("category") or "").lower() == cat_l]
            if pinned is not None:
                items = [l for l in items if bool(l.get("pinned")) == pinned]
            if q and q.strip():
                needle = q.strip().lower()
                items = [
                    l for l in items
                    if needle in (l.get("title") or "").lower()
                    or needle in (l.get("content") or "").lower()
                    or needle in (l.get("tags") or "").lower()
                ]
            items.sort(key=lambda l: (0 if l.get("pinned") else 1, -l["id"]))
            return copy.deepcopy(items)

    def create_lore(self, inp: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            lid = self._next_id_locked("loreEntries")
            now = utc_now_iso()
            entry = {
                "id": lid,
                "characterId": int(inp.get("characterId") or 0),
                "title": str(inp.get("title") or "").strip(),
                "category": str(inp.get("category") or "World").strip(),
                "content": str(inp.get("content") or "").strip(),
                "tags": str(inp.get("tags") or "").strip(),
                "pinned": bool(inp.get("pinned", False)),
                "source": str(inp.get("source") or "dm").strip(),
                "createdUtc": now,
                "updatedUtc": now,
            }
            self._data["loreEntries"].append(entry)
            self._save_locked()
            return copy.deepcopy(entry)

    def update_lore(self, lore_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            for idx, l in enumerate(self._data["loreEntries"]):
                if l["id"] == lore_id:
                    upd = dict(l)
                    if "characterId" in inp and inp["characterId"] is not None:
                        upd["characterId"] = int(inp["characterId"])
                    for sf in ("title", "category", "content", "tags", "source"):
                        if sf in inp and inp[sf] is not None:
                            upd[sf] = str(inp[sf]).strip()
                    if "pinned" in inp and inp["pinned"] is not None:
                        upd["pinned"] = bool(inp["pinned"])
                    upd["updatedUtc"] = utc_now_iso()
                    self._data["loreEntries"][idx] = upd
                    self._save_locked()
                    return copy.deepcopy(upd)
            return None

    def delete_lore(self, lore_id: int) -> bool:
        with self._lock:
            before = len(self._data["loreEntries"])
            self._data["loreEntries"] = [l for l in self._data["loreEntries"] if l["id"] != lore_id]
            if len(self._data["loreEntries"]) == before:
                return False
            for gn in self._data["campaignGraphNodes"]:
                gn["linkedLoreIds"] = [x for x in gn.get("linkedLoreIds", []) if x != lore_id]
            self._save_locked()
            return True

    # =========================================================================
    # Decision History
    # =========================================================================

    def add_decision_log(self, entry: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            hid = self._next_id_locked("history")
            rec = copy.deepcopy(entry)
            rec["id"] = hid
            rec.setdefault("createdUtc", utc_now_iso())
            rec.setdefault("editedByDm", False)
            rec.setdefault("dmNote", "")
            rec.setdefault("editedUtc", None)
            self._data["history"].append(rec)
            self._save_locked()
            return copy.deepcopy(rec)

    def list_history(self, char_id: int | None = None, limit: int = 40) -> list[dict[str, Any]]:
        with self._lock:
            items = self._data["history"]
            if char_id is not None:
                items = [h for h in items if h.get("characterId") == char_id]
            items = sorted(items, key=lambda h: h["id"], reverse=True)[:max(1, limit)]
            return copy.deepcopy(items)

    def update_decision_log(self, log_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            for idx, h in enumerate(self._data["history"]):
                if h["id"] == log_id:
                    upd = dict(h)
                    for sf in ("situation", "chosenOptionId", "chosenLabel", "chosenKind", "dialogue", "loreDecision", "dmNote"):
                        if sf in inp and inp[sf] is not None:
                            upd[sf] = str(inp[sf]).strip()
                    upd["editedByDm"] = True
                    upd["editedUtc"] = utc_now_iso()
                    self._data["history"][idx] = upd
                    self._save_locked()
                    return copy.deepcopy(upd)
            return None

    def delete_decision_log(self, log_id: int) -> bool:
        with self._lock:
            before = len(self._data["history"])
            self._data["history"] = [h for h in self._data["history"] if h["id"] != log_id]
            if len(self._data["history"]) == before:
                return False
            self._save_locked()
            return True

    # =========================================================================
    # Campaign Timeline Scenes & Events
    # =========================================================================

    def list_scenes(self) -> list[dict[str, Any]]:
        with self._lock:
            items = sorted(self._data["scenes"], key=lambda s: (0 if s.get("status") == "active" else 1, s.get("sortOrder", 0), s["id"]))
            return copy.deepcopy(items)

    def get_scene(self, scene_id: int) -> dict[str, Any] | None:
        with self._lock:
            for s in self._data["scenes"]:
                if s["id"] == scene_id:
                    return copy.deepcopy(s)
            return None

    def get_active_scene(self) -> dict[str, Any] | None:
        with self._lock:
            for s in self._data["scenes"]:
                if s.get("status") == "active":
                    return copy.deepcopy(s)
            return copy.deepcopy(self._data["scenes"][0]) if self._data["scenes"] else None

    def create_scene(self, inp: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            sid = self._next_id_locked("scenes")
            status = _norm_scene_status(inp.get("status"), "active")
            if status == "active":
                for s in self._data["scenes"]:
                    if s.get("status") == "active":
                        s["status"] = "completed"
            now = utc_now_iso()
            valid_cids = {c["id"] for c in self._data["characters"]}
            npcs = [int(x) for x in (inp.get("activeNpcIds") or []) if int(x) in valid_cids]
            sc = {
                "id": sid,
                "title": str(inp.get("title") or "Campaign Scene").strip(),
                "location": str(inp.get("location") or "").strip(),
                "summary": str(inp.get("summary") or "").strip(),
                "status": status,
                "sortOrder": int(inp.get("sortOrder") or (len(self._data["scenes"]) + 1)),
                "activeNpcIds": list(dict.fromkeys(npcs)),
                "createdUtc": now,
                "updatedUtc": now,
            }
            self._data["scenes"].append(sc)
            self._save_locked()
            return copy.deepcopy(sc)

    def update_scene(self, scene_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            for idx, s in enumerate(self._data["scenes"]):
                if s["id"] == scene_id:
                    upd = dict(s)
                    if inp.get("title"):
                        upd["title"] = str(inp["title"]).strip()
                    for sf in ("location", "summary"):
                        if sf in inp and inp[sf] is not None:
                            upd[sf] = str(inp[sf]).strip()
                    if "status" in inp and inp["status"] is not None:
                        st = _norm_scene_status(inp["status"], upd["status"])
                        if st == "active":
                            for other in self._data["scenes"]:
                                if other["id"] != scene_id and other.get("status") == "active":
                                    other["status"] = "completed"
                        upd["status"] = st
                    if "activeNpcIds" in inp and inp["activeNpcIds"] is not None:
                        valid = {c["id"] for c in self._data["characters"]}
                        upd["activeNpcIds"] = list(dict.fromkeys(int(x) for x in inp["activeNpcIds"] if int(x) in valid))
                    upd["updatedUtc"] = utc_now_iso()
                    self._data["scenes"][idx] = upd
                    self._save_locked()
                    return copy.deepcopy(upd)
            return None

    def set_active_scene(self, scene_id: int) -> dict[str, Any] | None:
        with self._lock:
            target = None
            for s in self._data["scenes"]:
                if s["id"] == scene_id:
                    s["status"] = "active"
                    s["updatedUtc"] = utc_now_iso()
                    target = s
                elif s.get("status") == "active":
                    s["status"] = "completed"
            if target is None:
                return None
            self._save_locked()
            return copy.deepcopy(target)

    def add_npc_to_scene(self, scene_id: int, char_id: int, inp: dict[str, Any] | None = None) -> tuple[dict[str, Any], dict[str, Any] | None] | None:
        with self._lock:
            sc = next((s for s in self._data["scenes"] if s["id"] == scene_id), None)
            ch = next((c for c in self._data["characters"] if c["id"] == char_id), None)
            if sc is None or ch is None:
                return None
            if char_id not in sc["activeNpcIds"]:
                sc["activeNpcIds"].append(char_id)
                sc["updatedUtc"] = utc_now_iso()
            note = str((inp or {}).get("note") or "").strip()
            ev = self.create_timeline_event({
                "sceneId": scene_id,
                "inGameTime": (inp or {}).get("inGameTime") or "",
                "kind": "npc_enter",
                "title": f"{ch['name']} entered the scene",
                "description": note or f"{ch['name']} entered \"{sc['title']}\".",
                "actorCharacterId": char_id,
                "presentNpcIds": list(sc["activeNpcIds"]),
            })
            return copy.deepcopy(sc), ev

    def remove_npc_from_scene(self, scene_id: int, char_id: int, inp: dict[str, Any] | None = None) -> tuple[dict[str, Any], dict[str, Any] | None] | None:
        with self._lock:
            sc = next((s for s in self._data["scenes"] if s["id"] == scene_id), None)
            ch = next((c for c in self._data["characters"] if c["id"] == char_id), None)
            if sc is None or ch is None:
                return None
            sc["activeNpcIds"] = [x for x in sc["activeNpcIds"] if x != char_id]
            sc["updatedUtc"] = utc_now_iso()
            note = str((inp or {}).get("note") or "").strip()
            ev = self.create_timeline_event({
                "sceneId": scene_id,
                "inGameTime": (inp or {}).get("inGameTime") or "",
                "kind": "npc_leave",
                "title": f"{ch['name']} left the scene",
                "description": note or f"{ch['name']} left \"{sc['title']}\".",
                "actorCharacterId": char_id,
                "presentNpcIds": list(sc["activeNpcIds"]),
            })
            return copy.deepcopy(sc), ev

    def delete_scene(self, scene_id: int) -> bool:
        with self._lock:
            before = len(self._data["scenes"])
            self._data["scenes"] = [s for s in self._data["scenes"] if s["id"] != scene_id]
            if len(self._data["scenes"]) == before:
                return False
            self._data["timelineEvents"] = [e for e in self._data["timelineEvents"] if e.get("sceneId") != scene_id]
            if self._data["scenes"] and not any(s.get("status") == "active" for s in self._data["scenes"]):
                self._data["scenes"][0]["status"] = "active"
            self._save_locked()
            return True

    def list_timeline_events(self, scene_id: int | None = None, limit: int = 100) -> list[dict[str, Any]]:
        with self._lock:
            items = self._data["timelineEvents"]
            if scene_id and scene_id > 0:
                items = [e for e in items if e.get("sceneId") == scene_id]
            items = sorted(items, key=lambda e: e["id"], reverse=True)[:max(1, limit)]
            return copy.deepcopy(items)

    def create_timeline_event(self, inp: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            eid = self._next_id_locked("timelineEvents")
            active_scene = self.get_active_scene()
            sid = int(inp.get("sceneId") or (active_scene["id"] if active_scene else 0))
            ev = {
                "id": eid,
                "sceneId": sid,
                "inGameTime": str(inp.get("inGameTime") or "").strip(),
                "kind": _norm_timeline_kind(inp.get("kind")),
                "title": str(inp.get("title") or "").strip(),
                "description": str(inp.get("description") or "").strip(),
                "actorCharacterId": int(inp.get("actorCharacterId") or 0),
                "presentNpcIds": [int(x) for x in (inp.get("presentNpcIds") or [])],
                "decisionLogId": int(inp.get("decisionLogId") or 0),
                "pinned": bool(inp.get("pinned", False)),
                "createdUtc": utc_now_iso(),
            }
            self._data["timelineEvents"].append(ev)
            self._save_locked()
            return copy.deepcopy(ev)

    def update_timeline_event(self, event_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            for idx, ev in enumerate(self._data["timelineEvents"]):
                if ev["id"] == event_id:
                    upd = dict(ev)
                    for sf in ("inGameTime", "title", "description"):
                        if sf in inp and inp[sf] is not None:
                            upd[sf] = str(inp[sf]).strip()
                    if "kind" in inp and inp["kind"] is not None:
                        upd["kind"] = _norm_timeline_kind(inp["kind"])
                    if "pinned" in inp and inp["pinned"] is not None:
                        upd["pinned"] = bool(inp["pinned"])
                    self._data["timelineEvents"][idx] = upd
                    self._save_locked()
                    return copy.deepcopy(upd)
            return None

    def delete_timeline_event(self, event_id: int) -> bool:
        with self._lock:
            before = len(self._data["timelineEvents"])
            self._data["timelineEvents"] = [e for e in self._data["timelineEvents"] if e["id"] != event_id]
            if len(self._data["timelineEvents"]) == before:
                return False
            self._save_locked()
            return True

    # =========================================================================
    # Party Roster
    # =========================================================================

    def list_party_members(self) -> list[dict[str, Any]]:
        with self._lock:
            items = sorted(self._data["partyMembers"], key=lambda p: (p.get("sortOrder", 0), p["id"]))
            return copy.deepcopy(items)

    def create_party_member(self, inp: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            pid = self._next_id_locked("partyMembers")
            max_hp = int(_clamp(int(inp.get("maxHp") or 32), 1, 999))
            cur_hp = int(_clamp(int(inp.get("currentHp") if inp.get("currentHp") is not None else max_hp), 0, max_hp))
            pm = {
                "id": pid,
                "name": str(inp.get("name") or "").strip(),
                "playerName": str(inp.get("playerName") or "PC").strip(),
                "classRole": str(inp.get("classRole") or "Adventurer").strip(),
                "race": str(inp.get("race") or "").strip(),
                "armorClass": int(_clamp(int(inp.get("armorClass") or 14), 1, 40)),
                "maxHp": max_hp,
                "currentHp": cur_hp,
                "dexMod": int(_clamp(int(inp.get("dexMod") if inp.get("dexMod") is not None else 2), -5, 12)),
                "conditions": _norm_conds(inp.get("conditions")),
                "notes": str(inp.get("notes") or "").strip(),
                "active": bool(inp.get("active", True)),
                "sortOrder": int(inp.get("sortOrder") or (len(self._data["partyMembers"]) + 1)),
                "createdUtc": utc_now_iso(),
            }
            self._data["partyMembers"].append(pm)
            self._save_locked()
            return copy.deepcopy(pm)

    def update_party_member(self, member_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            for idx, pm in enumerate(self._data["partyMembers"]):
                if pm["id"] == member_id:
                    upd = dict(pm)
                    for sf in ("name", "playerName", "classRole", "race", "notes"):
                        if sf in inp and inp[sf] is not None:
                            upd[sf] = str(inp[sf]).strip()
                    if "armorClass" in inp and inp["armorClass"] is not None:
                        upd["armorClass"] = int(_clamp(int(inp["armorClass"]), 1, 40))
                    if "maxHp" in inp and inp["maxHp"] is not None:
                        upd["maxHp"] = int(_clamp(int(inp["maxHp"]), 1, 999))
                    if "currentHp" in inp and inp["currentHp"] is not None:
                        upd["currentHp"] = int(_clamp(int(inp["currentHp"]), 0, upd["maxHp"]))
                    else:
                        upd["currentHp"] = min(upd["currentHp"], upd["maxHp"])
                    if "dexMod" in inp and inp["dexMod"] is not None:
                        upd["dexMod"] = int(_clamp(int(inp["dexMod"]), -5, 12))
                    if "conditions" in inp and inp["conditions"] is not None:
                        upd["conditions"] = _norm_conds(inp["conditions"])
                    if "active" in inp and inp["active"] is not None:
                        upd["active"] = bool(inp["active"])
                    if "sortOrder" in inp and inp["sortOrder"] is not None:
                        upd["sortOrder"] = int(inp["sortOrder"])
                    self._data["partyMembers"][idx] = upd
                    self._save_locked()
                    return copy.deepcopy(upd)
            return None

    def adjust_party_hp(self, member_id: int, delta: int | None = None, current_hp: int | None = None) -> dict[str, Any] | None:
        with self._lock:
            for pm in self._data["partyMembers"]:
                if pm["id"] == member_id:
                    if current_hp is not None:
                        pm["currentHp"] = int(_clamp(int(current_hp), 0, pm["maxHp"]))
                    else:
                        pm["currentHp"] = int(_clamp(pm["currentHp"] + int(delta or 0), 0, pm["maxHp"]))
                    self._save_locked()
                    return copy.deepcopy(pm)
            return None

    def update_party_conditions(self, member_id: int, conds: list[str]) -> dict[str, Any] | None:
        with self._lock:
            for pm in self._data["partyMembers"]:
                if pm["id"] == member_id:
                    pm["conditions"] = _norm_conds(conds)
                    self._save_locked()
                    return copy.deepcopy(pm)
            return None

    def delete_party_member(self, member_id: int) -> bool:
        with self._lock:
            before = len(self._data["partyMembers"])
            self._data["partyMembers"] = [p for p in self._data["partyMembers"] if p["id"] != member_id]
            if len(self._data["partyMembers"]) == before:
                return False
            self._save_locked()
            return True

    def seed_starlight_party(self) -> list[dict[str, Any]]:
        with self._lock:
            names = {p["name"].lower() for p in self._data["partyMembers"]}
            defaults = [
                {"name": "Captain Lyra Vance", "classRole": "Battlemaster Fighter", "race": "Human", "armorClass": 17, "maxHp": 46, "dexMod": 2, "notes": "Pragmatic leader."},
                {"name": 'Thornwick "Thorn" Bramble', "classRole": "Arcane Trickster Rogue", "race": "Gnome", "armorClass": 15, "maxHp": 34, "dexMod": 4, "notes": "Quick-fingered bargainer and lockpicker."},
                {"name": "Sister Mirelle", "classRole": "Twilight Cleric", "race": "Tiefling", "armorClass": 16, "maxHp": 40, "dexMod": 1, "notes": "Perceptive healer and investigator."},
                {"name": "Kaelen Voss", "classRole": "Horizon Walker Ranger", "race": "Elf", "armorClass": 16, "maxHp": 42, "dexMod": 3, "notes": "Planar navigator."},
            ]
            for d in defaults:
                if d["name"].lower() not in names:
                    self.create_party_member(d)
            return self.list_party_members()

    # =========================================================================
    # Playtest Scenarios
    # =========================================================================

    def list_playtest_scenarios(self) -> list[dict[str, Any]]:
        with self._lock:
            items = sorted(self._data["playtestScenarios"], key=lambda s: s["id"], reverse=True)
            return copy.deepcopy(items)

    def get_playtest_scenario(self, sc_id: int) -> dict[str, Any] | None:
        with self._lock:
            for s in self._data["playtestScenarios"]:
                if s["id"] == sc_id:
                    return copy.deepcopy(s)
            return None

    def create_playtest_scenario(self, inp: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            sid = self._next_id_locked("playtestScenarios")
            now = utc_now_iso()
            sc = {
                "id": sid,
                "title": str(inp.get("title") or "Lore Playtest Suite").strip(),
                "description": str(inp.get("description") or "").strip(),
                "partySummary": str(inp.get("partySummary") or "").strip(),
                "beats": copy.deepcopy(inp.get("beats") or []),
                "createdUtc": now,
                "updatedUtc": now,
            }
            self._data["playtestScenarios"].append(sc)
            self._save_locked()
            return copy.deepcopy(sc)

    def update_playtest_scenario(self, sc_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            for idx, s in enumerate(self._data["playtestScenarios"]):
                if s["id"] == sc_id:
                    upd = dict(s)
                    if inp.get("title"):
                        upd["title"] = str(inp["title"]).strip()
                    if "description" in inp and inp["description"] is not None:
                        upd["description"] = str(inp["description"]).strip()
                    if "partySummary" in inp and inp["partySummary"] is not None:
                        upd["partySummary"] = str(inp["partySummary"]).strip()
                    if "beats" in inp and inp["beats"] is not None:
                        upd["beats"] = copy.deepcopy(inp["beats"])
                    upd["updatedUtc"] = utc_now_iso()
                    self._data["playtestScenarios"][idx] = upd
                    self._save_locked()
                    return copy.deepcopy(upd)
            return None

    def delete_playtest_scenario(self, sc_id: int) -> bool:
        with self._lock:
            before = len(self._data["playtestScenarios"])
            self._data["playtestScenarios"] = [s for s in self._data["playtestScenarios"] if s["id"] != sc_id]
            if len(self._data["playtestScenarios"]) == before:
                return False
            self._save_locked()
            return True

    # =========================================================================
    # Campaign Event Graph & Party Movement Tracker
    # =========================================================================

    def get_campaign_graph_snapshot(self) -> dict[str, Any]:
        with self._lock:
            nodes = sorted(self._data["campaignGraphNodes"], key=lambda n: (n.get("sortOrder", 0), n["id"]))
            node_map = {n["id"]: n for n in nodes}
            movements = sorted(self._data["partyMovements"], key=lambda m: (m.get("createdUtc", ""), m["id"]), reverse=True)[:120]
            enriched_mvs = []
            for m in movements:
                em = copy.deepcopy(m)
                em["fromNodeTitle"] = node_map.get(m.get("fromNodeId"), {}).get("title", m.get("fromNodeTitle", ""))
                em["toNodeTitle"] = node_map.get(m.get("toNodeId"), {}).get("title", m.get("toNodeTitle", ""))
                enriched_mvs.append(em)

            active_node = next((n for n in nodes if n.get("status") == "active"), nodes[-1] if nodes else None)
            locations = []
            for pm in sorted((p for p in self._data["partyMembers"] if p.get("active", True)), key=lambda p: (p.get("sortOrder", 0), p["id"])):
                hit = next((m for m in movements if not m.get("partyMemberIds") or pm["id"] in m["partyMemberIds"]), None)
                node = node_map.get(hit["toNodeId"]) if hit else active_node
                locations.append({
                    "partyMemberId": pm["id"],
                    "name": pm["name"],
                    "classRole": pm["classRole"],
                    "currentNodeId": node["id"] if node else 0,
                    "currentNodeTitle": node["title"] if node else "",
                    "currentLocation": (hit.get("toLocation") if hit and hit.get("toLocation") else (node.get("locationName", "") if node else "")),
                    "lastMovedUtc": hit.get("createdUtc") if hit else None,
                })
            return {
                "nodes": copy.deepcopy(nodes),
                "movements": enriched_mvs,
                "partyLocations": locations,
                "activeNodeId": active_node["id"] if active_node else 0,
            }

    def get_graph_node(self, node_id: int) -> dict[str, Any] | None:
        with self._lock:
            for n in self._data["campaignGraphNodes"]:
                if n["id"] == node_id:
                    return copy.deepcopy(n)
            return None

    def create_graph_node(self, inp: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            nid = self._next_id_locked("campaignGraphNodes")
            now = utc_now_iso()
            valid_nodes = {n["id"] for n in self._data["campaignGraphNodes"]}
            valid_lore = {l["id"] for l in self._data["loreEntries"]}
            valid_chars = {c["id"] for c in self._data["characters"]}
            node = {
                "id": nid,
                "title": str(inp.get("title") or "New Event").strip(),
                "kind": _norm_graph_kind(inp.get("kind")),
                "status": _norm_graph_status(inp.get("status"), "planned"),
                "locationName": str(inp.get("locationName") or "").strip(),
                "inGameTime": str(inp.get("inGameTime") or "").strip(),
                "summary": str(inp.get("summary") or "").strip(),
                "notesMarkdown": str(inp.get("notesMarkdown") or ""),
                "parentIds": list(dict.fromkeys(int(x) for x in (inp.get("parentIds") or []) if int(x) in valid_nodes and int(x) != nid)),
                "edgeLabel": str(inp.get("edgeLabel") or "").strip(),
                "linkedLoreIds": list(dict.fromkeys(int(x) for x in (inp.get("linkedLoreIds") or []) if int(x) in valid_lore)),
                "linkedCharacterIds": list(dict.fromkeys(int(x) for x in (inp.get("linkedCharacterIds") or []) if int(x) in valid_chars)),
                "linkedSceneId": int(inp.get("linkedSceneId") or 0),
                "sortOrder": int(inp.get("sortOrder") or (len(self._data["campaignGraphNodes"]) + 1)),
                "createdUtc": now,
                "updatedUtc": now,
            }
            self._data["campaignGraphNodes"].append(node)
            self._save_locked()
            return copy.deepcopy(node)

    def update_graph_node(self, node_id: int, inp: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            valid_nodes = {n["id"] for n in self._data["campaignGraphNodes"]}
            valid_lore = {l["id"] for l in self._data["loreEntries"]}
            valid_chars = {c["id"] for c in self._data["characters"]}
            for idx, n in enumerate(self._data["campaignGraphNodes"]):
                if n["id"] == node_id:
                    upd = dict(n)
                    if inp.get("title"):
                        upd["title"] = str(inp["title"]).strip()
                    if "kind" in inp and inp["kind"] is not None:
                        upd["kind"] = _norm_graph_kind(inp["kind"])
                    if "status" in inp and inp["status"] is not None:
                        upd["status"] = _norm_graph_status(inp["status"], upd["status"])
                    for sf in ("locationName", "inGameTime", "summary", "edgeLabel"):
                        if sf in inp and inp[sf] is not None:
                            upd[sf] = str(inp[sf]).strip()
                    if "notesMarkdown" in inp and inp["notesMarkdown"] is not None:
                        upd["notesMarkdown"] = str(inp["notesMarkdown"])
                    if "parentIds" in inp and inp["parentIds"] is not None:
                        upd["parentIds"] = list(dict.fromkeys(int(x) for x in inp["parentIds"] if int(x) in valid_nodes and int(x) != node_id))
                    if "linkedLoreIds" in inp and inp["linkedLoreIds"] is not None:
                        upd["linkedLoreIds"] = list(dict.fromkeys(int(x) for x in inp["linkedLoreIds"] if int(x) in valid_lore))
                    if "linkedCharacterIds" in inp and inp["linkedCharacterIds"] is not None:
                        upd["linkedCharacterIds"] = list(dict.fromkeys(int(x) for x in inp["linkedCharacterIds"] if int(x) in valid_chars))
                    if "linkedSceneId" in inp and inp["linkedSceneId"] is not None:
                        upd["linkedSceneId"] = int(inp["linkedSceneId"])
                    if "sortOrder" in inp and inp["sortOrder"] is not None:
                        upd["sortOrder"] = int(inp["sortOrder"])
                    upd["updatedUtc"] = utc_now_iso()
                    self._data["campaignGraphNodes"][idx] = upd
                    self._save_locked()
                    return copy.deepcopy(upd)
            return None

    def delete_graph_node(self, node_id: int) -> bool:
        with self._lock:
            before = len(self._data["campaignGraphNodes"])
            self._data["campaignGraphNodes"] = [n for n in self._data["campaignGraphNodes"] if n["id"] != node_id]
            if len(self._data["campaignGraphNodes"]) == before:
                return False
            for n in self._data["campaignGraphNodes"]:
                if node_id in n.get("parentIds", []):
                    n["parentIds"] = [p for p in n["parentIds"] if p != node_id]
            self._save_locked()
            return True

    def toggle_graph_edge(self, parent_id: int, child_id: int) -> dict[str, Any] | None:
        with self._lock:
            if parent_id == child_id:
                return None
            if not any(n["id"] == parent_id for n in self._data["campaignGraphNodes"]):
                return None
            child = next((n for n in self._data["campaignGraphNodes"] if n["id"] == child_id), None)
            if child is None:
                return None
            parents = list(child.get("parentIds") or [])
            if parent_id in parents:
                parents.remove(parent_id)
            else:
                parents.append(parent_id)
            child["parentIds"] = parents
            child["updatedUtc"] = utc_now_iso()
            self._save_locked()
            return copy.deepcopy(child)

    def sync_node_lore_pins(self, node_id: int, pinned: bool) -> int:
        with self._lock:
            node = next((n for n in self._data["campaignGraphNodes"] if n["id"] == node_id), None)
            if node is None:
                return 0
            linked = set(node.get("linkedLoreIds") or [])
            changed = 0
            now = utc_now_iso()
            for l in self._data["loreEntries"]:
                if l["id"] in linked and bool(l.get("pinned")) != pinned:
                    l["pinned"] = pinned
                    l["updatedUtc"] = now
                    changed += 1
            if changed:
                self._save_locked()
            return changed

    def move_party(self, req: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            to_id = int(req.get("toNodeId") or 0)
            to_node = next((n for n in self._data["campaignGraphNodes"] if n["id"] == to_id), None)
            if to_node is None:
                raise KeyError(f"Campaign graph node {to_id} not found.")
            valid_pms = {p["id"]: p for p in self._data["partyMembers"]}
            member_ids = list(dict.fromkeys(int(x) for x in (req.get("partyMemberIds") or []) if int(x) in valid_pms))

            prev_active = next((n for n in self._data["campaignGraphNodes"] if n.get("status") == "active"), None)
            from_node = prev_active
            if member_ids:
                ordered_mvs = sorted(self._data["partyMovements"], key=lambda m: (m.get("createdUtc", ""), m["id"]), reverse=True)
                hit = next((m for m in ordered_mvs if not m.get("partyMemberIds") or any(mid in m["partyMemberIds"] for mid in member_ids)), None)
                if hit:
                    from_node = next((n for n in self._data["campaignGraphNodes"] if n["id"] == hit["toNodeId"]), from_node)

            now = utc_now_iso()
            if req.get("markPreviousCompleted", True) and from_node and from_node["id"] != to_node["id"] and not member_ids:
                from_node["status"] = "completed"
                from_node["updatedUtc"] = now
            to_node["status"] = "active"
            to_node["updatedUtc"] = now

            pinned_count = 0
            if req.get("syncLorePins", True):
                pinned_count = self.sync_node_lore_pins(to_node["id"], True)

            mv_id = self._next_id_locked("partyMovements")
            mv = {
                "id": mv_id,
                "fromNodeId": from_node["id"] if from_node else 0,
                "toNodeId": to_node["id"],
                "fromNodeTitle": from_node["title"] if from_node else "",
                "toNodeTitle": to_node["title"],
                "fromLocation": from_node.get("locationName", "") if from_node else "",
                "toLocation": to_node.get("locationName", ""),
                "partyMemberIds": member_ids,
                "inGameTime": str(req.get("inGameTime") or to_node.get("inGameTime") or "").strip(),
                "travelMethod": _norm_travel(req.get("travelMethod")),
                "notes": str(req.get("notes") or "").strip(),
                "createdUtc": now,
            }
            self._data["partyMovements"].append(mv)
            self._save_locked()

            if req.get("logToTimeline", True):
                active_sc = self.get_active_scene()
                if active_sc:
                    who = "Party" if not member_ids else ", ".join(valid_pms[m]["name"] for m in member_ids)
                    loc_str = f"{to_node['title']} ({to_node['locationName']})" if to_node.get("locationName") else to_node["title"]
                    desc = f"{who} moved via {mv['travelMethod']} to {loc_str}."
                    if mv["notes"]:
                        desc += f" {mv['notes']}"
                    self.create_timeline_event({
                        "sceneId": active_sc["id"],
                        "inGameTime": mv["inGameTime"],
                        "kind": "world_event",
                        "title": f"{who} -> {to_node['title']}",
                        "description": desc,
                        "presentNpcIds": active_sc.get("activeNpcIds") or [],
                    })

            return {
                "movement": copy.deepcopy(mv),
                "graph": self.get_campaign_graph_snapshot(),
                "pinnedLoreCount": pinned_count,
            }

    def delete_party_movement(self, mv_id: int) -> bool:
        with self._lock:
            before = len(self._data["partyMovements"])
            self._data["partyMovements"] = [m for m in self._data["partyMovements"] if m["id"] != mv_id]
            if len(self._data["partyMovements"]) == before:
                return False
            self._save_locked()
            return True

    def seed_canon_campaign_graph(self) -> dict[str, Any]:
        with self._lock:
            if self._data["campaignGraphNodes"]:
                return self.get_campaign_graph_snapshot()
            active_sc = self.get_active_scene()
            chars = self._data["characters"]
            lore = self._data["loreEntries"]
            n1 = self.create_graph_node({
                "title": "Opening Scene",
                "kind": "location",
                "status": "active",
                "locationName": (active_sc or {}).get("location") or "Starting Hub",
                "inGameTime": "Session 1",
                "summary": "The party gathers and meets key local NPCs.",
                "notesMarkdown": "### Opening Beat\n> Describe the setting and introduce the NPCs.\n\n- [ ] Establish party goal\n- [ ] Link canon lore entries",
                "linkedLoreIds": [l["id"] for l in lore[:2]],
                "linkedCharacterIds": [c["id"] for c in chars[:2]],
                "linkedSceneId": (active_sc or {}).get("id", 0),
                "sortOrder": 1,
            })
            self.create_graph_node({
                "title": "Rising Complication",
                "kind": "twist",
                "status": "planned",
                "locationName": "Next Destination",
                "inGameTime": "Upcoming",
                "summary": "A hidden antagonist or ambush disrupts the party's plan.",
                "notesMarkdown": "### Planned Branch\n- Add branches, combat encounters, and lore reveals here.",
                "parentIds": [n1["id"]],
                "edgeLabel": "Next beat",
                "linkedCharacterIds": [c["id"] for c in chars[:2]],
                "sortOrder": 2,
            })
            return self.get_campaign_graph_snapshot()

    # =========================================================================
    # Export & Import Lore JSON
    # =========================================================================

    def export_lore_bundle(self) -> dict[str, Any]:
        with self._lock:
            all_lore = self.list_lore(scope="all")
            chars_out = []
            for ch in self.list_characters():
                cid = ch["id"]
                chars_out.append({
                    "character": ch,
                    "statBlock": self.get_or_create_stat_block(cid),
                    "treeState": self.get_tree_state(cid),
                    "nodes": self.list_nodes(cid),
                    "decisions": self.list_decisions(cid),
                    "tools": self.list_tools(cid),
                    "inventory": self.list_inventory(cid),
                    "lore": [l for l in all_lore if l.get("characterId") == cid],
                })
            return {
                "exportedUtc": utc_now_iso(),
                "worldLore": [l for l in all_lore if l.get("characterId", 0) == 0],
                "loreEntries": all_lore,
                "characters": chars_out,
                "party": self.list_party_members(),
                "campaignGraph": self.get_campaign_graph_snapshot(),
                "campaignTimeline": {
                    "scenes": self.list_scenes(),
                    "events": self.list_timeline_events(None, 500),
                },
                "playtestScenarios": self.list_playtest_scenarios(),
                "history": self.list_history(None, 500),
            }

    def import_lore_bundle(self, raw: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            if "schemaVersion" in raw and isinstance(raw.get("nodes"), list):
                merged = self._empty_state()
                for k in merged:
                    if k in raw:
                        merged[k] = copy.deepcopy(raw[k])
                self._data = merged
                self._recompute_counters_locked()
            else:
                self._data = self._empty_state()
                self._recompute_counters_locked()
                self._import_export_bundle_locked(raw)
            self._save_locked()
            return {
                "characters": len(self._data["characters"]),
                "loreEntries": len(self._data["loreEntries"]),
                "partyMembers": len(self._data["partyMembers"]),
                "campaignGraphNodes": len(self._data["campaignGraphNodes"]),
                "scenes": len(self._data["scenes"]),
            }

    def _import_export_bundle_locked(self, bundle: dict[str, Any]) -> None:
        # Import lore entries preserving IDs
        lore_list = bundle.get("loreEntries") or bundle.get("worldLore") or []
        seen_lore: set[int] = set()
        for l in lore_list:
            if not isinstance(l, dict):
                continue
            lid = int(l.get("id") or self._next_id_locked("loreEntries"))
            if lid in seen_lore:
                continue
            seen_lore.add(lid)
            self._data["loreEntries"].append(copy.deepcopy(l))

        # Import characters + nested statBlocks/nodes/decisions/tools/inventory/treeStates
        for item in bundle.get("characters") or []:
            if not isinstance(item, dict):
                continue
            ch = item.get("character") if "character" in item else item
            if not isinstance(ch, dict) or not ch.get("name"):
                continue
            cid = int(ch.get("id") or self._next_id_locked("characters"))
            self._data["characters"].append(copy.deepcopy(ch))
            sb = item.get("statBlock")
            if isinstance(sb, dict):
                conds = _norm_conds(sb.get("conditions"))
                sb_clean = {k: v for k, v in sb.items() if k != "conditions"}
                self._data["statBlocks"][str(cid)] = sb_clean
                self._data["conditions"][str(cid)] = conds
            ts = item.get("treeState")
            if isinstance(ts, dict):
                self._data["treeStates"][str(cid)] = copy.deepcopy(ts)
            for n in item.get("nodes") or []:
                self._data["nodes"].append(copy.deepcopy(n))
            for d in item.get("decisions") or []:
                self._data["decisions"].append(copy.deepcopy(d))
            for t in item.get("tools") or []:
                self._data["tools"].append(copy.deepcopy(t))
            for inv in item.get("inventory") or []:
                self._data["inventory"].append(copy.deepcopy(inv))
            for cl in item.get("lore") or []:
                clid = int(cl.get("id") or 0)
                if clid and clid not in seen_lore:
                    seen_lore.add(clid)
                    self._data["loreEntries"].append(copy.deepcopy(cl))

        for pm in bundle.get("party") or []:
            self._data["partyMembers"].append(copy.deepcopy(pm))

        cg = bundle.get("campaignGraph") or {}
        for gn in cg.get("nodes") or []:
            self._data["campaignGraphNodes"].append(copy.deepcopy(gn))
        for mv in cg.get("movements") or []:
            self._data["partyMovements"].append(copy.deepcopy(mv))

        tl = bundle.get("campaignTimeline") or {}
        for sc in tl.get("scenes") or []:
            self._data["scenes"].append(copy.deepcopy(sc))
        for ev in tl.get("events") or []:
            self._data["timelineEvents"].append(copy.deepcopy(ev))

        for ps in bundle.get("playtestScenarios") or []:
            self._data["playtestScenarios"].append(copy.deepcopy(ps))
        for h in bundle.get("history") or []:
            self._data["history"].append(copy.deepcopy(h))

        self._recompute_counters_locked()

    # =========================================================================
    # Default 5e Combat & Skill Trees + Initial Seed
    # =========================================================================

    def ensure_default_trees(self, char_id: int) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        with self._lock:
            self._ensure_default_trees_locked(char_id)
            self._save_locked()
            return self.list_nodes(char_id), self.list_decisions(char_id)

    def _ensure_default_trees_locked(self, char_id: int) -> None:
        nodes = [n for n in self._data["nodes"] if n["characterId"] == char_id]
        root = next((n for n in nodes if n.get("isRoot")), None)
        if root is None:
            rid = self._next_id_locked("nodes")
            root = {
                "id": rid, "characterId": char_id, "parentNodeId": 0,
                "name": "Default State", "description": "Baseline out-of-combat behavior.",
                "moodOverride": "", "isRoot": True, "sortOrder": 1, "createdUtc": utc_now_iso(),
            }
            self._data["nodes"].append(root)
            nodes.append(root)
            self._data["treeStates"][str(char_id)] = {
                "characterId": char_id, "currentNodeId": rid, "visitedNodeIds": [rid], "updatedUtc": utc_now_iso(),
            }

        def get_or_add_node(name: str, parent_id: int, desc: str, mood: str, sort: int) -> dict[str, Any]:
            hit = next((n for n in nodes if n["name"].lower() == name.lower()), None)
            if hit:
                return hit
            nid = self._next_id_locked("nodes")
            n = {
                "id": nid, "characterId": char_id, "parentNodeId": parent_id,
                "name": name, "description": desc, "moodOverride": mood,
                "isRoot": False, "sortOrder": sort, "createdUtc": utc_now_iso(),
            }
            self._data["nodes"].append(n)
            nodes.append(n)
            return n

        combat = next((n for n in nodes if not n.get("isRoot") and "combat" in n["name"].lower()), None)
        if combat is None:
            combat = get_or_add_node("Combat", root["id"], "Active 5e tactical combat.", "Hostile", 20)
        prone = get_or_add_node("Prone", combat["id"], "Knocked flat on the ground (disadvantage on attacks).", "Alert", 21)
        restrained = get_or_add_node("Restrained", combat["id"], "Bound, grappled, or tied down.", "Alert", 22)
        retreating = get_or_add_node("Retreating", combat["id"], "Disengaging or fleeing from danger.", "Frightened", 23)

        social = get_or_add_node("Social & Influence", root["id"], "CHA checks: Persuasion, Seduction, Deception, Intimidation, Performance.", "", 10)
        knowledge = get_or_add_node("Knowledge & Investigation", root["id"], "INT checks: History, Investigation, Arcana, Nature, Religion.", "", 11)
        perception = get_or_add_node("Perception & Instinct", root["id"], "WIS checks: Perception, Insight, Survival, Medicine, Animal Handling.", "", 12)
        physical = get_or_add_node("Physical & Stealth", root["id"], "STR/DEX/CON checks: Stealth, Sleight of Hand, Acrobatics, Athletics, Endurance.", "", 13)

        decs = [d for d in self._data["decisions"] if d["characterId"] == char_id]

        def ensure_dec(node_id: int, label: str, desc: str, when: str, *, cat: str = "Action", target: int = 0, mech: str = "", max_hp: int = 100, sort: int = 10) -> None:
            if any(d["nodeId"] == node_id and d["label"].lower() == label.lower() for d in decs):
                return
            did = self._next_id_locked("decisions")
            d = {
                "id": did, "characterId": char_id, "label": label, "description": desc,
                "category": cat, "needsLm": False, "enabled": True, "sortOrder": sort,
                "createdUtc": utc_now_iso(), "triggerWhen": when, "nodeId": node_id,
                "targetNodeId": target, "setStateNote": "", "toolId": 0,
                "requiredItemId": 0, "requiredItemMinQty": 1, "consumeItemQty": 0,
                "mechanicKind": mech, "maxHpPercent": max_hp, "weight": 1.0,
            }
            self._data["decisions"].append(d)
            decs.append(d)

        # Root skill/initiative branches
        ensure_dec(root["id"], "Enter Combat (Roll Initiative)", "Roll 5e DEX initiative and enter Combat.", "Hostiles attack, weapons are drawn, or combat starts.", cat="Combat", target=combat["id"], mech="stat_check", sort=50)
        ensure_dec(root["id"], "Social & Influence (CHA)", "Roll a CHA check to persuade, seduce, deceive, intimidate, or perform.", "The NPC persuades, flirts, charms, bluffs, intimidates, or entertains.", target=social["id"], mech="stat_check", sort=51)
        ensure_dec(root["id"], "Knowledge & Investigation (INT)", "Roll an INT check for History, Investigation, Arcana, Nature, or Religion.", "The NPC recalls lore or inspects clues, books, or arcane devices.", target=knowledge["id"], mech="stat_check", sort=52)
        ensure_dec(root["id"], "Perception & Instinct (WIS)", "Roll a WIS check for Perception, Insight, Survival, Medicine, or Animal Handling.", "The NPC spots ambushes, reads motives, tracks trails, or treats wounds.", target=perception["id"], mech="stat_check", sort=53)
        ensure_dec(root["id"], "Physical & Stealth (STR / DEX / CON)", "Roll a physical check for Stealth, Sleight of Hand, Acrobatics, Athletics, or Endurance.", "The NPC sneaks, pickpockets, climbs, forces a door, or endures strain.", target=physical["id"], mech="stat_check", sort=54)

        # Combat standard 5e actions
        ensure_dec(combat["id"], "Attack of Opportunity (Reaction)", "Strike a foe leaving melee reach.", "An enemy moves out of melee reach without disengaging.", cat="Combat", mech="attack", sort=60)
        ensure_dec(combat["id"], "Dodge & Brace", "Focus on defense until next turn.", "Under heavy fire or holding a defensive line.", cat="Combat", mech="defend", sort=61)
        ensure_dec(combat["id"], "Disengage & Reposition", "Step away safely without provoking attacks.", "Crowded in melee and needs safe space.", cat="Combat", mech="flee", sort=62)
        ensure_dec(combat["id"], "Dash / Close Distance", "Sprint double speed to close in or escape.", "Target is far away and must close the gap.", cat="Combat", mech="stat_check", sort=63)
        ensure_dec(combat["id"], "Grapple / Shove", "Contest Athletics to pin or shove a foe.", "Trying to restrain or knock a target prone.", cat="Combat", mech="stat_check", sort=64)
        ensure_dec(combat["id"], "Flee Combat", "Break away from the fight and retreat.", "Badly wounded or outmatched.", cat="Combat", target=retreating["id"], mech="flee", max_hp=60, sort=65)

        # Prone / Restrained / Retreating actions
        ensure_dec(prone["id"], "Stand Up & Rejoin Combat", "Spend half movement to get back up.", "Able to stand back up and resume fighting.", cat="Combat", target=combat["id"], sort=70)
        ensure_dec(prone["id"], "Strike from Prone (Disadvantage)", "Attack while lying prone at disadvantage.", "Enemy stands within reach while knocked down.", cat="Combat", mech="attack", sort=71)
        ensure_dec(prone["id"], "Dodge While Prone", "Shield vitals from the ground.", "Pinned under fire while prone.", cat="Combat", mech="defend", sort=72)

        ensure_dec(restrained["id"], "Break Free (STR Athletics)", "Strain against bindings with STR Athletics.", "Attempting to rip free of ropes, cuffs, or a grapple.", cat="Combat", mech="stat_check", sort=75)
        ensure_dec(restrained["id"], "Slip Free (DEX Acrobatics)", "Twist out of restraints with DEX Acrobatics.", "Trying to wriggle loose from straps or a grapple.", cat="Combat", mech="stat_check", sort=76)
        ensure_dec(restrained["id"], "Plead / Bargain / Stall", "Talk, stall, or negotiate while bound.", "Restrained and trying to buy time verbally.", cat="Social", sort=77)

        ensure_dec(retreating["id"], "Dash Away (Full Retreat)", "Sprint away from the threat.", "Enemies still pursue during retreat.", cat="Combat", mech="flee", sort=80)
        ensure_dec(retreating["id"], "Rally & Re-engage Combat", "Turn back and rejoin combat.", "Allies arrive or cornered while retreating.", cat="Combat", target=combat["id"], sort=81)
        ensure_dec(retreating["id"], "Surrender / Parley", "Drop weapons and return to baseline state.", "Outmatched and choosing to yield.", cat="Social", target=root["id"], sort=82)

        # Skill sub-node actions
        for label, when in [
            ("Persuasion Check (CHA)", "Convincing someone with diplomacy or reason."),
            ("Seduction / Charm (CHA)", "Flirting, charming, or winning affection."),
            ("Deception / Bluff (CHA)", "Lying, bluffing, or concealing motives."),
            ("Intimidation Check (CHA)", "Threatening or cowing a target."),
            ("Performance Check (CHA)", "Entertaining or distracting a crowd."),
        ]:
            ensure_dec(social["id"], label, label, when, mech="stat_check")
        ensure_dec(social["id"], "Return to Default State", "Finish social check.", "Conversation concludes.", target=root["id"])

        for label, when in [
            ("History Check (INT)", "Recalling historical events, lineages, or wars."),
            ("Investigation Check (INT)", "Searching for clues, traps, or hidden mechanisms."),
            ("Arcana Check (INT)", "Identifying magic, spells, or alien tech."),
            ("Nature Check (INT)", "Identifying creatures, plants, or terrain."),
            ("Religion Check (INT)", "Recalling deities, cults, or sacred rites."),
        ]:
            ensure_dec(knowledge["id"], label, label, when, mech="stat_check")
        ensure_dec(knowledge["id"], "Return to Default State", "Finish knowledge check.", "Inspection concludes.", target=root["id"])

        for label, when in [
            ("Perception Check (WIS)", "Spotting hidden threats or details."),
            ("Insight Check (WIS)", "Reading lies, emotions, or true intent."),
            ("Survival Check (WIS)", "Tracking trails or navigating wilds."),
            ("Medicine Check (WIS)", "Stabilizing wounds or diagnosing illness."),
            ("Animal Handling Check (WIS)", "Calming or guiding a creature."),
        ]:
            ensure_dec(perception["id"], label, label, when, mech="stat_check")
        ensure_dec(perception["id"], "Return to Default State", "Finish perception check.", "Check concludes.", target=root["id"])

        for label, when in [
            ("Stealth Check (DEX)", "Sneaking quietly or hiding from view."),
            ("Sleight of Hand Check (DEX)", "Pickpocketing, palming, or undoing straps."),
            ("Acrobatics Check (DEX)", "Balancing, tumbling, or leaping."),
            ("Athletics Check (STR)", "Climbing, swimming, or forcing doors."),
            ("Endurance / Fortitude Check (CON)", "Resisting exhaustion, cold, or poison."),
        ]:
            ensure_dec(physical["id"], label, label, when, mech="stat_check")
        ensure_dec(physical["id"], "Return to Default State", "Finish physical check.", "Action concludes.", target=root["id"])

    def _seed_default(self) -> None:
        ch = self.create_character({
            "name": "Maren Oakshield",
            "role": "Tavern Keeper & Retired Scout",
            "summary": "Runs the Hearthstone Inn and watches over travelers passing through Millhaven.",
            "personality": "Warm, observant, and quick to draw a handaxe if bandits threaten her patrons.",
            "currentLocation": "Hearthstone Inn, Millhaven",
            "mood": "Welcoming",
        })
        cid = ch["id"]
        self.upsert_stat_block(cid, {
            "armorClass": 14, "maxHp": 32, "currentHp": 32, "speedFt": 30,
            "str": 14, "dex": 13, "con": 14, "int": 11, "wis": 15, "cha": 13,
            "proficiencyBonus": 2, "skills": "Insight, Perception, Persuasion",
        })
        axe = self.create_tool(cid, {
            "name": "Iron Handaxe", "kind": "melee_attack", "stat": "STR",
            "damageDice": "1d6", "damageType": "slashing", "rangeText": "5 ft",
            "description": "Well-balanced scouting handaxe kept behind the bar.",
        })
        potion = self.create_inventory_item(cid, {
            "name": "Potion of Healing", "quantity": 2, "maxQuantity": 2,
            "kind": "healing", "effectDice": "2d4+2", "notes": "Restores 2d4+2 HP.",
        })
        nodes = self.list_nodes(cid)
        root = next(n for n in nodes if n["isRoot"])
        combat = next(n for n in nodes if n["name"] == "Combat")
        self.create_decision(cid, {
            "label": "Serve & Share Local Rumors", "description": "Pour drinks and share town news.",
            "triggerWhen": "Travelers ask for rooms, food, drinks, or local rumors.", "nodeId": root["id"],
        })
        self.create_decision(cid, {
            "label": "Defend the Tavern", "description": "Vault the counter with handaxe drawn.",
            "triggerWhen": "Bandits threaten patrons, draw weapons, or start a brawl.",
            "nodeId": root["id"], "targetNodeId": combat["id"], "toolId": axe["id"], "mechanicKind": "attack", "weight": 2.0,
        })
        self.create_decision(cid, {
            "label": "Swing Iron Handaxe", "description": "Strike a nearby attacker in melee.",
            "triggerWhen": "A hostile attacker is within melee reach.",
            "nodeId": combat["id"], "toolId": axe["id"], "mechanicKind": "attack", "weight": 1.6,
        })
        self.create_decision(cid, {
            "label": "Drink Potion of Healing", "description": "Uncork a healing potion to recover HP.",
            "triggerWhen": "Maren is wounded or low on HP during combat.",
            "nodeId": combat["id"], "requiredItemId": potion["id"], "consumeItemQty": 1,
            "mechanicKind": "heal", "maxHpPercent": 75, "weight": 2.4,
        })
        self.create_lore({
            "characterId": 0, "title": "Millhaven Dusk Curfew", "category": "World",
            "content": "Millhaven closes its outer timber gates at midnight after recent road banditry.",
            "tags": "Millhaven, Curfew", "pinned": True,
        })
        self.create_scene({
            "title": "Evening at the Hearthstone Inn", "location": "Hearthstone Inn, Millhaven",
            "summary": "Lanterns glow inside the tavern while rain falls over the market road.",
            "status": "active", "activeNpcIds": [cid],
        })
        self.seed_canon_campaign_graph()
