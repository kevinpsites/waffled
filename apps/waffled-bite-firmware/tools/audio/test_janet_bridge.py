"""Tests for janet_bridge.py's pure pieces (no serial, no models, no network).

Run with the voice-lab venv, which has numpy/scipy:
  ~/waffled-voicelab/.venv/bin/python -m unittest discover -s tools/audio
"""

import math
import struct
import time
import unittest

from janet_bridge import Conversation, receive_utterance, resample_to_16k, speakable, to_ascii
from wb_link import FRAME_END, FRAME_INFO, FRAME_PCM, FrameDecoder, Recording, encode_frame, info_payload


class TextTest(unittest.TestCase):
    def test_speakable_strips_markdown_for_the_speaker(self):
        text = "**Tonight:** tacos.\n- Feed the cat\n- See [the list](https://x.y/z)\n# Done `ok`"
        self.assertEqual(speakable(text), "Tonight: tacos. Feed the cat. See the list. Done ok")

    def test_to_ascii_keeps_the_meaning_of_typographic_characters(self):
        self.assertEqual(to_ascii("It’s 5–6 pm… “soon” 🎉 café"), "It's 5-6 pm... \"soon\" cafe")


class ConversationTest(unittest.TestCase):
    def test_keeps_the_system_prompt_and_the_last_turns(self):
        c = Conversation("be brief", max_turns=2)
        for i in range(4):
            c.add_user(f"q{i}")
            c.add_assistant(f"a{i}")
        msgs = c.messages()
        self.assertEqual(msgs[0], {"role": "system", "content": "be brief"})
        self.assertEqual([m["content"] for m in msgs[1:]], ["q2", "a2", "q3", "a3"])


class ResampleTest(unittest.TestCase):
    def test_22050_to_16000_keeps_duration_and_pitch(self):
        rate, secs, hz = 22050, 1.0, 440.0
        src = struct.pack("<%dh" % int(rate * secs),
                          *(int(10000 * math.sin(2 * math.pi * hz * i / rate)) for i in range(int(rate * secs))))
        out = resample_to_16k(src, rate)
        n = len(out) // 2
        self.assertAlmostEqual(n, 16000, delta=2)
        s = struct.unpack("<%dh" % n, out)
        crossings = sum(1 for a, b in zip(s, s[1:]) if a < 0 <= b)
        self.assertAlmostEqual(crossings, 440, delta=3)

    def test_16000_passes_through(self):
        self.assertEqual(resample_to_16k(b"\x01\x00\x02\x00", 16000), b"\x01\x00\x02\x00")


class SlowBoard:
    """A serial port whose board answers "S<n>" resend requests 200 ms later, like the real one."""

    def __init__(self, frames, answers, never=()):
        self.pending = [(0.0, b"".join(frames))]
        self.answers, self.never = answers, set(never)
        self.requests = []
        self.t0 = time.time()

    def write(self, data):
        for line in data.decode().split():
            seq = int(line[1:])
            self.requests.append(seq)
            if seq not in self.never:
                self.pending.append((time.time() - self.t0 + 0.2, self.answers[seq]))

    def read(self, n):
        now = time.time() - self.t0
        ready = [d for t, d in self.pending if t <= now]
        self.pending = [(t, d) for t, d in self.pending if t > now]
        if not ready:
            time.sleep(0.05)
        return b"".join(ready)


class ReceiveUtteranceTest(unittest.TestCase):
    def clip(self):
        chunks = [bytes([i]) * 1024 for i in range(4)]
        info = encode_frame(FRAME_INFO, 0, info_payload(4096))
        pcm = {i: encode_frame(FRAME_PCM, i, c) for i, c in enumerate(chunks)}
        return chunks, info, pcm

    def test_waits_for_a_slow_resend_after_the_end_marker(self):
        chunks, info, pcm = self.clip()
        board = SlowBoard([info, pcm[0], pcm[1], pcm[3], encode_frame(FRAME_END, 0)], pcm)
        out = receive_utterance(board, FrameDecoder(), Recording())
        self.assertEqual(out, b"".join(chunks))
        self.assertEqual(board.requests, [2])

    def test_answers_with_silence_where_a_chunk_never_comes(self):
        chunks, info, pcm = self.clip()
        board = SlowBoard([info, pcm[0], pcm[1], pcm[3], encode_frame(FRAME_END, 0)], pcm, never={2})
        out = receive_utterance(board, FrameDecoder(), Recording(), rounds=2)
        self.assertEqual(out, chunks[0] + chunks[1] + bytes(1024) + chunks[3])
        self.assertEqual(board.requests, [2, 2])


if __name__ == "__main__":
    unittest.main()
