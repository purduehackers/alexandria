"""One paired exact retrieval comparison on an existing BGE archive.

Run with Python 3.10+ on macOS: python3 -B hybrid.py PATH_TO_RUN REPLAY_DIR
Requires vec/lookup under PATH_TO_RUN and its local sibling archives.
No model execution, database access, writes or network. Prints aggregate metrics.
"""
import base64
import ctypes as ct
import hashlib
import heapq
import json
import math
from array import array
from pathlib import Path
import struct
import sys

if not __debug__ or sys.byteorder != "little":
    raise RuntimeError("Run without -O on a little-endian machine")
root = Path(sys.argv[1]).resolve()
vec = root / "vec"
lookup = vec / "lookup"
run = Path(sys.argv[2]).resolve()
current = run / "snapshot"
sha = hashlib.sha256
dim = 384
stride = 4 * dim
js_space = "\t\n\v\f\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"

def load(path):
    return json.loads(path.read_bytes())

meta = load(current/"meta.json")
def capture(label):
    raw = (current/(label+".json")).read_bytes()
    assert sha(raw).hexdigest() == meta[label]["sha256"]
    rows = json.loads(raw)
    assert len(rows) == meta[label]["rows"]
    return rows

manifest = load(vec/"questions.json")
inputs = (vec/"inputs.json").read_bytes()
prep = load(vec/"prep.json")
assert sha(inputs).hexdigest() == manifest["signature"] == prep["signature"]
assert json.loads(inputs)["generation"] == prep["generation"]
questions = load(root/"questions.json")
assert questions == json.loads(inputs)["questions"]
assert len(questions) == manifest["rows"] == 18
nq = len(questions)
assert manifest["model"] == "Xenova/bge-small-en-v1.5"
assert manifest["revision"] == "ea104dacec62c0de699686887e3f920caeb4f3e3"
assert manifest["queryPrefix"] == "Represent this sentence for searching relevant passages: "
qbytes = (vec/"questions.f32").read_bytes()
assert len(qbytes) == manifest["bytes"] == nq*stride
assert sha(qbytes).hexdigest() == manifest["sha256"]

def checked(path):
    d = load(path)
    assert d["dimension"] == dim
    for k in ("model","revision"):
        assert d[k] == manifest[k]
    return d

def catalog():
    idx = checked(lookup/"catalog.json")
    raw = (lookup/"index.bin").read_bytes()
    assert sha(raw).hexdigest() == idx["sha256"]
    keys = dict(struct.iter_unpack(">32sI", raw))
    assert len(raw) == 36 * len(keys) == 36 * idx["distinct"]
    assert len(set(keys.values())) == len(keys) and max(keys.values()) < idx["rows"]
    pieces = list(idx["chunks"])
    total = idx["rows"]
    for delta in sorted(lookup.glob("delta-*.json")):
        doc = checked(delta)
        encoded = json.dumps(doc["keys"],separators=(",",":")).encode()
        assert sha(encoded).hexdigest() == doc["keysSha256"]
        assert doc["file"] == doc["sha256"] + ".f32" and len(doc["keys"]) == doc["rows"]
        pieces.append(dict(doc,origin="lookup",offset=total))
        for key in doc["keys"]:
            h = bytes.fromhex(key)
            assert h not in keys and len(h)==32
            keys[h] = total
            total += 1
    assert sum(c["rows"] for c in pieces)==total
    return keys,pieces,total

accelerate = ct.CDLL("/System/Library/Frameworks/Accelerate.framework/Accelerate")
gemm = accelerate.cblas_sgemm
gemm.restype = None
I,F,P = ct.c_int,ct.c_float,ct.c_void_p
gemm.argtypes = [I]*6+[F,P,I,P,I,F,P,I]
norm = accelerate.cblas_snrm2
norm.argtypes = [I,P,I]
norm.restype = F

def score(pieces,total,mask,extra):
    q = ct.create_string_buffer(qbytes)
    qnorms = [norm(dim,ct.addressof(q)+stride*j,1) for j in range(nq)]
    assert all(abs(x-1)<1e-5 for x in qnorms)
    scores = array("f",[0]) * (total*nq)
    norms = array("f",[0]) * total
    offset = 0
    for chunk in pieces:
        base = {"archive":root.parent,"lookup":lookup}[chunk["origin"]]
        path = (base/chunk["file"]).resolve()
        assert path.is_relative_to(base) and offset == chunk["offset"]
        digest = sha()
        with path.open("rb") as f:
            for start in range(0,chunk["rows"],4096):
                rows = min(4096,chunk["rows"]-start)
                block = bytearray(rows*stride)
                assert f.readinto(block)==len(block)
                digest.update(block)
                ptr = ct.addressof(ct.c_char.from_buffer(block))
                gemm(101,111,112,rows,nq,dim,1.,ptr,dim,q,dim,0.,scores.buffer_info()[0]+4*nq*offset,nq)
                for j in range(rows):
                    if mask[offset+j]:
                        value = norm(dim,ptr+j*stride,1)
                        assert abs(value-1)<1e-5
                        norms[offset+j] = value
                offset += rows
            assert not f.read(1) and digest.hexdigest()==chunk["sha256"]
    for raw in extra:
        block = bytearray(raw)
        ptr = ct.addressof(ct.c_char.from_buffer(block))
        gemm(101,111,112,1,nq,dim,1.,ptr,dim,q,dim,0.,scores.buffer_info()[0]+4*nq*offset,nq)
        norms[offset] = norm(dim,ptr,1)
        assert mask[offset] and abs(norms[offset]-1)<1e-5
        offset += 1
    assert offset == total
    print("Validated rows",total,"distinct used",sum(mask),"query capture equals corpus",prep["generation"]==meta["generation"],flush=True)
    return scores,norms,qnorms

