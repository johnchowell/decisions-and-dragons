"""Cross-platform Decision 3.0 inference engine (local PyTorch/HuggingFace, remote HTTP, or lightweight heuristic)."""

from __future__ import annotations

import json
import math
import os
import re
import sys
import threading
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any


def default_model_cache_dir() -> Path:
    """Return a cross-platform cache directory for downloaded D3 models."""
    if sys.platform == "win32":
        base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(base) / "decisions-and-dragons" / "models"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "decisions-and-dragons" / "models"
    xdg = os.environ.get("XDG_DATA_HOME") or str(Path.home() / ".local" / "share")
    return Path(xdg) / "decisions-and-dragons" / "models"


def detect_torch_device(preferred: str = "auto") -> str:
    if preferred and preferred.lower() != "auto":
        return preferred
    try:
        import torch  # type: ignore[import-not-found]
        if torch.cuda.is_available():
            return "cuda"
        if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
            return "mps"
    except Exception:
        pass
    return "cpu"


def _translate_questions(questions: list[dict[str, Any]]) -> tuple[dict[str, dict[str, Any]], list[dict[str, Any]]]:
    d3_questions: dict[str, dict[str, Any]] = {}
    meta: list[dict[str, Any]] = []
    for idx, q in enumerate(questions):
        qtype = q.get("type")
        instructions = str(q.get("instructions") or "").strip()
        key = f"q{idx}"
        name = q.get("name")
        if qtype == "predicate":
            d3_questions[key] = {"type": "noul", "instructions": instructions}
            meta.append({"key": key, "name": name, "type": "predicate"})
        elif qtype == "choice":
            choices = q.get("choices") or []
            criteria: dict[str, str | None] = {}
            orig_values: dict[str, Any] = {}
            for c in choices:
                val = c["value"]
                skey = str(val)
                desc = c.get("description")
                criteria[skey] = None if desc is None else str(desc)
                orig_values[skey] = val
            d3_questions[key] = {
                "type": "choice",
                "instructions": instructions,
                "criteria": criteria,
            }
            meta.append({"key": key, "name": name, "type": "choice", "orig_values": orig_values})
        elif qtype == "score":
            levels = q.get("levels") or []
            labels = [str(lvl.get("description") or lvl.get("label") or i) for i, lvl in enumerate(levels)]
            d3_questions[key] = {"type": "score", "instructions": instructions, "criteria": labels}
            meta.append({"key": key, "name": name, "type": "score", "levels": levels})
    return d3_questions, meta


def _translate_answers(d3_result: dict[str, Any], meta: list[dict[str, Any]], model_name: str) -> dict[str, Any]:
    raw_answers = d3_result.get("answers", {})
    answers: list[dict[str, Any]] = []
    for item in meta:
        key = item["key"]
        name = item["name"]
        qtype = item["type"]
        ans = raw_answers.get(key)
        if not isinstance(ans, dict) or "error" in ans:
            answers.append({"type": "refusal", "name": name})
            continue
        if qtype == "predicate":
            answers.append({"type": "predicate", "name": name, "probability": float(ans.get("noul", 0.0))})
        elif qtype == "choice":
            orig_values = item["orig_values"]
            probs = [
                {"value": orig_values.get(skey, skey), "probability": float(prob)}
                for skey, prob in (ans.get("probabilities") or {}).items()
            ]
            probs.sort(key=lambda p: p["probability"], reverse=True)
            chosen_key = ans.get("choice")
            chosen_val = orig_values.get(chosen_key, chosen_key) if chosen_key is not None else (probs[0]["value"] if probs else "")
            top_prob = probs[0]["probability"] if probs else float(ans.get("confidence", 0.0))
            answers.append({
                "type": "choice",
                "name": name,
                "choice": chosen_val,
                "confidence": float(ans.get("confidence", top_prob)),
                "probabilities": probs,
            })
        elif qtype == "score":
            answers.append({
                "type": "score",
                "name": name,
                "score": float(ans.get("score", 0.0)),
                "confidence": float(ans.get("confidence", 0.0)),
            })
    return {"model": model_name, "answers": answers}


class BaseD3Engine:
    mode: str = "base"
    model_name: str = "d3"
    device: str = "cpu"
    endpoint: str = "local"

    def health(self) -> dict[str, Any]:
        return {
            "ok": True,
            "status": "ready",
            "model": self.model_name,
            "device": self.device,
            "mode": self.mode,
            "endpoint": self.endpoint,
            "modalities": ["text"],
            "error": None,
        }

    def decide(self, state_input: str, questions: list[dict[str, Any]]) -> dict[str, Any]:
        raise NotImplementedError


