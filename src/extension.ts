import * as vscode from 'vscode';
import * as cp from 'child_process';
import * as path from 'path';
import { promisify } from 'util';
import { computeDiff } from './diff';

const exec = promisify(cp.exec);
const fs = require('fs');

type IconThemeData = {
  iconDefinitions: Record<string, { iconPath?: string; fontCharacter?: string; fontColor?: string; fontId?: string }>;
  file?: string; folder?: string; folderExpanded?: string;
  fileExtensions?: Record<string, string>; fileNames?: Record<string, string>;
  folderNames?: Record<string, string>; folderNamesExpanded?: Record<string, string>;
  languageIds?: Record<string, string>;
  light?: any;
};
type IconPkg = { theme: IconThemeData; baseDir: string; roots: string[]; webview: any };
function extractThemeWorks(pkgPaths: string[]): any {
  const all: any[] = [];
  for (const p of pkgPaths) {
    try {
      const d = JSON.parse(fs.readFileSync(p, 'utf8'));
      for (const t of ((d.contributes && d.contributes.iconThemes) || [])) {
        if (t && t.id && t.path) all.push({ id: String(t.id), path: String(t.path), provider: d.publisher && d.name ? `${d.publisher}.${d.name}` : '', extDir: path.dirname(p) });
      }
    } catch { /* skip bad package */ }
  }
  return all;
}
function loadIconTheme(): IconPkg | null {
  try {
    const id = vscode.workspace.getConfiguration('workbench').get<string>('iconTheme', '');
    if (!id) return null;
    const exts: any[] = (vscode.extensions as any).all || [];
    for (const e of exts) {
      const themes = ((e.packageJSON && e.packageJSON.contributes && e.packageJSON.contributes.iconThemes) || []) as any[];
      for (const t of themes) {
        if (t.id === id) {
          const themePath = path.join(e.extensionPath, String(t.path));
          const theme = JSON.parse(fs.readFileSync(themePath, 'utf8')) as IconThemeData;
          return { theme, baseDir: path.dirname(themePath), roots: [e.extensionPath], webview: null };
        }
      }
    }
    return null;
  } catch { return null; }
}
function iconUri(webview: any, pkg: IconPkg, defId: string | undefined): string {
  if (!defId) return '';
  const defs = (pkg.theme as any).iconDefinitions || {};
  const def = defs[defId] || {};
  if (def.iconPath) {
    const abs = path.resolve(pkg.baseDir, String(def.iconPath));
    try { return webview.asWebviewUri(vscode.Uri.file(abs)).toString(); } catch { return ''; }
  }
  return '';
}
function decodeFontChar(raw: string): string {
  const s = String(raw || '');
  const m = s.match(/^\\+?U\+([0-9a-fA-F]{4,6})$/i) || s.match(/^\\([0-9a-fA-F]{4,6})$/);
  if (m) { try { return String.fromCodePoint(parseInt(m[1], 16)); } catch { return s; } }
  const m2 = s.match(/^\\u([0-9a-fA-F]{4})$/i);
  if (m2) return String.fromCharCode(parseInt(m2[1], 16));
  return s;
}
type IconSpec = { uri: string; ch: string; color: string; fontId: string };
function iconSpec(webview: any, pkg: IconPkg | null, kind: 'file' | 'folder', name: string, expanded: boolean, langId: string): IconSpec {
  const empty: IconSpec = { uri: '', ch: '', color: '', fontId: '' };
  if (!pkg) return empty;
  const defId = resolveIconDef(pkg, kind, name, expanded, langId);
  if (!defId) return empty;
  const defs = (pkg.theme as any).iconDefinitions || {};
  const def = defs[defId] || {};
  if (def.iconPath) return { uri: iconUri(webview, pkg, defId), ch: '', color: '', fontId: '' };
  if (def.fontCharacter) return { uri: '', ch: decodeFontChar(String(def.fontCharacter)), color: String(def.fontColor || ''), fontId: String(def.fontId || '') };
  return empty;
}
function iconFontCss(webview: any, pkg: IconPkg | null): string {
  if (!pkg) return '';
  const fonts: any[] = (pkg.theme as any).fonts || [];
  if (!fonts.length) return '';
  let css = '';
  for (const f of fonts) {
    const fid = String(f.id || '');
    if (!fid) continue;
    for (const s of (f.src || [])) {
      const abs = path.resolve(pkg.baseDir, String(s.path || ''));
      let uri = '';
      try { uri = webview.asWebviewUri(vscode.Uri.file(abs)).toString(); } catch { uri = ''; }
      if (!uri) continue;
      const fmt = String(s.format || 'woff').replace(/[^a-z0-9]/gi, '');
      const size = String(f.size || '').replace(/[^0-9.%a-z]/gi, '');
      const weight = String(f.weight || 'normal').replace(/[^a-z0-9 ]/gi, '');
      const style = String(f.style || 'normal').replace(/[^a-z0-9 ]/gi, '');
      css += `@font-face{font-family:'${fid.replace(/'/g, '')}';src:url('${uri.replace(/'/g, '')}') format('${fmt}');font-weight:${weight};font-style:${style};}` +
        (size ? `.fic .tf-${fid.replace(/[^A-Za-z0-9_-]/g, '')}{font-size:${size};}` : '');
    }
  }
  return css;
}
function resolveIconDef(pkg: IconPkg, kind: 'file' | 'folder', name: string, expanded: boolean, langId: string): string {
  const t: any = pkg.theme;
  const defs = t.iconDefinitions || {};
  const pick = (ids: any): string => {
    if (!ids) return '';
    for (const id of ids) { const d = defs[id]; if (d && (d.iconPath || d.fontCharacter)) return String(id); }
    return String(ids[0] || '');
  };
  if (kind === 'folder') {
    const names = expanded ? (t.folderNamesExpanded || {}) : (t.folderNames || {});
    const defsN = expanded ? (t.folderNamesExpanded || t.folderNames || {}) : (t.folderNames || {});
    const m = names[name] || defsN[name];
    if (m) return pick([m]);
    const all = [...Object.keys(names), ...Object.keys(defsN)].find(k => k.toLowerCase() === name.toLowerCase());
    if (all) return pick([names[all] || defsN[all]]);
    return pick([expanded ? t.folderExpanded : t.folder, t.folder, t.folderExpanded]);
  }
  const fn = t.fileNames || {};
  if (fn[name]) return pick([fn[name]]);
  const fnk = Object.keys(fn).find(k => k.toLowerCase() === name.toLowerCase());
  if (fnk) return pick([fn[fnk]]);
  const suffix = Object.keys(fn).filter(k => k.length > 0 && name.toLowerCase().endsWith(k.toLowerCase()) && k.indexOf('.') >= 0).sort((a, b) => b.length - a.length)[0];
  if (suffix) return pick([fn[suffix]]);
  const fe = t.fileExtensions || {};
  const base = name.toLowerCase();
  const extKeys = Object.keys(fe).sort((a, b) => b.length - a.length);
  for (const k of extKeys) { if (base === k || base.endsWith('.' + k)) return pick([fe[k]]); }
  if (langId && t.languageIds && t.languageIds[langId]) return pick([t.languageIds[langId]]);
  return pick([t.file]);
}
function languageIdFor(fsPath: string, name: string): string {
  try {
    const doc = vscode.workspace.textDocuments.find(d => d.uri.fsPath === fsPath);
    if (doc && (doc as any).languageId) return String((doc as any).languageId);
  } catch { /* ignore */ }
  const n = name.toLowerCase();
  if (n.endsWith('.go')) return 'go';
  if (n.endsWith('.sh') || n.endsWith('.bash') || n.endsWith('.zsh')) return 'shellscript';
  if (n.endsWith('.md') || n.endsWith('.markdown')) return 'markdown';
  if (n.endsWith('.http') || n.endsWith('.rest')) return 'http';
  if (n.endsWith('.txt')) return 'plaintext';
  return '';
}
function iconForFile(pkg: IconPkg | null, webview: any, fsPath: string, name: string): string {
  if (!pkg) return '';
  return iconSpec(webview, pkg, 'file', name, false, languageIdFor(fsPath, name)).uri;
}
function iconForFolder(pkg: IconPkg | null, webview: any, name: string, expanded: boolean): string {
  if (!pkg) return '';
  const last = name.split('/').pop() || name;
  return iconSpec(webview, pkg, 'folder', last, expanded, '').uri;
}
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