def align(keys,total):
    extra = []
    extra_file = run/"extra.json"
    if extra_file.exists():
        for name,encoded in load(extra_file).items():
            h = bytes.fromhex(name)
            raw = base64.b64decode(encoded,validate=True)
            assert len(h)==32 and h not in keys and len(raw)==stride
            keys[h] = total+len(extra)
            extra.append(raw)
        print("Extra vector file digest",sha(extra_file.read_bytes()).hexdigest())
    mask = bytearray(total+len(extra))
    def slot(text):
        ix = keys[sha(text.encode()).digest()]
        mask[ix] = 1
        return ix
    channels = capture("channels")
    labels = {c["id"]:c["name"] for c in channels}
    assert len(channels)==len(labels)==meta["channelCount"]
    messages = capture("messages")
    assert len(messages)==meta["posts"]
    ids = {}
    docs = {}
    for m in messages:
        mid = int(m["id"])
        assert 0<mid<2**63 and mid not in ids
        ids[mid] = m["channel"]
        text = m["body"]
        if text.strip(js_space):
            title = labels[m["channel"]]
            assert title
            docs[mid] = (slot(text),slot(title+"\n"+text))
    del messages
    fields = capture("fields")
    assert len(fields)==meta["passages"]
    linked = {}
    for f in fields:
        mid = int(f["id"])
        assert mid in ids
        if f["body"].strip(js_space):
            linked.setdefault(mid,[]).append(slot(f["body"]))
    del fields
    # Tie rule for dense candidates: distance ASC, input_hash ASC, message ID DESC.
    # A blend uses its raw body hash as the deterministic input key.
    hash_order = array("i",[0])*len(mask)
    for i,h in enumerate(sorted(keys)):
        hash_order[keys[h]] = -i
    print("Messages",len(ids),"body+title",len(docs),"fields",sum(map(len,linked.values())),
          "field only",len(linked.keys()-docs.keys()),"no input",len(ids.keys()-docs.keys()-linked.keys()))
    return ids,docs,linked,mask,extra,hash_order

def lexical(ids,docs,linked):
    raw = (run/"tin.json").read_bytes()
    tin = json.loads(raw)
    assert tin["generation"]==meta["generation"] and len(tin["questions"])==nq
    lists = []
    for row in tin["questions"]:
        pair = [list(map(int,row[name])) for name in ("body","field")]
        for hits,source in zip(pair,(docs,linked)):
            assert len(set(hits))==len(hits)<=100 and set(hits)<=ids.keys() and set(hits)<=source.keys()
        lists.append(pair)
    print("TIN digest",sha(raw).hexdigest(),"sizes min/max per list",
          [(min(map(len,col)),max(map(len,col))) for col in zip(*lists)])
    return lists

def fuse(lists):
    # ranking.blood: body then field then dense, first occurrence per list.
    scores = {}
    for hits in lists:
        seen = set()
        for position,mid in enumerate(hits,1):
            if mid in seen:
                continue
            seen.add(mid)
            scores[mid] = scores.get(mid,0.) + 1./(60.+position)
    return sorted(scores,key=lambda mid:(scores[mid],mid),reverse=True)

def rank(docs,linked,lex,order,scores,norms,qnorms):
    results = []
    field_only = linked.keys()-docs.keys()
    for j,qn in enumerate(qnorms):
        # Cosine from cached unit embeddings. Re-normalize at float32 precision.
        sim = array("d",(s/(nn*qn) if nn else 0. for s,nn in zip(scores[j::nq],norms)))
        assert all(map(math.isfinite,sim))
        fields = {mid:max((sim[i],order[i],mid) for i in slots) for mid,slots in linked.items()}
        def candidates():
            for mid in field_only:
                yield (fields[mid],fields[mid])
            for mid,(a,b) in docs.items():
                s,t = sim[a],sim[b]
                x = max((s,order[a],mid),(t,order[b],mid))
                y = ((s+t)*0.5,order[a],mid)
                f = fields.get(mid)
                if f:
                    x,y = max(x,f),max(y,f)
                yield x,y
        top = [[],[]]
        for pair in candidates():
            for heap,hit in zip(top,pair):
                if len(heap)<100:
                    heapq.heappush(heap,hit)
                elif hit>heap[0]:
                    heapq.heapreplace(heap,hit)
        dense = [[hit[-1] for hit in sorted(heap,reverse=True)] for heap in top]
        assert all(len(set(row))==len(row)==100 for row in dense)
        results.append([fuse(lex[j]+[row]) for row in dense])
    return results

