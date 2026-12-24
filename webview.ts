type Block = {
  type: 'equal' | 'delete' | 'insert' | 'replace';
  oStart: number; oEnd: number; mStart: number; mEnd: number;
  oLines: string[]; mLines: string[];
};

const data = (window as any).__DATA__ as {
  original: string; modified: string; fileName: string; diff: Block[];
};


const bodyEl = document.getElementById('body')!;
const panesEl = document.getElementById('panes')!;
const svg = document.getElementById('connectors') as unknown as SVGSVGElement;
const mapEl = document.getElementById('changemap') as HTMLElement | null;

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function hlPair(a: string, b: string): [string, string] {
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const mk = (pre: string, mid: string, suf: string) =>
    escapeHtml(pre) + (mid ? '<span class="chg">' + escapeHtml(mid) + '</span>' : '') + escapeHtml(suf);
  return [
    mk(a.slice(0, p), a.slice(p, a.length - s), a.slice(a.length - s)),
    mk(b.slice(0, p), b.slice(p, b.length - s), b.slice(b.length - s)),
  ];
}


function line(num: number | null, htmlContent: string, cls: string): string {
  return `<div class="line ${cls}"><span class="num">${num === null ? '' : num + 1}</span><span class="code">${htmlContent || ' '}</span></div>`;
}
function plainLine(num: number, text: string, cls: string): string {
  return line(num, escapeHtml(text), cls);
}

function render() {
  let left = '';
  let right = '';
  data.diff.forEach((b, bi) => {
    const id = `b${bi}`;
    if (b.type === 'equal') {
      let l = `<div class="frag eq" data-block="${id}">`;
      let r = `<div class="frag eq" data-block="${id}">`;
      for (let i = 0; i < b.oLines.length; i++) {
        l += plainLine(b.oStart + i, b.oLines[i], '');
        r += plainLine(b.mStart + i, b.mLines[i], '');
      }
      left += l + '</div>';
      right += r + '</div>';
    } else if (b.type === 'delete') {
      let l = `<div class="frag del" data-block="${id}">`;
      b.oLines.forEach((t, i) => { l += plainLine(b.oStart + i, t, 'del'); });
      left += l + '</div>';
    } else if (b.type === 'insert') {
      let r = `<div class="frag ins" data-block="${id}">`;
      b.mLines.forEach((t, i) => { r += plainLine(b.mStart + i, t, 'ins'); });
      right += r + '</div>';
    } else {
      const n = Math.min(b.oLines.length, b.mLines.length);
      let l = `<div class="frag del" data-block="${id}">`;
      let r = `<div class="frag ins" data-block="${id}">`;
      for (let i = 0; i < n; i++) {
        const [oh, mh] = hlPair(b.oLines[i], b.mLines[i]);
        l += line(b.oStart + i, oh, 'edit');
        r += line(b.mStart + i, mh, 'edit');
      }
      for (let i = n; i < b.oLines.length; i++) l += plainLine(b.oStart + i, b.oLines[i], 'del');
      for (let i = n; i < b.mLines.length; i++) r += plainLine(b.mStart + i, b.mLines[i], 'ins');
      left += l + '</div>';
      right += r + '</div>';
    }
  });
  panesEl.innerHTML =
    `<div class="pane left">${left}</div><div class="gutter"></div><div class="pane right">${right}</div>`;
  bindScroll();
  drawConnectors();
}

let syncing = false;
const suppressTops = new WeakMap<HTMLElement, number>();
let locked = false;

