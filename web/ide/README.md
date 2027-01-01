# AEON Studio

Edit multiple UTF-8 AEON documents in separate tabs. Analysis runs in a browser worker.
Document text stays in the browser. Choose the compiler when starting Vite.

## Local header and prose syntax

From the repository root, use Node.js 24 with a built AEON TypeScript checkout
at `../aeon`. Set `AEON_ROOT` to the absolute checkout path for another location.
To prepare that checkout, run `pnpm install` and `pnpm build` in its
`implementations/typescript` directory. Rebuild it after compiler changes and
restart the IDE.

```sh
npm ci --prefix web/ide
npm run dev:local --prefix web/ide
```

The footer reads **Local · header-prose**. This mode loads the compiler,
highlighter and their AEON dependencies from that checkout. The worker
explicitly requests the [header-prose target](../../docs/header-prose.md).
A missing or incompatible compiler stops startup.

Type `:` at the start of a document for header templates. Use `brief:prose = `
to get a prose literal suggestion. For example, this document declares strict
mode and gives the body an explicit datatype.

```aeon
:mode = |strict|

brief:prose = >`
  Map the lunar surface.
  Identify potential landing sites.
`
```

The compiler withholds events on errors, so the outline clears until the
document is valid. For an unfinished reference at the end of a document,
completion can still use bindings from a valid prefix. The full document
always supplies diagnostics.

Run `npm run test:local --prefix web/ide` and `npm run build:local --prefix web/ide`
to verify the local integration and build a standalone site in `web/ide/dist`.

## Published AEON 0.21.0

The default commands use the pinned npm dependencies and historical grammar.
They require no sibling checkout. Both builds write to the same output directory.

Use Node.js 24 and npm from the repository root.

```sh
npm ci --prefix web/ide
npm run dev --prefix web/ide
```

Open the local URL printed by Vite. Run `npm test --prefix web/ide` to check
analysis and hints. Run `npm run build --prefix web/ide` to create a static
site in `web/ide/dist`. Serve that directory at the web root over HTTP.

## Try it

- **New** creates a blank tab. **Open** accepts one or more files. Click a tab
  to return to its document, selection, undo history and folds. Close a tab
  with its × button. Closing the last tab creates a blank document.
- Hover over the active filename to see the pencil. Click the name or pencil, or press F2, to rename it.
  Enter or clicking away confirms the name. Escape cancels. Download uses
  the new name and adds `.aeon` if needed. The original file on disk stays
  unchanged.

- Type `@` immediately after a key or node name to insert `@{}` with the
  cursor inside. For example, type `title@` and then `role="heading"`.
- Click the gutter arrow beside a multiline object, list, node or prose
  literal to fold or unfold it. Nested folds retain their state. Use
  Ctrl+Shift+[ and Ctrl+Shift+] for the current line (Cmd+Option+[ and
  Cmd+Option+] on macOS). Ctrl+Alt+[ and Ctrl+Alt+] fold and unfold all.

- Type an opening brace, bracket, parenthesis, angle bracket, single quote,
  double quote or backtick to insert its partner. Type the closing character
  to move past it, or use Backspace between an empty pair to remove both.
  With text selected, typing the opener wraps the selection.

- Press Enter inside `{}`, `[]` or `()` to open an indented line. Each level
  adds two spaces. Typing a closing delimiter on its own line aligns it with
  its opener.
- Press Enter before the closing angle of `<scene>` or between the backticks
  of an empty prose literal to start a two-space indented line. The closing
  delimiter moves below it. Subsequent prose lines keep the current indent.
- Press Tab to insert two spaces at the cursor or indent selected lines.
  Shift+Tab outdents. Press Escape then Tab to move focus out of the editor.
- Replace the sample crew count with `"four"`. Click the resulting problem to
  jump to the failing binding. Change it back to `4` to clear the diagnostic.
- Type `ready:` to select a datatype or `ready:boolean = ` to see boolean values.
  Use **Suggest** or Ctrl+Space on a blank line for binding templates.
- Type `copy = ~` to complete a simple named path. Suggestions use recovered
  compiler events, so incomplete syntax can limit the outline and completions.
- Select a key in the outline to jump to it and see a writing hint. On narrow
  screens use the panel button at the top right.
- Use **Open** or Ctrl/Cmd+O to read a local file. **Download** or Ctrl/Cmd+S
  creates a copy of the active tab with LF line endings. There is no autosave. Keep the download
  before closing the tab or leaving the page. The dot shows changes since
  opening the document. A download request leaves the discard warning active
  because the browser does not tell the editor whether you kept the file.