class LocalD3Engine(BaseD3Engine):
    """In-process Decision 3.0 engine loading a local folder or HuggingFace model repo."""

    mode = "local"

    def __init__(
        self,
        model_spec: str,
        device: str = "auto",
        batch_size: int = 1,
        verify: str = "none",
        model_name: str | None = None,
    ) -> None:
        self._lock = threading.Lock()
        self.device = detect_torch_device(device)
        resolved_dir = self._resolve_model_dir(model_spec)
        self.endpoint = str(resolved_dir)
        self.model_name = model_name or (
            model_spec if "/" in model_spec and not Path(model_spec).exists() else f"local/{resolved_dir.name}"
        )

        dir_str = str(resolved_dir)
        if dir_str not in sys.path:
            sys.path.insert(0, dir_str)
        from d3_runtime import D3  # type: ignore[import-not-found]

        self._model = D3.from_pretrained(
            dir_str,
            device=self.device,
            batch_size=batch_size,
            verify=verify,
            model_name=self.model_name,
        )
        if self.device != "cpu":
            try:
                self._model.warmup()
            except Exception:
                pass

    @staticmethod
    def _resolve_model_dir(model_spec: str) -> Path:
        p = Path(model_spec).expanduser()
        if p.exists() and p.is_dir():
            return p.resolve()
        # Treat as HuggingFace repo ID (e.g. vllm-sr/d3-edge) and download into cross-platform cache
        from huggingface_hub import snapshot_download  # type: ignore[import-not-found]

        cache_dir = default_model_cache_dir() / model_spec.replace("/", "__")
        cache_dir.parent.mkdir(parents=True, exist_ok=True)
        print(f"[d3] Downloading or verifying HuggingFace model '{model_spec}' -> {cache_dir} ...", flush=True)
        local_path = snapshot_download(repo_id=model_spec, local_dir=str(cache_dir))
        return Path(local_path).resolve()

    def decide(self, state_input: str, questions: list[dict[str, Any]]) -> dict[str, Any]:
        d3_questions, meta = _translate_questions(questions)
        with self._lock:
            result = self._model.system_one(state=state_input, questions=d3_questions)
        return _translate_answers(result, meta, self.model_name)


