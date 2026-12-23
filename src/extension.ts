import * as vscode from 'vscode';
import * as cp from 'child_process';
import * as path from 'path';
import { promisify } from 'util';
import { computeDiff } from './diff';

const exec = promisify(cp.exec);

async function getHeadContent(fsPath: string): Promise<string> {
  const dir = path.dirname(fsPath);
  const file = path.basename(fsPath);
  try {
    const { stdout } = await exec('git show HEAD:./' + file, { cwd: dir, maxBuffer: 10 * 1024 * 1024 });
    return stdout;
  } catch {
    return '';
  }
}

function buildHtml(webview: vscode.Webview, extensionUri: vscode.Uri, original: string, modified: string, fileName: string): string {
  const nonce = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'webview.js'));
  const diff = computeDiff(original, modified);
  const payload = JSON.stringify({ original, modified, fileName, diff }).replace(/</g, '\\u003c');
  const csp = `default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}' ${webview.cspSource}; img-src ${webview.cspSource} data:; font-src ${webview.cspSource} data:;`;
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  * { box-sizing: border-box; }
  html, body { margin:0; padding:0; height:100%; background:#1e1e1e; color:#d4d4d4; font-family:-apple-system,Segoe UI,Roboto,sans-serif; overflow:hidden; }
  #toolbar { display:flex; align-items:center; gap:14px; padding:6px 12px; background:#252526; border-bottom:1px solid #333; font-size:12px; height:33px; }
  #toolbar .title { font-weight:600; }
  #toolbar label { display:flex; align-items:center; gap:4px; cursor:pointer; }
  #meta { margin-left:auto; color:#888; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  #scroll { position:relative; height:calc(100% - 33px); overflow:hidden; display:flex; flex-direction:column; } #body { position:relative; flex:1 1 auto; min-height:0; overflow:hidden; }
  #body { position:relative; min-height:100%; }
  #connectors { position:absolute; top:0; left:0; z-index:6; pointer-events:none; overflow:hidden; }
  /* independent panes: no filler/gap rows; thin boundary lines drawn in SVG */
  #panes { display:flex; align-items:stretch; width:100%; height:100%; font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:13px; line-height:19px; }
  .pane { flex:1 1 0; min-width:0; display:flex; flex-direction:column; overflow-y:auto; overflow-x:hidden; height:100%; min-height:0; }
  .gutter { flex:0 0 28px; width:28px; min-width:28px; background:#252526; border-left:1px solid #333; border-right:1px solid #333; align-self:stretch; }
  .frag { display:flex; flex-direction:column; }
  .line { display:flex; min-height:19px; }
  .line .num { flex:0 0 52px; width:52px; text-align:right; padding:0 8px 0 4px; color:#858585; background:#252526; border-right:1px solid #333; user-select:none; white-space:nowrap; }
  .line .code { flex:1 1 auto; min-width:0; padding:0 8px; white-space:pre; overflow:hidden; text-overflow:ellipsis; }
  #body.wrap .line .code { white-space:pre-wrap; word-break:break-all; overflow:visible; }
  .line.del { background:rgba(244,135,113,.13); }
  .line.ins { background:rgba(81,201,102,.13); }
  span.chg { background:rgba(214,180,90,.35); border-radius:2px; }
  .line.del span.chg { background:rgba(244,135,113,.45); }
  .line.ins span.chg { background:rgba(81,201,102,.4); }
  #panes.inline .pane.left, #panes.inline .gutter { display:none; }
  #panes.inline .frag.del { display:none; }
  .toggle { background:#3c3c3c; color:#ddd; border:1px solid #555; border-radius:3px; padding:2px 8px; font-size:11px; cursor:pointer; }
  .toggle.active { background:#0e639c; border-color:#0e639c; }
  .lbl { position:sticky; top:0; z-index:3; background:#2d2d2d; color:#aaa; font-size:11px; padding:3px 8px; border-bottom:1px solid #333; display:flex; }
  .lbl span { flex:1; }
  #error { display:none; padding:16px; color:#f88; white-space:pre-wrap; font-size:12px; }
  /* inline mode: hide right pane cells, show only modified */
  #body.inline td:nth-child(1), #body.inline td:nth-child(2), #body.inline td:nth-child(3) { display:none; }
  #body.inline tr.chg td.code.del { background:rgba(244,135,113,.18); }
</style>
<script nonce="${nonce}">
  window.__DATA__ = ${payload};
  window.__err = function(m){ var e=document.getElementById('error'); if(e){ e.style.display='block'; e.textContent += m + '\\n'; } };
  window.addEventListener('error', function(ev){ window.__err(String(ev.message||ev.error||'error')); });
</script>
</head>
<body>
<div id="toolbar">
  <span class="title">IntelliJ Diff</span>
  <label><input type="checkbox" id="independentScroll" title="Off: panes scroll together to counterpart lines. On: each pane scrolls independently."> Independent scroll</label>
  <label><input type="checkbox" id="wrapLines"> Wrap lines</label>
  <label><input type="checkbox" id="connectorsChk" checked> Connectors</label>
  <button class="toggle active" id="btnSide">Side by side</button>
  <button class="toggle" id="btnAlign" title="Align both panes to the same line">Align panes</button>
  <button class="toggle" id="btnInline">Inline</button>
  <span id="meta"></span>
</div>
<div id="scroll">
  <div class="lbl"><span>Original (HEAD)</span><span style="flex:0 0 28px"></span><span>Modified</span></div>
  <div id="body"><div id="panes"></div><svg id="connectors" preserveAspectRatio="none"></svg></div>
  <div id="error"></div>
</div>
<script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

async function openDiffPanel(context: vscode.ExtensionContext, fsPath: string, original: string, modified: string) {
  const fileName = path.basename(fsPath);
  const panel = vscode.window.createWebviewPanel('intellijDiff', `IntelliJ Diff: ${fileName}`, vscode.ViewColumn.Beside, {
    enableScripts: true,
    retainContextWhenHidden: true,
    localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')],
  });
  panel.webview.html = buildHtml(panel.webview, context.extensionUri, original, modified, fileName);
}

export async function activate(context: vscode.ExtensionContext) {
  const cmdHead = vscode.commands.registerCommand('intellijDiff.openWithHEAD', async (uri?: vscode.Uri) => {
    const target = uri || vscode.window.activeTextEditor?.document.uri;
    if (!target || target.scheme !== 'file') {
      vscode.window.showWarningMessage('IntelliJ Diff: open a file first.');
      return;
    }
    const doc = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === target.fsPath);
    const modified = doc ? doc.getText() : await vscode.workspace.fs.readFile(target).then((b) => Buffer.from(b).toString('utf8'));
    const original = await getHeadContent(target.fsPath);
    await openDiffPanel(context, target.fsPath, original, modified);
  });

  const cmdOpen = vscode.commands.registerCommand('intellijDiff.open', async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) { vscode.window.showWarningMessage('IntelliJ Diff: open a file first.'); return; }
    const pick = await vscode.window.showQuickPick(['Compare with Git HEAD', 'Compare with file…', 'Compare with clipboard'], { placeHolder: 'IntelliJ Diff' });
    if (!pick) return;
    if (pick === 'Compare with Git HEAD') {
      await vscode.commands.executeCommand('intellijDiff.openWithHEAD', editor.document.uri);
    } else if (pick === 'Compare with clipboard') {
      const clip = await vscode.env.clipboard.readText();
      await openDiffPanel(context, editor.document.fileName, clip, editor.document.getText());
    } else {
      const files = await vscode.window.showOpenDialog({ canSelectMany: false });
      if (!files?.length) return;
      const other = await vscode.workspace.fs.readFile(files[0]).then((b) => Buffer.from(b).toString('utf8'));
      await openDiffPanel(context, editor.document.fileName, other, editor.document.getText());
    }
  });

  context.subscriptions.push(cmdHead, cmdOpen);
}

export function deactivate() {}
