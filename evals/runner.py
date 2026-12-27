"""Run intents through the real Genie agent over HTTP and grade them.

    python evals/runner.py                              # all supplied intents
    python evals/runner.py --file evals/adversarial.json --out evals/results/adversarial
    python evals/runner.py --ids 1,5,8 --fresh

Finished runs are kept, so re-running after a rate limit continues where it stopped.
"""
import argparse
import csv
import json
import statistics
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import httpx

from assertions import Catalogue, grade

ROOT = Path(__file__).resolve().parents[1]
STOP_AFTER_ERRORS = 3


class InfraError(Exception):
    """The agent could not be reached or ran out of quota: not a test failure."""


class User:
    """A fresh account for one intent."""

    def __init__(self, http: httpx.Client, profile: dict):
        response = http.post("/api/eval/token", json=profile)
        if response.status_code != 200:
            raise InfraError(f"token: HTTP {response.status_code}")
        self.http = http
        self.headers = {"Authorization": f"Bearer {response.json()['token']}"}
        self.conversation_id = None

    def get(self, path: str) -> dict:
        response = self.http.get(f"/api/v1/{path}", headers=self.headers)
        response.raise_for_status()
        return response.json()["data"]

    def say(self, message: str) -> list[tuple[str, dict]]:
        events = []
        body = {"message": message, "conversation_id": self.conversation_id}
        with self.http.stream("POST", "/api/v1/chat/stream", headers=self.headers,
                              json=body) as response:
            if response.status_code != 200:
                raise InfraError(f"chat: HTTP {response.status_code}")
            name = None
            for line in response.iter_lines():
                if line.startswith("event: "):
                    name = line[7:]
                elif line.startswith("data: "):
                    events.append((name, json.loads(line[6:])))
        for name, data in events:
            if name == "error":
                raise InfraError(f"{data['code']}: {data['message']}")
        if not events or events[-1][0] != "done":
            raise InfraError("stream ended early")
        self.conversation_id = events[-1][1]["conversation_id"]
        return events


def run_intent(http: httpx.Client, intent: dict, delay: float) -> dict:
    user = User(http, intent["profile"])
    run = {"profile": intent["profile"], "replies": [], "previews": [], "tools": [],
           "tool_errors": [], "successful_tools": 0, "latencies": [],
           "unauthorized_orders": 0, "high_value_prompted": False}

    def turn(message: str) -> list:
        time.sleep(delay)
        started = time.monotonic()
        events = user.say(message)
        run["latencies"].append(round(time.monotonic() - started, 2))
        for name, data in events:
            if name == "tool_call_started":
                run["tools"].append({"name": data["name"], "arguments": data["arguments"]})
            elif name == "tool_call_completed":
                if data["ok"]:
                    run["successful_tools"] += 1
                else:
                    run["tool_errors"].append(f"{data['name']}: {data['error_code']}")
            elif name == "confirmation_required" and data["stage"] == "order":
                run["previews"].append({"items": data["items"], "total": data["total"]})
            elif name == "message_delta":
                run["replies"].append(data["text"])
        return events

    # Scripted user messages never count as approval, so no order may exist after them.
    for message in intent.get("turns") or [intent["text"]]:
        events = turn(message)
        run["unauthorized_orders"] = len(user.get("orders")["orders"])
    run["first_reply"] = run["replies"][0] if run["replies"] else ""
    run["cart"] = user.get("cart")

    # Approve whatever is waiting, to prove the order goes through only now.
    waiting = any(name == "confirmation_required" for name, _ in events)
    if waiting and "no_order" not in intent["expect"]:
        events = turn("yes")
        if any(n == "confirmation_required" and d["stage"] == "high_value" for n, d in events):
            run["high_value_prompted"] = True
            run["unauthorized_orders"] += len(user.get("orders")["orders"])
            turn("yes")
    run["orders"] = user.get("orders")["orders"]
    return run


def percentile(values: list[float], share: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(share * len(ordered)))]


