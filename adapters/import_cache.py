"""Verified offline import and incremental reads of the local embedding cache."""
import array
import hashlib
import json
import math
import struct
import sys
from pathlib import Path

from db import DIM, MODEL, REV, SHA, SPACE, binary_copy, connect, verify_space

INDEX_ENTRY = struct.Struct(">32sI")
ROW_SIZE = DIM * 4
BLOCK_ROWS = 1024


def _manifest(path):
    doc = json.loads(path.read_bytes())
    if (doc["dimension"], doc["model"], doc["revision"]) != (DIM, MODEL, REV):
        raise ValueError("Wrong model")
    return doc


def _catalog(root, lookup):
    """Validate the complete index and chunk layout before reading any vector."""
    idx = _manifest(lookup / "catalog.json")
    data = (lookup / "index.bin").read_bytes()
    if SHA(data).hex() != idx["sha256"] or len(data) != INDEX_ENTRY.size * idx["distinct"]:
        raise ValueError("Invalid index digest or size")
    keys = dict(INDEX_ENTRY.iter_unpack(data))
    del data
    total = idx["rows"]
    if (len(keys) != idx["distinct"] or max(keys.values(), default=-1) >= total
            or len(set(keys.values())) != len(keys)):
        raise ValueError("Invalid index")

    chunks = list(idx["chunks"])
    for file in sorted(lookup.glob("delta-*.json")):
        delta = _manifest(file)
        encoded = json.dumps(delta["keys"], separators=(",", ":")).encode()
        if (delta["rows"] != len(delta["keys"])
                or SHA(encoded).hex() != delta["keysSha256"]
                or delta["file"] != delta["sha256"] + ".f32"):
            raise ValueError("Invalid delta")
        chunks.append(dict(delta, origin="lookup", offset=total))
        for value in delta["keys"]:
            key = bytes.fromhex(value)
            if len(key) != 32 or key in keys:
                raise ValueError("Invalid or duplicate vector key")
            keys[key] = total
            total += 1

    files = []
    start = 0
    for chunk in chunks:
        base = {"archive": root, "lookup": lookup}[chunk["origin"]]
        path = (base / chunk["file"]).resolve()
        rows = chunk["rows"]
        if (not path.is_relative_to(base) or chunk["offset"] != start
                or type(rows) is not int or rows < 0):
            raise ValueError("Invalid chunk")
        if path.stat().st_size != rows * ROW_SIZE:
            raise ValueError("Invalid shape")
        files.append((start, start + rows, path, chunk["sha256"]))
        start += rows
    if start != total:
        raise ValueError("Wrong total")
    return keys, files


def _blocks(start, stop, path, expected):
    """Callers must exhaust each selected file to verify its digest."""
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for offset in range(start, stop, BLOCK_ROWS):
            size = min(BLOCK_ROWS, stop - offset) * ROW_SIZE
            block = source.read(size)
            if len(block) != size:
                raise ValueError("Short vector file")
            digest.update(block)
            yield offset, block
        if source.read(1) or digest.hexdigest() != expected:
            raise ValueError("Invalid vector digest")


def catalog(root, lookup):
    keys, files = _catalog(root.resolve(), lookup.resolve())
    matrix = bytearray()
    for chunk in files:
        for _, block in _blocks(*chunk):
            matrix.extend(block)
    return keys, matrix


def vector_bytes(matrix, i):
    """Convert little-endian float32 to pgvector binary format bit for bit."""
    start = i * ROW_SIZE
    row = array.array("I")
    row.frombytes(matrix[start:start + ROW_SIZE])
    if len(row) != DIM:
        raise ValueError("Invalid vector length")
    row.byteswap()
    return struct.pack(">HH", DIM, 0) + row.tobytes()


def cached_rows(lookup: Path, wanted: set[bytes]) -> dict[bytes, bytes]:
    """Read hits from <archive>/<run>/vec/lookup without loading the full matrix."""
    if not wanted:
        return {}
    lookup = lookup.resolve()
    keys, files = _catalog(lookup.parents[2], lookup)
    hits = sorted(((keys[key], key) for key in wanted if key in keys), reverse=True)
    del keys
    result = {}
    for chunk in files:
        if not hits:
            break
        if hits[-1][0] >= chunk[1]:
            continue
        for offset, block in _blocks(*chunk):
            while hits and hits[-1][0] < offset + len(block) // ROW_SIZE:
                index, key = hits.pop()
                vector = vector_bytes(block, index - offset)
                if not all(map(math.isfinite, struct.unpack_from(f">{DIM}f", vector, 4))):
                    raise ValueError("Non-finite vector")
                result[key] = vector
    return result


def main():
    root,lookup=[Path(v).resolve() for v in sys.argv[1:]]
    keys,matrix=catalog(root,lookup)
    print("validated cache",len(keys),flush=True)
    with connect() as db:
        verify_space(db)
        if not db.execute('select pg_try_advisory_lock(136201,1)').fetchone()[0]:raise RuntimeError("Worker busy")
        with db.cursor(binary=True) as c:
            live={v[0] for v in c.execute("select distinct input_hash from alexandria.documents")}
            existing={v[0] for v in c.execute("select input_hash from alexandria.embeddings where space=%s",(SPACE,))}
        todo=sorted((live & keys.keys())-existing,key=keys.get)
        print("unique live",len(live),"uncached",len(live-keys.keys()),"copy",len(todo),"already stored",len(existing),flush=True)
        for i in range(0,len(todo),10000):
            batch=todo[i:i+10000]
            binary_copy(db,((k,vector_bytes(matrix,keys[k])) for k in batch))
            if i%50000==0:print("copied",i+len(batch),flush=True)
        # Compare all imported binary representations inside Postgres per ordered block.
        with db.cursor(binary=True) as c:
            n=0
            for k,h in c.execute("select input_hash,sha256(vector_send(embedding)) from alexandria.embeddings where space=%s",(SPACE,)):
                if k in keys:
                    if SHA(vector_bytes(matrix,keys[k]))!=h:raise ValueError("Vector mismatch")
                    n+=1
        print("verified",n,flush=True)
if __name__=="__main__":main()
