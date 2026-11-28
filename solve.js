// Faster drop-in for makefun-diff 1.0.0 (MIT, derived from jsdiff 9.0.0's
// Myers line diff; see the reference header in the kit's baselines).
//
// Same rule, same answers: lines cut after every "\n" ("\r" is part of a
// line, a last line with no "\n" is a line too); common prefix, then common
// suffix; between them Myers's greedy search that keeps on each diagonal the
// path reaching furthest into the old text, prefers the deletion when a
// deletion and an insertion reach the same point, never moves past either
// text's end, prunes no edge diagonal, and snakes over every run of equal
// lines; the first path to reach both ends is the script.
//
// Speed: the reference builds one linked-list path object per (d, k) step
// plus a component object per snake. This version hashes lines to integer
// ids (so the snake compares ints), runs the same search on flat typed
// arrays (no per-step allocation), stores every step's V array, and rebuilds
// the one winning path by backtracking with the exact same tie-break. The
// inner loop is split so the two edge diagonals (one predecessor each) are
// handled apart from the interior (both predecessors, both guards); the end
// is only reachable on diagonal n-m, so it is tested once per d instead of
// once per k. V arrays are Uint16 when the line count fits (it always does
// for this competition's cases), halving the stored bytes.

const KEEP = '=';
const DELETE = '-';
const INSERT = '+';
const CONTEXT = 3;
const FORMAT = 'makefun-diff/1';

/**
 * Myers's greedy forward search on the middle slices a[ao .. ao+n),
 * b[bo .. bo+m) (Int32Arrays of line ids). Returns { Vs, D }: every step's V
 * array (T-values: T = oldPos + 2, 1..n+1; 0 = no path on that diagonal,
 * indexed by j = k + d) and the edit distance D. The end is only reachable
 * on diagonal kStar = n-m, so it is tested once per d, not once per k.
 */
function myersForward(a, b, ao, bo, n, m) {
  const VArray = n + 1 < 65536 ? Uint16Array : Int32Array;
  const Vs = [];
  let cur = new VArray(1);
  let x = -1;
  let y = -1;
  while (x + 1 < n && y + 1 < m && a[ao + x + 1] === b[bo + y + 1]) { x++; y++; }
  cur[0] = x + 2;
  Vs.push(cur);
  if (x + 1 >= n && y + 1 >= m) return { Vs, D: 0 };
  const kStar = n - m;
  const np1 = n + 1;
  let prev = cur;
  for (let d = 1; d <= n + m; d++) {
    cur = new VArray(2 * d + 1);
    const twoD = 2 * d;
    // Left edge (k = -d): only the insertion predecessor exists.
    {
      const k = -d;
      const t2 = prev[0];
      if (t2 !== 0 && t2 - 2 - k < m) {
        x = t2 - 2; y = x - k;
        while (x + 1 < n && y + 1 < m && a[ao + x + 1] === b[bo + y + 1]) { x++; y++; }
        cur[0] = x + 2;
      }
    }
    // Interior (both predecessors; both guards; deletion wins ties).
    for (let j = 2, k = 2 - d; j <= twoD - 2; j += 2, k += 2) {
      const t1 = prev[j - 2];
      const t2 = prev[j];
      const byDel = (t1 !== 0 && t1 < np1) ? t1 - 1 : -2;
      const byIns = (t2 !== 0 && t2 - 2 - k < m) ? t2 - 2 : -2;
      // No 'both invalid' skip: x = -2 then stores as 0 (unset), the same
      // value the skip would have left, and the snake cannot advance from
      // x = -2 (a[ao-1] reads undefined).
      x = byDel >= byIns ? byDel : byIns;
      y = x - k;
      while (x + 1 < n && y + 1 < m && a[ao + x + 1] === b[bo + y + 1]) { x++; y++; }
      cur[j] = x + 2;
    }
    // Right edge (k = d): only the deletion predecessor exists.
    {
      const k = d;
      const t1 = prev[twoD - 2];
      if (t1 !== 0 && t1 < np1) {
        x = t1 - 1; y = x - k;
        while (x + 1 < n && y + 1 < m && a[ao + x + 1] === b[bo + y + 1]) { x++; y++; }
        cur[twoD] = x + 2;
      }
    }
    Vs.push(cur);
    prev = cur;
    // Only diagonal kStar can be at both ends; it is visited on this d
    // exactly when kStar + d is even and within [0, 2d].
    const jk = kStar + d;
    if ((jk & 1) === 0 && jk >= 0 && jk <= twoD && cur[jk] === np1) return { Vs, D: d };
  }
  throw new Error('makefun-diff: the search ended without reaching both ends');
}

