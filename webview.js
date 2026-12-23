"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const monaco = require("monaco-editor");
const data = window.__DATA__;
const el = document.getElementById('meta');
if (el)
    el.textContent = (data.fileName || '') + '  orig:' + (data.original || '').length + ' mod:' + (data.modified || '').length;
const orig = monaco.editor.createModel(data.original || '', data.lang);
const mod = monaco.editor.createModel(data.modified || '', data.lang);
const diff = monaco.editor.createDiffEditor(document.getElementById('container'), {
    theme: 'vs-dark',
    readOnly: true,
    renderSideBySide: true,
    automaticLayout: true,
    scrollBeyondLastLine: false,
    minimap: { enabled: false },
    diffAlgorithm: 'advanced',
    smoothScrolling: true,
    lineNumbers: 'on',
    renderIndicators: true,
    renderMarginRevertIcon: false,
    enableSplitViewResizing: true,
    padding: { top: 4 },
    originalEditable: false,
});
diff.setModel({ original: orig, modified: mod });
window.__diff = diff;
const svg = document.getElementById('connectors');
function draw() {
    const chk = document.getElementById('connectorsChk');
    if (!chk.checked) {
        svg.innerHTML = '';
        return;
    }
    const changes = diff.getLineChanges() || [];
    const wrapRect = document.getElementById('wrap').getBoundingClientRect();
    const leftEditors = document.querySelectorAll('.monaco-diff-editor .editor.original');
    const rightEditors = document.querySelectorAll('.monaco-diff-editor .editor.modified');
    svg.setAttribute('viewBox', `0 0 ${wrapRect.width} ${wrapRect.height}`);
    svg.setAttribute('width', String(wrapRect.width));
    svg.setAttribute('height', String(wrapRect.height));
    svg.innerHTML = '';
    if (!leftEditors.length || !rightEditors.length)
        return;
    const oe = diff.getOriginalEditor();
    const me = diff.getModifiedEditor();
    const lr = leftEditors[0].getBoundingClientRect();
    const rr = rightEditors[0].getBoundingClientRect();
    const midX = (lr.right + rr.left) / 2 - wrapRect.left;
    const lineH = oe.getOption(monaco.editor.EditorOption.lineHeight) || 19;
    const yFor = (ed, line) => ed.getTopForLineNumber(line) - ed.getScrollTop();
    changes.forEach((ch) => {
        const t1 = yFor(oe, Math.max(1, ch.originalStartLineNumber));
        const h1 = ch.originalLineCount === 0 ? 4 : Math.max(4, ch.originalLineCount * lineH);
        const t2 = yFor(me, Math.max(1, ch.modifiedStartLineNumber));
        const h2 = ch.modifiedLineCount === 0 ? 4 : Math.max(4, ch.modifiedLineCount * lineH);
        const xL = lr.right - wrapRect.left;
        const xR = rr.left - wrapRect.left;
        const col = ch.modifiedLineCount === 0 ? 'rgba(244,135,113,.45)' : ch.originalLineCount === 0 ? 'rgba(81,201,102,.45)' : 'rgba(214,180,90,.45)';
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('d', `M ${xL} ${t1} L ${midX} ${t1} L ${midX} ${t1 + h1} L ${xL} ${t1 + h1} Z M ${midX} ${t1} L ${midX} ${t1 + h1} L ${midX} ${t2} L ${midX} ${t2 + h2} L ${xR} ${t2 + h2} L ${xR} ${t2} L ${midX} ${t2} Z`);
        p.setAttribute('fill', col);
        p.setAttribute('stroke', col);
        p.setAttribute('stroke-width', '1');
        svg.appendChild(p);
    });
}
const origEd = diff.getOriginalEditor();
const modEd = diff.getModifiedEditor();
function sync(source, target) {
    const chk = document.getElementById('syncScroll');
    if (!chk.checked)
        return;
    const s = source.getScrollTop();
    if (Math.abs(target.getScrollTop() - s) > 1)
        target.setScrollTop(s);
}
origEd.onDidScrollChange(() => { sync(origEd, modEd); draw(); });
modEd.onDidScrollChange(() => { sync(modEd, origEd); draw(); });
diff.onDidUpdateDiff(() => setTimeout(draw, 50));
window.addEventListener('resize', () => setTimeout(draw, 50));
document.getElementById('wrapLines').addEventListener('change', (e) => {
    const on = e.target.checked;
    const w = on ? 'on' : 'off';
    origEd.updateOptions({ wordWrap: w });
    modEd.updateOptions({ wordWrap: w });
    setTimeout(draw, 100);
});
document.getElementById('connectorsChk').addEventListener('change', draw);
document.getElementById('btnSide').addEventListener('click', function () {
    diff.updateOptions({ renderSideBySide: true });
    this.classList.add('active');
    document.getElementById('btnInline').classList.remove('active');
    setTimeout(draw, 100);
});
document.getElementById('btnInline').addEventListener('click', function () {
    diff.updateOptions({ renderSideBySide: false });
    this.classList.add('active');
    document.getElementById('btnSide').classList.remove('active');
});
setTimeout(draw, 300);
//# sourceMappingURL=webview.js.map