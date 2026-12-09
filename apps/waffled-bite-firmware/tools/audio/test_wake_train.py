"""Tests for wake_train.py's own logic (not TensorFlow or the downloads).

  ~/waffled-voicelab/mww-train/.venv/bin/python -m unittest test_wake_train
"""

import json
import os
import tempfile
import unittest

from wake_train import NEAR_MISSES, PHRASES, Stages, manifest, variants


class VariantsTest(unittest.TestCase):
    def test_is_repeatable_for_a_seed(self):
        self.assertEqual(variants(50, PHRASES, seed=3), variants(50, PHRASES, seed=3))
        self.assertNotEqual(variants(50, PHRASES, seed=3), variants(50, PHRASES, seed=4))

    def test_spreads_across_speakers_and_delivery(self):
        vs = variants(2000, PHRASES, seed=1, speakers=904)
        self.assertEqual(len(vs), 2000)
        self.assertTrue(all(0 <= v["speaker_id"] < 904 for v in vs))
        self.assertGreater(len({v["speaker_id"] for v in vs}), 800)
        self.assertEqual({v["text"] for v in vs}, set(PHRASES))
        for key, lo, hi in (("length_scale", 0.75, 1.35), ("noise_scale", 0.4, 1.0), ("noise_w_scale", 0.5, 1.1)):
            vals = [v[key] for v in vs]
            self.assertTrue(lo <= min(vals) and max(vals) <= hi, key)
            self.assertGreater(max(vals) - min(vals), (hi - lo) * 0.8, key)

    def test_near_misses_never_say_the_wake_phrase(self):
        for text in NEAR_MISSES:
            self.assertNotRegex(text.lower(), r"\b(hey|hi)\W+janet")

    def test_near_misses_teach_that_janet_alone_is_not_a_wake(self):
        self.assertTrue(any("janet" in t.lower() for t in NEAR_MISSES))


class ManifestTest(unittest.TestCase):
    def test_matches_the_bundled_model_shape(self):
        m = manifest("hey_janet.tflite", "Hey Janet", cutoff=0.9, sliding_window=5, arena=30000)
        self.assertEqual(m["type"], "micro")
        self.assertEqual(m["version"], 2)
        self.assertEqual(m["model"], "hey_janet.tflite")
        self.assertEqual(m["wake_word"], "Hey Janet")
        self.assertEqual(m["micro"]["probability_cutoff"], 0.9)
        self.assertEqual(m["micro"]["sliding_window_size"], 5)
        self.assertEqual(m["micro"]["feature_step_size"], 10)
        self.assertEqual(m["micro"]["tensor_arena_size"], 30000)
        json.dumps(m)


class StagesTest(unittest.TestCase):
    def test_runs_each_stage_once_and_retries_a_failed_one(self):
        with tempfile.TemporaryDirectory() as d:
            stages, calls = Stages(d), []
            stages.run("download", lambda: calls.append("download"))
            stages.run("download", lambda: calls.append("again"))
            with self.assertRaises(RuntimeError):
                stages.run("train", lambda: (_ for _ in ()).throw(RuntimeError("boom")))
            stages.run("train", lambda: calls.append("train"))
            self.assertEqual(calls, ["download", "train"])
            self.assertTrue(os.path.exists(os.path.join(d, ".done-download")))


class RunNamesTest(unittest.TestCase):
    def test_a_named_run_gets_its_own_dir_and_model(self):
        from wake_train import run_paths
        d, name = run_paths("v2")
        self.assertTrue(d.endswith(os.path.join("runs", "v2")))
        self.assertEqual(name, "hey_janet_v2")
        self.assertEqual(run_paths("full")[1], "hey_janet")


if __name__ == "__main__":
    unittest.main()