/**
 * The runs of the edit script of the middle slices a[ao .. ao+n), b[bo .. bo+m):
 * [{ kind, count }], in order. Backtracking replays the forward choice rule
 * exactly, using the V arrays myersForward stored.
 */
function editRuns(a, b, ao, bo, n, m) {
  const { Vs, D } = myersForward(a, b, ao, bo, n, m);
  if (D === 0) return [];
  const kStar = n - m;
  const np1 = n + 1;

  // Backtrack from (n-1, m-1) at d = D, replaying the forward choice.
  // Segments are collected in reverse order: [snake keeps, edit] per step.
  const kinds = [];
  const counts = [];
  let x = n - 1;
  let y = m - 1;
  let k = kStar;
  for (let d = D; d >= 1; d--) {
    const j = k + d;
    const Vprev = Vs[d - 1];
    const t1 = j >= 2 ? Vprev[j - 2] : 0;
    const t2 = j < 2 * d ? Vprev[j] : 0;
    const byDel = (t1 !== 0 && t1 < np1) ? t1 - 1 : -2;
    const byIns = (t2 !== 0 && t2 - 2 - k < m) ? t2 - 2 : -2;
    let xMid, newK, prevX, editKind;
    if (byDel >= byIns) { xMid = byDel; newK = k - 1; prevX = t1 - 2; editKind = DELETE; }
    else { xMid = byIns; newK = k + 1; prevX = t2 - 2; editKind = INSERT; }
    const keeps = x - xMid; // == y - (xMid - k): the snake this step ran
    if (keeps > 0) { kinds.push(KEEP); counts.push(keeps); }
    kinds.push(editKind);
    counts.push(1);
    x = prevX;
    y = x - newK;
    k = newK;
  }
  if (x + 1 > 0) { kinds.push(KEEP); counts.push(x + 1); } // the initial snake

  // Reverse into forward order, merging consecutive runs of one kind.
  const runs = [];
  for (let i = kinds.length - 1; i >= 0; i--) {
    const kind = kinds[i];
    const count = counts[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  }
  return runs;
}

/** Push a line as the patch writes it: its op, the line (no "\n" in `part`), a newline, and "%" on a line of its own when it had none. Pieces are pushed, not concatenated, so no per-line string is built. */
function pushWritten(out, op, part, hasNL) {
  out.push(op, part, hasNL ? '\n' : '\n%\n');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  // Lines are split after every "\n"; only the last line of a text may lack
  // one (bareA/bareB). Line identity is (part, has-newline); the bare line
  // gets an id outside the shared map's range so it never equals a
  // newline-terminated line with the same part.
  const pA = input.old.split('\n');
  const pB = input.new.split('\n');
  const bareA = pA[pA.length - 1] !== '';
  const bareB = pB[pB.length - 1] !== '';
  const n = bareA ? pA.length : pA.length - 1;
  const m = bareB ? pB.length : pB.length - 1;
  const ids = new Map();
  const aIds = new Int32Array(n);
  const aTerm = bareA ? n - 1 : n; // terminated lines of old: indices [0, aTerm)
  for (let i = 0; i < aTerm; i++) {
    let id = ids.get(pA[i]);
    if (id === undefined) { id = ids.size; ids.set(pA[i], id); }
    aIds[i] = id;
  }
  const bIds = new Int32Array(m);
  const bTerm = bareB ? m - 1 : m;
  for (let i = 0; i < bTerm; i++) {
    let id = ids.get(pB[i]);
    if (id === undefined) { id = ids.size; ids.set(pB[i], id); }
    bIds[i] = id;
  }
  let nextId = ids.size;
  if (bareA) aIds[n - 1] = nextId++;
  if (bareB) bIds[m - 1] = (bareA && pB[m - 1] === pA[n - 1]) ? aIds[n - 1] : nextId++;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  const mn = n - prefix - suffix;
  const mm = m - prefix - suffix;
  if (mn > 0 || mm > 0) {
    for (const r of editRuns(aIds, bIds, prefix, prefix, mn, mm)) {
      const last = runs[runs.length - 1];
      if (last !== undefined && last.kind === r.kind) last.count += r.count;
      else runs.push(r);
    }
  }
  if (suffix > 0) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === KEEP) last.count += suffix;
    else runs.push({ kind: KEEP, count: suffix });
  }

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) pushWritten(out, KEEP, pA[at], !bareA || at < n - 1);
      for (let i = 0; i < c.dels; i++) pushWritten(out, DELETE, pA[c.o + i], !bareA || c.o + i < n - 1);
      for (let i = 0; i < c.ins; i++) pushWritten(out, INSERT, pB[c.p + i], !bareB || c.p + i < m - 1);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushWritten(out, KEEP, pA[at], !bareA || at < n - 1);
  }
  return out.join('');
}
