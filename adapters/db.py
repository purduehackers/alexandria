"""Pinned embedding space and PostgreSQL wire format."""
import hashlib
import os
from pathlib import Path
import sys

from dotenv import load_dotenv
import psycopg

load_dotenv(Path.home()/'.config'/'alexandria'/'worker.env', interpolate=False)
SPACE = "bge-small-v1"
MODEL = "Xenova/bge-small-en-v1.5"
REV = "ea104dacec62c0de699686887e3f920caeb4f3e3"
DIM = 384
PREFIX = "Represent this sentence for searching relevant passages: "


def SHA(data):
    return hashlib.sha256(data).digest()


def connect():
    options = dict(sslmode='verify-full', connect_timeout=12, autocommit=True,
                   application_name='alexandria', options='-c statement_timeout=60000')
    if sys.platform == 'darwin':
        options['sslrootcert'] = os.getenv('PGSSLROOTCERT', '/etc/ssl/cert.pem')
    return psycopg.connect(os.environ['ALEXANDRIA_DATABASE_URL'], **options)


def verify_space(db):
    found = db.execute("SELECT model,revision,dimensions,recipe FROM alexandria.spaces WHERE id=%s",
                       (SPACE,)).fetchone()
    if found != (MODEL, REV, DIM, 'q8/cls/l2/512/exact-utf8/v1'):
        raise ValueError('Wrong embedding space')


def binary_copy(db, rows):
    with db.cursor().copy("COPY alexandria.embeddings(space,input_hash,embedding) FROM STDIN (FORMAT binary)") as c:
        c.set_types(['text', 'bytea', 'bytea'])
        for key, vec in rows:
            c.write_row((SPACE, key, vec))
