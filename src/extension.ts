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


async function getRepoRoot(fsPath: string): Promise<string> {
  try {
    const { stdout } = await exec('git rev-parse --show-toplevel', { cwd: fsPath, maxBuffer: 1024 * 1024 });
    return stdout.trim();
  } catch { return fsPath; }
}
type ChangedFile = { code: string; rel: string; fsPath: string };
async function getChangedFiles(repoRoot: string): Promise<ChangedFile[]> {
  try {
    const { stdout } = await exec('git status --porcelain -z --untracked-files=all', { cwd: repoRoot, maxBuffer: 10 * 1024 * 1024 });
    const parts = stdout.split('\0').filter(Boolean);
    const out: ChangedFile[] = [];
    for (let i = 0; i < parts.length; i++) {
      const entry = parts[i];
      if (entry.length < 4) continue;
      const code = entry.slice(0, 2);
      let rel = entry.slice(3);
      if ((code.includes('R') || code.includes('C')) && i + 1 < parts.length) { rel = parts[++i]; }
      out.push({ code: code.trim() || '?', rel, fsPath: path.join(repoRoot, rel) });
    }
    return out;
  } catch { return []; }
}
async function openDiffForFile(context: vscode.ExtensionContext, fsPath: string) {
  const doc = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === fsPath);
  let modified = '';
  try { modified = doc ? doc.getText() : await vscode.workspace.fs.readFile(vscode.Uri.file(fsPath)).then((b) => Buffer.from(b).toString('utf8')); } catch { modified = ''; }
  const original = await getHeadContent(fsPath);
  await openDiffPanel(context, fsPath, original, modified);
}