const oToM: number[] = [];
const mToO: number[] = [];
data.diff.forEach((b) => {
  if (b.type === 'equal') {
    for (let i = 0; i < b.oLines.length; i++) { oToM[b.oStart + i] = b.mStart + i; mToO[b.mStart + i] = b.oStart + i; }
  } else if (b.type === 'replace') {
    const n = Math.min(b.oLines.length, b.mLines.length);
    for (let i = 0; i < n; i++) { oToM[b.oStart + i] = b.mStart + i; mToO[b.mStart + i] = b.oStart + i; }
  }
});
// Nearest-counterpart fallback for insert/delete-only lines:
// map every line to nearest equal/replaced line's counterpart (clamped to ends).
function buildNearest(srcIsFromLeft: boolean): number[] {
  const src = srcIsFromLeft ? oToM : mToO;
  const max = src.length;
  const out: number[] = new Array(max).fill(-1);
  let prev = -1;
  for (let i = 0; i < max; i++) { if (src[i] !== undefined) prev = i; out[i] = prev; }
  let next = -1;
  for (let i = max - 1; i >= 0; i--) {
    if (src[i] !== undefined) next = i;
    if (out[i] < 0) out[i] = next;
  }
  return out.map((s) => (s < 0 ? 0 : src[s]));
}
const oNearest = buildNearest(true);
const mNearest = buildNearest(false);
function counterpart(line: number, fromLeft: boolean): number {
  const v = fromLeft ? oToM[line] : mToO[line];
  if (v !== undefined) return v;
  const near = fromLeft ? oNearest[line] : mNearest[line];
  return near === undefined ? -1 : near;
}
function scrollOffsetForLine(pane: HTMLElement, target: number): number {
  const lines = Array.from(pane.querySelectorAll('.line')) as HTMLElement[];
  const el = lines.find((e) => {
    const num = e.querySelector('.num')?.textContent?.trim() || '';
    return parseInt(num, 10) === target + 1;
  });
  if (el) return Math.max(0, Math.round(el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop));
  return Math.max(0, target * 19);
}
function topLineNumber(pane: HTMLElement): number {
  const lines = Array.from(pane.querySelectorAll('.line')) as HTMLElement[];
  if (!lines.length) return 0;
  const pr = pane.getBoundingClientRect();
  for (const el of lines) {
    const r = el.getBoundingClientRect();
    if (r.bottom > pr.top + 10) {
      const num = el.querySelector('.num')?.textContent?.trim() || '';
      const n = parseInt(num, 10);
      return isNaN(n) ? 0 : n - 1;
    }
  }
  return 0;
}
function scrollPaneToLine(pane: HTMLElement, target: number) {
  const top = scrollOffsetForLine(pane, target);
  suppressTops.set(pane, top);
  pane.scrollTop = top;
}
function bindScroll() {
  const leftPane = panesEl.querySelector('.pane.left') as HTMLElement | null;
  const rightPane = panesEl.querySelector('.pane.right') as HTMLElement | null;
  if (!leftPane || !rightPane) return;
  const indepBox = document.getElementById('independentScroll') as HTMLInputElement | null;
  locked = indepBox?.checked !== true;
  const onScroll = (src: HTMLElement, dst: HTMLElement, srcIsLeft: boolean) => () => {
    if (syncing) { drawConnectors(); return; }
    const expected = suppressTops.get(src);
    if (expected !== undefined) {
      suppressTops.delete(src);
      if (Math.abs(src.scrollTop - expected) <= 2) { drawConnectors(); return; }
    }
    if (!indepBox || indepBox.checked) { locked = false; drawConnectors(); return; }
    locked = true;
    const mapped = counterpart(topLineNumber(src), srcIsLeft);
    if (mapped >= 0) {
      syncing = true;
      scrollPaneToLine(dst, mapped);
      syncing = false;
    }
    drawConnectors();
    updateMapViewport();
  };
  indepBox?.addEventListener('change', () => { if (indepBox && !indepBox.checked) alignPanes(); });
  leftPane.onscroll = onScroll(leftPane, rightPane, true);
  rightPane.onscroll = onScroll(rightPane, leftPane, false);
}

