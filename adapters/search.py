"""Return independent, ordered Discord candidate lists to Blood for fusion."""
import os
import re
import struct
import unicodedata
from zoneinfo import ZoneInfo

from db import DIM, SPACE

LIMIT = 100
FILLER = frozenset("""
    a an and are as at be by can could did do does for from get had has have how
    i in is it its last me my of on or our please should so that the their they
    this to us was we were what when where which who why will with would you your
""".split())


def tokens(text):
    return [word[:80] for word in re.findall(r"[^\W_]+", text.lower())]


def queries(text):
    # Only alphanumerics and our own phrase / disjunction syntax reach TINQL.
    quoted = re.findall(r'"([^"]+)"', text)
    phrases = ['"' + " ".join(words) + '"' for p in quoted if (words := tokens(p))]
    outside = re.sub(r'"[^"]+"', " ", text)
    words = tokens(re.sub(r"['’]s\b", "", outside, flags=re.I))
    terms = list(dict.fromkeys(w for w in words if w not in FILLER))[:16]
    if phrases:
        return [" ".join(phrases + terms)]
    if not terms:
        return []
    anchor = " ".join(terms)
    return [anchor, f"[{anchor}]"] if len(terms) > 1 else [anchor]


# Keep score + LIMIT together on each TIN index. Join passage metadata only
# after the top-k scan, and return the passage itself, never the poster's body.
BODY = """
    SELECT id, channel_id, sent_at, 'body', left(body, 320)
    FROM organizer.messages WHERE body ==> %s
    ORDER BY tin.score(ctid) DESC LIMIT %s
"""
FIELD = """
    WITH hits AS MATERIALIZED (
        SELECT message_id, kind, left(body, 320) AS excerpt, tin.score(ctid) AS score
        FROM organizer.passages WHERE body ==> %s
        ORDER BY score DESC LIMIT %s
    )
    SELECT m.id, m.channel_id, m.sent_at, h.kind, h.excerpt
    FROM hits h JOIN organizer.messages m ON m.id = h.message_id
    ORDER BY h.score DESC, m.id DESC, h.kind, h.excerpt
"""


def lexical(db, sql, plans):
    # Require co-occurrence first. Fill empty slots with broader matches.
    seen = set()
    for query in plans:
        for row in db.execute(sql, (query, LIMIT)):
            if row[0] in seen:
                continue
            seen.add(row[0])
            yield row
            if len(seen) == LIMIT:
                return


SEED = """
    SELECT e.embedding::text
    FROM alexandria.documents d JOIN alexandria.embeddings e USING (input_hash)
    WHERE d.message_id = %s AND d.kind = 'body' AND e.space = %s
"""

DENSE = """
    WITH nearest AS MATERIALIZED (
        SELECT input_hash, embedding <=> %s::vector AS distance
        FROM alexandria.embeddings WHERE space = %s
        ORDER BY distance, input_hash LIMIT %s
    ), best AS (
        SELECT DISTINCT ON (i.message_id) i.message_id, i.kind, left(i.content, 320) AS excerpt,
               n.distance, n.input_hash
        FROM nearest n JOIN alexandria.inputs i
          ON sha256(convert_to(i.content, 'UTF8')) = n.input_hash
        WHERE i.message_id <> %s
        ORDER BY i.message_id, n.distance, n.input_hash, i.kind, i.field_path
    )
    SELECT m.id, m.channel_id, m.sent_at, b.kind, b.excerpt
    FROM best b JOIN organizer.messages m ON m.id = b.message_id
    ORDER BY b.distance, b.input_hash, m.id DESC LIMIT %s
"""


def dense(db, vector, seed):
    # The same (distance, hash) order before and after resolving live inputs
    # makes a full page exact. If edits or shared parents exhaust that prefix,
    # retry without the prefix limit to include every remaining live vector.
    for size in (2 * LIMIT, None):
        rows = db.execute(DENSE, (vector, SPACE, size, seed, LIMIT)).fetchall()
        if len(rows) == LIMIT or size is None:
            return rows


def snowflake(value):
    if not re.fullmatch(r"[1-9][0-9]{0,18}", value) or int(value) >= 2**63:
        raise ValueError("Invalid Discord ID")
    return int(value)


