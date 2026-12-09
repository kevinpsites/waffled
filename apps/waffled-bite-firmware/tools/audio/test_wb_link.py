"""Tests for wb_link.py, the laptop end of the board's serial link.

Run: python3 -m unittest discover -s tools/audio   (from apps/waffled-bite-firmware)

GOLDEN_FRAME is the same frame test/test_mic/test_mic.cpp encodes on the C++ side.
"""

import struct
import unittest

from wb_link import (FRAME_END, FRAME_INFO, FRAME_PCM, FRAME_PLAY_INFO, FRAME_PLAY_PCM, FRAME_TEXT,
                     TEXT_JANET, TEXT_YOU, FrameDecoder, Recording, encode_frame, reply_frames)

GOLDEN_FRAME = bytes([0x57, 0x42, 0x4D, 0x43, 0x02, 0x02, 0x01, 0x02,
                      0x00, 0xAA, 0xBB, 0x00, 0xB0, 0x09, 0xD8])


class FrameDecoderTest(unittest.TestCase):
    def test_encodes_and_decodes_the_golden_frame(self):
        self.assertEqual(encode_frame(FRAME_PCM, 0x0102, b"\xAA\xBB"), GOLDEN_FRAME)
        self.assertEqual(FrameDecoder().feed(GOLDEN_FRAME), [(FRAME_PCM, 0x0102, b"\xAA\xBB")])

    def test_skips_log_text_and_handles_split_feeds(self):
        d = FrameDecoder()
        data = b"I (123) boot: hello WB\r\n" + GOLDEN_FRAME + b"more log"
        out = []
        for i in range(0, len(data), 4):
            out += d.feed(data[i:i + 4])
        self.assertEqual(out, [(FRAME_PCM, 0x0102, b"\xAA\xBB")])

    def test_collects_status_lines_between_frames(self):
        d = FrameDecoder()
        data = b"WB: resend 7\n" + GOLDEN_FRAME + b"boot noise\nWB: pla" + b"yed\n"
        for i in range(0, len(data), 3):
            d.feed(data[i:i + 3])
        self.assertEqual(d.take_lines(), ["WB: resend 7", "WB: played"])
        self.assertEqual(d.take_lines(), [])

    def test_drops_a_corrupt_frame_and_recovers_on_the_next(self):
        bad = bytearray(GOLDEN_FRAME)
        bad[9] ^= 0xFF
        d = FrameDecoder()
        self.assertEqual(d.feed(bytes(bad) + encode_frame(FRAME_END, 0)), [(FRAME_END, 0, b"")])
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

    def test_fills_chunks_that_never_came_with_silence(self):
        r = Recording()
        r.add(FRAME_INFO, 0, self.info(10))
        r.add(FRAME_PCM, 0, b"0123")
        self.assertEqual(r.pcm(fill=True), b"0123" + bytes(6))


class ReplyFramesTest(unittest.TestCase):
    def test_texts_then_audio_info_then_chunks(self):
        pcm = bytes(range(256)) * 9  # 2304 bytes -> 1024 + 1024 + 256
        frames = reply_frames("what's for dinner", "Tacos.", pcm, chunk=1024)
        decoded = FrameDecoder().feed(b"".join(frames))
        self.assertEqual(decoded[0], (FRAME_TEXT, TEXT_YOU, b"what's for dinner"))
        self.assertEqual(decoded[1], (FRAME_TEXT, TEXT_JANET, b"Tacos."))
        self.assertEqual(decoded[2], (FRAME_PLAY_INFO, 0, struct.pack("<IIHH", 16000, 2304, 1024, 3)))
        chunks = [f for f in decoded if f[0] == FRAME_PLAY_PCM]
        self.assertEqual([c[1] for c in chunks], [0, 1, 2])
        self.assertEqual(b"".join(c[2] for c in chunks), pcm)

    def test_text_is_capped_to_the_boards_frame_limit(self):
        frames = reply_frames("x" * 5000, "y", b"\0\0")
        you = FrameDecoder().feed(frames[0])[0]
        self.assertLessEqual(len(you[2]), 2048)


if __name__ == "__main__":
    unittest.main()