class RemoteD3Engine(BaseD3Engine):
    """HTTP client talking to an already-running OpenAI Decisions D3 server."""

    mode = "remote"

    def __init__(self, base_url: str, timeout: float = 45.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.endpoint = self.base_url
        self.timeout = timeout
        self.model_name = "vllm-sr/d3-dnd"
        self.device = "remote"
        try:
            h = self.health()
            if h.get("model"):
                self.model_name = str(h["model"])
            if h.get("device"):
                self.device = str(h["device"])
        except Exception:
            pass

    def health(self) -> dict[str, Any]:
        try:
            req = urllib.request.Request(f"{self.base_url}/health", method="GET")
            with urllib.request.urlopen(req, timeout=4.0) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            return {
                "ok": True,
                "status": data.get("status", "ready"),
                "model": data.get("model", self.model_name),
                "device": data.get("device", self.device),
                "mode": self.mode,
                "endpoint": self.base_url,
                "modalities": data.get("modalities", ["text"]),
                "error": None,
            }
        except Exception as exc:
            return {
                "ok": False,
                "status": "unreachable",
                "model": self.model_name,
                "device": self.device,
                "mode": self.mode,
                "endpoint": self.base_url,
                "modalities": ["text"],
                "error": str(exc),
            }

    def decide(self, state_input: str, questions: list[dict[str, Any]]) -> dict[str, Any]:
        payload = json.dumps({"input": state_input, "questions": questions}).encode("utf-8")
        req = urllib.request.Request(
            f"{self.base_url}/v1/decisions",
            data=payload,
            method="POST",
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=self.timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        # Normalize choiceProbabilities vs probabilities
        for ans in data.get("answers", []):
            if ans.get("type") == "choice" and "probabilities" not in ans and "choice_probabilities" in ans:
                ans["probabilities"] = ans["choice_probabilities"]
        return data


TOKEN_RE = re.compile(r"[a-z0-9']+")
STOP_WORDS = {
    "the", "and", "for", "with", "that", "this", "from", "into", "onto", "when", "what",
    "who", "where", "they", "them", "their", "his", "her", "him", "she", "you", "your",
    "are", "was", "were", "has", "have", "had", "not", "but", "all", "can", "will", "just",
    "does", "about", "there", "here", "then", "than", "over", "under", "still", "only",
}


def _tokens(text: str) -> set[str]:
    return {
        t[:6] if len(t) > 6 else t
        for t in TOKEN_RE.findall(text.lower())
        if len(t) >= 3 and t not in STOP_WORDS
    }


class HeuristicD3Engine(BaseD3Engine):
    """Zero-dependency fallback decision engine when PyTorch / neural D3 is not installed yet."""

    mode = "heuristic"

    def __init__(self) -> None:
        self.model_name = "local-heuristic (install .[d3] for neural D3)"
        self.device = "cpu"
        self.endpoint = "in-process"

    def decide(self, state_input: str, questions: list[dict[str, Any]]) -> dict[str, Any]:
        # Prioritize CURRENT SITUATION line when present
        sit_line = state_input
        for line in state_input.splitlines():
            if line.startswith("CURRENT SITUATION:"):
                sit_line = line.split(":", 1)[1].strip()
                break
        lower = sit_line.lower()
        sit_toks = _tokens(sit_line)
        full_toks = _tokens(state_input)

        answers: list[dict[str, Any]] = []
        for q in questions:
            qtype = q.get("type")
            name = q.get("name") or ""
            if qtype == "predicate":
                prob = self._score_predicate(name, lower, sit_toks, str(q.get("instructions") or ""))
                answers.append({"type": "predicate", "name": name, "probability": prob})
            elif qtype == "choice":
                answers.append(self._score_choice(name, lower, sit_toks, full_toks, q.get("choices") or []))
            elif qtype == "score":
                answers.append({"type": "score", "name": name, "score": 0.5, "confidence": 0.5})
        return {"model": self.model_name, "answers": answers}

    @staticmethod
    def _score_predicate(name: str, lower: str, sit_toks: set[str], instructions: str) -> float:
        patterns: dict[str, tuple[str, ...]] = {
            "add_restrained": ("tied down", "strapped", "bound", "shackled", "pinned", "grappled", "iron restraints", "restraints"),
            "add_disarmed": ("disarmed", "confiscate", "knocked away", "loses weapon", "weapon taken", "drops weapon"),
            "add_incapacitated": ("unconscious", "paralyzed", "stunned", "knocked out", "petrified"),
            "add_silenced": ("gagged", "cloth gag", "silenced", "stuffed in", "cannot speak"),
            "add_prone": ("knocked prone", "slams flat", "slams him flat", "sweeps legs", "tripped", "flat on the floor"),
            "clear_restrained": ("untie", "slices the", "cuts the", "freeing", "released", "freed from"),
            "clear_disarmed": ("tosses", "hands back", "picks up", "retrieves", "weapon back"),
            "clear_incapacitated": ("wakes up", "cured", "regains consciousness"),
            "clear_silenced": ("removes gag", "ungagged"),
            "clear_prone": ("stands up", "gets to feet", "back up"),
        }
        if name in patterns:
            if any(p in lower for p in patterns[name]):
                return 0.92
            return 0.04
        if name == "covered_by_canon":
            return 0.78 if len(sit_toks) >= 2 else 0.25
        if name == "involves_npc":
            inst_toks = _tokens(instructions)
            overlap = len(sit_toks & inst_toks)
            return min(0.95, 0.20 + overlap * 0.22)
        if name == "wants_combat":
            combat_words = ("attack", "bandit", "weapon", "sword", "shoot", "fire", "ambush", "combat", "fight", "charge", "laser")
            return 0.88 if any(w in lower for w in combat_words) else 0.08
        inst_toks = _tokens(instructions)
        overlap = len(sit_toks & inst_toks)
        return min(0.92, 0.10 + overlap * 0.18)

    @staticmethod
    def _score_choice(
        name: str,
        lower: str,
        sit_toks: set[str],
        full_toks: set[str],
        choices: list[dict[str, Any]],
    ) -> dict[str, Any]:
        if name == "state_change":
            checks = [
                ("freed", ("untie", "slices", "freeing", "freed", "weapon back", "stands up")),
                ("restrained", ("tied down", "strapped", "bound", "shackled", "pinned", "iron restraints")),
                ("disarmed", ("disarmed", "confiscate", "knocks weapon", "weapon taken")),
                ("incapacitated", ("unconscious", "paralyzed", "stunned", "knocked out")),
                ("silenced", ("gagged", "cloth gag", "silenced")),
                ("prone", ("knocked prone", "slams flat", "slams him flat", "sweeps", "flat onto the")),
            ]
            hit = "none"
            for val, keys in checks:
                if any(k in lower for k in keys):
                    hit = val
                    break
            probs = [
                {"value": c["value"], "probability": 0.90 if c["value"] == hit else 0.10 / max(1, len(choices) - 1)}
                for c in choices
            ]
            probs.sort(key=lambda p: p["probability"], reverse=True)
            return {"type": "choice", "name": name, "choice": hit, "confidence": 0.90, "probabilities": probs}

        if name == "combat_status":
            calm = ("threat has left", "peacefully", "calms down", "head home", "market day is over", "power down", "safely returns", "surrender", "quiet lab", "harmless")
            active = ("attack", "bandit", "weapon", "shoot", "fire", "ambush", "charge", "sword", "cutlass", "robot", "laser", "rob")
            is_out = any(w in lower for w in calm) and not any(w in lower for w in ("charge", "lunges", "swinging"))
            if not is_out and not any(w in lower for w in active):
                is_out = True
            out_p = 0.92 if is_out else 0.08
            probs = [
                {"value": "out_of_combat", "probability": out_p},
                {"value": "active_combat", "probability": 1.0 - out_p},
            ]
            probs.sort(key=lambda p: p["probability"], reverse=True)
            return {"type": "choice", "name": name, "choice": probs[0]["value"], "confidence": probs[0]["probability"], "probabilities": probs}

        raw_scores: list[tuple[Any, float]] = []
        for c in choices:
            val = c["value"]
            desc = str(c.get("description") or "")
            val_toks = _tokens(str(val))
            desc_toks = _tokens(desc)
            # Extract WHEN clause for higher match priority
            when_part = desc.split("WHEN:", 1)[1] if "WHEN:" in desc else desc
            when_toks = _tokens(when_part)

            score = (
                2.2 * len(sit_toks & val_toks)
                + 1.8 * len(sit_toks & when_toks)
                + 0.8 * len(sit_toks & desc_toks)
                + 0.15 * len(full_toks & val_toks)
            )
            # Normalize lightly by option length so verbose descriptions don't dominate
            denom = math.sqrt(max(4, len(desc_toks)))
            raw_scores.append((val, score / denom))

        # Softmax with temperature 0.45
        temp = 0.45
        max_s = max((s for _, s in raw_scores), default=0.0)
        exps = [(v, math.exp((s - max_s) / temp)) for v, s in raw_scores]
        total = sum(e for _, e in exps) or 1.0
        probs = [{"value": v, "probability": e / total} for v, e in exps]
        probs.sort(key=lambda p: p["probability"], reverse=True)
        top = probs[0] if probs else {"value": "", "probability": 0.0}
        return {
            "type": "choice",
            "name": name,
            "choice": top["value"],
            "confidence": top["probability"],
            "probabilities": probs,
        }


def _probe_remote_d3(url: str) -> bool:
    try:
        req = urllib.request.Request(f"{url.rstrip('/')}/health", method="GET")
        with urllib.request.urlopen(req, timeout=1.5) as resp:
            return resp.status == 200
    except Exception:
        return False


def create_d3_engine(
    *,
    engine_mode: str = "auto",
    model_spec: str | None = None,
    d3_url: str | None = None,
    device: str = "auto",
) -> BaseD3Engine:
    """Create the best available D3 engine for this machine."""
    mode = (engine_mode or "auto").strip().lower()

    if mode == "heuristic":
        return HeuristicD3Engine()

    if mode == "remote" or d3_url:
        target = d3_url or "http://127.0.0.1:11450"
        return RemoteD3Engine(target)

    if mode == "local":
        spec = model_spec or _discover_local_model_dir() or "vllm-sr/d3-edge"
        return LocalD3Engine(spec, device=device)

    # Auto mode:
    # 1. Explicit --model -> load in-process
    if model_spec:
        try:
            return LocalD3Engine(model_spec, device=device)
        except Exception as exc:
            print(f"[warn] Could not load local D3 model '{model_spec}': {exc}", flush=True)
            print("[warn] Falling back to lightweight heuristic engine. Install neural extras with: pip install -e '.[d3]'", flush=True)
            return HeuristicD3Engine()

    # 2. Detect already-running local D3 HTTP server (e.g., d3-dnd on :11450 or d3-edge on :11448)
    for candidate_url in ("http://127.0.0.1:11450", "http://127.0.0.1:11448"):
        if _probe_remote_d3(candidate_url):
            print(f"[d3] Connected to running D3 server at {candidate_url}", flush=True)
            return RemoteD3Engine(candidate_url)

    # 3. Try local model directory if present and torch is installed
    discovered = _discover_local_model_dir()
    if discovered:
        try:
            return LocalD3Engine(discovered, device=device)
        except Exception as exc:
            print(f"[warn] Found local model at {discovered}, but could not load it ({exc}).", flush=True)

    # 4. Graceful zero-dependency fallback
    print("[d3] Running in lightweight heuristic mode (no local D3 server or PyTorch model detected).", flush=True)
    print("[d3] To run the neural Decision 3.0 model locally: pip install -e '.[d3]' && decisions-and-dragons --model vllm-sr/d3-edge", flush=True)
    return HeuristicD3Engine()


def _discover_local_model_dir() -> str | None:
    candidates = [
        Path.cwd() / "models" / "d3-dnd",
        Path.cwd() / "models" / "d3-edge",
        Path.home() / ".local" / "share" / "dnd" / "d3-dnd",
        default_model_cache_dir() / "d3-dnd",
        default_model_cache_dir() / "vllm-sr__d3-edge",
    ]
    for p in candidates:
        if p.exists() and (p / "d3_runtime.py").exists():
            return str(p)
    return None
