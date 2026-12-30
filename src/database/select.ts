/** @fileoverview Check the PostgreSQL syntax tree before exposing the archive to a model. */
import { Result, TaggedError } from "better-result";
import { parse, type Node, type SelectStmt, type RangeVar, type TypeName } from "libpg-query";

class QueryError extends TaggedError("QueryError")<{ message: string }> {}
function invalid(message: string) {
  return Result.err(new QueryError({ message }));
}
function words(list: string) {
  return new Set(list.trim().split(/\s+/u));
}
const relations = words("messages passages channels");
const functions = words(`
  count min max avg sum bool_or bool_and every array_agg string_agg json_agg jsonb_agg
  row_number rank dense_rank percent_rank cume_dist ntile lag lead first_value last_value nth_value
  abs ceil ceiling floor round trunc sign sqrt mod ln log width_bucket
  lower upper initcap left right substring substr char_length character_length length octet_length
  bit_length reverse position strpos split_part trim btrim ltrim rtrim concat concat_ws replace
  starts_with regexp_like regexp_count regexp_match regexp_matches regexp_replace regexp_substr
  regexp_instr regexp_split_to_array regexp_split_to_table similar_to_escape like_escape
  array_length array_lower array_upper array_to_string string_to_array string_to_table
  array_position array_positions array_remove array_append array_cat cardinality unnest
  date_part date_trunc date_bin extract timezone to_char to_date to_timestamp now age make_date make_interval
  to_tsvector to_tsquery plainto_tsquery websearch_to_tsquery phraseto_tsquery ts_rank ts_rank_cd
  ts_headline setweight tsquery_phrase numnode strip
`);
const types = words(`
 text varchar int int2 int4 int8 smallint integer bigint numeric decimal real float4 float8
 boolean bool date timestamp timestamptz time timetz interval tsquery tsvector
`);
const operators = words(`
 = <> < <= > >= + - * / % || ~~ !~~ ~~* !~~* ~ !~ ~* !~* ^@ ==> @@ @> <@ && !! <->
`);
for (const name of ["BETWEEN", "NOT BETWEEN", "BETWEEN SYMMETRIC", "NOT BETWEEN SYMMETRIC"])
  operators.add(name);
const nodeTypes = words(`
 SelectStmt ResTarget RangeVar RangeSubselect RangeFunction JoinExpr ColumnRef A_Star
 String Integer Float Boolean A_Const List A_Expr A_ArrayExpr A_Indices A_Indirection
 BoolExpr NullTest BooleanTest CaseExpr CaseWhen CoalesceExpr MinMaxExpr TypeCast
 FuncCall SQLValueFunction SortBy WindowDef RowExpr SubLink GroupingSet GroupingFunc
`);
const clocks = words(
  "SVFOP_CURRENT_DATE SVFOP_CURRENT_TIME SVFOP_CURRENT_TIME_N SVFOP_CURRENT_TIMESTAMP SVFOP_CURRENT_TIMESTAMP_N SVFOP_LOCALTIME SVFOP_LOCALTIME_N SVFOP_LOCALTIMESTAMP SVFOP_LOCALTIMESTAMP_N",
);
const tooComplex = "Query too complex. Simplify its nesting or expressions.";
const onlySelect = "Submit one read-only SELECT with optional nonrecursive SELECT CTEs.";
const invalidRelation =
  "Only messages, passages, channels, nearest and visible SELECT CTEs are available.";
const invalidFunction = "Unsupported function. Use ordinary built-ins or tin.score(ctid).";
const invalidSyntax = "Invalid PostgreSQL syntax. Submit one SELECT.";
const qualifier = /^(?:organizer|"organizer")[\s]*\.[\s]*/iu;
const syntaxKeys = words("withClause larg rarg");
type Review = { changes: number[]; nodes: number };
type Scope = ReadonlySet<string>;
type SyntaxNode = { [P in Node as keyof P]?: P[keyof P] };
function tagged(node: Node | undefined): SyntaxNode | undefined {
  return node;
}

