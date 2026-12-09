from __future__ import annotations

import json
import sys
import time
from typing import Any, Dict

PROTOCOL_VERSION = 1

def make_response(request_id, msg_type, success, payload=None, error=None):
    return {
        "protocolVersion": PROTOCOL_VERSION,
        "requestId": request_id,
        "type": msg_type,
        "timestamp": int(time.time() * 1000),
        "success": success,
        "payload": payload,
        "error": error,
    }

def main():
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
        elif msg_type == "extract_features":
            import os, sys as _sys
            _sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))
            from arcon_engine.perception.features import compute_features
            pcm = payload.get("pcm", [])
            sr = int(payload.get("sampleRate", 16000))
            buf = bytes(pcm)
            feats = compute_features(buf, sr)
            resp = make_response(req_id, msg_type, True, {"features": feats})
        elif msg_type == "segment_events":
            import os, sys as _sys
            _sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))
            from arcon_engine.perception.segmenter import AcousticEventSegmenter
            seg = AcousticEventSegmenter(
                activity_threshold=payload.get("activityThreshold", 0.01),
                hangover_frames=payload.get("hangoverFrames", 3),
                min_duration_ms=payload.get("minDurationMs", 0),
                max_duration_ms=payload.get("maxDurationMs", 5000),
            )
            events = []
            for frame in payload.get("frames", []):
                ev = seg.process(frame)
                if ev is not None:
                    events.append(ev)
            flushed = seg.flush()
            if flushed is not None:
                events.append(flushed)
            resp = make_response(req_id, msg_type, True, {"events": events})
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