def evaluate(results,ids,docs,linked,names):
    from collections import Counter
    raw = (root/"active-citations218.json").read_bytes()
    rows = json.loads(raw)
    keys = ["new%02d"%(j+1) for j in range(nq)]
    assert [r["key"] for r in rows if r["key"].startswith("new")] == keys
    refs = [r["ids"] for r in rows if r["key"] in keys]
    gold = [set(map(int,row)) for row in refs]
    assert sum(map(len,gold))==sum(map(len,refs))==252
    coverage = Counter("absent" if mid not in ids else "body" if mid in docs else "fields only" if mid in linked else "no vector"
                       for g in gold for mid in g)
    print("Reference digest",sha(raw).hexdigest(),"coverage",dict(coverage))
    print("Unique fused sizes",[(min(map(len,col)),sum(map(len,col)),max(map(len,col))) for col in zip(*results)])
    for k in (12,100):
        metrics = [[],[]]
        wins = ties = losses = gained = lost = 0
        for (a,b),g in zip(results,gold):
            assert min(len(a),len(b))>=k
            u,v = g.intersection(a[:k]),g.intersection(b[:k])
            gained += len(v-u)
            lost += len(u-v)
            wins += len(v)>len(u)
            ties += len(v)==len(u)
            losses += len(v)<len(u)
            for stats,hits in zip(metrics,(u,v)):
                stats.append((len(hits),bool(hits),hits==g,len(hits)/len(g)))
        print("k",k,"question wins/ties/losses",wins,ties,losses,"citation gains/losses",gained,lost)
        for name,stats in zip(names,metrics):
            count,anyhit,full,macro = map(sum,zip(*stats))
            print(name,"hits",count,"micro",count/sum(map(len,gold)),"macro",macro/nq,"any",anyhit,"complete",full)
keys,pieces,total = catalog()
ids,docs,linked,mask,extra,order = align(keys,total)
del keys
lex = lexical(ids,docs,linked)
results = rank(docs,linked,lex,order,*score(pieces,len(mask),mask,extra))
evaluate(results,ids,docs,linked,("max","mean"))


def expand(ids,baselines):
    from bisect import bisect_left
    from collections import Counter,defaultdict,deque
    data = (run/"links.json").read_bytes()
    print("Link digest",sha(data).hexdigest())
    rows = json.loads(data)
    del data
    if isinstance(rows,dict):
        assert rows["generation"]==meta["generation"]
        rows = rows.get("links",rows.get("rows"))
    assert len(rows)==len(ids)
    seeds = {mid for base in baselines for mid in base[:12]}
    streams = defaultdict(list)
    replies = defaultdict(list)
    parent = {}
    times = {}
    seen = set()
    for uid,channel,ts,p in rows:
        mid = int(uid)
        assert mid not in seen and ids[mid]==str(channel) and math.isfinite(ts)
        seen.add(mid)
        streams[str(channel)].append((ts,mid))
        if mid in seeds:
            times[mid] = ts
            if p and int(p) in ids:
                parent[mid] = int(p)
        if p and int(p) in seeds:
            replies[int(p)].append((ts,mid))
    del rows
    assert seen==ids.keys()
    for stream in streams.values():
        stream.sort()
    counts = Counter()
    out = []
    for base in baselines:
        keep = dict.fromkeys(base[:12],"seed")
        explicit,nearby = [],[]
        for mid in base[:12]:
            ts = times[mid]
            stream = streams[ids[mid]]
            pos = bisect_left(stream,(ts,mid))
            assert stream[pos]==(ts,mid)
            linked_ids = [parent[mid]] if mid in parent else []
            linked_ids += [x for _,x in sorted(replies[mid])[:8]]
            explicit.append(deque(linked_ids))
            prior = stream[max(0,pos-3):pos]
            after = stream[pos+1:pos+5]
            nearby.append(deque(x for stamp,x in prior+after if abs(stamp-ts)<=720))
        # Repeatedly take the next still-unseen candidate per seed in rank order.
        # Explicit links are exhausted before chronological nearby turns.
        for phase,queues in (("link",explicit),("nearby",nearby),("refill",[deque(base)])):
            while len(keep)<100 and any(queues):
                for q in queues:
                    while q and q[0] in keep:
                        q.popleft()
                    if q and len(keep)<100:
                        keep[q.popleft()] = phase
        assert len(keep)==len(set(base))==100 and list(keep)[:12]==base[:12]
        counts.update(keep.values())
        out.append((base,list(keep)))
    print("Slots by source",dict(counts))
    return out


if (run/"links.json").is_file():
    evaluate(expand(ids,[base[:100] for base,_ in results]),ids,docs,linked,("max","expand"))
