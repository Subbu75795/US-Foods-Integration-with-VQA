import sounddevice as sd
import numpy as np
import parselmouth
import librosa
import queue
import threading
import torch
import torchaudio

# ----- SETTINGS -----
SAMPLE_RATE = 44100
FRAME_DURATION_SEC = 1.0             # 1 second frames for better VAD
FRAME_LENGTH = int(SAMPLE_RATE * FRAME_DURATION_SEC)
PRINT_EVERY_N_FRAMES = 1

print(f"Sample rate: {SAMPLE_RATE}, Frame length: {FRAME_LENGTH} samples ({FRAME_DURATION_SEC:.2f} sec)")

# Load Silero VAD model and utils from torch hub
model_vad, utils = torch.hub.load('snakers4/silero-vad', 'silero_vad', force_reload=False)
(get_speech_ts, _, _, _, _) = utils  # unpack utils

# Resample for VAD (silero supports 16kHz)
resampler = torchaudio.transforms.Resample(orig_freq=SAMPLE_RATE, new_freq=16000)

# Thread-safe queue for audio frames between callback and processing
audio_queue = queue.Queue(maxsize=20)

def process_frame(frame, sr):
    snd = parselmouth.Sound(frame, sampling_frequency=sr)
    min_pitch = 75
    max_pitch = 500
    try:
        harmonicity = parselmouth.praat.call(snd, "To Harmonicity (cc)", 0.01, min_pitch, 0.1, 1.0)
        hnr_mean = parselmouth.praat.call(harmonicity, "Get mean", 0, 0)
        if hnr_mean is not None and hnr_mean < 0:
            hnr_mean = None
    except Exception:
        hnr_mean = None

    try:
        # Shimmer (local)
        point_process = parselmouth.praat.call(snd, "To PointProcess (periodic, cc)", min_pitch, max_pitch)
        shimmer_local = parselmouth.praat.call([snd, point_process], "Get shimmer (local)", 0, 0, 0.0001, 0.02, 1.3, 1.6)
    except Exception:
        shimmer_local = None

    try:
        centroid = librosa.feature.spectral_centroid(y=frame.astype(float), sr=sr)
        tension = centroid.mean()
    except Exception:
        tension = None

    return {
        "HNR": hnr_mean,
        "Shimmer": shimmer_local,
        "Tension": tension
    }

def audio_callback(indata, frames, time, status):
    if status:
        print(f"Stream Status: {status}", flush=True)
    try:
        audio_queue.put_nowait(indata[:, 0].copy())
    except queue.Full:
        print("Warning: audio buffer full, dropping frame", flush=True)

def processing_worker():
    frame_count = 0
    while True:
        frame = audio_queue.get()
        if frame is None:
            break

        # Normalize audio
        max_val = np.max(np.abs(frame))
        norm_frame = frame / max_val if max_val > 0 else frame

        rms = np.sqrt(np.mean(norm_frame**2))
        print(f"Frame RMS energy (normalized): {rms:.5f}")

        frame_tensor = torch.tensor(norm_frame).float()
        frame_16k = resampler(frame_tensor)

        speech_timestamps = get_speech_ts(frame_16k, model_vad, sampling_rate=16000)
        print(f"Speech timestamps detected: {speech_timestamps}")

        if len(speech_timestamps) == 0:
            print("No speech detected in this frame, skipping processing")
            continue

        params = process_frame(frame, SAMPLE_RATE)
        frame_count += 1
        if frame_count % PRINT_EVERY_N_FRAMES == 0:
            print("HNR: {} | Shimmer: {} | Tension: {}".format(
                f"{params['HNR']:.2f}" if params['HNR'] is not None else "NA",
                f"{params['Shimmer']:.5f}" if params['Shimmer'] is not None else "NA",
                f"{params['Tension']:.2f}" if params['Tension'] is not None else "NA"
            ), flush=True)

if __name__ == "__main__":
    print("Starting live audio analysis with buffering. Press Ctrl+C to stop.")
    worker_thread = threading.Thread(target=processing_worker, daemon=True)
    worker_thread.start()
    try:
        with sd.InputStream(
            channels=1, samplerate=SAMPLE_RATE, blocksize=FRAME_LENGTH, callback=audio_callback
        ):
            while True:
                sd.sleep(1000)
    except KeyboardInterrupt:
        print("\nStopping...")
    finally:
        audio_queue.put(None)
        worker_thread.join()
        print("Stopped.")
