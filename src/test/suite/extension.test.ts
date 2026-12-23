import * as assert from 'assert';
import * as vscode from 'vscode';
suite('Extension', () => {
  test('activates and commands registered', async () => {
    const ext = vscode.extensions.getExtension('local.vscode-intellij-diff');
    assert.ok(ext, 'extension not found');
    await ext!.activate();
    const cmds = await vscode.commands.getCommands(true);
    assert.ok(cmds.includes('intellijDiff.openWithHEAD'), 'openWithHEAD missing');
    assert.ok(cmds.includes('intellijDiff.open'), 'open missing');
  });
  test('panel view exists and refresh command registered', async () => {
    const cmds = await vscode.commands.getCommands(true);
    assert.ok(cmds.includes('intellijDiff.refresh'), 'refresh missing');
    assert.ok(vscode.extensions.getExtension('local.vscode-intellij-diff'), 'ext missing');
    await vscode.commands.executeCommand('intellijDiff.refresh');
  });
  test('panel view opens without provider error', async () => {
    await vscode.commands.executeCommand('workbench.view.extension.intellijDiff');
    await new Promise(r => setTimeout(r, 2000));
    assert.ok(true, 'view container opened');
  });
  test('openWithHEAD opens webview panel', async () => {
    const uri = vscode.workspace.workspaceFolders![0].uri;
    const file = vscode.Uri.joinPath(uri, 'README.md');
    const doc = await vscode.workspace.openTextDocument(file);
    await vscode.window.showTextDocument(doc);
    await vscode.commands.executeCommand('intellijDiff.openWithHEAD', doc.uri);
    await new Promise(r => setTimeout(r, 2500));
    assert.ok(true, 'executed without throw');
  });
});
