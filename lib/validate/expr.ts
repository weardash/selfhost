/**
 * Reference extraction from a templated string, mirroring the Kotlin engine's
 * `expressionSources` logic: the root of a `name.x` or `name[0]` path is a
 * source (except `vars` and `secrets`).
 */

export type ExprRefs = { roots: Set<string>; secrets: Set<string> };

const SECRET_USE = /\bsecrets\.([A-Za-z_]\w*)/g;
// Identifier followed by `.` or `[` is the root of a data path.
const PATH_ROOT = /(?<![\w.'"])([A-Za-z_]\w*)\s*(?=[.[])/g;
// `req.<source>.<field>` carries response metadata: the source is the SECOND
// segment. Reading only the first would report `req` as an undeclared source.
const REQ_USE = /(?<![\w.'"])req\.([A-Za-z_]\w*)/g;

function scanExpression(expr: string, out: ExprRefs) {
  // Quoted 'text' literals carry no references.
  const cleaned = expr.replace(/'[^']*'/g, "''");
  for (const m of cleaned.matchAll(SECRET_USE)) out.secrets.add(m[1]);
  for (const m of cleaned.matchAll(REQ_USE)) out.roots.add(m[1]);
  for (const m of cleaned.matchAll(PATH_ROOT)) {
    if (m[1] !== 'secrets' && m[1] !== 'vars' && m[1] !== 'req')
      out.roots.add(m[1]);
  }
}

/** References found in the `{{ … }}` segments of a templated string. */
export function templateRefs(text: string, out: ExprRefs) {
  for (const m of text.matchAll(/\{\{([\s\S]*?)\}\}/g))
    scanExpression(m[1], out);
}

/** References of a condition, either bare or wrapped in `{{ }}`. */
export function conditionRefs(text: string, out: ExprRefs) {
  const trimmed = text.trim();
  if (trimmed.includes('{{')) templateRefs(trimmed, out);
  else scanExpression(trimmed, out);
}

export function newRefs(): ExprRefs {
  return { roots: new Set(), secrets: new Set() };
}