function panelHtml(webview: vscode.Webview, extensionUri?: vscode.Uri, iconPkg?: IconPkg | null): string {
  const nonce = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  const csp = "default-src 'none'; style-src " + webview.cspSource + " 'unsafe-inline'; script-src 'nonce-" + nonce + "'; img-src " + webview.cspSource + " data:; font-src " + webview.cspSource + ";";
  return '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<style>' +
    '@font-face{font-family:seti;src:url(' + (extensionUri ? "'" + webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'seti.woff')).toString().replace(/'/g, "") + "'" : 'none') + ');font-weight:normal;font-style:normal}' +
    (iconPkg ? iconFontCss(webview, iconPkg) : '') +
    '*{box-sizing:border-box}html,body{margin:0;padding:0;background:var(--vscode-sideBar-background,#252526);color:var(--vscode-foreground,#cccccc);font-family:var(--vscode-font-family,-apple-system,"Segoe UI",sans-serif);font-size:var(--vscode-font-size,13px)}' +
    'body{padding:4px 0 10px}' +
    '.repohead{display:flex;align-items:center;gap:6px;padding:4px 12px 2px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--vscode-sideBarSectionHeader-foreground,#cccccc)}' +
    '.repohead .tools{margin-left:auto}' +
    '.repohead .tools button{background:none;border:none;color:var(--vscode-foreground,#cccccc);cursor:pointer;padding:2px 4px;font-size:13px;line-height:1;border-radius:3px}' +
    '.repohead .tools button:hover{background:var(--vscode-toolbar-hoverBackground,#3c3c3c)}' +
    '#msg{width:calc(100% - 16px);height:52px;margin:8px 8px 0;resize:vertical;background:var(--vscode-input-background,#3c3c3c);color:var(--vscode-input-foreground,#cccccc);border:1px solid var(--vscode-input-border,#3c3c3c);border-radius:2px;padding:6px 8px;font-family:inherit;font-size:13px}' +
    '#msg::placeholder{color:var(--vscode-input-placeholderForeground,#8b8b8b)}' +
    '#msg:focus{outline:1px solid var(--vscode-focusBorder,#007fd4);outline-offset:-1px}' +
    '#commitBtn{display:block;width:calc(100% - 16px);margin:8px;background:var(--vscode-button-background,#0e639c);color:var(--vscode-button-foreground,#ffffff);border:none;border-radius:2px;padding:5px 0;cursor:pointer;font-size:13px}' +
    '#commitBtn:hover{background:var(--vscode-button-hoverBackground,#1177bb)}' +
    '#commitBtn:disabled{opacity:.55;cursor:default}' +
    '#status{color:#81c784;min-height:15px;margin:0 12px 4px;font-size:12px;white-space:pre-wrap}' +
    '#status.err{color:var(--vscode-errorForeground,#f88)}' +
    '.grphead{display:flex;align-items:center;gap:4px;padding:4px 12px 3px 8px;font-size:13px;color:var(--vscode-foreground,#cccccc);cursor:pointer;user-select:none}' +
    '.grphead:hover{background:var(--vscode-list-hoverBackground,#2a2d2e)}' +
    '.grphead .chev{font-size:10px;flex:0 0 14px;text-align:center}' +
    '.grphead .lt{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.grphead .acts{flex:0 0 auto;display:none;align-items:center;gap:2px;margin-left:auto}' +
    '.grphead:hover .acts{display:flex}' +
    '.grphead .acts .act{opacity:1}' +
    '.grphead .cnt{background:var(--vscode-badge-background,#385d80);color:var(--vscode-badge-foreground,#fff);border-radius:9px;min-width:18px;text-align:center;font-size:11px;line-height:16px;padding:0 5px}' +
    '.grphead .cnt.zero{background:var(--vscode-badge-background,#385d80);opacity:.55}' +
    '.tree{position:relative}' +
    '.folder,.file{display:flex;align-items:center;gap:6px;padding:2px 8px 2px 26px;cursor:pointer;line-height:22px;color:var(--vscode-foreground,#cccccc)}' +
    '.folder:hover,.file:hover{background:var(--vscode-list-hoverBackground,#2a2d2e)}' +
    '.folder .act{display:none;flex:0 0 auto;background:none;border:none;color:var(--vscode-foreground,#cccccc);cursor:pointer;padding:1px 5px;font-size:14px;line-height:1;border-radius:3px}' +
    '.folder:hover .act{display:block}' +
    '' +
    '.folder .act:hover{background:var(--vscode-toolbar-hoverBackground,#3c3c3c)}' +
    '.folder .chev{font-size:10px;flex:0 0 14px;text-align:center}' +
    '.folder .fname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.folder .fcnt{color:var(--vscode-descriptionForeground,#8b8b8b);font-size:11px}' +
    '.file .fic,.folder .fic{flex:0 0 18px;text-align:center;font-size:13px}' +
    '.file .chev{font-size:10px;flex:0 0 14px;text-align:center;visibility:hidden}' +
    '.fic svg{display:block;margin:0 auto}.fic img{width:16px;height:16px;display:block}.fic .seti{font-family:seti;font-size:13px;line-height:16px}' +
    '.file .rel{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.file .meta{flex:0 0 auto;margin-left:auto;font-size:11px;font-weight:400;padding-right:2px}' +
    '.cM{color:var(--vscode-gitDecoration-modifiedResourceForeground,#e2c08d)}.cA{color:var(--vscode-gitDecoration-addedResourceForeground,#73c991)}.cD{color:var(--vscode-gitDecoration-deletedResourceForeground,#f48771)}.cU{color:var(--vscode-gitDecoration-untrackedResourceForeground,#73c991)}' +
    '.file .act{display:none;flex:0 0 auto;background:none;border:none;color:var(--vscode-foreground,#cccccc);cursor:pointer;padding:1px 5px;font-size:14px;line-height:1;border-radius:3px}' +
    '.grphead .act{flex:0 0 auto;background:none;border:none;color:var(--vscode-foreground,#cccccc);cursor:pointer;padding:1px 5px;font-size:14px;line-height:1;border-radius:3px}' +
    '.file:hover .act{display:block}' +
    '.file:hover .act,.grphead:hover .act{opacity:1}' +
    '.file .act:hover,.grphead .act:hover{background:var(--vscode-toolbar-hoverBackground,#3c3c3c)}' +
    '.empty{color:var(--vscode-descriptionForeground,#8b8b8b);padding:4px 26px}' +
    '</style></head><body>' +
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
    'function baseName(p){var a=p.split("/");return a[a.length-1]||p;}' +
    'function genericFileIcon(){return "<svg width=\\"16\\" height=\\"16\\" viewBox=\\"0 0 32 32\\" aria-hidden=\\"true\\"><path d=\\"M20.4 4H6v24h20V10.6Z\\" fill=\\"#c5c5c5\\"/><path d=\\"M20.4 4v6.6H26Z\\" fill=\\"#8a8a8a\\"/></svg>";}' +
    'function genericFolderIcon(open){return open?"<svg width=\\"16\\" height=\\"16\\" viewBox=\\"0 0 32 32\\" aria-hidden=\\"true\\"><path d=\\"M4 8a1 1 0 0 1 1-1h8l3 4h11a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Z\\" fill=\\"#dcb67a\\"/></svg>":"<svg width=\\"16\\" height=\\"16\\" viewBox=\\"0 0 32 32\\" aria-hidden=\\"true\\"><path d=\\"M4 8a1 1 0 0 1 1-1h8l3 4h11a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Z\\" fill=\\"#dcb67a\\"/></svg>";}' +
    'function iconFor(name){var n=name.toLowerCase();' +
    'if(n===".gitignore"||n===".gitattributes"||n===".gitmodules")return{ch:"\\ue034",color:"#e37933"};' +
    'if(n==="makefile"||n.endsWith(".mk"))return{ch:"\\ue05f",color:"#e37933"};' +
    'if(n.endsWith(".md")||n.endsWith(".markdown"))return{ch:"\\ue062",color:"#cc3e44"};' +
    'if(n.endsWith(".tsx"))return{ch:"\\ue07d",color:"#519aba"};' +
    'if(n.endsWith(".jsx"))return{ch:"\\ue07d",color:"#519aba"};' +
    'if(n.endsWith(".ts"))return{ch:"\\ue099",color:"#519aba"};' +
    'if(n.endsWith(".js")||n.endsWith(".mjs")||n.endsWith(".cjs"))return{ch:"\\ue051",color:"#cbcb41"};' +
    'if(n.endsWith(".go"))return{ch:"\\ue039",color:"#519aba"};' +
    'if(n.endsWith(".py"))return{ch:"\\ue07b",color:"#519aba"};' +
    'if(n.endsWith(".json"))return{ch:"\\ue055",color:"#cbcb41"};' +
    'if(n.endsWith(".html")||n.endsWith(".htm"))return{ch:"\\ue048",color:"#519aba"};' +
    'if(n.endsWith(".css"))return{ch:"\\ue01d",color:"#519aba"};' +
    'if(n.endsWith(".png")||n.endsWith(".jpg")||n.endsWith(".jpeg")||n.endsWith(".gif")||n.endsWith(".svg"))return{ch:"\\ue04c",color:"#a074c4"};' +
    'return{ch:"\\ue023",color:"#d4d7d6"};}' +
    'function fileRow(f,depth){var row=document.createElement("div");row.className="file";row.title=f.rel;row.style.paddingLeft=(26+depth*16)+"px";' +
    'var c=(f.code||"?").toUpperCase();var cls="cU";if(c==="D")cls="cD";else if(c==="A")cls="cA";else if(c==="M")cls="cM";' +
    'var m=document.createElement("span");m.className="meta "+cls;m.textContent=c;' +
    'var rel=document.createElement("span");rel.className="rel";var base=f.rel.split("/").pop();rel.textContent=base;' +
    'var fic=document.createElement("span");fic.className="fic";if(f.iconUri){var im=document.createElement("img");im.src=f.iconUri;im.alt="";fic.appendChild(im);}else if(f.iconCh){var sp=document.createElement("span");sp.className="seti"+(f.iconFontId?" tf-"+String(f.iconFontId).replace(/[^A-Za-z0-9_-]/g,""):"");if(f.iconFontId)sp.style.fontFamily="seti";if(f.iconColor)sp.style.color=f.iconColor;sp.textContent=f.iconCh;fic.appendChild(sp);}else if(f.iconCh||f.iconUri){fic.innerHTML=genericFileIcon();}else{fic.innerHTML=genericFileIcon();}var fch=document.createElement("span");fch.className="chev";fch.textContent="\\u25b8";row.appendChild(fch);row.appendChild(fic);row.appendChild(rel);var opn=document.createElement("button");opn.className="act";opn.textContent="\\u2197";opn.title="Open file";opn.addEventListener("click",function(ev){ev.stopPropagation();vscode.postMessage({type:"openFile",fsPath:f.fsPath});});row.appendChild(opn);if(!f.staged){var disc=document.createElement("button");disc.className="act";disc.textContent="\\u21a9";disc.title="Discard changes";disc.addEventListener("click",function(ev){ev.stopPropagation();vscode.postMessage({type:"discard",fsPath:f.fsPath,code:f.code});});row.appendChild(disc);}var act=document.createElement("button");act.className="act";act.textContent=f.staged?"\\u2212":"\\u002b";act.title=f.staged?"Unstage":"Stage";act.addEventListener("click",function(ev){ev.stopPropagation();vscode.postMessage({type:f.staged?"unstage":"stage",fsPath:f.fsPath});});row.appendChild(act);row.appendChild(m);row.addEventListener("click",function(){vscode.postMessage({type:"open",fsPath:f.fsPath});});return row;}' +
    'function folderRow(prefix,name,count,depth,key,staged){var row=document.createElement("div");row.className="folder";row.title=prefix;row.style.paddingLeft=(22+depth*16)+"px";var ch=document.createElement("span");ch.className="chev";var open=!collapsed[key];ch.textContent=open?"\\u25be":"\\u25b8";row.appendChild(ch);var fic2=document.createElement("span");fic2.className="fic";var fsp=folderIcons[prefix]||null;var furi=(typeof fsp==="string")?fsp:((fsp&&fsp.uri)||"");if(furi){var im2=document.createElement("img");im2.src=furi;im2.alt="";fic2.appendChild(im2);}else if(fsp&&fsp.ch){var fs2=document.createElement("span");fs2.className="seti"+(fsp.fontId?" tf-"+String(fsp.fontId).replace(/[^A-Za-z0-9_-]/g,""):"");if(fsp.fontId)fs2.style.fontFamily="seti";if(fsp.color)fs2.style.color=fsp.color;fs2.textContent=fsp.ch;fic2.appendChild(fs2);}else{fic2.innerHTML=genericFolderIcon(open);}row.appendChild(fic2);var fn=document.createElement("span");fn.className="fname";fn.textContent=name;row.appendChild(fn);if(!staged){var fd=document.createElement("button");fd.className="act";fd.textContent="\\u21a9";fd.title="Discard folder changes";fd.addEventListener("click",function(ev){ev.stopPropagation();vscode.postMessage({type:"discardFolder",prefix:prefix});});row.appendChild(fd);}var fa=document.createElement("button");fa.className="act";fa.textContent=staged?"\\u2212":"\\u002b";fa.title=staged?"Unstage folder":"Stage folder";fa.addEventListener("click",function(ev){ev.stopPropagation();vscode.postMessage({type:staged?"unstageFolder":"stageFolder",prefix:prefix});});row.appendChild(fa);var c=document.createElement("span");c.className="fcnt";c.textContent=String(count);row.appendChild(c);var body=document.createElement("div");body.style.display=open?"":"none";row.addEventListener("click",function(){var isOpen=body.style.display!=="none";body.style.display=isOpen?"none":"";ch.textContent=isOpen?"\\u25b8":"\\u25be";collapsed[key]=isOpen;});return{row:row,body:body};}' +
    'function renderTree(list,kind,depth,prefix){var out=[];var topFiles=list.filter(function(f){return f.rel.split("/").length===depth+1;});var folders={};list.forEach(function(f){var parts=f.rel.split("/");if(parts.length>depth+1){var name=parts[depth];var key=kind+":"+(prefix?prefix+"/":"")+name;if(!folders[name])folders[name]={files:[],key:key,prefix:(prefix?prefix+"/":"")+name};folders[name].files.push(f);}});Object.keys(folders).sort().forEach(function(name){var g=folders[name];var label=name,fullPrefix=g.prefix,chainDepth=depth,chainFiles=g.files;while(chainFiles.length&&chainFiles.every(function(f){return f.rel.split("/").length>chainDepth+1;})&&!chainFiles.some(function(f){return f.rel.split("/").length===chainDepth+2;})){var sub={};chainFiles.forEach(function(f){var p=f.rel.split("/");if(p.length>chainDepth+2){(sub[p[chainDepth+1]]=sub[p[chainDepth+1]]||[]).push(f);}});var sk=Object.keys(sub);if(sk.length!==1)break;label=label+"/"+sk[0];chainDepth++;chainFiles=sub[sk[0]];fullPrefix=chainFiles[0].rel.split("/").slice(0,chainDepth+1).join("/");}var built=folderRow(fullPrefix,label,g.files.length,depth,g.key,kind==="staged");renderTree(chainFiles,kind,chainDepth+1,fullPrefix).forEach(function(n){built.body.appendChild(n);});out.push(built.row);out.push(built.body);});topFiles.forEach(function(f){out.push(fileRow(f,depth));});return out;}' +
    'function group(label,list,kind){var wrap=document.createElement("div");' +
    'var h=document.createElement("div");h.className="grphead";var ch=document.createElement("span");ch.className="chev";ch.textContent="\u25be";h.appendChild(ch);' +
    'var lt=document.createElement("span");lt.className="lt";lt.textContent=label;h.appendChild(lt);var acts=document.createElement("span");acts.className="acts";h.appendChild(acts);' +
    'if(kind==="changes"&&list.length){var da=document.createElement("button");da.className="act";da.textContent="\\u21a9";da.title="Discard all changes";da.addEventListener("click",function(ev){ev.stopPropagation();vscode.postMessage({type:"discardAllChanges"});});acts.appendChild(da);var sa=document.createElement("button");sa.className="act";sa.textContent="\\u002b";sa.title="Stage all";sa.addEventListener("click",function(ev){ev.stopPropagation();vscode.postMessage({type:"stageAll"});});acts.appendChild(sa);}' +
    'if(kind==="staged"&&list.length){var ua=document.createElement("button");ua.className="act";ua.textContent="\\u2212";ua.title="Unstage all";ua.addEventListener("click",function(ev){ev.stopPropagation();vscode.postMessage({type:"unstageAll"});});acts.appendChild(ua);}' +
    'var cnt=document.createElement("span");cnt.className="cnt"+(list.length?"":" zero");cnt.textContent=String(list.length);h.appendChild(cnt);wrap.appendChild(h);' +
    'var body=document.createElement("div");if(list.length){var frag=document.createElement("div");renderTree(list,kind,0,"").forEach(function(n){frag.appendChild(n);});body.appendChild(frag);}else{/* empty group: header only */}' +
    'wrap.appendChild(body);h.addEventListener("click",function(){var open=body.style.display!=="none";body.style.display=open?"none":"";ch.textContent=open?"\u25b8":"\u25be";});return wrap;}' +
    'var folderIcons={};var lastSig="";function render(files,fi){folderIcons=fi||{};var sig=JSON.stringify(files.map(function(f){return f.rel+f.staged+f.code;}))+"|"+JSON.stringify(folderIcons);if(sig===lastSig)return;lastSig=sig;groupsEl.innerHTML="";var staged=files.filter(function(f){return f.staged;});var changes=files.filter(function(f){return !f.staged;});' +
    'if(staged.length)groupsEl.appendChild(group("Staged Changes",staged,"staged"));groupsEl.appendChild(group("Changes",changes,"changes"));}' +
    'window.addEventListener("message",function(ev){var m=ev.data;if(!m)return;' +
    ' if(m.type==="files")render(m.files||[],m.folderIcons||{});' +
    ' if(m.type==="committing"){btn.disabled=true;setStatus("Committing\u2026",false);}' +
    ' if(m.type==="committed"){btn.disabled=false;msg.value="";setStatus("Committed \u2713",false);}' +
    ' if(m.type==="error"){btn.disabled=false;setStatus(m.message||"Error",true);} });' +
    'var rb=document.getElementById("refreshBtn");if(rb)rb.addEventListener("click",function(){vscode.postMessage({type:"refresh"});});' +
    'btn.addEventListener("click",function(){commit();});' +
    'function commit(){var text=msg.value.trim();if(!text){setStatus("Enter a commit message first.",true);msg.focus();return;}vscode.postMessage({type:"commit",message:text});}' +
    'vscode.postMessage({type:"ready"});' +
    '</' + 'script></body></html>';
}
class ChangedFilesViewProvider implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private timer?: ReturnType<typeof setTimeout>;
  private iconPkg: IconPkg | null = null;
  constructor(private context: vscode.ExtensionContext) {}
  resolveWebviewView(view: vscode.WebviewView) {
    this.view = view;
    view.onDidChangeVisibility(() => { if (view.visible) void this.pushFiles(); });
    this.iconPkg = loadIconTheme();
    const iconRoot = this.iconPkg ? vscode.Uri.file(this.iconPkg.roots[0]) : null;
    const mediaRoot = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    view.webview.options = { enableScripts: true, localResourceRoots: iconRoot ? [mediaRoot, iconRoot] : [mediaRoot] };
    view.webview.html = panelHtml(view.webview, this.context.extensionUri, this.iconPkg);
    void this.pushFiles();
    this.context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(async e => {
      if (e.affectsConfiguration('workbench.iconTheme')) {
        this.iconPkg = loadIconTheme();
        const iconRoot2 = this.iconPkg ? vscode.Uri.file(this.iconPkg.roots[0]) : null;
        const mediaRoot2 = vscode.Uri.joinPath(this.context.extensionUri, 'media');
        view.webview.options = { enableScripts: true, localResourceRoots: iconRoot2 ? [mediaRoot2, iconRoot2] : [mediaRoot2] };
        view.webview.html = panelHtml(view.webview, this.context.extensionUri, this.iconPkg);
        await this.pushFiles();
      }
    }));
    view.webview.onDidReceiveMessage(async (m: any) => {
      if (!m) return;
      if (m.type === 'ready' || m.type === 'refresh') await this.pushFiles();
      if (m.type === 'open' && m.fsPath) await openDiffForFile(this.context, String(m.fsPath));
      if (m.type === 'commit') await this.commit(String(m.message || ''));
      if (m.type === 'stage' && m.fsPath) await this.stageFile(String(m.fsPath), true);
      if (m.type === 'unstage' && m.fsPath) await this.stageFile(String(m.fsPath), false);
      if (m.type === 'stageFolder' && m.prefix) await this.stageFolder(String(m.prefix), true);
      if (m.type === 'unstageFolder' && m.prefix) await this.stageFolder(String(m.prefix), false);
      if (m.type === 'openFile' && m.fsPath) { try { await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(String(m.fsPath)))); } catch { /* deleted file: ignore */ } }
      if (m.type === 'discard' && m.fsPath) await this.discardChanges(String(m.fsPath), String(m.code || ''));
      if (m.type === 'discardFolder' && m.prefix) await this.discardFolder(String(m.prefix));
      if (m.type === 'discardAllChanges') await this.discardAllChanges();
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
    this.iconPkg = loadIconTheme();
    const pkg = this.iconPkg;
    const root = await this.repoRoot();
    const files = root ? await getChangedFiles(root) : [];
    const enriched = files.map(f => {
      const base = f.rel.split('/').pop() || f.rel;
      const spec = pkg ? iconSpec(this.view!.webview, pkg, 'file', base, false, languageIdFor(f.fsPath, base)) : { uri: '', ch: '', color: '', fontId: '' };
      return { ...f, iconUri: spec.uri, iconCh: spec.ch, iconColor: spec.color, iconFontId: spec.fontId };
    });
    const folderNames = new Set<string>();
    for (const f of enriched) {
      const parts = f.rel.split('/');
      for (let d = 1; d < parts.length; d++) folderNames.add(parts.slice(0, d).join('/'));
    }
    const folderIcons: Record<string, any> = {};
    if (pkg) {
      for (const fn of folderNames) {
        const last = fn.split('/').pop() || fn;
        folderIcons[fn] = iconSpec(this.view.webview, pkg, 'folder', last, true, '');
      }
    }
    this.view.webview.postMessage({ type: 'files', files: enriched, folderIcons });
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
  private async stageFolder(prefix: string, stage: boolean) {
    const root = await this.repoRoot();
    if (!root) return;
    try {
      const cmd = stage
        ? 'git add -- ' + JSON.stringify(prefix)
        : 'git restore --staged -- ' + JSON.stringify(prefix);
      await exec(cmd, { cwd: root, maxBuffer: 10 * 1024 * 1024 });
    } catch { /* refresh shows truth */ }
    await this.pushFiles();
  }
  private async discardChanges(fsPath: string, code: string) {
    const root = await this.repoRoot();
    if (!root) return;
    const rel = path.relative(root, fsPath);
    const pick = await vscode.window.showWarningMessage(
      code === '?' ? `Discard untracked file "${rel}"? This deletes the file.` : `Discard changes to "${rel}"?`,
      { modal: true }, 'Discard');
    if (pick !== 'Discard') return;
    try {
      if (code === '?' || code === 'A') {
        await exec('git clean -f -- ' + JSON.stringify(rel), { cwd: root, maxBuffer: 1024 * 1024 });
      } else {
        await exec('git restore -- ' + JSON.stringify(rel) + ' && git clean -f -- ' + JSON.stringify(rel), { cwd: root, maxBuffer: 1024 * 1024 });
      }
    } catch { /* refresh shows truth */ }
    await this.pushFiles();
  }
  private async discardFolder(prefix: string) {
    const root = await this.repoRoot();
    if (!root) return;
    const pick = await vscode.window.showWarningMessage(
      `Discard all unstaged changes in "${prefix}"?`, { modal: true }, 'Discard');
    if (pick !== 'Discard') return;
    try {
      await exec('git restore -- ' + JSON.stringify(prefix) + ' && git clean -f -- ' + JSON.stringify(prefix), { cwd: root, maxBuffer: 10 * 1024 * 1024 });
    } catch { /* refresh shows truth */ }
    await this.pushFiles();
  }
  private async discardAllChanges() {
    const root = await this.repoRoot();
    if (!root) return;
    const pick = await vscode.window.showWarningMessage(
      'Discard all unstaged changes?', { modal: true }, 'Discard');
    if (pick !== 'Discard') return;
    try {
      await exec('git restore . && git clean -f', { cwd: root, maxBuffer: 10 * 1024 * 1024 });
    } catch { /* refresh shows truth */ }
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
function buildHtml(webview: vscode.Webview, extensionUri: vscode.Uri, original: string, modified: string, fileName: string, fsPath?: string): string {
  const nonce = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'webview.js'));
  const diff = computeDiff(original, modified);
  const payload = JSON.stringify({ original, modified, fileName, fsPath: fsPath || '', diff }).replace(/</g, '\\u003c');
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
  #toolbar .spacer { flex:1 1 auto; }
  #openFileBtn { background:#3c3c3c; color:#ddd; border:1px solid #555; border-radius:3px; padding:2px 10px; font-size:11px; cursor:pointer; white-space:nowrap; }
  #openFileBtn:hover { background:#0e639c; }
  /* Change map (minimap): right-edge bars per changed block, like VS Code SCM diff overview. */
  #mapwrap { flex:0 0 14px; width:14px; min-width:14px; position:relative; background:#252526; border-left:1px solid #333; }
  #changemap { position:absolute; top:0; left:0; width:100%; height:100%; cursor:pointer; }
  #changemap .bar { position:absolute; left:2px; right:2px; min-height:2px; border-radius:1px; }
  #changemap .viewport { position:absolute; left:0; right:0; background:rgba(255,255,255,.08); border-top:1px solid rgba(255,255,255,.25); border-bottom:1px solid rgba(255,255,255,.25); pointer-events:none; }
  #meta { margin-left:auto; color:#888; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  #scroll { position:relative; height:calc(100% - 33px); overflow:hidden; display:flex; flex-direction:column; } #body { position:relative; flex:1 1 auto; min-height:0; overflow:hidden; display:flex; flex-direction:row; align-items:stretch; }
  #body { position:relative; min-height:100%; }
  #connectors { position:absolute; top:0; left:0; z-index:6; pointer-events:none; overflow:hidden; }
  /* independent panes: no filler/gap rows; thin boundary lines drawn in SVG */
  #panes { display:flex; align-items:stretch; flex:1 1 auto; min-width:0; width:100%; height:100%; font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:13px; line-height:19px; }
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
  <span class="spacer"></span>
  <button id="openFileBtn" title="Open file in editor">&#8599; Open File</button>
