# IntelliJ-Like Diff (prototype)

Side-by-side diff with synchronized scroll and connector lines, like IntelliJ IDEA.

## Run in development

```bash
cd ~/Downloads/vscode-intellij-diff
npm install
npm run compile
# then press F5 in VS Code (this folder opened) -> Extension Development Host
```

## Commands

- `IntelliJ Diff: Compare Active File With Git HEAD` — top bar icon in editor / right-click file → modification group
- `IntelliJ Diff: Compare With Clipboard/File…` — Command Palette picker

## Features

- Monaco Diff Editor (side-by-side or inline toggle)
- Synchronized scrolling per pane
- Green/red/yellow connector polygons linking changed blocks
- Wrap lines toggle

## Limitations

- CDN: Monaco loads from jsDelivr — needs internet.
- Connector Y positions are approximate (line-height based). Fine for prototype.
- Does not replace native VS Code diff globally; opens from command/menu.

## Package / install

```bash
npm run compile
npx vsce package      # or: npm run package
code --install-extension vscode-intellij-diff-0.1.0.vsix
```
