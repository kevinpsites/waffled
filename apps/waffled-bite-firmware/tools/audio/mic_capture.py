"""Record from the Waffled-Bite voice-lab firmware's mic and save a WAV.

The board records into PSRAM, then sends the clip over USB serial as CRC'd
frames (wire format: src/wb_mic.h, laptop side: wb_link.py). Chunks that arrive
corrupt are re-requested.

  ~/.platformio/penv/bin/python tools/audio/mic_capture.py --seconds 5 --out mic.wav

pyserial ships in PlatformIO's own venv, hence that interpreter.
"""

import argparse
import math
import struct
import sys
import time
import wave

from wb_link import FrameDecoder, Recording, open_port, wait_until_ready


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
        for f in dec.feed(port.read(4096)):
            rec.add(*f)


def receive_recording(port, dec, rec, deadline):
    """Waits for a whole recording, re-requesting corrupt chunks."""
    pump(port, dec, rec, lambda: rec.ended, deadline)
    for _ in range(5):
        gaps = rec.missing()
        if not gaps or rec.sample_rate is None:
            break
        print(f"re-requesting {len(gaps)} chunk(s)")
        for seq in gaps:
            port.write(b"S%d\n" % seq)
        pump(port, dec, rec, lambda: not rec.missing(), time.time() + 2 + len(gaps) * 0.05)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", default=None, help="default: the first /dev/cu.wchusbserial*")
    ap.add_argument("--baud", type=int, default=921600)
    ap.add_argument("--seconds", type=int, default=5)
    ap.add_argument("--out", default="mic.wav")
    ap.add_argument("--gain-db", type=float, default=0.0, help="also write <out>-gain.wav boosted by this much")
    args = ap.parse_args()

    port = open_port(args.port, args.baud)
    ready = wait_until_ready(port)
    print(ready)
    if "mic=ok" not in ready or "psram=ok" not in ready:
        sys.exit("The board can't record — see the status above.")

    dec, rec = FrameDecoder(), Recording()
    port.write(b"R%d\n" % args.seconds)
    print(f"Recording {args.seconds}s — speak now…")
    transfer = args.seconds * 32000 * 1.3 / (args.baud / 10)
    receive_recording(port, dec, rec, time.time() + args.seconds + transfer + 10)
    port.close()

    if rec.sample_rate is None:
        sys.exit("No recording received — is the voice-lab firmware flashed and the port right?")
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