</div>
<div id="scroll">
  <div class="lbl"><span>Original (HEAD)</span><span style="flex:0 0 28px"></span><span>Modified</span><span style="flex:0 0 14px"></span></div>
  <div id="body"><div id="panes"></div><svg id="connectors" preserveAspectRatio="none"></svg><div id="mapwrap"><div id="changemap" title="Changes map — click a bar to jump"></div></div></div>
  <div id="error"></div>
</div>
<script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

let diffPanel: vscode.WebviewPanel | undefined;
let diffPanelFsPath = '';
async function registerDiffPanel(panel: vscode.WebviewPanel) {
  panel.onDidDispose(() => { if (diffPanel === panel) diffPanel = undefined; });
  panel.webview.onDidReceiveMessage(async (m: any) => {
    if (m && m.type === 'openFile' && diffPanelFsPath) {
      try { await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(diffPanelFsPath)), { viewColumn: vscode.ViewColumn.Active }); }
      catch { /* file deleted: ignore */ }
    }
  });
}
async function openDiffPanel(context: vscode.ExtensionContext, fsPath: string, original: string, modified: string) {
  const fileName = path.basename(fsPath);
  diffPanelFsPath = fsPath;
  if (diffPanel) {
    diffPanel.title = `IntelliJ Diff: ${fileName}`;
    diffPanel.webview.html = buildHtml(diffPanel.webview, context.extensionUri, original, modified, fileName, fsPath);
    // Active (not Beside): replace the file editor in its group — one page, no split.
    diffPanel.reveal(vscode.ViewColumn.Active);
    return;
  }
  const panel = vscode.window.createWebviewPanel('intellijDiff', `IntelliJ Diff: ${fileName}`, vscode.ViewColumn.Active, {
    enableScripts: true,
    retainContextWhenHidden: true,
    localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')],
  });
  diffPanel = panel;
  await registerDiffPanel(panel);
  panel.webview.html = buildHtml(panel.webview, context.extensionUri, original, modified, fileName, fsPath);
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