/* --- Change map (minimap) + Open File --- */
const MAP_COLORS: Record<string, string> = {
  insert: 'rgba(81,201,102,.85)',
  delete: 'rgba(244,135,113,.85)',
  replace: 'rgba(84,149,214,.85)',
};
function totalLines(side: 'o' | 'm'): number {
  let n = 0;
  for (const b of data.diff) n += side === 'o' ? b.oLines.length : b.mLines.length;
  return Math.max(1, n);
}
function buildChangeMap() {
  if (!mapEl) return;
  const total = totalLines('m') + totalLines('o');
  mapEl.innerHTML = '';
  data.diff.forEach((b, bi) => {
    if (b.type === 'equal') return;
    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.style.background = MAP_COLORS[b.type] || MAP_COLORS.replace;
    // Position by modified side when present, else original side (delete-only).
    const start = b.type === 'delete' ? b.oStart / totalLines('o') : b.mStart / totalLines('m');
    const len = b.type === 'delete' ? Math.max(1, b.oLines.length) / totalLines('o') : Math.max(1, b.mLines.length) / totalLines('m');
    bar.style.top = `${(start * 100).toFixed(2)}%`;
    bar.style.height = `${Math.max(0.6, len * 100).toFixed(2)}%`;
    bar.title = `${b.type} — line ${(b.type === 'delete' ? b.oStart : b.mStart) + 1}`;
    bar.setAttribute('data-block', `b${bi}`);
    mapEl.appendChild(bar);
  });
  const vp = document.createElement('div');
  vp.className = 'viewport';
  vp.id = 'mapViewport';
  mapEl.appendChild(vp);
  void total;
}
function updateMapViewport() {
  if (!mapEl) return;
  const vp = mapEl.querySelector('#mapViewport') as HTMLElement | null;
  if (!vp) return;
  const right = panesEl.querySelector('.pane.right') as HTMLElement | null;
  if (!right || !right.scrollHeight) return;
  const top = right.scrollTop / right.scrollHeight;
  const h = right.clientHeight / right.scrollHeight;
  vp.style.top = `${(top * 100).toFixed(2)}%`;
  vp.style.height = `${(h * 100).toFixed(2)}%`;
}
function jumpToBlock(bi: number) {
  const b = data.diff[bi];
  if (!b) return;
  const leftPane = panesEl.querySelector('.pane.left') as HTMLElement | null;
  const rightPane = panesEl.querySelector('.pane.right') as HTMLElement | null;
  if (!leftPane || !rightPane) return;
  syncing = true;
  if (b.type !== 'insert') scrollPaneToLine(leftPane, b.oStart);
  if (b.type !== 'delete') scrollPaneToLine(rightPane, b.mStart);
  // Align counterpart so both panes stay in sync after jump.
  const mapped = b.type === 'delete' ? counterpart(b.oStart, true) : counterpart(b.mStart, false);
  if (mapped >= 0) {
    if (b.type === 'delete') scrollPaneToLine(rightPane, mapped);
    else scrollPaneToLine(leftPane, mapped);
  }
  syncing = false;
  drawConnectors();
  updateMapViewport();
}
function bindChangeMap() {
  if (!mapEl) return;
  buildChangeMap();
  mapEl.addEventListener('click', (ev: MouseEvent) => {
    const t = ev.target as HTMLElement;
    const host = t.closest('[data-block]') as HTMLElement | null;
    if (host) {
      const m = (host.getAttribute('data-block') || '').match(/b(\d+)/);
      if (m) { jumpToBlock(parseInt(m[1], 10)); return; }
    }
    // Click empty track: jump to nearest change by Y fraction.
    const r = mapEl.getBoundingClientRect();
    if (!r.height) return;
    const frac = (ev.clientY - r.top) / r.height;
    const total = totalLines('m');
    let best = -1; let bestDist = Infinity;
    data.diff.forEach((b, bi) => {
      if (b.type === 'equal') return;
      const s = (b.type === 'delete' ? b.oStart / totalLines('o') : b.mStart / total) ;
      const d = Math.abs(s - frac);
      if (d < bestDist) { bestDist = d; best = bi; }
    });
    if (best >= 0) jumpToBlock(best);
  });
}
function bindOpenFile() {
  const btn = document.getElementById('openFileBtn') as HTMLButtonElement | null;
  if (!btn) return;
  const vscode = (window as any).acquireVsCodeApi ? (window as any).acquireVsCodeApi() : null;
  btn.addEventListener('click', () => {
    if (vscode) vscode.postMessage({ type: 'openFile' });
  });
}

function blockIdx(el: HTMLElement): number {
  const m = (el.getAttribute('data-block') || '').match(/b(\d+)/);
  return m ? parseInt(m[1], 10) : -1;
}

function insertionY(paneSel: string, bi: number): number {
  const pane = panesEl.querySelector(paneSel) as HTMLElement;
  const all = Array.from(pane.querySelectorAll('.frag')) as HTMLElement[];
  const br = bodyEl.getBoundingClientRect();
  const yOf = (e: HTMLElement, edge: 'top' | 'bottom') => {
    const r = e.getBoundingClientRect();
    return (edge === 'top' ? r.top : r.bottom) - br.top;
  };
  let prev: HTMLElement | null = null;
  let next: HTMLElement | null = null;
  for (const e of all) {
    const i = blockIdx(e);
    if (i < bi) prev = e;
    else if (i > bi && !next) next = e;
  }
  if (prev) return yOf(prev, 'bottom');
  if (next) return yOf(next, 'top');
  return yOf(pane, 'top');
}

