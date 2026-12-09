"""Train the "hey Janet" wake word (microWakeWord) on this Mac.

  V=~/waffled-voicelab/mww-train/.venv/bin/python
  $V tools/audio/wake_train.py --smoke     # tiny end-to-end check, minutes
  $V tools/audio/wake_train.py             # the real model

Stages (download, background, samples, features, train, export) leave a marker
in the run directory and are skipped on a rerun, so a crash resumes where it
stopped. The negative and background data are licensed for non-commercial use:
the model is for this house and stays out of the repo.
"""

import argparse
import io
import json
import os
import random
import shutil
import subprocess
import sys
import time
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor

HOME = os.path.expanduser("~/waffled-voicelab")
LAB = os.path.join(HOME, "mww-train")
DATA = os.path.join(LAB, "data")
VOICE = os.path.join(HOME, "voices", "en_US-libritts_r-medium.onnx")
OUT = os.path.join(HOME, "models")
RATE = 16000

PHRASES = ["hey janet", "hey, janet", "hey janet!"]
NEAR_MISSES = [
    "hey jane", "hey jarvis", "planet", "hey jenny", "hey janice", "hey annette",
    "hey jen", "hi jack", "hey channel", "gannet", "hey jamie", "hey there",
    "hey june", "hey janine", "hey jen, it", "hey janey", "hey gemma", "a planet",
    # Her name in conversation must not wake her: only "hey Janet" does.
    "i met janet yesterday", "ask janet", "janet said so", "is that janet's?", "janet",
    "tell janet", "where's janet", "janet and jen", "hey jen it", "hey janice!",
    "hey jenny!", "hey jen!", "hey genet", "hey jana", "hey jan, it",
]

HF_NEG = "https://huggingface.co/datasets/kahrendt/microwakeword/resolve/main/"
HF_RIR = "davidscripka/MIT_environmental_impulse_responses"
AUDIOSET = "https://huggingface.co/datasets/agkphysics/AudioSet/resolve/main/data/bal_train/00.parquet"
FMA = "https://huggingface.co/datasets/mchl914/fma_xsmall/resolve/main/fma_xs.zip"


def variants(n, texts, seed, speakers=904):
    """n synthesis settings: every speaker once per cycle, delivery varied."""
    rng = random.Random(seed)
    order = []
    out = []
    for i in range(n):
        if not order:
            order = list(range(speakers))
            rng.shuffle(order)
        out.append({
            "text": texts[i % len(texts)],
            "speaker_id": order.pop(),
            "length_scale": round(rng.uniform(0.75, 1.35), 3),
            "noise_scale": round(rng.uniform(0.4, 1.0), 3),
            "noise_w_scale": round(rng.uniform(0.5, 1.1), 3),
        })
    return out


def run_paths(run):
    """("full" is the first model, hey_janet; later runs get their own suffix.)"""
    return os.path.join(LAB, "runs", run), "hey_janet" if run == "full" else "hey_janet_" + run


def manifest(model_file, wake_word, cutoff, sliding_window, arena):
    return {
        "type": "micro",
        "wake_word": wake_word,
        "author": "waffled-voicelab",
        "website": "",
        "model": model_file,
        "trained_languages": ["en"],
        "version": 2,
        "micro": {
            "probability_cutoff": cutoff,
            "feature_step_size": 10,
            "sliding_window_size": sliding_window,
            "tensor_arena_size": arena,
            "minimum_esphome_version": "2024.7.0",
        },
    }


class Stages:
    def __init__(self, run_dir):
        self.run_dir = run_dir
        os.makedirs(run_dir, exist_ok=True)

    def run(self, name, fn):
        marker = os.path.join(self.run_dir, ".done-" + name)
        if os.path.exists(marker):
            log("%s: already done" % name)
            return
        log("%s: starting" % name)
        t = time.time()
        fn()
        open(marker, "w").close()
        log("%s: done in %.0f s" % (name, time.time() - t))


def log(msg):
    print(time.strftime("%H:%M:%S"), msg, flush=True)


