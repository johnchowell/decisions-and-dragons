"""Cross-platform local HTTP server hosting the web UI, REST API, and /v1/decisions endpoint."""

from __future__ import annotations

import json
import mimetypes
import re
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from .d3_engine import BaseD3Engine
from .dice import roll_request
from .router import NpcRouterService
from .store import JsonLoreStore

STATIC_DIR = Path(__file__).resolve().parent / "static"

# Ensure common web MIME types exist on Windows/minimal OS installs
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("application/json", ".json")


class DecisionsServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(
        self,
        server_address: tuple[str, int],
        store: JsonLoreStore,
        engine: BaseD3Engine,
        router: NpcRouterService,
        *,
        static_dir: Path | None = None,
        quiet: bool = False,
    ) -> None:
        self.store = store
        self.engine = engine
        self.router = router
        self.static_dir = (static_dir or STATIC_DIR).resolve()
        self.quiet = quiet
        super().__init__(server_address, DecisionsHandler)


class DecisionsHandler(BaseHTTPRequestHandler):
    server: DecisionsServer  # type: ignore[assignment]
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        if not self.server.quiet:
            super().log_message(format, *args)

    # ------------------------------------------------------------------
    # Response helpers
    # ------------------------------------------------------------------

    def _send_bytes(self, status: int, data: bytes, content_type: str, extra_headers: dict[str, str] | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass

    def _send_json(self, status: int, payload: Any, extra_headers: dict[str, str] | None = None) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self._send_bytes(status, body, "application/json; charset=utf-8", extra_headers)

    def _send_no_content(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Content-Length", "0")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length") or "0")
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        if not raw.strip():
            return {}
        parsed = json.loads(raw.decode("utf-8"))
        if not isinstance(parsed, dict):
            raise ValueError("JSON body must be an object.")
        return parsed

    # ------------------------------------------------------------------
    # HTTP method entrypoints
    # ------------------------------------------------------------------

    def do_OPTIONS(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_HEAD(self) -> None:
        self._dispatch("GET")

    def do_GET(self) -> None:
        self._dispatch("GET")

    def do_POST(self) -> None:
        self._dispatch("POST")

    def do_PUT(self) -> None:
        self._dispatch("PUT")

    def do_DELETE(self) -> None:
        self._dispatch("DELETE")

    def _dispatch(self, method: str) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path.rstrip("/") or "/"
        qs = urllib.parse.parse_qs(parsed.query)

        try:
            if path in ("/health", "/api/health") and method == "GET":
                d3 = self.server.engine.health()
                self._send_json(200, {
                    "ok": True,
                    "storage": "json",
                    "lorePath": str(self.server.store.path),
                    "d3": d3,
                })
                return

            if path == "/v1/decisions" and method == "POST":
                body = self._read_json()
                state = str(body.get("input") if body.get("input") is not None else (body.get("state") or ""))
                questions = body.get("questions") or []
                if not isinstance(questions, list) or not questions:
                    self._send_json(400, {"error": "questions must be a non-empty list."})
                    return
                self._send_json(200, self.server.engine.decide(state, questions))
                return

            if path.startswith("/api/"):
                if self._handle_api(method, path, qs):
                    return
                self._send_json(404, {"error": f"Unknown API route: {method} {path}"})
                return

            if method == "GET":
                self._serve_static(path)
                return

            self._send_json(405, {"error": "Method not allowed."})
        except KeyError as exc:
            self._send_json(404, {"error": str(exc.args[0] if exc.args else exc)})
        except (ValueError, json.JSONDecodeError) as exc:
            self._send_json(400, {"error": str(exc)})
        except Exception as exc:
            self._send_json(500, {"error": f"Internal server error: {exc}"})

    # ------------------------------------------------------------------
    # Static SPA handler
    # ------------------------------------------------------------------

    def _serve_static(self, path: str) -> None:
        static_root = self.server.static_dir
        if not static_root.exists():
            self._send_bytes(
                503,
                b"<h1>Decisions &amp; Dragons UI not built</h1><p>Run <code>npm run build</code> inside <code>frontend/</code>.</p>",
                "text/html; charset=utf-8",
            )
            return

        rel = path.lstrip("/")
        candidate = (static_root / rel).resolve() if rel else (static_root / "index.html").resolve()
        # Prevent path traversal outside static_root
        try:
            candidate.relative_to(static_root)
        except ValueError:
            self._send_json(403, {"error": "Forbidden path."})
            return

        if not candidate.is_file():
            candidate = static_root / "index.html"
            if not candidate.is_file():
                self._send_json(404, {"error": "UI index.html not found."})
                return

        mime, _ = mimetypes.guess_type(str(candidate))
        content_type = mime or "application/octet-stream"
        if content_type.startswith("text/") or content_type in ("application/javascript", "application/json", "image/svg+xml"):
            content_type += "; charset=utf-8"

        cache = "public, max-age=31536000, immutable" if "/assets/" in f"/{rel}" else "no-cache"
        self._send_bytes(200, candidate.read_bytes(), content_type, {"Cache-Control": cache})

    # ------------------------------------------------------------------
    # REST API Router (/api/*)
    # ------------------------------------------------------------------

    def _q_str(self, qs: dict[str, list[str]], key: str) -> str | None:
        vals = qs.get(key)
        return vals[0] if vals else None

    def _q_int(self, qs: dict[str, list[str]], key: str, default: int | None = None) -> int | None:
        val = self._q_str(qs, key)
        if val is None or val == "":
            return default
        return int(val)

    def _handle_api(self, method: str, path: str, qs: dict[str, list[str]]) -> bool:
        store = self.server.store
        router = self.server.router

        # Status & Settings
        if path == "/api/status" and method == "GET":
            d3 = self.server.engine.health()
            self._send_json(200, {
                "d3": d3,
                "stt": {
                    "ok": False,
                    "baseUrl": "",
                    "status": "browser_speech_only",
                    "model": "Web Speech API",
                    "device": "browser",
                    "error": None,
                },
                "settings": store.get_settings(),
                "lorePath": str(store.path),
                "storageMode": "json",
            })
            return True

        if path == "/api/settings" and method == "PUT":
            self._send_json(200, store.update_settings(self._read_json()))
            return True

        # Characters
        if path == "/api/characters":
            if method == "GET":
                self._send_json(200, store.list_characters())
                return True
            if method == "POST":
                body = self._read_json()
                if not str(body.get("name") or "").strip():
                    raise ValueError("Character name is required.")
                self._send_json(201, store.create_character(body))
                return True

        m = re.fullmatch(r"/api/characters/(\d+)", path)
        if m:
            cid = int(m.group(1))
            if method == "GET":
                ch = store.get_character(cid)
                if not ch:
                    raise KeyError(f"Character {cid} not found.")
                self._send_json(200, ch)
                return True
            if method == "PUT":
                upd = store.update_character(cid, self._read_json())
                if not upd:
                    raise KeyError(f"Character {cid} not found.")
                self._send_json(200, upd)
                return True
            if method == "DELETE":
                if not store.delete_character(cid):
                    raise KeyError(f"Character {cid} not found.")
                self._send_no_content()
                return True

        # Character sub-resources
        m = re.fullmatch(r"/api/characters/(\d+)/nodes", path)
        if m:
            cid = int(m.group(1))
            if method == "GET":
                self._send_json(200, store.list_nodes(cid))
                return True
            if method == "POST":
                node = store.create_node(cid, self._read_json())
                if not node:
                    raise KeyError(f"Character {cid} not found.")
                self._send_json(201, node)
                return True

        m = re.fullmatch(r"/api/characters/(\d+)/combat-tree/ensure", path)
        if m and method == "POST":
            cid = int(m.group(1))
            if not store.get_character(cid):
                raise KeyError(f"Character {cid} not found.")
            nodes, decs = store.ensure_default_trees(cid)
            self._send_json(200, {"nodes": nodes, "decisions": decs})
            return True

        m = re.fullmatch(r"/api/nodes/(\d+)", path)
        if m:
            nid = int(m.group(1))
            if method == "PUT":
                upd = store.update_node(nid, self._read_json())
                if not upd:
                    raise KeyError(f"Node {nid} not found.")
                self._send_json(200, upd)
                return True
            if method == "DELETE":
                if not store.delete_node(nid):
                    raise ValueError(f"Node {nid} not found or is the root state.")
                self._send_no_content()
                return True

        m = re.fullmatch(r"/api/characters/(\d+)/tree-state", path)
        if m:
            cid = int(m.group(1))
            if method == "GET":
                self._send_json(200, store.get_tree_state(cid))
                return True
            if method == "PUT":
                body = self._read_json()
                self._send_json(200, store.set_tree_state(cid, int(body.get("nodeId") or 0), bool(body.get("resetPath", False))))
                return True

        m = re.fullmatch(r"/api/characters/(\d+)/decisions", path)
        if m:
            cid = int(m.group(1))
            if method == "GET":
                self._send_json(200, store.list_decisions(cid))
                return True
            if method == "POST":
                dec = store.create_decision(cid, self._read_json())
                if not dec:
                    raise KeyError(f"Character {cid} not found.")
                self._send_json(201, dec)
                return True

        m = re.fullmatch(r"/api/decisions/(\d+)", path)
        if m:
            did = int(m.group(1))
            if method == "PUT":
                upd = store.update_decision(did, self._read_json())
                if not upd:
                    raise KeyError(f"Decision {did} not found.")
                self._send_json(200, upd)
                return True
            if method == "DELETE":
                if not store.delete_decision(did):
                    raise KeyError(f"Decision {did} not found.")
                self._send_no_content()
                return True

        m = re.fullmatch(r"/api/characters/(\d+)/one-time", path)
        if m:
            cid = int(m.group(1))
            if method == "GET":
                self._send_json(200, store.list_one_time_options(cid))
                return True
            if method == "POST":
                opt = store.create_one_time_option(cid, self._read_json())
                if not opt:
                    raise KeyError(f"Character {cid} not found.")
                self._send_json(201, opt)
                return True

        m = re.fullmatch(r"/api/one-time/(\d+)", path)
        if m:
            oid = int(m.group(1))
            if method == "PUT":
                upd = store.update_one_time_option(oid, self._read_json())
                if not upd:
                    raise KeyError(f"One-time option {oid} not found.")
                self._send_json(200, upd)
                return True
            if method == "DELETE":
                if not store.delete_one_time_option(oid):
                    raise KeyError(f"One-time option {oid} not found.")
                self._send_no_content()
                return True

        # StatBlock, HP, Conditions
        m = re.fullmatch(r"/api/characters/(\d+)/statblock", path)
        if m:
            cid = int(m.group(1))
            if method == "GET":
                self._send_json(200, store.get_or_create_stat_block(cid))
                return True
            if method == "PUT":
                sb = store.upsert_stat_block(cid, self._read_json())
                if not sb:
                    raise KeyError(f"Character {cid} not found.")
                self._send_json(200, sb)
                return True

        m = re.fullmatch(r"/api/characters/(\d+)/hp", path)
        if m and method == "POST":
            cid = int(m.group(1))
            body = self._read_json()
            sb = store.adjust_character_hp(cid, delta=body.get("delta"), current_hp=body.get("currentHp"))
            if not sb:
                raise KeyError(f"Character {cid} not found.")
            self._send_json(200, sb)
            return True

        m = re.fullmatch(r"/api/characters/(\d+)/conditions", path)
        if m and method == "PUT":
            cid = int(m.group(1))
            body = self._read_json()
            sb = store.update_conditions(cid, list(body.get("conditions") or []))
            if not sb:
                raise KeyError(f"Character {cid} not found.")
            self._send_json(200, sb)
            return True

        # Inventory
        m = re.fullmatch(r"/api/characters/(\d+)/inventory", path)
        if m:
            cid = int(m.group(1))
            if method == "GET":
                self._send_json(200, store.list_inventory(cid))
                return True
            if method == "POST":
                item = store.create_inventory_item(cid, self._read_json())
                if not item:
                    raise KeyError(f"Character {cid} not found.")
                self._send_json(201, item)
                return True

        m = re.fullmatch(r"/api/characters/(\d+)/inventory/restock", path)
        if m and method == "POST":
            cid = int(m.group(1))
            self._send_json(200, store.restock_inventory(cid))
            return True

        m = re.fullmatch(r"/api/inventory/(\d+)/adjust", path)
        if m and method == "POST":
            iid = int(m.group(1))
            body = self._read_json()
            item = store.adjust_inventory_quantity(iid, int(body.get("delta") or 0))
            if not item:
                raise KeyError(f"Inventory item {iid} not found.")
            self._send_json(200, item)
            return True

        m = re.fullmatch(r"/api/inventory/(\d+)", path)
        if m:
            iid = int(m.group(1))
            if method == "PUT":
                upd = store.update_inventory_item(iid, self._read_json())
                if not upd:
                    raise KeyError(f"Inventory item {iid} not found.")
                self._send_json(200, upd)
                return True
            if method == "DELETE":
                if not store.delete_inventory_item(iid):
                    raise KeyError(f"Inventory item {iid} not found.")
                self._send_no_content()
                return True

        # Tools
        m = re.fullmatch(r"/api/characters/(\d+)/tools", path)
        if m:
            cid = int(m.group(1))
            if method == "GET":
                self._send_json(200, store.list_tools(cid))
                return True
            if method == "POST":
                tool = store.create_tool(cid, self._read_json())
                if not tool:
                    raise KeyError(f"Character {cid} not found.")
                self._send_json(201, tool)
                return True

        m = re.fullmatch(r"/api/tools/(\d+)", path)
        if m:
            tid = int(m.group(1))
            if method == "PUT":
                upd = store.update_tool(tid, self._read_json())
                if not upd:
                    raise KeyError(f"Tool {tid} not found.")
                self._send_json(200, upd)
                return True
            if method == "DELETE":
                if not store.delete_tool(tid):
                    raise KeyError(f"Tool {tid} not found.")
                self._send_no_content()
                return True

        # Ad-Hoc 5e Dice Roll
        m = re.fullmatch(r"/api/characters/(\d+)/roll", path)
        if m and method == "POST":
            cid = int(m.group(1))
            if not store.get_character(cid):
                raise KeyError(f"Character {cid} not found.")
            body = self._read_json()
            sb = store.get_or_create_stat_block(cid)
            tool = store.get_tool(int(body["toolId"])) if body.get("toolId") else None
            if tool:
                stat = tool["stat"]
                kind = "attack" if tool["kind"] in ("melee_attack", "ranged_attack", "spell_attack") else (
                    "saving_throw" if tool["kind"] == "saving_throw" else "ability_check"
                )
                req_roll = {
                    "kind": kind,
                    "label": str(body.get("label") or tool["name"]),
                    "stat": stat,
                    "statScore": int(sb.get(stat.lower(), 10)),
                    "proficiencyBonus": sb["proficiencyBonus"],
                    "proficient": bool(tool.get("proficient", True)),
                    "advantage": str(body.get("advantage") or "normal"),
                    "bonus": int(tool.get("attackBonus") or 0) + int(body.get("bonus") or 0),
                    "diceExpression": str(body.get("diceExpression") or "1d20"),
                    "damageExpression": tool.get("damageDice") or "",
                    "damageType": tool.get("damageType") or "",
                    "addStatToDamage": bool(tool.get("addStatToDamage", True)),
                    "flatDamageBonus": int(tool.get("damageBonus") or 0),
                }
            else:
                stat = str(body.get("stat") or "DEX").upper()
                kind = str(body.get("kind") or "ability_check").lower()
                proficient = stat.lower() in (sb.get("savingThrows") or "").lower() if kind == "saving_throw" else False
                req_roll = {
                    "kind": kind,
                    "label": str(body.get("label") or f"{stat} {kind.replace('_', ' ').title()}"),
                    "stat": stat,
                    "statScore": int(sb.get(stat.lower(), 10)),
                    "proficiencyBonus": sb["proficiencyBonus"],
                    "proficient": proficient,
                    "advantage": str(body.get("advantage") or "normal"),
                    "bonus": int(body.get("bonus") or 0),
                    "diceExpression": str(body.get("diceExpression") or "1d20"),
                    "damageExpression": str(body.get("diceExpression") or "") if kind in ("damage", "healing") else "",
                }
            self._send_json(200, roll_request(req_roll))
            return True

        # Decide Turn
        m = re.fullmatch(r"/api/characters/(\d+)/decide", path)
        if m and method == "POST":
            cid = int(m.group(1))
            self._send_json(200, router.decide(cid, self._read_json()))
            return True

        # Decision History
        m = re.fullmatch(r"/api/characters/(\d+)/history", path)
        if m and method == "GET":
            cid = int(m.group(1))
            limit = self._q_int(qs, "limit", 25) or 25
            self._send_json(200, store.list_history(cid, limit))
            return True

        if path == "/api/history" and method == "GET":
            limit = self._q_int(qs, "limit", 60) or 60
            self._send_json(200, store.list_history(None, limit))
            return True

        m = re.fullmatch(r"/api/history/(\d+)", path)
        if m:
            hid = int(m.group(1))
            if method == "PUT":
                upd = store.update_decision_log(hid, self._read_json())
                if not upd:
                    raise KeyError(f"Decision log {hid} not found.")
                self._send_json(200, upd)
                return True
            if method == "DELETE":
                if not store.delete_decision_log(hid):
                    raise KeyError(f"Decision log {hid} not found.")
                self._send_no_content()
                return True

        # Lore Tracker & Export/Import
        if path == "/api/lore":
            if method == "GET":
                cid = self._q_int(qs, "characterId")
                scope = self._q_str(qs, "scope")
                category = self._q_str(qs, "category")
                q = self._q_str(qs, "q")
                self._send_json(200, store.list_lore(character_id=cid, scope=scope, category=category, q=q))
                return True
            if method == "POST":
                body = self._read_json()
                if not str(body.get("title") or "").strip():
                    raise ValueError("Lore title is required.")
                self._send_json(201, store.create_lore(body))
                return True

        if path == "/api/lore/route" and method == "POST":
            self._send_json(200, router.route_lore(self._read_json()))
            return True

        if path == "/api/lore/export" and method == "GET":
            bundle = store.export_lore_bundle()
            payload = json.dumps(bundle, indent=2, ensure_ascii=False).encode("utf-8")
            self._send_bytes(
                200,
                payload,
                "application/json; charset=utf-8",
                {"Content-Disposition": 'attachment; filename="dnd-campaign-lore.json"'},
            )
            return True

        if path == "/api/lore/import" and method == "POST":
            summary = store.import_lore_bundle(self._read_json())
            self._send_json(200, {"imported": summary, "lorePath": str(store.path)})
            return True

        m = re.fullmatch(r"/api/lore/(\d+)", path)
        if m:
            lid = int(m.group(1))
            if method == "PUT":
                upd = store.update_lore(lid, self._read_json())
                if not upd:
                    raise KeyError(f"Lore entry {lid} not found.")
                self._send_json(200, upd)
                return True
            if method == "DELETE":
                if not store.delete_lore(lid):
                    raise KeyError(f"Lore entry {lid} not found.")
                self._send_no_content()
                return True

        # Live Scene Listen
        if path == "/api/scene/listen" and method == "POST":
            self._send_json(200, router.evaluate_scene_listen(self._read_json()))
            return True

        # Campaign Timeline Scenes & Events
        if path == "/api/timeline/scenes":
            if method == "GET":
                self._send_json(200, store.list_scenes())
                return True
            if method == "POST":
                self._send_json(201, store.create_scene(self._read_json()))
                return True

        m = re.fullmatch(r"/api/timeline/scenes/(\d+)", path)
        if m:
            sid = int(m.group(1))
            if method == "PUT":
                upd = store.update_scene(sid, self._read_json())
                if not upd:
                    raise KeyError(f"Scene {sid} not found.")
                self._send_json(200, upd)
                return True
            if method == "DELETE":
                if not store.delete_scene(sid):
                    raise KeyError(f"Scene {sid} not found.")
                self._send_no_content()
                return True

        m = re.fullmatch(r"/api/timeline/scenes/(\d+)/activate", path)
        if m and method == "POST":
            sid = int(m.group(1))
            sc = store.set_active_scene(sid)
            if not sc:
                raise KeyError(f"Scene {sid} not found.")
            self._send_json(200, sc)
            return True

        m = re.fullmatch(r"/api/timeline/scenes/(\d+)/npcs/(\d+)", path)
        if m:
            sid, cid = int(m.group(1)), int(m.group(2))
            if method == "POST":
                res = store.add_npc_to_scene(sid, cid, self._read_json())
                if not res:
                    raise KeyError("Scene or character not found.")
                self._send_json(200, {"scene": res[0], "timelineEvent": res[1]})
                return True
            if method == "DELETE":
                inp = {"inGameTime": self._q_str(qs, "inGameTime") or "", "note": self._q_str(qs, "note") or ""}
                res = store.remove_npc_from_scene(sid, cid, inp)
                if not res:
                    raise KeyError("Scene or character not found.")
                self._send_json(200, {"scene": res[0], "timelineEvent": res[1]})
                return True

        m = re.fullmatch(r"/api/timeline/scenes/(\d+)/initiative", path)
        if m and method == "POST":
            self._send_json(200, router.roll_scene_initiative(int(m.group(1))))
            return True

        m = re.fullmatch(r"/api/timeline/scenes/(\d+)/reset", path)
        if m and method == "POST":
            self._send_json(200, router.reset_scene_npcs(int(m.group(1)), self._read_json()))
            return True

        if path == "/api/timeline/events":
            if method == "GET":
                sid = self._q_int(qs, "sceneId")
                limit = self._q_int(qs, "limit", 100) or 100
                self._send_json(200, store.list_timeline_events(sid, limit))
                return True
            if method == "POST":
                self._send_json(201, store.create_timeline_event(self._read_json()))
                return True

        m = re.fullmatch(r"/api/timeline/events/(\d+)", path)
        if m:
            eid = int(m.group(1))
            if method == "PUT":
                upd = store.update_timeline_event(eid, self._read_json())
                if not upd:
                    raise KeyError(f"Timeline event {eid} not found.")
                self._send_json(200, upd)
                return True
            if method == "DELETE":
                if not store.delete_timeline_event(eid):
                    raise KeyError(f"Timeline event {eid} not found.")
                self._send_no_content()
                return True

        if path == "/api/timeline/step" and method == "POST":
            self._send_json(200, router.run_campaign_timeline_step(self._read_json()))
            return True

        # Party Roster
        if path == "/api/party":
            if method == "GET":
                self._send_json(200, store.list_party_members())
                return True
            if method == "POST":
                body = self._read_json()
                if not str(body.get("name") or "").strip():
                    raise ValueError("Party member name is required.")
                self._send_json(201, store.create_party_member(body))
                return True

        if path == "/api/party/seed-starlight" and method == "POST":
            self._send_json(200, store.seed_starlight_party())
            return True

        m = re.fullmatch(r"/api/party/(\d+)", path)
        if m:
            pid = int(m.group(1))
            if method == "PUT":
                upd = store.update_party_member(pid, self._read_json())
                if not upd:
                    raise KeyError(f"Party member {pid} not found.")
                self._send_json(200, upd)
                return True
            if method == "DELETE":
                if not store.delete_party_member(pid):
                    raise KeyError(f"Party member {pid} not found.")
                self._send_no_content()
                return True

        m = re.fullmatch(r"/api/party/(\d+)/hp", path)
        if m and method == "POST":
            pid = int(m.group(1))
            body = self._read_json()
            pm = store.adjust_party_hp(pid, delta=body.get("delta"), current_hp=body.get("currentHp"))
            if not pm:
                raise KeyError(f"Party member {pid} not found.")
            self._send_json(200, pm)
            return True

        m = re.fullmatch(r"/api/party/(\d+)/conditions", path)
        if m and method == "PUT":
            pid = int(m.group(1))
            body = self._read_json()
            pm = store.update_party_conditions(pid, list(body.get("conditions") or []))
            if not pm:
                raise KeyError(f"Party member {pid} not found.")
            self._send_json(200, pm)
            return True

        # Playtest Lab
        if path == "/api/playtest/scenarios":
            if method == "GET":
                self._send_json(200, store.list_playtest_scenarios())
                return True
            if method == "POST":
                self._send_json(201, store.create_playtest_scenario(self._read_json()))
                return True

        m = re.fullmatch(r"/api/playtest/scenarios/(\d+)", path)
        if m:
            sid = int(m.group(1))
            if method == "PUT":
                upd = store.update_playtest_scenario(sid, self._read_json())
                if not upd:
                    raise KeyError(f"Playtest scenario {sid} not found.")
                self._send_json(200, upd)
                return True
            if method == "DELETE":
                if not store.delete_playtest_scenario(sid):
                    raise KeyError(f"Playtest scenario {sid} not found.")
                self._send_no_content()
                return True

        if path == "/api/playtest/seed-lore" and method == "POST":
            self._send_json(200, router.seed_lore_playtest_scenario())
            return True

        if path == "/api/playtest/run" and method == "POST":
            self._send_json(200, router.run_playtest(self._read_json()))
            return True

        # Campaign Event Graph & Party Movement
        if path == "/api/campaign/graph" and method == "GET":
            self._send_json(200, store.get_campaign_graph_snapshot())
            return True

        if path == "/api/campaign/nodes" and method == "POST":
            self._send_json(201, store.create_graph_node(self._read_json()))
            return True

        m = re.fullmatch(r"/api/campaign/nodes/(\d+)", path)
        if m:
            nid = int(m.group(1))
            if method == "PUT":
                upd = store.update_graph_node(nid, self._read_json())
                if not upd:
                    raise KeyError(f"Campaign graph node {nid} not found.")
                self._send_json(200, upd)
                return True
            if method == "DELETE":
                if not store.delete_graph_node(nid):
                    raise KeyError(f"Campaign graph node {nid} not found.")
                self._send_no_content()
                return True

        if path == "/api/campaign/edges/toggle" and method == "POST":
            body = self._read_json()
            node = store.toggle_graph_edge(int(body.get("parentId") or 0), int(body.get("childId") or 0))
            if not node:
                raise ValueError("Invalid parentId or childId for campaign graph edge.")
            self._send_json(200, node)
            return True

        m = re.fullmatch(r"/api/campaign/nodes/(\d+)/sync-lore", path)
        if m and method == "POST":
            nid = int(m.group(1))
            body = self._read_json()
            count = store.sync_node_lore_pins(nid, bool(body.get("pinned", True)))
            self._send_json(200, {"nodeId": nid, "updatedLoreCount": count})
            return True

        if path == "/api/campaign/move" and method == "POST":
            self._send_json(200, store.move_party(self._read_json()))
            return True

        m = re.fullmatch(r"/api/campaign/movements/(\d+)", path)
        if m and method == "DELETE":
            if not store.delete_party_movement(int(m.group(1))):
                raise KeyError(f"Party movement {m.group(1)} not found.")
            self._send_no_content()
            return True

        if path == "/api/campaign/seed-lore-graph" and method == "POST":
            self._send_json(200, store.seed_canon_campaign_graph())
            return True

        return False