function hasContentLeft(b: Block): boolean { return b.type === 'delete' || b.type === 'replace' || (b.type === 'equal' && b.oLines.length > 0); }
function hasContentRight(b: Block): boolean { return b.type === 'insert' || b.type === 'replace' || (b.type === 'equal' && b.mLines.length > 0); }

let drawQueued = false;
function drawConnectors() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    const w = bodyEl.clientWidth;
    const h = bodyEl.clientHeight;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.setAttribute('width', String(w));
    svg.setAttribute('height', String(h));
    svg.innerHTML = '';
    if (!w || !h) return;
    const br = bodyEl.getBoundingClientRect();
    const rel = (r: DOMRect) => ({
      left: r.left - br.left,
      right: r.right - br.left,
      top: r.top - br.top,
      bottom: r.bottom - br.top,
    });
    const gutter = panesEl.querySelector('.gutter') as HTMLElement;
    if (!gutter) return;
    const gr = rel(gutter.getBoundingClientRect());
    const leftPane = panesEl.querySelector('.pane.left') as HTMLElement;
    const rightPane = panesEl.querySelector('.pane.right') as HTMLElement;
    const lp = rel(leftPane.getBoundingClientRect());
    const rp = rel(rightPane.getBoundingClientRect());
    const midX = (gr.left + gr.right) / 2;
    data.diff.forEach((b, bi) => {
      if (b.type === 'equal') return;
      const id = `b${bi}`;
      const leftEl = panesEl.querySelector(`.pane.left [data-block="${id}"]`) as HTMLElement | null;
      const rightEl = panesEl.querySelector(`.pane.right [data-block="${id}"]`) as HTMLElement | null;
      let y1L: number, y2L: number, y1R: number, y2R: number;
      if (leftEl && rightEl) {
        const lr = rel(leftEl.getBoundingClientRect());
        const rr = rel(rightEl.getBoundingClientRect());
        y1L = lr.top; y2L = lr.bottom; y1R = rr.top; y2R = rr.bottom;
      } else if (rightEl) {
        const rr = rel(rightEl.getBoundingClientRect());
        y1R = rr.top; y2R = rr.bottom;
        y1L = y2L = insertionY('.pane.left', bi);
      } else {
        const lr = rel(leftEl!.getBoundingClientRect());
        y1L = lr.top; y2L = lr.bottom;
        y1R = y2R = insertionY('.pane.right', bi);
      }
      // Always show: skip only if neither side visible. Clamp off-screen
      // side to nearest pane edge so connector still points off-screen.
      const clampY = (y: number, top: number, bottom: number) => Math.min(bottom, Math.max(top, y));
      const hasL = hasContentLeft(b);
      const hasR = hasContentRight(b);
      const pointL = !leftEl;
      const pointR = !rightEl;
      const leftVisible = (hasL || pointL) && y2L >= lp.top - 19 && y1L <= lp.bottom + 19;
      const rightVisible = (hasR || pointR) && y2R >= rp.top - 19 && y1R <= rp.bottom + 19;
      if (!leftVisible && !rightVisible) return;
      const cy1L = clampY(y1L, lp.top, lp.bottom), cy2L = clampY(y2L, lp.top, lp.bottom);
      const cy1R = clampY(y1R, rp.top, rp.bottom), cy2R = clampY(y2R, rp.top, rp.bottom);
      // Visible side keeps true Y; off-screen side collapses to nearest edge point.
      if (leftVisible) { y1L = y1L; y2L = y2L; } else { y1L = cy1L; y2L = cy2L; }
      if (rightVisible) { y1R = y1R; y2R = y2R; } else { y1R = cy1R; y2R = cy2R; }
      const col =
        b.type === 'replace'
          ? 'rgba(84,120,160,.7)'
          : b.type === 'delete'
            ? 'rgba(244,135,113,.55)'
            : 'rgba(81,201,102,.7)';
      const fillCol =
        b.type === 'replace'
          ? 'rgba(58,90,120,.18)'
          : b.type === 'delete'
            ? 'rgba(244,135,113,.08)'
            : 'rgba(81,201,102,.1)';
      const mkLine = (x1: number, y1: number, x2: number, y2: number) => {
        const t = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        t.setAttribute('x1', String(x1)); t.setAttribute('y1', String(y1));
        t.setAttribute('x2', String(x2)); t.setAttribute('y2', String(y2));
        t.setAttribute('stroke', col); t.setAttribute('stroke-width', '1');
        svg.appendChild(t);
      };
      // Thin boundary lines across each pane at change start/end (exact line).
      // Left pane: from pane left edge to gutter. Right pane: gutter to pane right edge.
      mkLine(lp.left, y1L, gr.left, y1L);
      if (Math.abs(y2L - y1L) > 0.5) mkLine(lp.left, y2L, gr.left, y2L);
      mkLine(gr.right, y1R, rp.right, y1R);
      if (Math.abs(y2R - y1R) > 0.5) mkLine(gr.right, y2R, rp.right, y2R);
      // Thin curved outline in gutter only.
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute(
        'd',
        `M ${gr.left} ${y1L} C ${midX} ${y1L}, ${midX} ${y1R}, ${gr.right} ${y1R} ` +
          `L ${gr.right} ${y2R} C ${midX} ${y2R}, ${midX} ${y2L}, ${gr.left} ${y2L} Z`
      );
      p.setAttribute('fill', fillCol);
      p.setAttribute('stroke', col);
      p.setAttribute('stroke-width', '1');
      svg.appendChild(p);
    });
  });
}

