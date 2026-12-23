export type DiffBlock = {
  type: 'equal' | 'delete' | 'insert' | 'replace';
  oStart: number; oEnd: number; mStart: number; mEnd: number;
  oLines: string[]; mLines: string[];
};

type Op = { tag: 'equal' | 'delete' | 'insert'; oStart: number; oEnd: number; mStart: number; mEnd: number };

/** Myers diff (simple LCS-based DP fallback for small files, Myers for large is overkill here). */
export function computeDiff(original: string, modified: string): DiffBlock[] {
  const a = original.length ? original.split('\n') : [];
  // git show output may end with \n -> split creates trailing ''; drop it if original ended with newline handling: keep consistent.
  // We normalize: if text ends with \n, the trailing '' is a phantom line; drop final empty from split.
  const aLines = original === '' ? [] : original.split('\n');
  if (aLines.length && aLines[aLines.length - 1] === '' && original.endsWith('\n')) aLines.pop();
  const bLines = modified === '' ? [] : modified.split('\n');
  if (bLines.length && bLines[bLines.length - 1] === '' && modified.endsWith('\n')) bLines.pop();

  const n = aLines.length, m = bLines.length;
  // LCS DP with Uint32 if size reasonable
  let ops: Op[];
  if ((n + 1) * (m + 1) <= 4_000_000) {
    ops = lcsOps(aLines, bLines);
  } else {
    ops = myersOps(aLines, bLines);
  }
  return opsToBlocks(ops, aLines, bLines);
}

function lcsOps(a: string[], b: string[]): Op[] {
  const n = a.length, m = b.length;
  const dp: Uint32Array[] = [];
  for (let i = 0; i <= n; i++) dp.push(new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops: Op[] = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      pushOp(ops, 'equal', i, i + 1, j, j + 1); i++; j++;
    } else if (j < m && (i === n || dp[i][j + 1] >= dp[i + 1][j])) {
      pushOp(ops, 'insert', i, i, j, j + 1); j++;
    } else {
      pushOp(ops, 'delete', i, i + 1, j, j); i++;
    }
  }
  return ops;
}

function pushOp(ops: Op[], tag: Op['tag'], oS: number, oE: number, mS: number, mE: number) {
  const last = ops[ops.length - 1];
  if (last && last.tag === tag && last.oEnd === oS && last.mEnd === mS) {
    last.oEnd = oE; last.mEnd = mE;
  } else ops.push({ tag, oStart: oS, oEnd: oE, mStart: mS, mEnd: mE });
}

function myersOps(a: string[], b: string[]): Op[] {
  // Fallback: trim common prefix/suffix, then LCS on middle (bounded).
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const ops: Op[] = [];
  if (pre) ops.push({ tag: 'equal', oStart: 0, oEnd: pre, mStart: 0, mEnd: pre });
  const midA = a.slice(pre, a.length - suf), midB = b.slice(pre, b.length - suf);
  const m = midA.length, n = midB.length;
  // If still huge, emit replace-all for middle.
  if ((m + 1) * (n + 1) > 4_000_000) {
    if (m) ops.push({ tag: 'delete', oStart: pre, oEnd: pre + m, mStart: pre, mEnd: pre });
    if (n) ops.push({ tag: 'insert', oStart: pre + m, oEnd: pre + m, mStart: pre, mEnd: pre + n });
  } else {
    for (const o of lcsOps(midA, midB)) {
      ops.push({ tag: o.tag, oStart: o.oStart + pre, oEnd: o.oEnd + pre, mStart: o.mStart + pre, mEnd: o.mEnd + pre });
    }
  }
  if (suf) ops.push({ tag: 'equal', oStart: a.length - suf, oEnd: a.length, mStart: b.length - suf, mEnd: b.length });
  return ops;
}

function opsToBlocks(ops: Op[], a: string[], b: string[]): DiffBlock[] {
  const blocks: DiffBlock[] = [];
  let k = 0;
  while (k < ops.length) {
    const op = ops[k];
    if (op.tag === 'equal') {
      blocks.push({ type: 'equal', oStart: op.oStart, oEnd: op.oEnd, mStart: op.mStart, mEnd: op.mEnd, oLines: a.slice(op.oStart, op.oEnd), mLines: b.slice(op.mStart, op.mEnd) });
      k++;
    } else {
      const oStart = op.oStart, mStart = op.mStart;
      let oEnd = op.oEnd, mEnd = op.mEnd;
      const oLines: string[] = [], mLines: string[] = [];
      while (k < ops.length && ops[k].tag !== 'equal') {
        const o = ops[k];
        oLines.push(...a.slice(o.oStart, o.oEnd));
        mLines.push(...b.slice(o.mStart, o.mEnd));
        oEnd = o.oEnd; mEnd = o.mEnd;
        k++;
      }
      const type: DiffBlock['type'] = oLines.length && mLines.length ? 'replace' : oLines.length ? 'delete' : 'insert';
      blocks.push({ type, oStart, oEnd, mStart, mEnd, oLines, mLines });
    }
  }
  return blocks;
}