// --- Native-look SCM (stable APIs only) ---
type ScmFile = { rel: string; fsPath: string; staged: boolean; deleted: boolean; untracked: boolean };
async function getScmFiles(repoRoot: string): Promise<ScmFile[]> {
  try {
    const { stdout } = await exec('git status --porcelain -z --untracked-files=all', { cwd: repoRoot, maxBuffer: 10 * 1024 * 1024 });
    const parts = stdout.split('\0').filter(Boolean);
    const out: ScmFile[] = [];
    for (let i = 0; i < parts.length; i++) {
      const entry = parts[i]; if (entry.length < 4) continue;
      const x = entry[0], y = entry[1]; let rel = entry.slice(3);
      if (x === 'R' || x === 'C' || y === 'R' || y === 'C') { if (i + 1 < parts.length) rel = parts[++i]; }
      const untracked = x === '?' && y === '?';
      out.push({ rel, fsPath: path.join(repoRoot, rel), staged: x !== ' ' && x !== '?', deleted: x === 'D' || y === 'D', untracked });
    }
    return out;
  } catch { return []; }
}
class FileSCMResource implements vscode.SourceControlResourceState {
  readonly resourceUri: vscode.Uri;
  readonly decorations: vscode.SourceControlResourceDecorations;
  readonly command: vscode.Command;
  constructor(readonly scmFile: ScmFile, public contextValue: string) {
    this.resourceUri = vscode.Uri.file(scmFile.fsPath);
    this.decorations = { strikeThrough: scmFile.deleted, faded: scmFile.untracked };
    this.command = { title: 'Open Diff', command: 'intellijDiff.openResource', arguments: [this] };
  }
}
class IntelliJScm {
  readonly provider: vscode.SourceControl;
  private groups: vscode.SourceControlResourceGroup[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private context: vscode.ExtensionContext) {
    const folder = vscode.workspace.workspaceFolders?.[0];
    this.provider = vscode.scm.createSourceControl('intellijDiff', 'IntelliJ Diff', folder?.uri);
    this.provider.inputBox.placeholder = 'Message (commit with the Commit button above-right)';
    try {
      const p: any = this.provider;
      p.actionButton = {
        command: { command: 'intellijDiff.commitAction', title: '$(check) Commit', tooltip: 'Commit changes (IntelliJ Diff)' },
        enabled: true
      };
    } catch { /* proposed API unavailable to VSIX: header check button + panel button remain */ }
  }
  refresh() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.doRefresh(); }, 300);
  }
  async doRefresh() {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) return;
    const root = await getRepoRoot(folder.uri.fsPath);
    const files = await getScmFiles(root);
    const staged = files.filter(f => f.staged);
    const changes = files.filter(f => !f.staged);
    const mk = (id: string, label: string, list: ScmFile[], cv: string) => {
      const g = this.provider.createResourceGroup(id, label);
      g.resourceStates = list.map(f => new FileSCMResource(f, cv));
      return g;
    };
    const next: vscode.SourceControlResourceGroup[] = [];
    if (staged.length) next.push(mk('staged', 'Staged Changes', staged, 'staged'));
    if (changes.length) next.push(mk('changes', 'Changes', changes, 'changes'));
    for (const old of this.groups) if (!next.includes(old)) old.dispose();
    this.groups = next;
    this.provider.count = staged.length + changes.length;
  }
  dispose() { for (const g of this.groups) g.dispose(); this.provider.dispose(); }
}
async function scmCommit(scm: IntelliJScm) {
  const msg = scm.provider.inputBox.value.trim();
  if (!msg) { vscode.window.showWarningMessage('IntelliJ Diff: enter a commit message first.'); return; }
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) { vscode.window.showErrorMessage('IntelliJ Diff: no workspace folder.'); return; }
  const root = await getRepoRoot(folder.uri.fsPath);
  try {
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'IntelliJ Diff: committing', cancellable: false }, async () => {
      await exec('git add -A', { cwd: root, maxBuffer: 10 * 1024 * 1024 });
      await exec('git commit -m ' + JSON.stringify(msg), { cwd: root, maxBuffer: 10 * 1024 * 1024 });
    });
    scm.provider.inputBox.value = '';
    await scm.doRefresh();
    vscode.window.showInformationMessage('IntelliJ Diff: committed');
  } catch (err: any) {
    const out = String(err?.stdout || '') + String(err?.stderr || '') + String(err?.message || err);
    vscode.window.showErrorMessage('IntelliJ Diff commit failed: ' + (out.trim().split('\n').slice(0, 2).join(' ') || 'unknown error'));
  }
}
function panelHtml(webview: vscode.Webview): string {
  const nonce = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  const csp = "default-src 'none'; style-src " + webview.cspSource + " 'unsafe-inline'; script-src 'nonce-" + nonce + "';";
  return '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<style>' +
    '*{box-sizing:border-box}body{margin:0;padding:8px;font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:12px;color:#d4d4d4;background:#252526}' +
    '#msg{width:100%;height:56px;resize:vertical;background:#3c3c3c;color:#ddd;border:1px solid #555;border-radius:3px;padding:6px;font-family:inherit;font-size:12px}' +
    '#msg:focus{outline:1px solid #0e639c;border-color:#0e639c}' +
    '.row{display:flex;gap:6px;margin:8px 0}' +
    '#commitBtn{flex:1;background:#0e639c;color:#fff;border:none;border-radius:3px;padding:6px;cursor:pointer;font-size:12px}' +
    '#commitBtn:disabled{opacity:.5;cursor:default}' +
    '#refreshBtn{background:#3c3c3c;color:#ddd;border:1px solid #555;border-radius:3px;padding:6px 10px;cursor:pointer}' +
    '#status{color:#81c784;min-height:15px;margin:2px 0 6px;white-space:pre-wrap}' +
    '#status.err{color:#f88}' +
    'h3{margin:10px 0 4px;font-size:11px;text-transform:uppercase;color:#aaa;font-weight:600}' +
    '.file{display:flex;gap:7px;align-items:baseline;padding:4px 6px;border-radius:3px;cursor:pointer}' +
    '.file:hover{background:#2a2d2e}' +
    '.code{flex:0 0 14px;text-align:center;font-weight:700;font-family:ui-monospace,Consolas,monospace}' +
    '.cM{color:#e6c07a}.cA{color:#57ab5a}.cD{color:#e5534b}.cU{color:#79b8ff}.cR{color:#bc8cff}' +
    '.rel{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.dir{color:#888}' +
    '.empty{color:#888;padding:8px 6px}' +
    '</style></head><body>' +
    '<textarea id="msg" placeholder="Message (Ctrl+Enter to commit)"></textarea>' +
    '<div class="row"><button id="commitBtn">Commit</button><button id="refreshBtn" title="Refresh">Refresh</button></div>' +
    '<div id="status"></div>' +
    '<h3>Changed Files</h3><div id="list"><div class="empty">Loading…</div></div>' +
    '<script nonce="' + nonce + '">' +
    'var vscode=acquireVsCodeApi();' +
    'var list=document.getElementById("list"),statusEl=document.getElementById("status"),msg=document.getElementById("msg"),btn=document.getElementById("commitBtn");' +
    'function setStatus(t,err){statusEl.textContent=t;statusEl.className=err?"err":"";}' +
    'function esc(s){return s.replace(/&/g,"&amp;").replace(/</g,"&lt;");}' +
    'function render(files){list.innerHTML="";if(!files.length){var e0=document.createElement("div");e0.className="empty";e0.textContent="No changed files";list.appendChild(e0);return;}' +
    'files.forEach(function(f){var c=(f.code||"?").toUpperCase();var cls="cU";if(c.indexOf("D")>=0)cls="cD";else if(c.indexOf("A")>=0)cls="cA";else if(c.indexOf("R")>=0)cls="cR";else if(c.indexOf("M")>=0)cls="cM";' +
    'var row=document.createElement("div");row.className="file";row.title=f.rel;row.setAttribute("data-path",f.fsPath);' +
    'var s1=document.createElement("span");s1.className="code "+cls;s1.textContent=c;row.appendChild(s1);' +
    'var s2=document.createElement("span");s2.className="rel";var i=f.rel.lastIndexOf("/");if(i>=0){var sd=document.createElement("span");sd.className="dir";sd.textContent=f.rel.slice(0,i+1);s2.appendChild(sd);s2.appendChild(document.createTextNode(f.rel.slice(i+1)));}else{s2.textContent=f.rel;}' +
    'row.appendChild(s2);row.addEventListener("click",function(){vscode.postMessage({type:"open",fsPath:f.fsPath});});list.appendChild(row);});}' +
    'window.addEventListener("message",function(ev){var m=ev.data;if(!m)return;' +
    ' if(m.type==="files")render(m.files||[]);' +
    ' if(m.type==="committing"){btn.disabled=true;setStatus("Committing…",false);}' +
    ' if(m.type==="committed"){btn.disabled=false;msg.value="";setStatus("Committed ✓",false);}' +
    ' if(m.type==="error"){btn.disabled=false;setStatus(m.message||"Error",true);} });' +
    'document.getElementById("refreshBtn").addEventListener("click",function(){vscode.postMessage({type:"refresh"});});' +
    'btn.addEventListener("click",function(){commit();});' +
    'msg.addEventListener("keydown",function(e){if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)){e.preventDefault();commit();}});' +
    'function commit(){var text=msg.value.trim();if(!text){setStatus("Enter a commit message first.",true);msg.focus();return;}vscode.postMessage({type:"commit",message:text});}' +
    'vscode.postMessage({type:"ready"});' +
    '</' + 'script></body></html>';
}
class ChangedFilesViewProvider implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private context: vscode.ExtensionContext) {}
  resolveWebviewView(view: vscode.WebviewView) {
    this.view = view;
    view.onDidChangeVisibility(() => { if (view.visible) void this.pushFiles(); });
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media')] };
    view.webview.html = panelHtml(view.webview);
    void this.pushFiles();
    view.webview.onDidReceiveMessage(async (m: any) => {
      if (!m) return;
      if (m.type === 'ready' || m.type === 'refresh') await this.pushFiles();
      if (m.type === 'open' && m.fsPath) await openDiffForFile(this.context, String(m.fsPath));
      if (m.type === 'commit') await this.commit(String(m.message || ''));
    });
  }
  scheduleRefresh() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.pushFiles(); }, 400);
  }
  private async repoRoot(): Promise<string> {
    const folder = vscode.workspace.workspaceFolders?.[0];
    return folder ? getRepoRoot(folder.uri.fsPath) : '';
  }
  async pushFiles() {
    if (!this.view) return;
    const root = await this.repoRoot();
    const files = root ? await getChangedFiles(root) : [];
    this.view.webview.postMessage({ type: 'files', files });
  }
  private async commit(message: string) {
    const root = await this.repoRoot();
    if (!root) { this.view?.webview.postMessage({ type: 'error', message: 'No workspace folder open.' }); return; }
    const files = await getChangedFiles(root);
    if (!files.length) { this.view?.webview.postMessage({ type: 'error', message: 'Nothing to commit.' }); return; }
    this.view?.webview.postMessage({ type: 'committing' });
    try {
      await exec('git add -A', { cwd: root, maxBuffer: 10 * 1024 * 1024 });
      await exec('git commit -m ' + JSON.stringify(message), { cwd: root, maxBuffer: 10 * 1024 * 1024 });
      this.view?.webview.postMessage({ type: 'committed' });
    } catch (err: any) {
      const out = String(err?.stdout || '') + String(err?.stderr || '') + String(err?.message || err);
      this.view?.webview.postMessage({ type: 'error', message: out.trim().split('\n').slice(0, 3).join(' ') || 'Commit failed.' });
    }
    await this.pushFiles();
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
  .line.ins { background:rgba(81,201,102,.18); }
  .line.edit { background:rgba(58,90,120,.55); }
  span.chg { background:rgba(214,180,90,.35); border-radius:2px; }
  .line.del span.chg { background:rgba(244,135,113,.45); }
  .line.edit span.chg { background:rgba(84,120,160,.75); }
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
  const provider = new ChangedFilesViewProvider(context);
  const viewProvider = vscode.window.registerWebviewViewProvider('intellijDiff.panel', provider, { webviewOptions: { retainContextWhenHidden: true } });
  const cmdRefresh = vscode.commands.registerCommand('intellijDiff.refresh', async () => { await provider.pushFiles(); });
  let watcher: vscode.FileSystemWatcher | undefined;
  try {
    watcher = vscode.workspace.createFileSystemWatcher('**/*');
    watcher.onDidChange(() => provider.scheduleRefresh());
    watcher.onDidCreate(() => provider.scheduleRefresh());
    watcher.onDidDelete(() => provider.scheduleRefresh());
  } catch { watcher = undefined; }
  const onSave = vscode.workspace.onDidSaveTextDocument(() => provider.scheduleRefresh());
  const onFocus = vscode.window.onDidChangeWindowState((s) => { if (s.focused) provider.scheduleRefresh(); });
  const cmdHead = vscode.commands.registerCommand('intellijDiff.openWithHEAD', async (uri?: vscode.Uri) => {
    const target = uri || vscode.window.activeTextEditor?.document.uri;
    if (!target || target.scheme !== 'file') {
      vscode.window.showWarningMessage('IntelliJ Diff: open a file first.');
      return;
    }
    await openDiffForFile(context, target.fsPath);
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

  const scmProvider = new IntelliJScm(context);
  context.subscriptions.push(scmProvider);
  void scmProvider.doRefresh();
  context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(() => scmProvider.refresh()));
  context.subscriptions.push(vscode.window.onDidChangeWindowState((s) => { if (s.focused) scmProvider.refresh(); }));
  if (watcher) { watcher.onDidChange(() => scmProvider.refresh()); watcher.onDidCreate(() => scmProvider.refresh()); watcher.onDidDelete(() => scmProvider.refresh()); }
  const cmdScmRefresh = vscode.commands.registerCommand('intellijDiff.scmRefresh', async () => { await scmProvider.doRefresh(); });
  const cmdCommitAction = vscode.commands.registerCommand('intellijDiff.commitAction', async () => { await scmCommit(scmProvider); });
  const cmdOpenResource = vscode.commands.registerCommand('intellijDiff.openResource', async (res: FileSCMResource) => { if (res?.scmFile?.fsPath) await openDiffForFile(context, res.scmFile.fsPath); });
  context.subscriptions.push(cmdScmRefresh, cmdCommitAction, cmdOpenResource);
  context.subscriptions.push(cmdHead, cmdOpen, viewProvider, cmdRefresh, onSave, onFocus, ...(watcher ? [watcher] : []));
}

export function deactivate() {}