function alignPanes() {
  const leftPane = panesEl.querySelector('.pane.left') as HTMLElement | null;
  const rightPane = panesEl.querySelector('.pane.right') as HTMLElement | null;
  if (!leftPane || !rightPane) return;
  const lTop = topLineNumber(leftPane);
  const rTop = topLineNumber(rightPane);
  const lMap = counterpart(lTop, true);
  const rMap = counterpart(rTop, false);
  syncing = true;
  if (lMap >= 0 && rMap >= 0) {
    if (lMap >= rTop) scrollPaneToLine(rightPane, lMap);
    else scrollPaneToLine(leftPane, rMap);
    locked = true;
  } else if (lMap >= 0) {
    scrollPaneToLine(rightPane, lMap);
    locked = true;
  } else if (rMap >= 0) {
    scrollPaneToLine(leftPane, rMap);
    locked = true;
  } else {
    const target = Math.max(lTop, rTop);
    scrollPaneToLine(leftPane, target);
    scrollPaneToLine(rightPane, target);
    locked = counterpart(target, true) === target;
  }
  syncing = false;
  drawConnectors();
}

// First paint often runs before panel size/fonts settle; scroll used to
// retrigger drawConnectors and mask the stale geometry (misaligned connectors).
// Redraw when layout settles: size observer, fonts, visibility, and a few
// deferred frames, but only if geometry actually changed.
let lastGeom = '';
function geomKey(): string {
  const g = panesEl.querySelector('.gutter');
  const l = panesEl.querySelector('.pane.left');
  const r = panesEl.querySelector('.pane.right');
  const rect = (e: Element | null) => {
    if (!e) return '';
    const b = (e as HTMLElement).getBoundingClientRect();
    return `${b.left|0},${b.top|0},${b.width|0}x${b.height|0}`;
  };
  return `${bodyEl.clientWidth}x${bodyEl.clientHeight}|${rect(g)}|${rect(l)}|${rect(r)}`;
}
function redrawIfSettled() {
  const key = geomKey();
  if (key !== lastGeom) { lastGeom = key; drawConnectors(); }
}
function observeSettle() {
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => redrawIfSettled());
    ro.observe(bodyEl);
    ro.observe(panesEl);
  }
  document.fonts?.ready.then(() => redrawIfSettled()).catch(() => undefined);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) redrawIfSettled(); });
  // Deferred frames cover panel reveal jumps with no resize event.
  for (const ms of [0, 50, 150, 350, 700]) setTimeout(redrawIfSettled, ms);
  requestAnimationFrame(() => requestAnimationFrame(redrawIfSettled));
}

render();
bindChangeMap();
bindOpenFile();
updateMapViewport();
observeSettle();
redrawIfSettled();
