from __future__ import annotations

import json
import sys
import time
from typing import Any, Dict


PROTOCOL_VERSION = 1


def make_response(request_id: str, msg_type: str, success: bool, payload: Any = None, error: str | None = None) -> Dict[str, Any]:
    return {
        "protocolVersion": PROTOCOL_VERSION,
        "requestId": request_id,
        "type": msg_type,
        "timestamp": int(time.time() * 1000),
        "success": success,
        "payload": payload,
        "error": error,
    }


def main() -> None:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError as exc:
            resp = make_response("", "error", False, None, f"Malformed JSON: {exc}")
            sys.stdout.write(json.dumps(resp) + "\n")
            sys.stdout.flush()
            continue

        req_id = str(req.get("requestId", ""))
        msg_type = str(req.get("type", ""))
        payload = req.get("payload", {})

        if msg_type == "initialize":
            resp = make_response(req_id, "initialize", True, {"status": "initialized"})
        elif msg_type == "health_check":
            resp = make_response(req_id, "health_check", True, {"status": "ok"})
        elif msg_type == "get_metrics":
            resp = make_response(req_id, "get_metrics", True, {"uptimeMs": 0})
        elif msg_type == "shutdown":
            resp = make_response(req_id, "shutdown", True, {"status": "shutting_down"})
            sys.stdout.write(json.dumps(resp) + "\n")
            sys.stdout.flush()
            break
        else:
            resp = make_response(req_id, msg_type or "unknown", False, None, f"Unsupported message type: {msg_type}")

        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()