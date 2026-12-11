# Decisions & Dragons

![version](https://img.shields.io/badge/version-1.0.0-2ea043)

Decisions & Dragons is a local tabletop campaign console and NPC decision server. It runs in a terminal on Windows, Linux, and macOS, hosts the web interface, runs the Decision 3.0 model, rolls real D&D 5e dice in Python, and saves all campaign and character lore to one JSON file.

## Features

- **Single-process local server**: Serves the built React web interface, REST API (`/api/*`), and OpenAI Decisions endpoint (`/v1/decisions`) from one Python process.
- **Cross-platform terminal support**: Runs on Windows (CMD or PowerShell), Linux, and macOS with Python 3.10+.
- **Decision 3.0 engine**:
  - **Local neural model**: Loads a local Decision 3.0 directory (for example, `d3-dnd`) or downloads `vllm-sr/d3-edge` from Hugging Face on `cuda`, `mps`, or `cpu`.
  - **Remote D3 server**: Connects to an existing Decision 3.0 server with `--d3-url`.
  - **Zero-dependency heuristic fallback**: Starts immediately with no extra Python packages when PyTorch is not installed.
- **Hidden physical-state pre-pass**: Checks `restrained`, `disarmed`, `incapacitated`, `silenced`, and `prone` before each NPC turn.
- **Python 5e dice engine**: Rolls real `d20` attacks, skill checks (with proficiency), saving throws, initiative, damage, and healing with advantage or disadvantage.
- **Atomic JSON lore tracking**: Saves all NPCs, decision trees, stat blocks, inventory, party members, campaign event graph, party movement history, scenes, timeline events, and decision logs to one human-readable JSON file (`campaign-lore.json`).
- **Import and Export Lore JSON**: Import or export full campaign snapshots from the browser UI or CLI (`--import-lore`).

## Quick Start

### 1. Clone the repository

```sh
git clone https://github.com/johnchowell/decisions-and-dragons.git
cd decisions-and-dragons
```

### 2. Start the server in your terminal

**Linux / macOS:**

```sh
./start.sh --open
```

**Windows (Command Prompt):**

```bat
start.bat --open
```

**Windows (PowerShell):**

```powershell
.\start.ps1 --open
```

**Or run directly with Python on any OS:**

```sh
python -m decisions_and_dragons --open
```

Open `http://127.0.0.1:8765` in your browser. Your campaign state saves automatically to `./campaign-lore.json`.

## Running the Neural Decision 3.0 Model Locally

To run the neural Decision 3.0 model in-process (CUDA, Apple Silicon MPS, or CPU), install the optional `[d3]` dependencies into a virtual environment:

**Linux / macOS:**

```sh
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[d3]"
decisions-and-dragons --model vllm-sr/d3-edge --open
```

**Windows (PowerShell):**

```powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e ".[d3]"
decisions-and-dragons --model vllm-sr/d3-edge --open
```

If you have a fine-tuned model folder (such as `d3-dnd`), pass its folder path:

```sh
decisions-and-dragons --model /path/to/d3-dnd --device auto --open
```

If you already run a Decision 3.0 server on another port or machine, connect to it directly:

```sh
decisions-and-dragons --d3-url http://127.0.0.1:11450 --open
```

## CLI Options

| Flag | Default | Description |
| --- | --- | --- |
| `--host` | `127.0.0.1` | Bind host address (use `0.0.0.0` for LAN access). |
| `--port` | `8765` | Bind TCP port. |
| `--lore` | `campaign-lore.json` | Path to the JSON file that stores all campaign and character lore. |
| `--import-lore` | none | Import an existing exported lore JSON file into `--lore` on startup. |
| `--engine` | `auto` | Engine mode: `auto`, `local`, `remote`, or `heuristic`. |
| `--model` | auto-detect | Local D3 model directory or Hugging Face repo ID (`vllm-sr/d3-edge`). |
| `--device` | `auto` | PyTorch device for local D3 inference: `auto`, `cuda`, `mps`, or `cpu`. |
| `--d3-url` | none | Remote Decision 3.0 HTTP server URL. |
| `--open` | off | Open the web UI in your default browser at startup. |
| `--no-seed` | off | Do not create a starter NPC when initializing a new lore JSON file. |
| `--quiet` | off | Suppress per-request HTTP access logs. |

## Rebuilding the Web UI (Optional)

Pre-built static UI assets are included in `decisions_and_dragons/static/`, so Node.js is not required to run the server. To modify and rebuild the React frontend:

```sh
cd frontend
npm install
npm run build
```

## Running Tests

```sh
python -m unittest discover -s tests -v
```

## License

See [LICENSE](LICENSE).
