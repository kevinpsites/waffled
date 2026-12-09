"""Tests for mic_capture.py's frame decoder.

Run: python3 -m unittest tools/audio/test_mic_capture.py   (from apps/waffled-bite-firmware)

GOLDEN_FRAME is the same frame test/test_mic/test_mic.cpp encodes on the C++ side.
"""

import struct
import unittest
import zlib

from mic_capture import FRAME_END, FRAME_INFO, FRAME_PCM, FrameDecoder, Recording

GOLDEN_FRAME = bytes([0x57, 0x42, 0x4D, 0x43, 0x02, 0x02, 0x01, 0x02,
                      0x00, 0xAA, 0xBB, 0x00, 0xB0, 0x09, 0xD8])


def frame(ftype, seq, payload=b""):
    body = struct.pack("<BHH", ftype, seq, len(payload)) + payload
    return b"WBMC" + body + struct.pack("<I", zlib.crc32(body))


class FrameDecoderTest(unittest.TestCase):
    def test_decodes_the_golden_frame(self):
        self.assertEqual(FrameDecoder().feed(GOLDEN_FRAME), [(FRAME_PCM, 0x0102, b"\xAA\xBB")])

    def test_skips_log_text_and_handles_split_feeds(self):
        d = FrameDecoder()
        data = b"I (123) boot: hello WB\r\n" + GOLDEN_FRAME + b"more log"
        out = []
        for i in range(0, len(data), 4):
            out += d.feed(data[i:i + 4])
        self.assertEqual(out, [(FRAME_PCM, 0x0102, b"\xAA\xBB")])

    def test_drops_a_corrupt_frame_and_recovers_on_the_next(self):
        bad = bytearray(GOLDEN_FRAME)
        bad[9] ^= 0xFF
        d = FrameDecoder()
        self.assertEqual(d.feed(bytes(bad) + frame(FRAME_END, 0)), [(FRAME_END, 0, b"")])
        self.assertEqual(d.crc_errors, 1)


class RecordingTest(unittest.TestCase):
    def info(self, total, chunk=4):
        count = (total + chunk - 1) // chunk
        return struct.pack("<IIHH", 16000, total, chunk, count)

    def test_reports_missing_chunks_then_assembles_in_order(self):
        r = Recording()
        r.add(FRAME_INFO, 0, self.info(10))
        r.add(FRAME_PCM, 2, b"89")
        r.add(FRAME_PCM, 0, b"0123")
        self.assertEqual(r.missing(), [1])
        r.add(FRAME_PCM, 1, b"4567")
        self.assertEqual(r.missing(), [])
        self.assertEqual(r.pcm(), b"0123456789")
        self.assertEqual(r.sample_rate, 16000)


if __name__ == "__main__":
    unittest.main()
