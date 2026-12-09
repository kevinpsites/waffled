"""Janet, push-to-talk over the USB cable: the laptop half of the voice lab.

The board (env:esp32-p4-voicelab) records you after a tap and sends the clip;
this transcribes it (faster-whisper), asks Hermes (OpenAI-compatible
/v1/chat/completions), speaks the answer (Piper) and sends text + audio back.

  ~/waffled-voicelab/.venv/bin/python tools/audio/janet_bridge.py            # Hermes
  ~/waffled-voicelab/.venv/bin/python tools/audio/janet_bridge.py --echo     # no Hermes

Hermes settings come from ~/waffled-voicelab/janet.env (KEY=VALUE lines):
  HERMES_URL=http://your-server:8642   HERMES_API_KEY=...   HERMES_MODEL=(optional)
"""

import argparse
import json
import os
import re
import sys
import time
import unicodedata
import urllib.request

from wake import strip_wake
from wb_link import FrameDecoder, Recording, encode_frame, FRAME_LIVE, FRAME_TEXT, TEXT_STATUS, open_port, \
    reply_frames, wait_until_ready

HOME = os.path.expanduser("~/waffled-voicelab")
SYSTEM_PROMPT = (
    "You are Janet, this household's voice assistant, speaking through a small wall speaker. "
    "Everything you write is read aloud, so answer in one to three short sentences of plain "
    "spoken English: no markdown, lists, emoji or URLs. Use your Waffled tools for the family's "
    "calendar, chores, meals, groceries and goals."
)

_ASCII = {"‘": "'", "’": "'", "“": '"', "”": '"', "–": "-", "—": "-", "…": "...", " ": " "}


def to_ascii(text):
    """The board's fonts are ASCII-only."""
    text = "".join(_ASCII.get(c, c) for c in text)
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", text).strip()


def speakable(text):
    """Markdown a model slips in anyway, flattened into something to say out loud."""
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)  # [label](url) -> label
    text = re.sub(r"https?://\S+", "", text)
    text = re.sub(r"[*_`#>]+", "", text)
    lines = [re.sub(r"^\s*([-+]|\d+[.)])\s+", "", ln).strip() for ln in text.splitlines()]
    out = ""
    for ln in filter(None, lines):
        if out and not out.endswith((".", "!", "?", ":")):
            out += "."
        out += (" " if out else "") + ln
    return re.sub(r"\s+", " ", out).strip()


class Conversation:
    def __init__(self, system, max_turns=6):
        self.system, self.max_turns, self.turns = system, max_turns, []

    def add_user(self, text):
        self.turns.append({"role": "user", "content": text})

    def add_assistant(self, text):
        self.turns.append({"role": "assistant", "content": text})

    def messages(self):
        return [{"role": "system", "content": self.system}] + self.turns[-2 * self.max_turns:]


