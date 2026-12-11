"""Terminal CLI entry point for Decisions & Dragons local server."""

from __future__ import annotations

import argparse
import json
import os
import signal
import sys
import threading
import webbrowser
from pathlib import Path

from . import __version__
from .d3_engine import create_d3_engine
from .router import NpcRouterService
from .server import DecisionsServer
from .store import JsonLoreStore


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="decisions-and-dragons",
        description="Run the Decisions & Dragons local web UI, Decision 3.0 model, 5e dice roller, and JSON lore tracker.",
    )
    p.add_argument("--host", default=os.environ.get("DND_HOST", "127.0.0.1"), help="Bind host address (default: 127.0.0.1).")
    p.add_argument("--port", type=int, default=int(os.environ.get("DND_PORT", "8765")), help="Bind TCP port (default: 8765).")
    p.add_argument(
        "--lore",
        default=os.environ.get("DND_LORE_FILE", "campaign-lore.json"),
        help="Path to the campaign lore JSON file (default: ./campaign-lore.json).",
    )
    p.add_argument(
        "--import-lore",
        default=None,
        help="Import an existing exported lore JSON file into --lore on startup.",
    )
    p.add_argument(
        "--engine",
        choices=("auto", "local", "remote", "heuristic"),
        default=os.environ.get("DND_ENGINE", "auto"),
        help="Decision engine mode: auto, local (PyTorch D3), remote (--d3-url), or heuristic (zero-dep fallback).",
    )
    p.add_argument(
        "--model",
        default=os.environ.get("DND_D3_MODEL"),
        help="Local D3 model directory or Hugging Face repo ID (for example: vllm-sr/d3-edge).",
    )
    p.add_argument(
        "--device",
        default=os.environ.get("DND_D3_DEVICE", "auto"),
        help="PyTorch device for local D3 inference: auto, cuda, mps, or cpu.",
    )
    p.add_argument(
        "--d3-url",
        default=os.environ.get("DND_D3_URL"),
        help="Remote Decision 3.0 server base URL (for example: http://127.0.0.1:11450).",
    )
    p.add_argument("--open", action="store_true", dest="open_browser", help="Open the web interface in your default browser.")
    p.add_argument("--no-seed", action="store_true", help="Do not seed a starter NPC when creating a new lore JSON file.")
    p.add_argument("--quiet", action="store_true", help="Suppress per-request HTTP access logs.")
    p.add_argument("--version", action="version", version=f"decisions-and-dragons {__version__}")
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)

    lore_path = Path(args.lore).expanduser().resolve()
    store = JsonLoreStore(lore_path, seed_if_empty=not args.no_seed and not args.import_lore)

    if args.import_lore:
        imp_path = Path(args.import_lore).expanduser().resolve()
        if not imp_path.is_file():
            print(f"[error] Import file not found: {imp_path}", file=sys.stderr)
            return 2
        raw = json.loads(imp_path.read_text(encoding="utf-8"))
        summary = store.import_lore_bundle(raw)
        print(
            f"[lore] Imported {summary['characters']} NPCs, {summary['loreEntries']} lore entries, "
            f"{summary['partyMembers']} party members, {summary['campaignGraphNodes']} graph nodes -> {lore_path}"
        )

    engine = create_d3_engine(
        engine_mode=args.engine,
        model_spec=args.model,
        device=args.device,
        d3_url=args.d3_url,
    )
    health = engine.health()
    router = NpcRouterService(store, engine)

    server = DecisionsServer((args.host, args.port), store, engine, router, quiet=args.quiet)
    display_host = "127.0.0.1" if args.host in ("0.0.0.0", "::") else args.host
    url = f"http://{display_host}:{server.server_address[1]}"

    print("=" * 64)
    print(f" Decisions & Dragons v{__version__} (Local Terminal Server)")
    print("=" * 64)
    print(f" Web UI    : {url}")
    print(f" Lore JSON : {store.path}")
    print(f" D3 Engine : {health.get('mode')} | {health.get('model')} ({health.get('device')})")
    if health.get("error"):
        print(f" D3 Notice : {health['error']}")
    print(" Press Ctrl+C to stop the server.")
    print("=" * 64)
    sys.stdout.flush()

    if args.open_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()

    stop_event = threading.Event()

    def _handle_sig(_signum: int, _frame: object) -> None:
        stop_event.set()
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGINT, _handle_sig)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, _handle_sig)

    try:
        server.serve_forever(poll_interval=0.4)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        print("\n[server] Stopped cleanly.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