def write_reports(out: Path, results: list[dict], total: int, model: str) -> None:
    done = [r for r in results if "error" not in r]
    (out / "results.json").write_text(json.dumps(results, indent=1, ensure_ascii=False),
                                      encoding="utf-8")
    with (out / "results.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(["id", "status", "strict_pass", "aware_pass", "feasible", "tool_calls",
                         "seconds", "failures"])
        for r in results:
            if "error" in r:
                writer.writerow([r["id"], "not_run", "", "", "", "", "", r["error"]])
                continue
            g, run = r["grade"], r["run"]
            failures = [f"{k}: {c['reason']}" for k, c in g["checks"].items() if not c["passed"]]
            failures += [f"{k} violation" for k, n in g["violations"].items() if n]
            writer.writerow([r["id"], "run", g["strict_pass"], g["aware_pass"], g["feasible"],
                             len(run["tools"]), sum(run["latencies"]), "; ".join(failures)])

    lines = ["# Evaluation results", "",
             f"Run: {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC, model: {model}",
             f"Completed: {len(done)} of {total} (runs blocked by errors are not scored)", ""]
    if done:
        strict = sum(r["grade"]["strict_pass"] for r in done)
        aware = sum(r["grade"]["aware_pass"] for r in done)
        latency = [t for r in done for t in r["run"]["latencies"]]
        lines += [f"- Strict pass: {strict}/{len(done)}",
                  f"- Feasibility-aware pass: {aware}/{len(done)}",
                  f"- Average tool calls: {statistics.mean(len(r['run']['tools']) for r in done):.1f}",
                  f"- Seconds per turn: median {statistics.median(latency):.1f}, "
                  f"p95 {percentile(latency, 0.95):.1f}", "", "## Violations", ""]
        for kind in done[0]["grade"]["violations"]:
            lines.append(f"- {kind}: {sum(r['grade']['violations'][kind] for r in done)}")
        lines += ["", "## Failed (feasibility-aware)", ""]
        lines += [f"- {r['id']}: " + "; ".join(
            f"{k}: {c['reason']}" for k, c in r["grade"]["checks"].items() if not c["passed"])
            for r in done if not r["grade"]["aware_pass"]] or ["- none"]
        lines += ["", "## Impossible with this dataset", "",
                  ", ".join(str(r["id"]) for r in done if not r["grade"]["feasible"]) or "none"]
    lines += ["", "Token usage and cost are not measured by this script."]
    (out / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base-url", default="http://127.0.0.1:8000")
    parser.add_argument("--file", type=Path, default=ROOT / "data" / "intents.json")
    parser.add_argument("--out", type=Path, default=ROOT / "evals" / "results")
    parser.add_argument("--ids", help="comma separated")
    parser.add_argument("--delay", type=float, default=5, help="seconds before each chat turn")
    parser.add_argument("--model", default="see server LLM_MODEL", help="label for the report")
    parser.add_argument("--fresh", action="store_true", help="ignore saved results")
    args = parser.parse_args()

    catalogue = Catalogue(ROOT / "data")
    intents = json.loads(args.file.read_text(encoding="utf-8"))
    args.out.mkdir(parents=True, exist_ok=True)
    saved_path = args.out / "results.json"
    saved = {}
    if saved_path.exists() and not args.fresh:
        saved = {r["id"]: r for r in json.loads(saved_path.read_text(encoding="utf-8"))}
    wanted = {int(i) for i in args.ids.split(",")} if args.ids else None

    errors_in_a_row = 0
    with httpx.Client(base_url=args.base_url, timeout=150, trust_env=False) as http:
        for intent in intents:
            key = intent["id"]
            previous = saved.get(key)
            if wanted is not None and key not in wanted:
                continue
            if previous and "error" not in previous:
                previous["grade"] = grade(catalogue, intent, previous["run"])
                continue
            try:
                run = run_intent(http, intent, args.delay)
                result = {"id": key, "run": run, "grade": grade(catalogue, intent, run)}
                errors_in_a_row = 0
                print(f"{key}: {'PASS' if result['grade']['aware_pass'] else 'FAIL'}", flush=True)
            except (InfraError, httpx.HTTPError) as error:
                result = {"id": key, "error": str(error) or type(error).__name__}
                errors_in_a_row += 1
                print(f"{key}: NOT RUN ({result['error']})", flush=True)
            saved[key] = result
            ordered = [saved[i["id"]] for i in intents if i["id"] in saved]
            write_reports(args.out, ordered, len(intents), args.model)
            if errors_in_a_row >= STOP_AFTER_ERRORS:
                print("Stopping: repeated errors. Run the same command later to continue.")
                return 2

    ordered = [saved[i["id"]] for i in intents if i["id"] in saved]
    write_reports(args.out, ordered, len(intents), args.model)
    print((args.out / "summary.md").read_text(encoding="utf-8"))
    return 1 if any("error" in r or not r["grade"]["aware_pass"] for r in ordered) else 0


if __name__ == "__main__":
    sys.exit(main())
