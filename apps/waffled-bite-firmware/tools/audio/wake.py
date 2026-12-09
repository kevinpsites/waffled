"""The wake word, Mac side: microWakeWord on the board's live mic stream.

microWakeWord is the model format ESPHome runs on ESP32s, so a "hey Janet"
model trained for it can later move onto the board unchanged. Until one is
trained, the built-in "hey Jarvis" model stands in.
"""

import re

import numpy as np

RATE = 16000
_WAKE = re.compile(r"^\s*(?:(?:hey|hi|okay|ok)[\s,]+)?(?:janet|jarvis)\b[\s,.!?]*", re.IGNORECASE)


def strip_wake(text):
    """Drops a leading wake phrase from a transcript ("Hey Janet, what's..." -> "what's...")."""
    return _WAKE.sub("", text, count=1).strip()


class WakeListener:
    """Feed it the board's numbered live frames; feed() is True once per wake word.

    gain_db makes up for the board's quiet mic (a voice lands around -35 to -50 dBFS).
    A skipped seq means a corrupt frame was dropped: silence of the same length goes
    in its place so the feature frontend's clock doesn't drift.
    """

    MAX_GAP_FRAMES = 128  # ~1 s of 256 B frames; a bigger jump is a reboot or a pause: resync

    def __init__(self, model_json=None, gain_db=20.0, cutoff=None, log_above=0.5, refractory_s=2.0):
        self.model_json, self.cutoff_override = model_json, cutoff
        self.gain = 10 ** (gain_db / 20)
        self.log_above = log_above
        self.refractory = int(refractory_s * RATE)
        self.near = []  # (samples_fed, probability) above log_above, for tuning
        self.reset()

    def _load(self):
        from pymicro_wakeword import MicroWakeWord, MicroWakeWordFeatures, Model

        self.model = (MicroWakeWord.from_config(self.model_json) if self.model_json
                      else MicroWakeWord.from_builtin(Model.HEY_JARVIS))
        self.features = MicroWakeWordFeatures()
        self.cutoff = self.cutoff_override or self.model.probability_cutoff

    @property
    def name(self):
        return self.model.wake_word

    def reset(self):
        self._load()
        self.samples_fed = 0
        self.last_seq = None
        self.quiet_until = 0
        self.peak = 0.0

    def feed(self, seq, pcm):
        fired = False
        if self.last_seq is not None:
            gap = (seq - self.last_seq - 1) & 0xFFFF
            if 0 < gap <= self.MAX_GAP_FRAMES:
                fired |= self._audio(bytes(gap * len(pcm)))
        self.last_seq = seq
        return self._audio(pcm) or fired

    def _audio(self, pcm):
        x = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) * self.gain
        boosted = np.clip(x, -32768, 32767).astype(np.int16).tobytes()
        self.samples_fed += len(pcm) // 2
        fired = False
        for f in self.features.process_streaming(boosted):
            p = self.model.process_streaming_prob(f) or 0.0
            self.peak = max(self.peak, p)
            if p > self.log_above:
                self.near.append((self.samples_fed, p))
            if p > self.cutoff and self.samples_fed >= self.quiet_until:
                self.quiet_until = self.samples_fed + self.refractory
                fired = True
        return fired