function builtin(parts: Node[] | undefined, allowed: Set<string>) {
  if (!parts || parts.length < 1 || parts.length > 2) return false;
  if (parts.length === 2 && tagged(parts[0])?.String?.sval !== "pg_catalog") return false;
  return allowed.has(tagged(parts.at(-1))?.String?.sval ?? "");
}
function relation(table: RangeVar, visible: Scope, review: Review) {
  const name = table.relname ?? "";
  if (table.catalogname || !table.inh) return invalidRelation;
  if (table.schemaname !== undefined) {
    if (
      table.schemaname !== "organizer" ||
      name === "nearest" ||
      !relations.has(name) ||
      !Number.isInteger(table.location)
    )
      return invalidRelation;
    review.changes.push(table.location!);
  }
  if (!relations.has(name) && !visible.has(name)) return invalidRelation;
}
function cast(type: TypeName | undefined) {
  if (!type || type.setof || type.pct_type || !builtin(type.names, types)) return false;
  return (type.typmods ?? []).every((x) => tagged(x)?.A_Const?.ival !== undefined);
}
function checkFunction(fn: NonNullable<SyntaxNode["FuncCall"]>) {
  const names = fn.funcname;
  if (
    names?.length === 2 &&
    tagged(names[0])?.String?.sval === "tin" &&
    tagged(names[1])?.String?.sval === "score"
  ) {
    if (
      fn.args?.length !== 1 ||
      tagged(tagged(fn.args[0])?.ColumnRef?.fields?.at(-1))?.String?.sval !== "ctid"
    )
      return invalidFunction;
  } else if (!builtin(names, functions)) return invalidFunction;
}
function checkNode(tag: string, value: unknown, visible: Scope, review: Review) {
  const node: SyntaxNode = { [tag]: value };
  if (node.RangeVar) return relation(node.RangeVar, visible, review);
  if (node.FuncCall) return checkFunction(node.FuncCall);
  if (node.ColumnRef) {
    const names = node.ColumnRef.fields ?? [];
    if (
      names.length > 2 ||
      names.some((f) =>
        /^(?:pg_|current_|session_|tableoid$|oid$|xmin$|xmax$|cmin$|cmax$)/iu.test(
          tagged(f)?.String?.sval ?? "",
        ),
      )
    )
      return "Use an ordinary column name with at most one table alias.";
  }
  if (node.A_Indirection?.indirection?.some((i) => !tagged(i)?.A_Indices))
    return "Only array subscripts are supported.";
  if (node.TypeCast && !cast(node.TypeCast.typeName)) return "Unsupported cast type.";
  if (node.A_Expr && !builtin(node.A_Expr.name, operators)) return "Unsupported operator.";
  if (node.SubLink?.operName && !builtin(node.SubLink.operName, operators))
    return "Unsupported comparison operator.";
  if (node.SortBy?.useOp) return "Use ORDER BY ASC or DESC.";
  if (node.SQLValueFunction && !clocks.has(node.SQLValueFunction.op ?? ""))
    return "Only date and time constants are supported.";
  if (node.RangeFunction?.coldeflist || node.RangeFunction?.is_rowsfrom)
    return "Unsupported table function syntax.";
  if (node.ResTarget?.indirection) return "Unsupported output alias.";
}

function checkCtes(
  clauses: Node[],
  visible: Set<string>,
  review: Review,
  depth: number,
): string | undefined {
  for (const item of clauses) {
    const cte = tagged(item)?.CommonTableExpr;
    const sub = tagged(cte?.ctequery)?.SelectStmt;
    if (!cte?.ctename || !sub || cte.search_clause || cte.cycle_clause) return onlySelect;
    if (cte.ctename === "nearest" || relations.has(cte.ctename) || /^pg_/iu.test(cte.ctename))
      return "Use a different CTE name from the source tables and reserved names.";
    const issue = select(sub, visible, review, depth + 1);
    if (issue) return issue;
    visible.add(cte.ctename);
  }
}

/** Review each CTE against preceding siblings only. A missing CTE must never resolve to a system relation. */
function select(
  statement: SelectStmt,
  outer: Scope,
  review: Review,
  depth: number,
): string | undefined {
  if (depth > 80) return tooComplex;
  const { withClause, larg, rarg } = statement;
  if (statement.intoClause || statement.lockingClause || withClause?.recursive) return onlySelect;
  const visible = new Set(outer);
  const cteIssue = checkCtes(withClause?.ctes ?? [], visible, review, depth);
  if (cteIssue) return cteIssue;
  if (larg || rarg) {
    if (!larg || !rarg) return onlySelect;
    const issue =
      select(larg, visible, review, depth + 1) ?? select(rarg, visible, review, depth + 1);
    if (issue) return issue;
  }
  for (const [name, field] of Object.entries(statement)) {
    if (syntaxKeys.has(name)) continue;
    const issue = walk(field, visible, review, depth + 1);
    if (issue) return issue;
  }
}

