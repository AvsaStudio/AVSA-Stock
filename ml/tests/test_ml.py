"""Run from the repository root: python -m unittest discover ml/tests"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

ML = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ML / "anomaly"), str(ML / "sentiment")]
import evaluate  # noqa: E402
import train  # noqa: E402


class RobustZTest(unittest.TestCase):
    def test_matches_javascript_values(self):
        # Same inputs and outputs as backend/test/ml.test.js, so both languages agree.
        self.assertAlmostEqual(evaluate.robust_z(10, np.array([1, 2, 3, 2, 1, 2, 3])), 5.396, places=6)
        self.assertAlmostEqual(evaluate.robust_z(-0.004, np.array([0.001, -0.002, 0.0005, 0, 0.0015, -0.001])), -2.866625, places=6)
        self.assertEqual(evaluate.robust_z(5, np.array([5, 5, 5, 5])), 0.0)

    def test_evaluation_runs_on_synthetic_data(self):
        with tempfile.TemporaryDirectory() as folder:
            report = Path(folder) / "report.json"
            evaluate.main(["--seed", "1", "--report", str(report)])
            result = json.loads(report.read_text())
        self.assertGreater(result["injected"], 0)
        self.assertEqual(len(result["results"]), 2)


class SentimentTrainingTest(unittest.TestCase):
    def test_trains_and_exports_a_model(self):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder) / "model.json"
            train.main(["--data", str(ML / "sentiment" / "sample_headlines.csv"), "--out", str(out), "--min-df", "1"])
            model = json.loads(out.read_text())
        self.assertEqual(model["format"], train.FORMAT)
        self.assertEqual(model["classes"], list(train.LABELS))
        self.assertEqual(len(model["coef"][0]), len(model["terms"]))
        self.assertIn("macroF1", model["metrics"])


if __name__ == "__main__":
    unittest.main()