def fetch(url, path):
    if os.path.exists(path):
        return path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": "voicelab-trainer"})
    with urllib.request.urlopen(req) as r, open(path + ".part", "wb") as f:
        shutil.copyfileobj(r, f, 1 << 20)
    os.replace(path + ".part", path)
    return path


# ── stages ───────────────────────────────────────────────────────────────────

def download(negatives):
    dl = os.path.join(DATA, "downloads")
    for name in negatives:
        dest = os.path.join(DATA, "negative_datasets", name)
        if os.path.isdir(dest):
            continue
        log("  fetching %s.zip" % name)
        z = fetch(HF_NEG + name + ".zip", os.path.join(dl, name + ".zip"))
        with zipfile.ZipFile(z) as zf:
            zf.extractall(os.path.join(DATA, "negative_datasets"))
        os.remove(z)
    rirs = os.path.join(DATA, "mit_rirs")
    if not os.path.isdir(rirs) or len(os.listdir(rirs)) < 200:
        api = "https://huggingface.co/api/datasets/%s/tree/main/16khz" % HF_RIR
        files = [i["path"] for i in json.load(urllib.request.urlopen(api)) if i["path"].endswith(".wav")]
        base = "https://huggingface.co/datasets/%s/resolve/main/" % HF_RIR
        with ThreadPoolExecutor(8) as ex:
            list(ex.map(lambda p: fetch(base + p, os.path.join(rirs, os.path.basename(p))), files))
    fetch(AUDIOSET, os.path.join(dl, "audioset_bal_train_00.parquet"))
    fetch(FMA, os.path.join(dl, "fma_xs.zip"))


def to_16k(x, rate):
    import numpy as np
    from fractions import Fraction
    from scipy.signal import resample_poly
    if x.ndim > 1:
        x = x.mean(axis=1)
    if rate != RATE:
        f = Fraction(RATE, rate).limit_denominator(1000)
        x = resample_poly(x, f.numerator, f.denominator)
    return (np.clip(x, -1, 1) * 32767).astype(np.int16)


def background(max_clips):
    import pyarrow.parquet as pq
    import soundfile as sf
    from scipy.io import wavfile
    out = os.path.join(DATA, "audioset_16k")
    os.makedirs(out, exist_ok=True)
    table = pq.read_table(os.path.join(DATA, "downloads", "audioset_bal_train_00.parquet"), columns=["video_id", "audio"])
    for vid, audio in list(zip(table.column("video_id").to_pylist(), table.column("audio").to_pylist()))[:max_clips]:
        x, rate = sf.read(io.BytesIO(audio["bytes"]), dtype="float32")
        wavfile.write(os.path.join(out, vid + ".wav"), RATE, to_16k(x, rate))
    out = os.path.join(DATA, "fma_16k")
    os.makedirs(out, exist_ok=True)
    done = bad = 0
    with zipfile.ZipFile(os.path.join(DATA, "downloads", "fma_xs.zip")) as zf:
        for name in [n for n in zf.namelist() if n.endswith(".mp3")][:max_clips]:
            try:
                x, rate = sf.read(io.BytesIO(zf.read(name)), dtype="float32")
                wavfile.write(os.path.join(out, os.path.basename(name)[:-4] + ".wav"), RATE, to_16k(x, rate))
                done += 1
            except Exception:
                bad += 1
    log("  background: %d music clips (%d unreadable)" % (done, bad))


_voice = None


def _init_voice():
    global _voice
    from piper import PiperVoice
    _voice = PiperVoice.load(VOICE)


def _synth(job):
    import numpy as np
    from piper import SynthesisConfig
    from scipy.io import wavfile
    path, v = job
    cfg = SynthesisConfig(speaker_id=v["speaker_id"], length_scale=v["length_scale"],
                          noise_scale=v["noise_scale"], noise_w_scale=v["noise_w_scale"])
    audio = np.concatenate([c.audio_float_array for c in _voice.synthesize(v["text"], cfg)])
    wavfile.write(path, RATE, to_16k(audio, _voice.config.sample_rate))