def resample_to_16k(pcm, rate):
    if rate == 16000:
        return pcm
    import numpy as np
    from math import gcd
    from scipy.signal import resample_poly

    g = gcd(16000, rate)
    x = np.frombuffer(pcm, dtype=np.int16).astype(np.float32)
    y = resample_poly(x, 16000 // g, rate // g)
    return np.clip(y, -32768, 32767).astype(np.int16).tobytes()


def load_env(path):
    env = {}
    if os.path.exists(path):
        for line in open(path):
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip().strip('"').strip("'")
    return env


class Hermes:
    def __init__(self, url, key, model=None, timeout=80):  # under the board's 90 s wait
        self.url, self.key, self.timeout = url.rstrip("/"), key, timeout
        self.model = model or self._first_model()

    def _call(self, path, body=None):
        req = urllib.request.Request(self.url + path, data=json.dumps(body).encode() if body else None,
                                     headers={"Authorization": f"Bearer {self.key}",
                                              "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=self.timeout) as r:
            return json.load(r)

    def _first_model(self):
        try:
            return self._call("/v1/models")["data"][0]["id"]
        except Exception as e:  # noqa: BLE001 — any failure here just means "no list"
            print(f"(couldn't list Hermes models: {e}; using 'hermes-agent')")
            return "hermes-agent"

    def reply(self, messages):
        out = self._call("/v1/chat/completions", {"model": self.model, "messages": messages})
        return out["choices"][0]["message"]["content"] or ""


class Voice:
    def __init__(self, whisper_model, piper_voice):
        from faster_whisper import WhisperModel
        try:
            from piper_tts import PiperVoice
        except ImportError:
            from piper import PiperVoice

        t = time.time()
        self.stt = WhisperModel(whisper_model, device="cpu", compute_type="int8",
                                download_root=os.path.join(HOME, "models"))
        self.tts = PiperVoice.load(piper_voice)
        print(f"speech models loaded in {time.time() - t:.1f}s")

    def transcribe(self, pcm):
        import numpy as np

        audio = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768
        segs, _ = self.stt.transcribe(audio, language="en", beam_size=1, initial_prompt="Hey Janet.")
        return " ".join(s.text.strip() for s in segs).strip()

    def speak(self, text):
        chunks = list(self.tts.synthesize(text))
        pcm = b"".join(c.audio_int16_bytes for c in chunks)
        return resample_to_16k(pcm, self.tts.config.sample_rate)


def receive_utterance(port, dec, rec, rounds=5):
    """Waits for a whole recording, re-requesting bad chunks. After `rounds` tries,
    chunks that never came are left as silence: a 32 ms hole beats no answer."""
    quiet_since = time.time()
    asked = False
    while True:
        data = port.read(8192)
        frames = dec.feed(data)
        for f in frames:
            rec.add(*f)
        for line in dec.take_lines():
            print(f"  board: {line}")
        if data:
            quiet_since = time.time()
        idle = time.time() - quiet_since
        if rec.sample_rate is None:
            continue
        gaps = rec.missing()
        if not gaps and (rec.ended or idle > 0.3):
            return rec.pcm()
        # The end marker means "all sent" only before the first request; after that,
        # wait for the resends to stop arriving before asking again.
        if gaps and (idle > 0.3 or (rec.ended and not asked)):
            if rounds == 0:
                print(f"{len(gaps)} chunk(s) never arrived; answering with silence there")
                return rec.pcm(fill=True)
            rounds -= 1
            asked = True
            for seq in gaps:
                port.write(b"S%d\n" % seq)
            quiet_since = time.time()


class WakeWatch:
    """Runs the wake word over the board's live frames and wakes the board (or, in a
    dry run, only counts). Prints each near-miss episode's peak score for tuning."""

    def __init__(self, listener, port, dry_run=False):
        self.listener, self.port, self.dry_run = listener, port, dry_run
        self.hits = self.frames = 0
        self.episodes = []
        self._seen = 0
        self._peak = 0.0
        self._peak_at = 0

    def frame(self, seq, pcm):
        w = self.listener
        self.frames += 1
        fired = w.feed(seq, pcm)
        new = w.near[self._seen:]
        self._seen = len(w.near)
        if new:
            self._peak = max(self._peak, max(p for _, p in new))
            self._peak_at = w.samples_fed
        elif self._peak and w.samples_fed - self._peak_at > 16000:
            print(f"{time.strftime('%H:%M:%S')} wake score peaked {self._peak:.3f} (cutoff {w.cutoff})")
            self.episodes.append(self._peak)
            self._peak = 0.0
        if fired:
            self._peak = 0.0  # reported as a wake, not a near miss
            self.hits += 1
            print(f"{time.strftime('%H:%M:%S')} wake word: {w.name!r}" + (" (dry run)" if self.dry_run else ""))
            if not self.dry_run:
                self.port.write(b"W\n")

    def reset(self):
        self.listener.reset()
        self._seen = len(self.listener.near)


def serve_between_turns(port, dec, rec, last_reply, stop_when_played, wake=None, until=None):
    """Waits for the next recording, answering resend requests for the last reply
    and feeding live frames to the wake word meanwhile. True if told to stop: once
    that reply has played (or failed to), or at `until`."""
    deadline = time.time() + 60
    while rec.sample_rate is None:
        if stop_when_played and time.time() > deadline:
            print("self-test: the board never reported the reply as played")
            return True
        if until and time.time() > until:
            return True
        for f in dec.feed(port.read(8192)):
            if f[0] == FRAME_LIVE:
                if wake:
                    wake.frame(f[1], f[2])
            else:
                rec.add(*f)
        for line in dec.take_lines():
            if line.startswith("WB: resend ") and last_reply:
                seq = int(line.split()[-1])
                print(f"  board: {line}")
                if seq + 3 < len(last_reply):
                    port.write(last_reply[seq + 3])
            else:
                print(f"  board: {line}")
                if stop_when_played and line.startswith("WB: played"):
                    print(f"self-test passed ({dec.crc_errors} corrupt frame(s) from the board recovered)")
                    return True
    return False


def start_wake(args, port):
    if not args.wake:
        return None
    from wake import WakeListener

    listener = WakeListener(None if args.wake == "builtin" else args.wake, gain_db=args.wake_gain_db,
                            cutoff=args.wake_cutoff)
    port.write(b"L1\n")
    print(f"wake word {listener.name!r}, cutoff {listener.cutoff}, gain +{args.wake_gain_db:g} dB")
    return WakeWatch(listener, port, dry_run=args.wake_dry_run)


def soak(args):
    """False-wake count against whatever the room is doing, no turns taken."""
    port = open_port(args.port, args.baud)
    print(wait_until_ready(port))
    wake = start_wake(args, port)
    dec = FrameDecoder()
    t0 = time.time()
    serve_between_turns(port, dec, Recording(), [], False, wake, until=t0 + args.soak_minutes * 60)
    port.write(b"L0\n")
    heard_s = wake.listener.samples_fed / 16000
    near = sorted(wake.episodes, reverse=True)
    print(f"soak: {heard_s / 60:.1f} min of audio in {(time.time() - t0) / 60:.1f} min, {wake.frames} frames, "
          f"{dec.crc_errors} corrupt dropped")
    print(f"soak: {wake.hits} false wake(s); near-miss peaks: {', '.join(f'{p:.2f}' for p in near[:10]) or 'none'}; "
          f"highest score {wake.listener.peak:.3f}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", default=None)
    ap.add_argument("--baud", type=int, default=921600)
    ap.add_argument("--echo", action="store_true", help="skip Hermes; Janet repeats what she heard")
    ap.add_argument("--env", default=os.path.join(HOME, "janet.env"))
    ap.add_argument("--whisper", default="small.en")
    ap.add_argument("--voice", default=os.path.join(HOME, "voices", "en_US-lessac-medium.onnx"))
    ap.add_argument("--selftest", action="store_true",
                    help="one turn without touching the board: it listens as if tapped, then plays the reply")
    ap.add_argument("--wake", nargs="?", const="builtin", default=None, metavar="MODEL_JSON",
                    help="listen for a wake word (default: the built-in 'hey Jarvis' stand-in)")
    ap.add_argument("--wake-gain-db", type=float, default=20.0, help="boost for the board's quiet mic")
    ap.add_argument("--wake-cutoff", type=float, default=None, help="override the model's probability cutoff")
    ap.add_argument("--wake-dry-run", action="store_true", help="log wake words but don't wake the board")
    ap.add_argument("--soak-minutes", type=float, default=None,
                    help="with --wake-dry-run: count false wakes for this long, then report and exit")
    args = ap.parse_args()
    if args.soak_minutes and not args.wake_dry_run:
        sys.exit("--soak-minutes needs --wake-dry-run")

    if args.soak_minutes:
        return soak(args)

    hermes = None
    if not args.echo:
        env = {**load_env(args.env), **{k: v for k, v in os.environ.items() if k.startswith("HERMES_")}}
        if not env.get("HERMES_URL"):
            sys.exit(f"No HERMES_URL — put it in {args.env} or run with --echo")
        hermes = Hermes(env["HERMES_URL"], env.get("HERMES_API_KEY", ""), env.get("HERMES_MODEL"))
        print(f"Hermes at {hermes.url}, model {hermes.model}")

    voice = Voice(args.whisper, args.voice)
    convo = Conversation(SYSTEM_PROMPT)
    port = open_port(args.port, args.baud)
    print(wait_until_ready(port))
    wake = start_wake(args, port)
    if args.selftest:
        port.write(b"T\n")
        print("Self-test — the board is listening as if tapped; say something.")
    else:
        hint = f"say {wake.listener.name!r} or tap" if wake and not wake.dry_run else "tap the board"
        print(f"Ready — {hint} and talk. Ctrl-C to quit.")

    last_reply = []
    dec = FrameDecoder()
    while True:
        rec = Recording()
        if serve_between_turns(port, dec, rec, last_reply, args.selftest and last_reply, wake):
            return
        pcm = receive_utterance(port, dec, rec)
        if wake:
            wake.reset()
        t0 = time.time()
        heard = strip_wake(voice.transcribe(pcm))
        print(f"you ({len(pcm) / 32000:.1f}s audio, stt {time.time() - t0:.1f}s): {heard!r}")
        if not heard:
            answer = "Sorry, I didn't catch that."
        else:
            port.write(encode_frame(FRAME_TEXT, TEXT_STATUS, b"Thinking..."))
            port.write(encode_frame(FRAME_TEXT, 0, to_ascii(heard).encode()[:2048]))
            t1 = time.time()
            if hermes is None:
                answer = f"You said: {heard}"
            else:
                convo.add_user(heard)
                try:
                    answer = hermes.reply(convo.messages())
                    convo.add_assistant(answer)
                except Exception as e:  # noqa: BLE001 — say it out loud rather than hang
                    print(f"Hermes failed: {e}")
                    convo.turns.pop()
                    answer = "Sorry, I couldn't reach Hermes."
            print(f"janet ({time.time() - t1:.1f}s): {answer!r}")
        spoken = to_ascii(speakable(answer))
        t2 = time.time()
        audio = voice.speak(spoken)
        print(f"tts {time.time() - t2:.1f}s, {len(audio) / 32000:.1f}s of audio")
        last_reply = reply_frames(to_ascii(heard) or "(nothing)", spoken, audio)
        for f in last_reply:
            port.write(f)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print()
