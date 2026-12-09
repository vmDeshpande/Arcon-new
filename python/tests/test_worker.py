import json
import subprocess
import unittest

class TestWorker(unittest.TestCase):
    def _worker(self):
        return subprocess.Popen([r".\.venv\Scripts\python.exe", r".\arcon_engine\runtime\worker.py"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=r".")

    def _req(self, p, t, payload):
        p.stdin.write(json.dumps({"protocolVersion": 1, "requestId": "1", "type": t, "timestamp": 1, "payload": payload}) + "\n")
        p.stdin.flush()
        return json.loads(p.stdout.readline())

    def test_extract_dim(self):
        p = self._worker()
        buf = [0] * 100
        r = self._req(p, "extract_features", {"pcm": buf, "sampleRate": 16000})
        self.assertTrue(r["success"])
        self.assertEqual(len(r["payload"]["features"]), 18)
        p.stdin.write(json.dumps({"protocolVersion": 1, "requestId": "2", "type": "shutdown", "timestamp": 2, "payload": {}}) + "\n")
        p.stdin.close()
        p.wait()

    def test_segment(self):
        p = self._worker()
        frames = [{"features": [0.1] * 19, "timestamp": i * 40, "energy": 0.5} for i in range(5)]
        r = self._req(p, "segment_events", {"frames": frames, "hangoverFrames": 1})
        self.assertTrue(r["success"])
        p.stdin.write(json.dumps({"protocolVersion": 1, "requestId": "2", "type": "shutdown", "timestamp": 2, "payload": {}}) + "\n")
        p.stdin.close()
        p.wait()

if __name__ == "__main__":
    unittest.main()