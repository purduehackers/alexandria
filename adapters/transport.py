"""Bridge the Blood CLI to PostgreSQL and a pinned, offline encoder."""
import base64
from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path
import shlex
import struct
import subprocess
import sys

import psycopg

from db import DIM, MODEL, PREFIX, REV, SHA, SPACE, binary_copy, connect, verify_space
from import_cache import cached_rows, vector_bytes
from search import context, search

WEIGHT = '6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4'
PENDING = """
    SELECT DISTINCT sha256(convert_to(content,'UTF8')), content
    FROM alexandria.inputs i
    WHERE NOT EXISTS (
        SELECT FROM alexandria.embeddings e WHERE e.space=%s
        AND e.input_hash=sha256(convert_to(i.content,'UTF8'))
    ) LIMIT %s
"""


def validate(raw, mode, n, receipt):
    data = base64.b64decode(receipt['data'], validate=True)
    expected = dict(model=MODEL, revision=REV, dimension=DIM, mode=mode, device='cpu',
                    weightHash=WEIGHT, dtype='q8', pooling='cls', rows=n,
                    queryPrefix=PREFIX if mode == 'query' else '',
                    inputSha256=SHA(raw).hex(), sha256=SHA(data).hex())
    if any(receipt.get(k) != v for k, v in expected.items()) or len(data) != n * DIM * 4:
        raise ValueError("Encoder contract mismatch")
    for v in struct.iter_unpack(f'<{DIM}f', data):
        if not abs(math.sqrt(sum(x*x for x in v))-1) < 1e-5:
            raise ValueError("Invalid vector norm")
    return data


def encode(items, mode):
    if mode not in ('document', 'query') or not 1 <= len(items) <= 256:
        raise ValueError('Invalid encoder request')
    raw = json.dumps(items, separators=(',', ':'), ensure_ascii=False).encode()
    cmd = [os.environ['ALEXANDRIA_RUNTIME'], '--no-env-file', os.environ['ALEXANDRIA_ENCODER'], mode]
    if host := os.getenv('ALEXANDRIA_HOST'):
        cmd = ['/usr/bin/ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=12',
               '--', host, shlex.join(cmd)]
    # Never pass the database credential to the encoder. Only texts go over stdin.
    env = {k: os.environ[k] for k in ('HOME', 'PATH', 'SSH_AUTH_SOCK', 'TMPDIR') if k in os.environ}
    result = subprocess.run(cmd, input=raw, capture_output=True, check=True, timeout=150, env=env)
    return validate(raw, mode, len(items), json.loads(result.stdout))


def batch(db, limit):
    if not 1 <= limit <= 256:
        raise ValueError("Invalid batch size")
    # Direct session lock. Disconnect releases it, even if the encoder dies.
    if not db.execute("SELECT pg_try_advisory_lock(136201,1)").fetchone()[0]:
        return 'busy'
    pending = dict(db.execute(PENDING, (SPACE, limit)).fetchall())
    if not pending:
        return 'caught up'
    if any(SHA(v.encode()) != k for k, v in pending.items()):
        raise ValueError("Input hash mismatch")
    rows = {}
    if lookup := os.getenv('ALEXANDRIA_CACHE'):
        rows = cached_rows(Path(lookup), set(pending))
        for key in rows:
            del pending[key]
    if pending:
        data = encode(list(pending.values()), 'document')
        rows.update((key, vector_bytes(data, i)) for i, key in enumerate(pending))
    # One atomic COPY. The view detaches edits or deletions made during inference.
    binary_copy(db, rows.items())
    print(datetime.now(timezone.utc).isoformat(), 'stored', len(rows),
          'freshly encoded', len(pending), file=sys.stderr)
    return 'full' if len(rows) == limit else 'batch complete'


def status(db):
    row = db.execute("""
        WITH live AS (SELECT DISTINCT input_hash FROM alexandria.documents)
        SELECT count(*), count(e.input_hash), count(*)-count(e.input_hash)
        FROM live LEFT JOIN alexandria.embeddings e ON e.input_hash=live.input_hash AND e.space=%s
        """, (SPACE,)).fetchone()
    print(f'{SPACE}  {row[1]:,}/{row[0]:,} distinct inputs covered  ·  {row[2]:,} pending')


def main(action, arg):
    with connect() as db:
        verify_space(db)
        if action == 'batch':
            print(batch(db, int(arg)))
        elif action == 'status':
            status(db)
        elif action == 'context':
            context(db, arg)
        elif action in ('search', 'related', 'lexical'):
            search(db, action, arg, encode)
        else:
            raise ValueError("Invalid action")


if __name__ == '__main__':
    try:
        main(*sys.argv[1:])
    except Exception as error:
        # Do not log SQL parameters, raw encoder errors, credentials or message text.
        reason = type(error).__name__
        if isinstance(error, subprocess.CalledProcessError):
            reason = 'Check SSH connectivity to encoder host' if error.returncode == 255 else 'Encoder failed'
        elif isinstance(error, psycopg.Error):
            reason = 'Database error ' + (error.sqlstate or 'connecting over TLS')
        elif type(error) == ValueError and error.args and error.args[0] in (
                'No archived message for that ID', 'No indexed message body for that ID', 'Invalid Discord ID',
                'Expected a query of 1 to 400 characters', 'Include a keyword or quote a phrase'):
            reason = error.args[0]
        print(reason, file=sys.stderr)
        sys.exit(1)
