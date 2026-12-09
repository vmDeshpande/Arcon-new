class AcousticEventSegmenter:
    def __init__(self, activity_threshold=0.01, hangover_frames=3, min_duration_ms=0, max_duration_ms=5000):
        self.activity_threshold = activity_threshold
        self.hangover_frames = hangover_frames
        self.min_duration_ms = min_duration_ms
        self.max_duration_ms = max_duration_ms
        self.buffer = []
        self.hangover = 0
        self.in_event = False
        self.total_events = 0

    def process(self, frame):
        active = frame["energy"] >= self.activity_threshold
        if active:
            self.buffer.append(frame)
            self.hangover = self.hangover_frames
            self.in_event = True
        elif self.in_event:
            if self.hangover > 0:
                self.buffer.append(frame)
                self.hangover -= 1
            if self.hangover <= 0:
                return self._finalize()
        if self.in_event and self.buffer:
            duration = self.buffer[-1]["timestamp"] - self.buffer[0]["timestamp"]
            if duration >= self.max_duration_ms:
                return self._finalize()
        return None

    def flush(self):
        if not self.buffer:
            return None
        return self._finalize()

    def total_events_count(self):
        return self.total_events

    def _finalize(self):
        if not self.buffer:
            self._reset()
            return None
        start = self.buffer[0]["timestamp"]
        end = self.buffer[-1]["timestamp"]
        duration_ms = max(0, end - start)
        dim = len(self.buffer[0]["features"])
        mean = [0.0] * dim
        sq = [0.0] * dim
        peak = 0.0
        for f in self.buffer:
            for i in range(dim):
                mean[i] += f["features"][i]
                sq[i] += f["features"][i] * f["features"][i]
            if f["energy"] > peak:
                peak = f["energy"]
        n = len(self.buffer)
        for i in range(dim):
            mean[i] /= n
            var = sq[i] / n - mean[i] * mean[i]
            sq[i] = (max(0.0, var)) ** 0.5
        event = {
            "startTimestamp": start,
            "endTimestamp": end,
            "durationMs": duration_ms,
            "frameCount": n,
            "meanFeatures": mean,
            "stdFeatures": sq,
            "peakEnergy": peak,
        }
        self.total_events += 1
        self._reset()
        return event

    def _reset(self):
        self.buffer = []
        self.hangover = 0
        self.in_event = False

    def to_feature_vector(self, event):
        return list(event["meanFeatures"]) + list(event["stdFeatures"]) + [event["durationMs"] / 1000.0, event["frameCount"] / 100.0, event["peakEnergy"]]