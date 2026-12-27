"""Synthetic worker and receipt tests. No live credentials or model required."""
import base64
import io
import os
import struct
import sys
import unittest
from contextlib import redirect_stderr
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "adapters"))
import transport as worker

VEC = struct.pack("<f", 1.0) + bytes((worker.DIM - 1) * 4)
WIRE = struct.pack(">HHf", worker.DIM, 0, 1.0) + bytes((worker.DIM - 1) * 4)


def receipt(data=VEC):
    return dict(model=worker.MODEL, revision=worker.REV, dimension=worker.DIM,
                mode="document", device="cpu", weightHash=worker.WEIGHT, dtype="q8",
                pooling="cls", rows=1, queryPrefix="", inputSha256=worker.SHA(b'["test"]').hex(),
                sha256=worker.SHA(data).hex(), data=base64.b64encode(data).decode())


class WorkerTest(unittest.TestCase):
    def setUp(self):
        self.db = Mock()
        self.db.execute.return_value.fetchone.return_value = (True,)
        self.db.execute.return_value.fetchall.return_value = []
        self.input = b'["test"]'
        self.old = worker.SHA(b"old")
        self.new = worker.SHA(b"new")

    def test_contract(self):
        self.assertEqual(worker.validate(self.input, "document", 1, receipt()), VEC)
        for key in ("revision", "weightHash", "queryPrefix", "inputSha256",
                    "sha256", "model", "pooling", "dimension", "mode", "rows"):
            with self.subTest(key=key), self.assertRaises(ValueError):
                worker.validate(self.input, "document", 1, dict(receipt(), **{key: "wrong"}))
        for data in (VEC[:-1], bytes(len(VEC)), struct.pack("<f", float("nan")) + VEC[4:]):
            with self.assertRaises(ValueError):
                worker.validate(self.input, "document", 1, receipt(data))

    @patch.object(worker, "encode")
    @patch.object(worker, "binary_copy")
    def test_idle_or_locked(self, write, encode):
        self.assertEqual(worker.batch(self.db, 256), "caught up")
        self.db.execute.return_value.fetchone.return_value = (False,)
        self.assertEqual(worker.batch(self.db, 256), "busy")
        self.assertEqual(self.db.execute.call_count, 3)
        for cap in (0, 257):
            with self.assertRaises(ValueError):
                worker.batch(self.db, cap)
        encode.assert_not_called()
        write.assert_not_called()

    @patch.dict(os.environ, ALEXANDRIA_CACHE="synthetic")
    @patch.object(worker, "encode", return_value=VEC)
    @patch.object(worker, "binary_copy")
    @patch.object(worker, "cached_rows")
    def test_cached_and_new(self, cache, write, encode):
        cache.return_value = {self.old: WIRE}
        self.db.execute.return_value.fetchall.return_value = [(self.old, "old"), (self.new, "new")]
        with redirect_stderr(io.StringIO()):
            self.assertEqual(worker.batch(self.db, 2), "full")
        encode.assert_called_once_with(["new"], "document")
        self.assertEqual(dict(write.call_args.args[1]), {self.old: WIRE, self.new: WIRE})

    @patch.dict(os.environ, ALEXANDRIA_CACHE="")
    @patch.object(worker, "binary_copy")
    @patch.object(worker, "encode", side_effect=RuntimeError)
    def test_no_partial_writes(self, encode, write):
        self.db.execute.return_value.fetchall.return_value = [(self.new, "changed")]
        with self.assertRaises(ValueError):
            worker.batch(self.db, 1)
        encode.assert_not_called()
        self.db.execute.return_value.fetchall.return_value = [(self.new, "new")]
        with self.assertRaises(RuntimeError):
            worker.batch(self.db, 1)
        write.assert_not_called()

    @patch.dict(os.environ, ALEXANDRIA_DATABASE_URL="private", ALEXANDRIA_HOST="",
                ALEXANDRIA_RUNTIME="/runtime", ALEXANDRIA_ENCODER="/encoder")
    @patch.object(worker.subprocess, "run")
    def test_no_db_secret_passed_to_model(self, run):
        import json
        run.return_value.stdout = json.dumps(receipt()).encode()
        self.assertEqual(worker.encode(["test"], "document"), VEC)
        self.assertNotIn("ALEXANDRIA_DATABASE_URL", run.call_args.kwargs["env"])
        self.assertEqual(run.call_args.kwargs["input"], self.input)
        self.assertNotIn("test", run.call_args.args[0])
