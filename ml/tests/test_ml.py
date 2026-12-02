"""Run from the repository root: python -m unittest discover ml/tests"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

ML = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ML / "anomaly"), str(ML / "sentiment"), str(ML / "reports")]
import evaluate  # noqa: E402
import make_report  # noqa: E402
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


class ReportTest(unittest.TestCase):
    def test_report_data(self):
        fixture = ML.parent / "backend" / "test" / "fixtures" / "sentiment-model.fixture.json"
        model = make_report.load_models([fixture])[0]
        terms, weights = make_report.top_terms(model, "positive", k=5)
        self.assertEqual(len(terms), 5)
        self.assertEqual(weights, sorted(weights, reverse=True))
        data = make_report.anomaly_data(seed=1)
        self.assertEqual(len(data["x"]), len(data["y"]))

    def test_html_report(self):
        try:
            import plotly  # noqa: F401
        except ImportError:
            self.skipTest("plotly not installed")
        fixture = ML.parent / "backend" / "test" / "fixtures" / "sentiment-model.fixture.json"
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder) / "report.html"
            make_report.main(["--models", str(fixture), "--out", str(out)])
            html = out.read_text()
        self.assertIn("Anomaly detection trade-off", html)
        self.assertIn("plotly", html.lower())


if __name__ == "__main__":
    unittest.main()
