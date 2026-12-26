// Small structural diff for queue views. A change to one entry becomes one op
// replacing that entry, so a typical delta is a few hundred bytes.

export type Path = string[];
/** Set a value at a path, or delete it (d: 1). */
export type Op = {p: Path; v: unknown} | {p: Path; d: 1};

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    typeof a !== typeof b ||
    a === null ||
    b === null ||
    typeof a !== 'object'
  )
    return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    if (a.length !== bb.length) return false;
    for (let i = 0; i < a.length; i++)
      if (!deepEqual(a[i], bb[i])) return false;
    return true;
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const ak = Object.keys(ao);
  if (ak.length !== Object.keys(bo).length) return false;
  for (const k of ak) if (!(k in bo) || !deepEqual(ao[k], bo[k])) return false;
  return true;
}

/**
 * Diff two JSON trees. Objects are walked up to `depth` levels (default 2:
 * top-level keys, then e.g. entries.<id>); below that a changed value is replaced whole.
 */
export function diff(a: unknown, b: unknown, depth = 2, base: Path = []): Op[] {
  if (depth > 0 && isObj(a) && isObj(b)) {
    const ops: Op[] = [];
    for (const k of Object.keys(a)) {
      if (!(k in b) || b[k] === undefined) {
        if (a[k] !== undefined) ops.push({p: [...base, k], d: 1});
      }
    }
    for (const k of Object.keys(b)) {
      if (b[k] === undefined) continue;
      if (!(k in a) || a[k] === undefined) ops.push({p: [...base, k], v: b[k]});
      else ops.push(...diff(a[k], b[k], depth - 1, [...base, k]));
    }
    return ops;
  }
  if (deepEqual(a, b)) return [];
  return [{p: base, v: b}];
}

/** Apply ops to a tree, returning a new tree. Untouched branches keep their identity. */
export function applyOps<T>(root: T, ops: Op[]): T {
  let out: unknown = root;
  for (const op of ops)
    out = setPath(out, op.p, 0, 'd' in op ? undefined : op.v, 'd' in op);
  return out as T;
}

function setPath(
  node: unknown,
  p: Path,
  i: number,
  v: unknown,
  del: boolean,
): unknown {
  if (i === p.length) return del ? undefined : v;
  const k = p[i];
  const cur = isObj(node) ? node : {};
  const next = {...cur};
  const child = setPath(cur[k], p, i + 1, v, del);
  if (child === undefined && (del || i === p.length - 1)) delete next[k];
  else next[k] = child;
  return next;
}
