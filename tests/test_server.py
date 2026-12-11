"""End-to-end tests for Decisions & Dragons local JSON server, API, D3 engine, and static SPA."""

from __future__ import annotations

import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from decisions_and_dragons.d3_engine import HeuristicD3Engine
from decisions_and_dragons.router import NpcRouterService
from decisions_and_dragons.server import DecisionsServer
from decisions_and_dragons.store import JsonLoreStore


class HttpClient:
    def __init__(self, base_url: str) -> None:
        self.base_url = base_url.rstrip("/")

    def request(self, method: str, path: str, body: dict[str, Any] | None = None) -> tuple[int, Any]:
        data = None if body is None else json.dumps(body).encode("utf-8")
        headers = {"Content-Type": "application/json"} if data is not None else {}
        req = urllib.request.Request(f"{self.base_url}{path}", data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=10.0) as resp:
                raw = resp.read()
                ctype = resp.headers.get("Content-Type", "")
                if resp.status == 204 or not raw:
                    return resp.status, None
                if "application/json" in ctype:
                    return resp.status, json.loads(raw.decode("utf-8"))
                return resp.status, raw.decode("utf-8")
        except urllib.error.HTTPError as err:
            raw = err.read()
            try:
                return err.code, json.loads(raw.decode("utf-8"))
            except Exception:
                return err.code, raw.decode("utf-8", errors="replace")


class DecisionsServerTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_path = Path(self._tmp.name)
        self.lore_file = self.tmp_path / "campaign-lore.json"
        self.store = JsonLoreStore(self.lore_file, seed_if_empty=True)
        self.engine = HeuristicD3Engine()
        self.router = NpcRouterService(self.store, self.engine)
        self.srv = DecisionsServer(("127.0.0.1", 0), self.store, self.engine, self.router, quiet=True)
        port = self.srv.server_address[1]
        self.thread = threading.Thread(target=self.srv.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
        self.thread.start()
        self.client = HttpClient(f"http://127.0.0.1:{port}")

    def tearDown(self) -> None:
        self.srv.shutdown()
        self.srv.server_close()
        self.thread.join(timeout=2.0)
        self._tmp.cleanup()

    def test_static_spa_and_health(self) -> None:
        code, html = self.client.request("GET", "/")
        self.assertEqual(code, 200)
        self.assertIn('<div id="root">', html)

        code, health = self.client.request("GET", "/health")
        self.assertEqual(code, 200)
        self.assertTrue(health["ok"])
        self.assertEqual(health["storage"], "json")
        self.assertEqual(Path(health["lorePath"]), self.lore_file.resolve())

        code, api_health = self.client.request("GET", "/api/health")
        self.assertEqual(code, 200)
        self.assertTrue(api_health["ok"])

        code, status = self.client.request("GET", "/api/status")
        self.assertEqual(code, 200)
        self.assertTrue(status["d3"]["ok"])
        self.assertEqual(status["storageMode"], "json")
        self.assertEqual(Path(status["lorePath"]), self.lore_file.resolve())

    def test_v1_decisions_endpoint(self) -> None:
        code, res = self.client.request("POST", "/v1/decisions", {
            "input": "Bandits draw swords and charge at the tavern bar!",
            "questions": [
                {
                    "type": "choice",
                    "name": "action",
                    "instructions": "Pick the best reaction.",
                    "choices": [
                        {"value": "fight", "description": "WHEN: Bandits draw swords and attack."},
                        {"value": "nap", "description": "WHEN: Quiet afternoon with no customers."},
                    ],
                }
            ],
        })
        self.assertEqual(code, 200)
        self.assertEqual(res["answers"][0]["choice"], "fight")

    def test_character_decide_hidden_prepass_dice_and_reload(self) -> None:
        code, chars = self.client.request("GET", "/api/characters")
        self.assertEqual(code, 200)
        self.assertEqual(len(chars), 1)
        cid = chars[0]["id"]

        # Hidden pre-pass: restrained + disarmed prevents weapon attacks and transitions to Restrained
        code, res = self.client.request("POST", f"/api/characters/{cid}/decide", {
            "situation": "Guards tie Maren Oakshield down with iron restraints and confiscate her weapon.",
        })
        self.assertEqual(code, 200)
        self.assertIn("restrained", res["activeConditions"])
        self.assertIn("disarmed", res["activeConditions"])
        self.assertEqual(res["treeState"]["currentNodeName"], "Restrained")
        self.assertEqual(res["trace"]["lmRoute"], "d3_only")

        # Freeing Maren clears restrained and disarmed
        code, res2 = self.client.request("POST", f"/api/characters/{cid}/decide", {
            "situation": "An ally cuts the ropes freeing Maren and hands back her weapon.",
        })
        self.assertEqual(code, 200)
        self.assertNotIn("restrained", res2["activeConditions"])
        self.assertNotIn("disarmed", res2["activeConditions"])

        # Ad-hoc 5e dice roll with advantage
        code, roll = self.client.request("POST", f"/api/characters/{cid}/roll", {
            "stat": "STR",
            "kind": "ability_check",
            "advantage": "advantage",
            "label": "Break Door",
        })
        self.assertEqual(code, 200)
        self.assertEqual(len(roll["d20Rolls"]), 2)
        self.assertEqual(roll["total"], max(roll["d20Rolls"]) + roll["totalModifier"])

        # Reload from disk into a fresh JsonLoreStore to confirm atomic JSON persistence
        reloaded = JsonLoreStore(self.lore_file, seed_if_empty=False)
        self.assertEqual(len(reloaded.list_characters()), 1)
        self.assertEqual(len(reloaded.list_history(cid, limit=10)), 2)

    def test_campaign_graph_movement_timeline_playtest_and_export_import(self) -> None:
        code, party = self.client.request("POST", "/api/party/seed-starlight", {})
        self.assertEqual(code, 200)
        self.assertGreaterEqual(len(party), 4)

        code, lore = self.client.request("POST", "/api/lore", {
            "characterId": 0,
            "title": "Vault of the Dragon",
            "category": "Secret",
            "content": "The ancient dragon sleeps beneath the northern nebula.",
            "tags": "dragon, vault",
            "pinned": False,
        })
        self.assertEqual(code, 201)
        lore_id = lore["id"]

        code, initial_graph = self.client.request("GET", "/api/campaign/graph")
        self.assertEqual(code, 200)
        initial_nodes = len(initial_graph["nodes"])

        code, n1 = self.client.request("POST", "/api/campaign/nodes", {
            "title": "Hearthstone Arrival",
            "kind": "location",
            "status": "active",
            "locationName": "Millhaven",
            "notesMarkdown": "## Arrival\n- Talk to Maren",
            "linkedLoreIds": [lore_id],
        })
        self.assertEqual(code, 201)

        code, n2 = self.client.request("POST", "/api/campaign/nodes", {
            "title": "Northern Vault Reveal",
            "kind": "twist",
            "status": "planned",
            "locationName": "Northern Nebula",
            "parentIds": [n1["id"]],
            "edgeLabel": "Jump drive",
            "linkedLoreIds": [lore_id],
        })
        self.assertEqual(code, 201)

        code, mv_res = self.client.request("POST", "/api/campaign/move", {
            "toNodeId": n2["id"],
            "partyMemberIds": [party[0]["id"]],
            "travelMethod": "ship",
            "notes": "Scout team jumps ahead.",
            "syncLorePins": True,
        })
        self.assertEqual(code, 200)
        self.assertEqual(mv_res["pinnedLoreCount"], 1)
        self.assertEqual(mv_res["movement"]["toNodeId"], n2["id"])

        # Timeline scene + step + initiative
        code, sc = self.client.request("POST", "/api/timeline/scenes", {
            "title": "Docking Bay",
            "location": "Northern Nebula",
            "activeNpcIds": [1],
        })
        self.assertEqual(code, 201)

        code, init_res = self.client.request("POST", f"/api/timeline/scenes/{sc['id']}/initiative", {})
        self.assertEqual(code, 200)
        self.assertGreaterEqual(len(init_res["order"]), 5)

        code, step_res = self.client.request("POST", "/api/timeline/step", {
            "sceneId": sc["id"],
            "eventText": "Bandits draw weapons in the docking bay!",
            "mode": "all",
            "combatMode": True,
        })
        self.assertEqual(code, 200)
        self.assertEqual(len(step_res["turns"]), 1)

        # Sandboxed playtest
        code, scenario = self.client.request("POST", "/api/playtest/seed-lore", {})
        self.assertEqual(code, 200)
        code, run_res = self.client.request("POST", "/api/playtest/run", {
            "scenarioId": scenario["id"],
            "sandbox": True,
        })
        self.assertEqual(code, 200)
        self.assertGreaterEqual(run_res["totalCount"], 1)
        self.assertTrue(run_res["sandbox"])

        # Lore canon check & live scene listen
        code, lore_route = self.client.request("POST", "/api/lore/route", {"query": "Where is the Vault of the Dragon?"})
        self.assertEqual(code, 200)
        self.assertGreaterEqual(len(lore_route["relevantEntries"]), 1)

        code, listen_res = self.client.request("POST", "/api/scene/listen", {
            "sceneSetting": "Hearthstone Inn",
            "characterIds": [1],
            "latestUtterance": "Hey Maren Oakshield, bandits are storming the door!",
            "autoExecute": True,
        })
        self.assertEqual(code, 200)
        self.assertEqual(len(listen_res["evaluations"]), 1)

        # Export Lore JSON & Import via API into running server
        code, exported = self.client.request("GET", "/api/lore/export")
        self.assertEqual(code, 200)
        self.assertTrue(any(l["title"] == "Vault of the Dragon" for l in exported["loreEntries"]))
        self.assertEqual(len(exported["campaignGraph"]["nodes"]), initial_nodes + 2)

        code, imp_res = self.client.request("POST", "/api/lore/import", exported)
        self.assertEqual(code, 200)
        self.assertEqual(imp_res["imported"]["campaignGraphNodes"], initial_nodes + 2)
        self.assertEqual(imp_res["imported"]["loreEntries"], len(exported["loreEntries"]))


if __name__ == "__main__":
    unittest.main()
