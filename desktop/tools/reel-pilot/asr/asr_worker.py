"""Local Whisper sidecar for the reel pilot.

Usage: python asr_worker.py <wav-16k-mono> [model] [threads]
Prints one JSON object on stdout. Audio is decoded here and never uploaded.

Requires: faster-whisper. The newer PyAV build dropped `metadata_errors`, so
the WAV is decoded with the standard library and passed as a numpy array.
"""

import json
import sys
import time
import wave

import numpy as np
from faster_whisper import WhisperModel


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: asr_worker.py <wav> [model] [threads]", file=sys.stderr)
        return 2
    src = sys.argv[1]
    model_name = sys.argv[2] if len(sys.argv) > 2 else "small"
    threads = int(sys.argv[3]) if len(sys.argv) > 3 else 8

    with wave.open(src, "rb") as handle:
        if handle.getframerate() != 16000:
            print("expected 16 kHz mono wav", file=sys.stderr)
            return 3
        pcm = np.frombuffer(handle.readframes(handle.getnframes()), dtype=np.int16)
    audio = pcm.astype(np.float32) / 32768.0
    audio_seconds = len(audio) / 16000.0

    started = time.time()
    model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=threads)
    segments, info = model.transcribe(
        audio,
        language="ru",
        vad_filter=True,
        beam_size=5,
        condition_on_previous_text=False,
    )
    rows = []
    for segment in segments:
        text = segment.text.strip()
        if text:
            rows.append({"start": round(segment.start, 2), "end": round(segment.end, 2), "text": text})
    elapsed = time.time() - started

    payload = json.dumps(
        {
            "model": f"faster-whisper {model_name} int8 cpu",
            "lang": info.language,
            "lang_prob": round(float(info.language_probability), 3),
            "audio_seconds": round(audio_seconds, 2),
            "asr_seconds": round(elapsed, 2),
            "transcript": " ".join(row["text"] for row in rows),
            "segments": rows,
        },
        ensure_ascii=True,
    )
    # ASCII-escaped JSON is safe on any Windows console encoding.
    sys.stdout.buffer.write(payload.encode("ascii"))
    sys.stdout.buffer.write(b"\n")
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
