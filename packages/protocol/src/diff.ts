// Small structural diff for queue views. A change to one entry becomes one op
// replacing that entry, so a typical delta is a few hundred bytes.

export type Path = string[];
/** Set a value at a path, or delete it (d: 1). */
export type Operation = {p: Path; v: unknown} | {p: Path; d: 1};

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

export function deepEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (
    typeof left !== typeof right ||
    left === null ||
    right === null ||
    typeof left !== 'object'
  )
    return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  if (Array.isArray(left)) {
    const rightList = right as unknown[];
    if (left.length !== rightList.length) return false;
    for (let i = 0; i < left.length; i++)
      if (!deepEqual(left[i], rightList[i])) return false;
    return true;
  }
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord);
  if (leftKeys.length !== Object.keys(rightRecord).length) return false;
  for (const k of leftKeys)
    if (!(k in rightRecord) || !deepEqual(leftRecord[k], rightRecord[k]))
      return false;
  return true;
}

/**
 * Diff two JSON trees. Objects are walked up to `depth` levels (default 2:
 * top-level keys, then e.g. entries.<id>); below that a changed value is replaced whole.
 */
export function diff(
  before: unknown,
  after: unknown,
  depth = 2,
  base: Path = [],
): Operation[] {
  if (depth > 0 && isRecord(before) && isRecord(after)) {
    const operations: Operation[] = [];
    for (const key of Object.keys(before)) {
      if (!(key in after) || after[key] === undefined) {
        if (before[key] !== undefined)
          operations.push({p: [...base, key], d: 1});
      }
    }
    for (const k of Object.keys(after)) {
      if (after[k] === undefined) continue;
      if (!(k in before) || before[k] === undefined)
        operations.push({p: [...base, k], v: after[k]});
      else
        operations.push(...diff(before[k], after[k], depth - 1, [...base, k]));
    }
    return operations;
  }
  if (deepEqual(before, after)) return [];
  return [{p: base, v: after}];
}

/** Apply ops to a tree, returning a new tree. Untouched branches keep their identity. */
export function applyOps<T>(root: T, operations: Operation[]): T {
  let out: unknown = root;
  for (const operation of operations)
    out = setPath(
      out,
      operation.p,
      0,
      'd' in operation ? undefined : operation.v,
      'd' in operation,
    );
  return out as T;
}

function setPath(
  node: unknown,
  path: Path,
  i: number,
  value: unknown,
  isDelete: boolean,
): unknown {
  if (i === path.length) return isDelete ? undefined : value;
  const k = path[i];
  const container = isRecord(node) ? node : {};
  const next = {...container};
  const child = setPath(container[k], path, i + 1, value, isDelete);
  if (child === undefined && (isDelete || i === path.length - 1))
    delete next[k];
  else next[k] = child;
  return next;
}
