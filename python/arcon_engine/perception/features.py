import numpy as np

BANDS = 4
FRAME_DIM = 19


def hann_window(n, N):
    return 0.5 * (1 - np.cos(2 * np.pi * n / (N - 1)))


def compute_features(buffer_bytes: bytes, sample_rate: int = 16000):
    samples = np.frombuffer(buffer_bytes, dtype=np.int16).astype(np.float64) / 32768.0
    if samples.size == 0 or samples.size % 1 != 0:
        raise ValueError("Invalid buffer")
    N = min(samples.size, 512)
    windowed = samples[:N] * hann_window(np.arange(N), N)
    magnitudes = np.abs(np.fft.rfft(windowed, n=N))[: N // 2]
    # ensure length
    if magnitudes.size < N // 2:
        magnitudes = np.pad(magnitudes, (0, N // 2 - magnitudes.size))

    sumsq = np.mean(samples[:N] ** 2)
    rms = float(np.sqrt(sumsq))

    zc = 0
    for i in range(1, N):
        if (samples[i - 1] >= 0 and samples[i] < 0) or (samples[i - 1] < 0 and samples[i] >= 0):
            zc += 1
    zcr = float(zc / (N - 1)) if N > 1 else 0.0

    bin_freq = sample_rate / N
    freqs = np.arange(magnitudes.size) * bin_freq
    mag_sum = np.sum(magnitudes)
    centroid_hz = float(np.sum(freqs * magnitudes) / mag_sum) if mag_sum > 0 else 0.0
    nyquist = sample_rate / 2.0
    centroid_norm = centroid_hz / nyquist
    bw = float(np.sqrt(np.sum(((freqs - centroid_hz) ** 2) * magnitudes) / mag_sum)) if mag_sum > 0 else 0.0
    bandwidth_norm = bw / nyquist

    band_size = magnitudes.size // BANDS
    band_energies = np.zeros(BANDS)
    for b in range(BANDS):
        start = b * band_size
        end = magnitudes.size if b == BANDS - 1 else start + band_size
        band_energies[b] = np.sum(magnitudes[start:end] ** 2)
    total_band = np.sum(band_energies)
    rel_bands = (band_energies / total_band).tolist() if total_band > 0 else [0.0] * BANDS

    total_energy = float(np.sum(magnitudes ** 2))

    base = [rms, zcr, centroid_norm, bandwidth_norm] + rel_bands + [total_energy]
    return base + [0.0] * len(base)


class AcousticFeatureExtractor:
    def __init__(self):
        self.previous = None

    def extract(self, buffer_bytes, sample_rate=16000):
        current = compute_features(buffer_bytes, sample_rate)
        base = current[:len(current)//2]
        if self.previous is None:
            deltas = [0.0] * len(base)
        else:
            deltas = [base[i] - self.previous[i] for i in range(len(base))]
        self.previous = base
        return base + deltas

    def reset(self):
        self.previous = None