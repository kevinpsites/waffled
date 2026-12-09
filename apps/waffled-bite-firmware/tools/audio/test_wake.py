"""Tests for wake.py: the Mac-side wake word on the board's live mic stream.

Uses the voice-lab venv (pymicro-wakeword, piper):
  ~/waffled-voicelab/.venv/bin/python -m unittest test_wake
"""

import os
import unittest

import numpy as np

from wake import WakeListener, strip_wake

VOICE = os.path.expanduser("~/waffled-voicelab/voices/en_US-lessac-medium.onnx")
FRAME = 1024  # bytes per live frame (32 ms), as the board sends them


def quiet_speech(text, db=-35.0):
    """Piper speech at 16 kHz, scaled to roughly how loud the board's quiet mic hears a voice."""
    from janet_bridge import resample_to_16k
    try:
        from piper_tts import PiperVoice
    except ImportError:
        from piper import PiperVoice
    if not hasattr(quiet_speech, "voice"):
        quiet_speech.voice = PiperVoice.load(VOICE)
    v = quiet_speech.voice
    pcm = resample_to_16k(b"".join(c.audio_int16_bytes for c in v.synthesize(text)), v.config.sample_rate)
    x = np.frombuffer(pcm, dtype=np.int16).astype(np.float32)
    x *= 10 ** (db / 20) * 32767 / (np.abs(x).max() or 1)
    silence = np.zeros(16000, dtype=np.float32)
    return np.concatenate([silence, x, silence]).astype(np.int16).tobytes()


def stream(listener, pcm, drop=()):
    """Feeds pcm as numbered live frames, skipping the seqs in `drop`; returns detections."""
    hits = 0
    for seq, off in enumerate(range(0, len(pcm) - FRAME + 1, FRAME)):
        if seq not in drop and listener.feed(seq, pcm[off:off + FRAME]):
            hits += 1
    return hits


class StripWakeTest(unittest.TestCase):
    def test_removes_a_leading_wake_phrase(self):
        self.assertEqual(strip_wake("Hey Janet, what's for dinner?"), "what's for dinner?")
        self.assertEqual(strip_wake("hey jarvis. Add milk"), "Add milk")
        self.assertEqual(strip_wake("Hi, Janet! Is it raining"), "Is it raining")
        self.assertEqual(strip_wake("Janet what time is it"), "what time is it")

    def test_leaves_other_text_alone(self):
        self.assertEqual(strip_wake("Tell Janet I'm late"), "Tell Janet I'm late")
        self.assertEqual(strip_wake("Hey Janet."), "")


class WakeListenerTest(unittest.TestCase):
    def test_hears_the_wake_word_at_the_boards_level(self):
        self.assertEqual(stream(WakeListener(gain_db=20), quiet_speech("Hey Jarvis.")), 1)

    def test_ignores_other_speech(self):
        self.assertEqual(stream(WakeListener(gain_db=20), quiet_speech("Okay, I'll start the laundry after dinner.")), 0)

    def test_a_dropped_frame_is_filled_so_timing_holds(self):
        w = WakeListener(gain_db=20)
        stream(w, bytes(FRAME * 10), drop={4, 5})
        self.assertEqual(w.samples_fed, 10 * FRAME // 2)

    def test_logs_near_misses_for_tuning(self):
        w = WakeListener(gain_db=20, log_above=0.5)
        stream(w, quiet_speech("Hey Jarvis."))
        self.assertTrue(w.near and max(p for _, p in w.near) > 0.5)

    def test_reset_starts_fresh_after_a_turn(self):
        w = WakeListener(gain_db=20)
        stream(w, quiet_speech("Hey Jarvis."))
        w.reset()
        self.assertEqual(stream(w, bytes(FRAME * 40)), 0)


if __name__ == "__main__":
    unittest.main()
