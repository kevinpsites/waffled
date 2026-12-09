"""Record from the Waffled-Bite voice-lab firmware's mic and save a WAV.

The board records into PSRAM, then sends the clip over USB serial as CRC'd
frames (wire format: src/wb_mic.h). Chunks that arrive corrupt are re-requested.

  ~/.platformio/penv/bin/python tools/audio/mic_capture.py --seconds 5 --out mic.wav

pyserial ships in PlatformIO's own venv, hence that interpreter.
"""

import argparse
import math
import struct
import sys
import time
import wave
import zlib

FRAME_INFO, FRAME_PCM, FRAME_END = 1, 2, 3
MAGIC = b"WBMC"
HEADER = 9  # magic + type + seq + len
MAX_PAYLOAD = 4096


class FrameDecoder:
    """Turns a byte stream into (type, seq, payload) frames, skipping anything else."""

    def __init__(self):
        self.buf = bytearray()
        self.crc_errors = 0

    def feed(self, data):
        self.buf += data
        frames = []
        while True:
            start = self.buf.find(MAGIC)
            if start < 0:
                del self.buf[: max(0, len(self.buf) - (len(MAGIC) - 1))]
                return frames
            del self.buf[:start]
            if len(self.buf) < HEADER:
                return frames
            ftype, seq, length = struct.unpack_from("<BHH", self.buf, 4)
            if length > MAX_PAYLOAD:
                del self.buf[:1]
                continue
            total = HEADER + length + 4
            if len(self.buf) < total:
                return frames
            body = bytes(self.buf[4 : HEADER + length])
            (crc,) = struct.unpack_from("<I", self.buf, HEADER + length)
            if zlib.crc32(body) == crc:
                frames.append((ftype, seq, body[5:]))
                del self.buf[:total]
            else:
                self.crc_errors += 1
                del self.buf[:1]


class Recording:
    def __init__(self):
        self.sample_rate = None
        self.total = self.count = 0
        self.chunks = {}
        self.ended = False

    def add(self, ftype, seq, payload):
        if ftype == FRAME_INFO:
            self.sample_rate, self.total, _, self.count = struct.unpack("<IIHH", payload)
            self.chunks = {}
        elif ftype == FRAME_PCM:
            self.chunks[seq] = payload
        elif ftype == FRAME_END:
            self.ended = True

    def missing(self):
        return [i for i in range(self.count) if i not in self.chunks]

    def pcm(self):
        return b"".join(self.chunks[i] for i in range(self.count))[: self.total]


def write_wav(path, pcm, rate, gain_db=0.0):
    if gain_db:
        g = 10 ** (gain_db / 20)
        n = len(pcm) // 2
        samples = struct.unpack("<%dh" % n, pcm[: n * 2])
        pcm = struct.pack("<%dh" % n, *(max(-32768, min(32767, int(s * g))) for s in samples))
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)


def levels(pcm):
    n = len(pcm) // 2
    if not n:
        return -96.0, -96.0
    s = struct.unpack("<%dh" % n, pcm[: n * 2])
    peak = max(abs(x) for x in s) or 1
    rms = math.sqrt(sum(x * x for x in s) / n) or 1
    return 20 * math.log10(peak / 32767), 20 * math.log10(rms / 32767)


def pump(port, dec, rec, until, deadline):
    while time.time() < deadline and not until():
        data = port.read(4096)
        for f in dec.feed(data):
            rec.add(*f)


def wait_until_ready(port, timeout=15.0):
    """Ping until the board answers. Opening the port can reboot it, so a command
    sent straight away is lost while it boots."""
    seen = bytearray()
    deadline = time.time() + timeout
    while time.time() < deadline:
        port.write(b"P\n")
        end = time.time() + 0.5
        while time.time() < end:
            seen += port.read(256)
        for line in seen.split(b"\n"):
            if line.startswith(b"WB: ready"):
                return line.decode(errors="replace").strip()
    sys.exit("The board never answered — is the voice-lab firmware flashed and the port right?")


def main():
    import serial  # pyserial, from PlatformIO's venv

    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", default="/dev/cu.wchusbserial10")
    ap.add_argument("--baud", type=int, default=115200)
    ap.add_argument("--seconds", type=int, default=5)
    ap.add_argument("--out", default="mic.wav")
    ap.add_argument("--gain-db", type=float, default=0.0, help="also write <out>-gain.wav boosted by this much")
    args = ap.parse_args()

    port = serial.Serial()
    port.port, port.baudrate, port.timeout = args.port, args.baud, 0.1
    port.dtr = port.rts = False  # asserting either on open resets the board
    port.open()
    port.reset_input_buffer()

    ready = wait_until_ready(port)
    print(ready)
    if "mic=ok" not in ready or "psram=ok" not in ready:
        sys.exit("The board can't record — see the status above.")

    dec, rec = FrameDecoder(), Recording()
    port.write(b"R%d\n" % args.seconds)
    print(f"Recording {args.seconds}s — speak now…")
    transfer = args.seconds * 32000 * 1.3 / (args.baud / 10)
    pump(port, dec, rec, lambda: rec.ended, time.time() + args.seconds + transfer + 10)
    if rec.sample_rate is None:
        sys.exit("No recording received — is the voice-lab firmware flashed and the port right?")

    for _ in range(5):
        gaps = rec.missing()
        if not gaps:
            break
        print(f"re-requesting {len(gaps)} chunk(s)")
        for seq in gaps:
            port.write(b"S%d\n" % seq)
        pump(port, dec, rec, lambda: not rec.missing(), time.time() + 2 + len(gaps) * 0.2)
    port.close()

    if rec.missing():
        sys.exit(f"Still missing {len(rec.missing())} of {rec.count} chunks after retries")
    pcm = rec.pcm()
    write_wav(args.out, pcm, rec.sample_rate)
    peak, rms = levels(pcm)
    print(f"Wrote {args.out}: {len(pcm) / 2 / rec.sample_rate:.1f}s @ {rec.sample_rate} Hz, "
          f"peak {peak:.1f} dBFS, RMS {rms:.1f} dBFS, {dec.crc_errors} corrupt frame(s) recovered")
    if args.gain_db:
        boosted = args.out.replace(".wav", "") + "-gain.wav"
        write_wav(boosted, pcm, rec.sample_rate, args.gain_db)
        print(f"Wrote {boosted} (+{args.gain_db:g} dB)")


if __name__ == "__main__":
    main()
