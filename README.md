# IntelliJ-Like Diff for VS Code

Side-by-side diff with synchronized scroll and connector lines between
counterpart blocks — like IntelliJ IDEA, inside VS Code.

Review changes against Git HEAD, or against a file or your clipboard,
without losing track of which block changed to which.

## Why this extension?

Native VS Code diff shows two panes with hatched filler rows. Inserted or
deleted blocks push line numbers apart, and there is no visual link between
a block on the left and its counterpart on the right. You match them by eye.

IntelliJ-Like Diff draws a connector polygon between each changed block in
**Original (HEAD)** and its counterpart in **Modified**, and keeps the panes
aligned to those counterpart lines as you scroll.

### IntelliJ-Like Diff

![IntelliJ-Like Diff: Original (HEAD) on the left, Modified on the right, with connector polygons linking changed blocks](./media/intellij-diff.png)

- **Connectors per block** — each changed block is linked to its counterpart,
  so you never guess which lines correspond.
- **Color by change type** — red = deleted, green = inserted,
  blue = replaced (edited).
- **Counterpart-aligned scrolling** — panes scroll together to matching
  lines by default. Tick **Independent scroll** to scroll each pane on its own.
- **No filler rows** — each pane shows its own real line numbers.
  Original lines `10–13` stay `10–13`; Modified lines `16–17` stay `16–17`.

### Native VS Code diff

![Native VS Code diff: hatched filler rows, no connectors between panes](./media/native-vscode-diff.png)

- Hatched filler rows fill the gaps, so line numbers drift between panes.
- No connector — counterpart blocks must be matched by eye.
- Red/green highlights only — deleted vs. modified is harder to tell apart.
- GitLens blame overlays and other editor chrome add visual noise when you
  only want to review the change itself.

### Comparison

| Capability | IntelliJ-Like Diff | Native VS Code diff |
| --- | --- | --- |
| Counterpart link | Connector polygon per changed block | None |
| Scroll behavior | Aligned to counterpart lines (optional independent scroll) | Independent panes, kept apart by filler rows |
| Change types | Deleted / inserted / replaced, each with its own color | Red/green row highlights |
| Filler rows | None; real line numbers in both panes | Hatched blank filler rows |
| Open from | Editor title icon, context menus, Command Palette | Git: Open Changes and similar flows |

## Usage

Open a diff in any of these ways:

- **Editor title bar** — click the diff icon while a file is open.
- **Editor or Explorer context menu** — right-click a file →
  `IntelliJ Diff: Compare Active File With Git HEAD`.
- **Command Palette** — run `IntelliJ Diff: Compare Active File With Git HEAD`
  to compare the active file with Git HEAD, or
  `IntelliJ Diff: Compare With Clipboard/File…` to compare against a file
  you pick or the current clipboard contents.

The left pane is always **Original (HEAD)**; the right pane is **Modified**
(your working copy).

## Changed Files panel

The **IntelliJ Diff: Changed Files** view in the Activity Bar lists files
changed in the current repository, grouped as **Staged Changes**, **Changes**,
and **Untracked**. From the panel you can:

- open any file's diff against Git HEAD;
- stage or unstage a file, a folder, or all files;
- discard changes for a file, a folder, or the whole working tree;
- write a commit message and commit, without leaving VS Code.

Use the refresh action in the panel header to rescan the repository.

## Requirements

- Visual Studio Code `^1.85.0` or later.
- A Git repository. HEAD comparison uses `git show HEAD:<file>`; if the
  file has no HEAD version, it is compared against an empty original.

## Limitations

- The diff opens on demand from the commands and menus above. It does not
  replace VS Code's built-in diff globally.
- Connector polygons follow the current scroll position and are redrawn as
  you scroll. With **Independent scroll** enabled, connectors still link the
  blocks that are currently visible in both panes.

## Development

```bash
git clone https://github.com/Hidayathamir/intellij-diff.git
cd intellij-diff
npm install
npm run compile
# Open the folder in VS Code and press F5 to launch the Extension Development Host
```

Package a `.vsix` for manual installation or Marketplace upload:

```bash
npm run compile
npx @vscode/vsce package
code --install-extension vscode-intellij-diff-0.11.14.vsix
```

Publishing: update `publisher` in `package.json` to your Marketplace
publisher ID, then upload the packaged `.vsix` from
<https://marketplace.visualstudio.com/manage>, or run `vsce publish` with a
Personal Access Token (PAT). See
<https://code.visualstudio.com/api/working-with-extensions/publishing-extension>.

## License

[MIT](./LICENSE)