/** libpg-query wraps generic nodes in their statement tags. Typed fields also need recursive checks. */
function walk(value: unknown, visible: Scope, review: Review, depth: number): string | undefined {
  const fields = value instanceof Object ? Object.entries(value) : [];
  if (depth > 80 || ++review.nodes > 5000) return tooComplex;
  for (const [key, child] of fields) {
    if (/^[A-Z]/u.test(key)) {
      if (!nodeTypes.has(key) || !(child instanceof Object))
        return "Unsupported SQL feature in SELECT.";
      if (key === "SelectStmt") {
        const issue = select(child as SelectStmt, visible, review, depth + 1);
        if (issue) return issue;
        continue;
      }
      const issue = checkNode(key, child, visible, review);
      if (issue) return issue;
    }
    const issue = walk(child, visible, review, depth + 1);
    if (issue) return issue;
  }
}

/** Preserve the submitted expressions. Remove only validated schema prefixes at parser byte offsets. */
export async function compile(sql: string, withVector = false, scoped = false) {
  if (!sql.trim()) return invalid("Empty query. Submit one SELECT.");
  if (Buffer.byteLength(sql) > 12_288) return invalid("SQL exceeds 12 KiB.");
  if (sql.includes("\0") || Buffer.from(sql).toString() !== sql) return invalid(invalidSyntax);
  const parsed = await Result.tryPromise(() => parse(sql));
  if (parsed.isErr()) return invalid(invalidSyntax);
  const first = parsed.value.stmts?.[0];
  const top = tagged(first?.stmt)?.SelectStmt;
  if (parsed.value.stmts?.length !== 1 || !first || !top) return invalid(onlySelect);
  const review: Review = { nodes: 0, changes: [] };
  const issue = select(top, new Set(withVector ? ["nearest"] : []), review, 0);
  if (issue) return invalid(issue);
  const source = Buffer.from(sql);
  const start = first.stmt_location ?? 0;
  const end = first.stmt_len ? start + first.stmt_len : source.length;
  for (const index of review.changes) {
    const token = source.subarray(index, end).toString().match(qualifier)?.[0];
    if (!token || index < start) return invalid("Use unqualified table names or organizer.table.");
    source.fill(32, index, index + Buffer.byteLength(token));
  }
  const code =
    prefix(withVector, scoped) +
    source.subarray(start, end).toString() +
    `\n) AS investigation LIMIT ${rowLimit + 1}`;
  const checked = await Result.tryPromise(() => parse(code));
  if (checked.isErr() || checked.value.stmts?.length !== 1) return invalid(invalidSyntax);
  const wrapper = tagged(checked.value.stmts[0]?.stmt)?.SelectStmt;
  const inner = tagged(tagged(wrapper?.fromClause?.[0])?.RangeSubselect?.subquery)?.SelectStmt;
  if (
    !inner ||
    wrapper?.fromClause?.length !== 1 ||
    tagged(wrapper.limitCount)?.A_Const?.ival?.ival !== rowLimit + 1
  )
    return invalid(invalidSyntax);
  const second: Review = { nodes: 0, changes: [] };
  const finalIssue = select(inner, new Set(withVector ? ["nearest"] : []), second, 0);
  if (finalIssue || second.changes.length) return invalid(finalIssue ?? invalidRelation);
  return Result.ok(code);
}

export const rowLimit = 40;

// Bind the query vector as data. The reader can join the nearest originals without seeing coordinates.
const nearest = `, nearest AS MATERIALIZED (
  WITH candidates AS MATERIALIZED (
    SELECT input_hash, embedding OPERATOR(public.<=>) $1::text::public.vector AS distance
    FROM alexandria.embeddings WHERE space=$2 ORDER BY distance,input_hash LIMIT 512
  ), matched AS MATERIALIZED (
    SELECT message_id, kind, field_path, distance
    FROM candidates JOIN alexandria.documents USING (input_hash)
  )
  SELECT message_id, kind, field_path, distance FROM matched
  ORDER BY distance, message_id DESC,kind,field_path LIMIT 200
)`;

function prefix(withVector: boolean, scoped: boolean) {
  const filter = scoped
    ? " WHERE channel_id = ANY($1::text::bigint[]) AND sent_at <= $2::timestamptz AND (edited_at IS NULL OR edited_at <= $2::timestamptz)"
    : "";
  const eligible = scoped ? " WHERE message_id IN (SELECT id FROM messages)" : "";
  const visible = scoped ? " WHERE id = ANY($1::text::bigint[])" : "";
  return `WITH messages AS NOT MATERIALIZED (
    SELECT id,channel_id,sent_at,author_id,username,display_name,body,edited_at,
    reply_to,forwarded_from,mentions,ctid FROM organizer.messages${filter}
  ), passages AS NOT MATERIALIZED (
    SELECT message_id,kind,field_path,body,ctid FROM organizer.passages${eligible}
  ), channels AS NOT MATERIALIZED (
    SELECT id,name,parent_id FROM organizer.channels${visible}
  )${withVector ? nearest : ""} SELECT * FROM (\n`;
}