def samples(run_dir, sub, n):
    from multiprocessing import Pool
    texts, seed = (PHRASES, 1) if sub == "positive" else (NEAR_MISSES, 2)
    d = os.path.join(run_dir, "clips", sub)
    os.makedirs(d, exist_ok=True)
    jobs = [(os.path.join(d, "%05d.wav" % i), v) for i, v in enumerate(variants(n, texts, seed))]
    with Pool(8, initializer=_init_voice) as pool:
        for i, _ in enumerate(pool.imap_unordered(_synth, jobs, chunksize=16)):
            if i % 2000 == 0:
                log("  %d/%d clips" % (i, len(jobs)))


def features(run_dir, sub):
    from microwakeword.audio.augmentation import Augmentation
    from microwakeword.audio.clips import Clips
    from microwakeword.audio.spectrograms import SpectrogramGeneration
    from mmap_ninja.ragged import RaggedMmap
    augmenter = Augmentation(
        augmentation_duration_s=3.2,
        augmentation_probabilities={
            "SevenBandParametricEQ": 0.1, "TanhDistortion": 0.1, "PitchShift": 0.1,
            "BandStopFilter": 0.1, "AddColorNoise": 0.1, "AddBackgroundNoise": 0.75,
            "Gain": 1.0, "RIR": 0.5,
        },
        impulse_paths=[os.path.join(DATA, "mit_rirs")],
        background_paths=[os.path.join(DATA, "fma_16k"), os.path.join(DATA, "audioset_16k")],
        background_min_snr_db=-5, background_max_snr_db=10,
        min_jitter_s=0.195, max_jitter_s=0.205,
    )
    clips = Clips(input_directory=os.path.join(run_dir, "clips", sub), file_pattern="*.wav",
                  remove_silence=False, random_split_seed=10, split_count=0.1)
    for split, split_name, repeat, slide in (("training", "train", 2, 10), ("validation", "validation", 1, 10), ("testing", "test", 1, 1)):
        out = os.path.join(run_dir, "features", sub, split, "wakeword_mmap")
        if os.path.isdir(out):
            shutil.rmtree(out)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        gen = SpectrogramGeneration(clips=clips, augmenter=augmenter, slide_frames=slide, step_ms=10)
        RaggedMmap.from_generator(out_dir=out, sample_generator=gen.spectrogram_generator(split=split_name, repeat=repeat),
                                  batch_size=100, verbose=False)


def reuse_positives(src_run, run_dir):
    """Clone (APFS copy-on-write: instant, no extra space) another run's positive clips and features."""
    src = run_paths(src_run)[0]
    for part in ("clips", "features"):
        os.makedirs(os.path.join(run_dir, part), exist_ok=True)
        subprocess.run(["cp", "-Rc", os.path.join(src, part, "positive"), os.path.join(run_dir, part, "positive")], check=True)


