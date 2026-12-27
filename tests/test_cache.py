"""Synthetic cache fixtures only. No database or encoder required."""
import hashlib
import json
import struct
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "adapters"))
import import_cache as cache


def digest(data):
    return hashlib.sha256(data).hexdigest()


def pack_row(i, byteorder="<"):
    values = [0.0] * cache.DIM
    values[i] = -1.0
    return struct.pack(f"{byteorder}{cache.DIM}f", *values)


class CacheTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.lookup = self.root / "run" / "vec" / "lookup"
        self.lookup.mkdir(parents=True)
        self.keys = [hashlib.sha256(bytes([i])).digest() for i in range(5)]
        self.archive = self.root / "archive.f32"
        self.archive.write_bytes(pack_row(0) + pack_row(1))
        self.body = self.lookup / "body.f32"
        self.body.write_bytes(pack_row(2))
        self.index = self.lookup / "index.bin"
        self.index.write_bytes(b"".join(struct.pack(">32sI", self.keys[i], i) for i in (2, 0, 1)))
        space = dict(model=cache.MODEL, revision=cache.REV, dimension=cache.DIM)
        self.meta = dict(space, rows=3, distinct=3, sha256=digest(self.index.read_bytes()), chunks=[
            dict(origin="archive", file=self.archive.name, sha256=digest(self.archive.read_bytes()),
                 offset=0, rows=2),
            dict(origin="lookup", file=self.body.name, sha256=digest(self.body.read_bytes()),
                 offset=2, rows=1),
        ])
        self.catalog = self.lookup / "catalog.json"
        self.catalog.write_text(json.dumps(self.meta))
        self.delta = dict(space, rows=1, keys=[self.keys[3].hex()], sha256=digest(pack_row(3)))
        self.delta["file"] = self.delta["sha256"] + ".f32"
        self.delta["keysSha256"] = digest(json.dumps(self.delta["keys"]).encode())
        self.delta_path = self.lookup / f"delta-{self.delta['keysSha256']}.json"
        self.delta_path.write_text(json.dumps(self.delta))
        (self.lookup / self.delta["file"]).write_bytes(pack_row(3))

    @patch.object(cache, "BLOCK_ROWS", 1)
    def test_pgvector_bytes_match_full_import_across_origins(self):
        wanted = set(self.keys)
        found = cache.cached_rows(self.lookup, wanted)
        expected = {key: struct.pack(">HH", cache.DIM, 0) + pack_row(i, ">")
                    for i, key in enumerate(self.keys[:4])}
        self.assertEqual(found, expected)
        self.assertEqual(wanted, set(self.keys))
        keys, matrix = cache.catalog(self.root, self.lookup)
        self.assertEqual({k: cache.vector_bytes(matrix, i) for k, i in keys.items()}, expected)

    def test_misses_read_no_vector_files_and_hits_read_only_their_chunk(self):
        self.assertEqual(cache.cached_rows(self.root / "absent", set()), {})
        with patch.object(cache, "_blocks", wraps=cache._blocks) as blocks:
            self.assertEqual(cache.cached_rows(self.lookup, {self.keys[4]}), {})
            blocks.assert_not_called()
            self.assertEqual(set(cache.cached_rows(self.lookup, {self.keys[1]})), {self.keys[1]})
            self.assertEqual([call.args[2] for call in blocks.call_args_list], [self.archive])

    @patch.object(cache, "BLOCK_ROWS", 1)
    def test_corrupt_tail_after_last_hit_fails_whole_read(self):
        self.archive.write_bytes(pack_row(0) + pack_row(2))
        with self.assertRaisesRegex(ValueError, "digest"):
            cache.cached_rows(self.lookup, {self.keys[0]})
        with self.assertRaisesRegex(ValueError, "digest"):
            cache.catalog(self.root, self.lookup)

    def test_wrong_revision_or_keys_digest_rejected_even_on_miss(self):
        for changes in (dict(revision="other"), dict(keysSha256="bad")):
            self.delta_path.write_text(json.dumps(dict(self.delta, **changes)))
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                cache.cached_rows(self.lookup, {self.keys[4]})

    def test_duplicate_key_across_delta_and_index(self):
        self.delta["keys"] = [self.keys[0].hex()]
        self.delta["keysSha256"] = digest(json.dumps(self.delta["keys"]).encode())
        self.delta_path.write_text(json.dumps(self.delta))
        with self.assertRaisesRegex(ValueError, "duplicate"):
            cache.cached_rows(self.lookup, {self.keys[0]})

    def test_corrupt_index(self):
        self.index.write_bytes(bytes(self.index.stat().st_size))
        with self.assertRaisesRegex(ValueError, "index"):
            cache.cached_rows(self.lookup, {self.keys[0]})

    def test_offset_traversal_and_truncation(self):
        for changes in (dict(offset=0), dict(file="../../../archive.f32")):
            self.meta["chunks"][1].update(changes)
            self.catalog.write_text(json.dumps(self.meta))
            with self.subTest(changes=changes), self.assertRaisesRegex(ValueError, "chunk"):
                cache.cached_rows(self.lookup, {self.keys[2]})
            self.meta["chunks"][1].update(offset=2, file=self.body.name)
        self.catalog.write_text(json.dumps(self.meta))
        self.body.write_bytes(b"")
        with self.assertRaisesRegex(ValueError, "shape"):
            cache.cached_rows(self.lookup, {self.keys[2]})

    def test_nonfinite_selected_row(self):
        self.body.write_bytes(struct.pack("<f", float("nan")) + pack_row(2)[4:])
        self.meta["chunks"][1]["sha256"] = digest(self.body.read_bytes())
        self.catalog.write_text(json.dumps(self.meta))
        with self.assertRaisesRegex(ValueError, "Non-finite"):
            cache.cached_rows(self.lookup, {self.keys[2]})


if __name__ == "__main__":
    unittest.main()
