# IntelliJ-Like Diff for VS Code

Side-by-side diff like IntelliJ IDEA — connector lines link each changed
block in **Original (HEAD)** to its counterpart in **Modified**.

![IntelliJ-Like Diff](./media/intellij-diff.png)

- 🔗 Connector per changed block — no guessing which lines match
- 🎨 Red = deleted · Green = inserted · Blue = replaced
- ↕️ Panes scroll aligned to counterpart lines (tick *Independent scroll* to scroll freely)
- No hatched filler rows — real line numbers in both panes

## How to open

- Editor title-bar diff icon
- Right-click file/editor → **IntelliJ Diff: Compare Active File With Git HEAD**
- Command Palette → **IntelliJ Diff: Compare With Clipboard/File…**

## Changed Files panel

Activity Bar → **IntelliJ Diff: Changed Files**: staged / changed /
untracked files. Open diffs, stage, discard, and commit from the panel.

## Requirements & limits

- VS Code `^1.85.0`, Git repository
- Opens on demand — does not replace the built-in diff globally

## Development

```bash
npm install && npm run compile   # F5 in VS Code for Extension Development Host
npx @vscode/vsce package         # build .vsix
```

## License

MIT
