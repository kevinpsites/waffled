"""Tests for make_chime.py: an audio clip -> the board's listening-chime header.

  ~/waffled-voicelab/.venv/bin/python -m unittest test_make_chime
"""

import unittest

import numpy as np
from make_chime import prepare, to_header

RATE = 16000


def struck_tone(lead_s=0.1, ring_s=0.6, tail_s=0.2, peak=8000.0):
    """Silence, a decaying 440 Hz note, silence: the shape of a doorbell clip."""
    t = np.arange(int(ring_s * RATE)) / RATE
    note = peak * np.exp(-6 * t) * np.sin(2 * np.pi * 440 * t)
    return np.concatenate([np.zeros(int(lead_s * RATE)), note, np.zeros(int(tail_s * RATE))])


class PrepareTest(unittest.TestCase):
    def test_trims_the_silence_on_both_sides(self):
        out = prepare(struck_tone(lead_s=0.1, tail_s=0.3), RATE)
        self.assertLess(len(out), int(0.62 * RATE))
        self.assertGreater(len(out), int(0.4 * RATE))
        loud = np.flatnonzero(np.abs(out) > 0.5 * np.abs(out).max())
        self.assertLess(loud[0], int(0.01 * RATE))  # starts at once, no dead air

    def test_normalizes_the_peak(self):
        for level in (2000.0, 30000.0):
            self.assertAlmostEqual(np.abs(prepare(struck_tone(peak=level), RATE)).max(), 20000, delta=200)

    def test_fades_both_edges_so_it_does_not_click(self):
        out = prepare(struck_tone(lead_s=0.0, tail_s=0.0), RATE)
        self.assertEqual(out.dtype, np.int16)
        self.assertLess(abs(int(out[0])), 300)
        self.assertLess(abs(int(out[-1])), 300)

    def test_resamples_to_16k(self):
        x = struck_tone()
        x48 = np.interp(np.arange(len(x) * 3) / 3, np.arange(len(x)), x)
        self.assertAlmostEqual(len(prepare(x48, 48000)), len(prepare(x, RATE)), delta=RATE * 0.01)


class HeaderTest(unittest.TestCase):
    def test_writes_the_samples_and_their_count(self):
        text = to_header(np.array([1, -2, 300], dtype=np.int16), source="beep.m4a")
        self.assertIn("WB_LISTEN_CHIME_SAMPLES = 3", text)
        self.assertIn("1, -2, 300", text)
        self.assertIn("beep.m4a", text)


if __name__ == "__main__":
    unittest.main()