def clean(value):
    # Strip C0, C1 and Unicode formatting controls, including bidi overrides.
    text = "".join(" " if unicodedata.category(c) in ("Cc", "Cf") else c for c in value)
    return " ".join(text.split()) or "…"


def search(db, action, value, encode):
    guild = snowflake(os.environ["ALEXANDRIA_GUILD_ID"])
    lists = {}
    if action == "related":
        seed = snowflake(value)
        row = db.execute(SEED, (seed, SPACE)).fetchone()
        if not row:
            raise ValueError("No indexed message body for that ID")
        lists["dense"] = dense(db, row[0], seed)
    elif action in ("lexical", "search"):
        if not value.strip() or len(value) > 400:
            raise ValueError("Expected a query of 1 to 400 characters")
        plans = queries(value)
        if not plans and action == "lexical":
            raise ValueError("Include a keyword or quote a phrase")
        lists["body"] = list(lexical(db, BODY, plans))
        lists["field"] = list(lexical(db, FIELD, plans))
        if action == "search":
            vector = struct.unpack(f"<{DIM}f", encode([value], "query"))
            lists["dense"] = dense(db, str(list(vector)), 0)
    else:
        raise ValueError("Unknown search action")
    for tag, rows in lists.items():
        for message, channel, sent, kind, excerpt in rows:
            print(tag, message, channel, guild, sent.isoformat(), clean(kind), clean(excerpt), sep="\t")


# One bounded read around the original. Nearby messages are leads. An explicit
# parent or reply is labeled separately, even if it also falls inside the window.
CONTEXT = """
    WITH seed AS MATERIALIZED (
        SELECT id,channel_id,sent_at,reply_to FROM organizer.messages WHERE id=%s
    ), choices AS (
        SELECT id, 'seed' AS relation, 0 AS priority FROM seed
        UNION ALL SELECT reply_to, 'parent', 1 FROM seed WHERE reply_to IS NOT NULL
        UNION ALL (
            SELECT m.id, 'reply', 2 FROM organizer.messages m JOIN seed s ON m.reply_to=s.id
            ORDER BY m.sent_at, m.id LIMIT 8
        )
        UNION ALL (
            SELECT m.id, 'before', 3 FROM organizer.messages m JOIN seed s USING(channel_id)
            WHERE (m.sent_at,m.id)<(s.sent_at,s.id) AND m.sent_at>=s.sent_at-interval '12 minutes'
            ORDER BY m.sent_at DESC,m.id DESC LIMIT 3
        )
        UNION ALL (
            SELECT m.id, 'after', 3 FROM organizer.messages m JOIN seed s USING(channel_id)
            WHERE (m.sent_at,m.id)>(s.sent_at,s.id) AND m.sent_at<=s.sent_at+interval '12 minutes'
            ORDER BY m.sent_at,m.id LIMIT 4
        )
    ), picked AS (
        SELECT DISTINCT ON(id) id,relation FROM choices ORDER BY id,priority
    )
    SELECT p.relation, m.id, m.channel_id,
           m.sent_at,
           coalesce(nullif(m.display_name,''), m.username, m.author_id::text),
           left(concat_ws(' ',nullif(m.body,''),f.content),4000)
    FROM picked p JOIN organizer.messages m USING(id)
    LEFT JOIN LATERAL (
        SELECT string_agg('[' || kind || '] ' || left(body,1000),' ' ORDER BY kind,field_path) AS content
        FROM organizer.passages WHERE message_id=m.id
    ) f ON true
    ORDER BY m.sent_at,m.id
"""


def context(db, value):
    guild = snowflake(os.environ["ALEXANDRIA_GUILD_ID"])
    rows = db.execute(CONTEXT, (snowflake(value),)).fetchall()
    if not rows:
        raise ValueError("No archived message for that ID")
    for relation, mid, channel, stamp, author, excerpt in rows:
        print(relation, mid, channel, guild, stamp.astimezone(ZoneInfo("America/Indiana/Indianapolis")).isoformat(), clean(author), clean(excerpt or "[no text]"), sep="\t")