def training_config(run_dir, negatives, steps, near_weight=4.0):
    neg = os.path.join(DATA, "negative_datasets")
    feats = [
        {"features_dir": os.path.join(run_dir, "features", "positive"), "sampling_weight": 2.0,
         "penalty_weight": 1.0, "truth": True, "truncation_strategy": "truncate_start", "type": "mmap"},
        {"features_dir": os.path.join(run_dir, "features", "near_miss"), "sampling_weight": near_weight,
         "penalty_weight": 1.0, "truth": False, "truncation_strategy": "truncate_start", "type": "mmap"},
    ]
    weights = {"speech": 10.0, "dinner_party": 10.0, "no_speech": 5.0}
    for name in negatives:
        if name == "dinner_party_eval":
            feats.append({"features_dir": os.path.join(neg, name), "sampling_weight": 0.0, "penalty_weight": 1.0,
                          "truth": False, "truncation_strategy": "split", "type": "mmap"})
        else:
            feats.append({"features_dir": os.path.join(neg, name), "sampling_weight": weights[name], "penalty_weight": 1.0,
                          "truth": False, "truncation_strategy": "random", "type": "mmap"})
    return {
        "window_step_ms": 10,
        "train_dir": os.path.join(run_dir, "trained_models", "wakeword"),
        "features": feats,
        "training_steps": [steps],
        "positive_class_weight": [1],
        "negative_class_weight": [20],
        "learning_rates": [0.001],
        "batch_size": 128,
        "time_mask_max_size": [0], "time_mask_count": [0],
        "freq_mask_max_size": [0], "freq_mask_count": [0],
        "eval_step_interval": min(500, max(50, steps // 4)),
        "clip_duration_ms": 1500,
        "target_minimization": 0.9,
        "minimization_metric": None,
        "maximization_metric": "average_viable_recall",
    }


def train(run_dir, negatives, steps, near_weight):
    import yaml
    cfg = os.path.join(run_dir, "training_parameters.yaml")
    with open(cfg, "w") as f:
        yaml.dump(training_config(run_dir, negatives, steps, near_weight), f)
    cmd = [sys.executable, "-m", "microwakeword.model_train_eval", "--training_config=" + cfg,
           "--train", "1", "--restore_checkpoint", "1",
           "--test_tf_nonstreaming", "0", "--test_tflite_nonstreaming", "0",
           "--test_tflite_nonstreaming_quantized", "0", "--test_tflite_streaming", "0",
           "--test_tflite_streaming_quantized", "1", "--use_weights", "best_weights",
           "mixednet", "--pointwise_filters", "64,64,64,64", "--repeat_in_block", "1, 1, 1, 1",
           "--mixconv_kernel_sizes", "[5], [7,11], [9,15], [23]", "--residual_connection", "0,0,0,0",
           "--first_conv_filters", "32", "--first_conv_kernel_size", "5", "--stride", "3"]
    subprocess.run(cmd, cwd=run_dir, check=True)


def export(run_dir, name):
    src = os.path.join(run_dir, "trained_models", "wakeword", "tflite_stream_state_internal_quant", "stream_state_internal_quant.tflite")
    os.makedirs(OUT, exist_ok=True)
    shutil.copy(src, os.path.join(OUT, name + ".tflite"))
    with open(os.path.join(OUT, name + ".json"), "w") as f:
        json.dump(manifest(name + ".tflite", "Hey Janet", cutoff=0.9, sliding_window=5, arena=30000), f, indent=2)
    log("  wrote %s.tflite + .json to %s" % (name, OUT))


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--smoke", action="store_true", help="tiny run that proves every stage works")
    ap.add_argument("--run", default="full", help="run name: its own dir and model file (hey_janet_<run>)")
    ap.add_argument("--reuse-positives", metavar="RUN", help="take the positive clips + features from an earlier run")
    ap.add_argument("--positives", type=int, default=10000)
    ap.add_argument("--near-misses", type=int, default=5000)
    ap.add_argument("--near-weight", type=float, default=4.0, help="how often training batches draw near misses")
    ap.add_argument("--steps", type=int, default=10000)
    args = ap.parse_args()

    if args.smoke:
        run_dir, name = run_paths("smoke")
        negatives, n_pos, n_neg, steps, bg = ["dinner_party_eval"], 200, 100, 200, 60
    else:
        run_dir, name = run_paths(args.run)
        negatives = ["dinner_party", "dinner_party_eval", "no_speech", "speech"]
        n_pos, n_neg, steps, bg = args.positives, args.near_misses, args.steps, 100000

    kind = "smoke" if args.smoke else "full"
    data_stages = Stages(DATA)
    data_stages.run("download-" + kind, lambda: download(negatives))
    data_stages.run("background-" + kind, lambda: background(bg))
    stages = Stages(run_dir)
    if args.reuse_positives:
        stages.run("reuse-positives", lambda: reuse_positives(args.reuse_positives, run_dir))
    else:
        stages.run("samples-positive", lambda: samples(run_dir, "positive", n_pos))
        stages.run("features-positive", lambda: features(run_dir, "positive"))
    stages.run("samples-near_miss", lambda: samples(run_dir, "near_miss", n_neg))
    stages.run("features-near_miss", lambda: features(run_dir, "near_miss"))
    stages.run("train", lambda: train(run_dir, negatives, steps, args.near_weight))
    stages.run("export", lambda: export(run_dir, name))


if __name__ == "__main__":
    main()
