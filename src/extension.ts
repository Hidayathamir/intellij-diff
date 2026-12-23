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
type ChangedFile = { code: string; rel: string; fsPath: string; x: string; y: string; staged: boolean };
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
      const x = entry[0], y = entry[1];
      const staged = x !== ' ' && x !== '?';
      const disp = y !== ' ' ? y : x === '?' ? '?' : x;
      out.push({ code: disp, rel, fsPath: path.join(repoRoot, rel), x, y, staged });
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

function panelHtml(webview: vscode.Webview): string {
  const nonce = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  const csp = "default-src 'none'; style-src " + webview.cspSource + " 'unsafe-inline'; script-src 'nonce-" + nonce + "';";
  return '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<style>' +
    '*{box-sizing:border-box}html,body{margin:0;padding:0;background:#252526;color:#cccccc;font-family:-apple-system,"Segoe UI",Roboto,sans-serif;font-size:13px}' +
    'body{padding:2px 0 10px}' +
    '.repohead{display:flex;align-items:center;gap:6px;padding:6px 12px 2px;font-size:12px;color:#cccccc}' +
    '.repohead .ic{font-size:15px}' +
    '#msg{width:calc(100% - 16px);height:52px;margin:6px 8px 0;resize:vertical;background:#3c3c3c;color:#cccccc;border:1px solid #3c3c3c;border-radius:2px;padding:6px 8px;font-family:inherit;font-size:13px}' +
    '#msg::placeholder{color:#8b8b8b}' +
    '#msg:focus{outline:1px solid #007fd4;border-color:#007fd4}' +
    '#commitBtn{display:block;width:calc(100% - 16px);margin:8px;background:#0e639c;color:#ffffff;border:none;border-radius:2px;padding:6px 0;cursor:pointer;font-size:13px}' +
    '#commitBtn:hover{background:#1177bb}' +
    '#commitBtn:disabled{opacity:.55;cursor:default}' +
    '#status{color:#81c784;min-height:15px;margin:0 12px 4px;font-size:12px;white-space:pre-wrap}' +
    '#status.err{color:#f88}' +
    '.grphead{display:flex;align-items:center;gap:6px;padding:5px 12px 3px;font-size:13px;color:#cccccc;cursor:pointer;user-select:none}' +
    '.grphead .chev{font-size:10px;color:#cccccc}' +
    '.grphead .cnt{margin-left:auto;background:#385d80;color:#fff;border-radius:9px;min-width:18px;text-align:center;font-size:11px;line-height:16px;padding:0 5px}' +
    '.grphead .cnt.zero{background:#4d4d4d}' +
    '.file{display:flex;align-items:center;gap:8px;padding:3px 12px 3px 30px;cursor:pointer;line-height:20px}' +
    '.file:hover{background:#2a2d2e}' +
    '.file .act{margin-left:auto;background:none;border:none;color:#cccccc;cursor:pointer;padding:1px 5px;font-size:13px;line-height:1;border-radius:2px;opacity:0}' +
    '.file:hover .act{opacity:1}' +
    '.file .act:hover{background:#3c3c3c;color:#ffffff}' +
    '.grphead .act{margin-left:auto;background:none;border:none;color:#cccccc;cursor:pointer;padding:1px 5px;font-size:13px;line-height:1;border-radius:2px;opacity:0}' +
    '.grphead:hover .act{opacity:1}' +
    '.grphead .act:hover{background:#3c3c3c;color:#ffffff}' +
    '.file .meta{flex:0 0 16px;text-align:center;font-size:12px;font-weight:600}' +
    '.cM{color:#e2c08d}.cA{color:#73c991}.cD{color:#f48771}.cU{color:#73c991}' +
    '.file .rel{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#cccccc}' +
    '.file .dir{color:#8b8b8b}' +
    '.tools{margin-left:auto;display:flex;gap:10px;color:#cccccc;font-size:13px}' +
    '.tools button{background:none;border:none;color:#cccccc;cursor:pointer;padding:0;font-size:13px;line-height:1}' +
    '.empty{color:#8b8b8b;padding:6px 30px}' +
    '.folder{display:flex;align-items:center;gap:6px;padding:3px 12px 3px 26px;cursor:pointer;line-height:20px;color:#cccccc}' +
    '.folder:hover{background:#2a2d2e}' +
    '.folder .chev{font-size:10px;flex:0 0 12px}' +
    '.folder .fname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.folder .fcnt{color:#8b8b8b;font-size:11px}' +
    '.file .meta{margin-left:auto;flex:0 0 16px}' +
    '.file .rel{flex:0 1 auto}' +
    '</style></head><body>' +
    '<div class="repohead"><span class="ic">\u229e</span><span id="repoName">IntelliJ Diff</span><span class="tools"><button id="refreshBtn" title="Refresh">\u21bb</button></span></div>' +
    '<textarea id="msg" placeholder="Message"></textarea>' +
    '<button id="commitBtn">\u2713 Commit</button>' +
    '<div id="status"></div>' +
    '<div id="groups"></div>' +
    '<script nonce="' + nonce + '">' +
    'var vscode=acquireVsCodeApi();' +
    'var groupsEl=document.getElementById("groups"),statusEl=document.getElementById("status"),msg=document.getElementById("msg"),btn=document.getElementById("commitBtn");' +
    'function setStatus(t,err){statusEl.textContent=t;statusEl.className=err?"err":"";}' +
    'var collapsed={};' +
    'function seg(f,depth){var parts=f.rel.split("/");return parts[depth]||"";}' +
    'function fileRow(f,depth){var row=document.createElement("div");row.className="file";row.title=f.rel;row.style.paddingLeft=(30+depth*16)+"px";' +
    'var c=(f.code||"?").toUpperCase();var cls="cU";if(c==="D")cls="cD";else if(c==="A")cls="cA";else if(c==="M")cls="cM";' +
    'var m=document.createElement("span");m.className="meta "+cls;m.textContent=c;row.appendChild(m);' +
    'var rel=document.createElement("span");rel.className="rel";var base=f.rel.split("/").pop();rel.textContent=base;' +
    'row.appendChild(rel);var act=document.createElement("button");act.className="act";act.textContent=f.staged?"\\u2212":"\\u002b";act.title=f.staged?"Unstage":"Stage";act.addEventListener("click",function(ev){ev.stopPropagation();vscode.postMessage({type:f.staged?"unstage":"stage",fsPath:f.fsPath});});row.appendChild(act);row.addEventListener("click",function(){vscode.postMessage({type:"open",fsPath:f.fsPath});});return row;}' +
    'function folderRow(prefix,name,count,depth,key){var row=document.createElement("div");row.className="folder";row.title=prefix;row.style.paddingLeft=(26+depth*16)+"px";var ch=document.createElement("span");ch.className="chev";var open=!collapsed[key];ch.textContent=open?"\\u25be":"\\u25b8";row.appendChild(ch);var fn=document.createElement("span");fn.className="fname";fn.textContent=name;row.appendChild(fn);var c=document.createElement("span");c.className="fcnt";c.textContent=String(count);row.appendChild(c);var body=document.createElement("div");body.style.display=open?"":"none";row.addEventListener("click",function(){var isOpen=body.style.display!=="none";body.style.display=isOpen?"none":"";ch.textContent=isOpen?"\\u25b8":"\\u25be";collapsed[key]=isOpen;});return{row:row,body:body};}' +
    'function renderTree(list,kind,depth,prefix){var out=[];var topFiles=list.filter(function(f){return f.rel.split("/").length===depth+1;});topFiles.forEach(function(f){out.push(fileRow(f,depth));});var folders={};list.forEach(function(f){var parts=f.rel.split("/");if(parts.length>depth+1){var name=parts[depth];var key=kind+":"+(prefix?prefix+"/":"")+name;if(!folders[name])folders[name]={files:[],key:key,prefix:(prefix?prefix+"/":"")+name};folders[name].files.push(f);}});Object.keys(folders).sort().forEach(function(name){var g=folders[name];var built=folderRow(g.prefix,name,g.files.length,depth,g.key);built.body.appendChild(renderTree(g.files,kind,depth+1,g.prefix));out.push(built.row);out.push(built.body);});return out;}' +
    'function group(label,list,kind){var wrap=document.createElement("div");' +
    'var h=document.createElement("div");h.className="grphead";var ch=document.createElement("span");ch.className="chev";ch.textContent="\u25be";h.appendChild(ch);' +
    'var lt=document.createElement("span");lt.textContent=label;h.appendChild(lt);' +
    'if(kind==="changes"&&list.length){var sa=document.createElement("button");sa.className="act";sa.textContent="\\u002b";sa.title="Stage all";sa.addEventListener("click",function(ev){ev.stopPropagation();vscode.postMessage({type:"stageAll"});});h.appendChild(sa);}' +
    'if(kind==="staged"&&list.length){var ua=document.createElement("button");ua.className="act";ua.textContent="\\u2212";ua.title="Unstage all";ua.addEventListener("click",function(ev){ev.stopPropagation();vscode.postMessage({type:"unstageAll"});});h.appendChild(ua);}' +
    'var cnt=document.createElement("span");cnt.className="cnt"+(list.length?"":" zero");cnt.textContent=String(list.length);h.appendChild(cnt);wrap.appendChild(h);' +
    'var body=document.createElement("div");if(list.length){var frag=document.createElement("div");renderTree(list,kind,0,"").forEach(function(n){frag.appendChild(n);});body.appendChild(frag);}else{var e0=document.createElement("div");e0.className="empty";e0.textContent="No changes";body.appendChild(e0);}' +
    'wrap.appendChild(body);h.addEventListener("click",function(){var open=body.style.display!=="none";body.style.display=open?"none":"";ch.textContent=open?"\u25b8":"\u25be";});return wrap;}' +
    'function render(files){groupsEl.innerHTML="";var staged=files.filter(function(f){return f.staged;});var changes=files.filter(function(f){return !f.staged;});' +
    'groupsEl.appendChild(group("Staged Changes",staged,"staged"));groupsEl.appendChild(group("Changes",changes,"changes"));}' +
    'window.addEventListener("message",function(ev){var m=ev.data;if(!m)return;' +
    ' if(m.type==="files")render(m.files||[]);' +
    ' if(m.type==="committing"){btn.disabled=true;setStatus("Committing\u2026",false);}' +
    ' if(m.type==="committed"){btn.disabled=false;msg.value="";setStatus("Committed \u2713",false);}' +
    ' if(m.type==="error"){btn.disabled=false;setStatus(m.message||"Error",true);} });' +
    'document.getElementById("refreshBtn").addEventListener("click",function(){vscode.postMessage({type:"refresh"});});' +
    'btn.addEventListener("click",function(){commit();});' +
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
      if (m.type === 'stage' && m.fsPath) await this.stageFile(String(m.fsPath), true);
      if (m.type === 'unstage' && m.fsPath) await this.stageFile(String(m.fsPath), false);
      if (m.type === 'stageAll') await this.stageAll(true);
      if (m.type === 'unstageAll') await this.stageAll(false);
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
  private async stageFile(fsPath: string, stage: boolean) {
    const root = await this.repoRoot();
    if (!root) return;
    try {
      const rel = path.relative(root, fsPath);
      await exec(stage ? 'git add -- ' + JSON.stringify(rel) : 'git restore --staged -- ' + JSON.stringify(rel), { cwd: root, maxBuffer: 1024 * 1024 });
    } catch { /* deleted/untracked edge cases: refresh shows truth */ }
    await this.pushFiles();
  }
  private async stageAll(stage: boolean) {
    const root = await this.repoRoot();
    if (!root) return;
    try {
      await exec(stage ? 'git add -A' : 'git restore --staged .', { cwd: root, maxBuffer: 10 * 1024 * 1024 });
    } catch { /* ignore */ }
    await this.pushFiles();
  }
  private async commit(message: string) {
    const root = await this.repoRoot();
    if (!root) { this.view?.webview.postMessage({ type: 'error', message: 'No workspace folder open.' }); return; }
    const files = await getChangedFiles(root);
    if (!files.length) { this.view?.webview.postMessage({ type: 'error', message: 'Nothing to commit.' }); return; }
    this.view?.webview.postMessage({ type: 'committing' });
    try {
      const anyStaged = files.some(f => f.staged);
      if (!anyStaged) await exec('git add -A', { cwd: root, maxBuffer: 10 * 1024 * 1024 });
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

  context.subscriptions.push(cmdHead, cmdOpen, viewProvider, cmdRefresh, onSave, onFocus, ...(watcher ? [watcher] : []));
}

export function deactivate() {}
