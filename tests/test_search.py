"""Synthetic Discord rows. No network, model, or database required."""
from contextlib import redirect_stdout
from datetime import datetime, timezone
import io
import json
import os
from pathlib import Path
import struct
import sys
import unittest
from unittest.mock import Mock, call, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "adapters"))
import search


def hit(mid, kind="body", excerpt="example"):
    return mid, 321, datetime(2026, 1, 1, tzinfo=timezone.utc), kind, excerpt


@patch.dict(os.environ, ALEXANDRIA_GUILD_ID="123")
class SearchTest(unittest.TestCase):
    def setUp(self):
        self.db = Mock()
        self.encode = Mock()

    def results(self, action, value):
        with redirect_stdout(io.StringIO()) as output:
            search.search(self.db, action, value, self.encode)
        return [line.split("\t") for line in output.getvalue().splitlines()]

    def test_plan_rebuilds_tin_syntax(self):
        self.assertEqual(search.queries("What's [night] OR ☀ * café café?"),
                         ["night café", "[night café]"])
        self.assertEqual(search.queries('"a [new] york" @test -word'),
                         ['"a new york" test word'])
        self.assertEqual(search.queries("what is it"), [])

    def test_lexical_fills_from_broad_and_deduplicates_per_list(self):
        self.db.execute.side_effect = [
            [hit(92)], [hit(92), hit(15)],
            [hit(15, "ocr", "image"), hit(15, "embed")], [],
        ]
        rows = self.results("lexical", "spring hack")
        self.assertEqual([row[:2] for row in rows],
                         [["body", "92"], ["body", "15"], ["field", "15"]])
        self.assertEqual(rows[-1][5:], ["ocr", "image"])
        self.encode.assert_not_called()

    def test_hybrid_query_encoding_and_terminal_safe_output(self):
        self.encode.return_value = struct.pack("<f", -1) + bytes((search.DIM - 1) * 4)
        row = hit(13, "oc\tr", "hi\x1b[2J\x07\n\u2028\x9b\u202etext")
        dense = Mock()
        dense.fetchall.return_value = [row]
        self.db.execute.side_effect = [[], [], dense]
        with patch.object(search, "LIMIT", 1):
            rows = self.results("search", "Lamp?")
        self.encode.assert_called_once_with(["Lamp?"], "query")
        sql, args = self.db.execute.call_args.args
        self.assertEqual(sql, search.DENSE)
        self.assertEqual(json.loads(args[0]), [-1.0] + [0.0] * (search.DIM - 1))
        self.assertEqual(rows, [["dense", "13", "321", "123", "2026-01-01T00:00:00+00:00",
                                 "oc r", "hi [2J text"]])

    def test_related_uses_stored_vector_and_retries_short_prefix(self):
        self.db.execute.return_value.fetchone.return_value = ("stored",)
        self.db.execute.return_value.fetchall.side_effect = [[], [hit(20, "title")]]
        rows = self.results("related", "12")
        self.assertEqual(self.db.execute.call_args_list, [
            call(search.SEED, (12, search.SPACE)),
            call(search.DENSE, ("stored", search.SPACE, 2 * search.LIMIT, 12, search.LIMIT)),
            call(search.DENSE, ("stored", search.SPACE, None, 12, search.LIMIT)),
        ])
        self.assertEqual(rows[0][:2], ["dense", "20"])
        self.encode.assert_not_called()

    def test_missing_seed_and_invalid_input(self):
        for action, value in [("related", "12\n"), ("related", str(2**63)),
                              ("lexical", "[]"), ("search", "x" * 401)]:
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.results(action, value)
        self.db.execute.assert_not_called()
        self.db.execute.return_value.fetchone.return_value = None
        with self.assertRaisesRegex(ValueError, "No indexed"):
            self.results("related", "12")
        self.encode.assert_not_called()


if __name__ == "__main__":
    unittest.main()
