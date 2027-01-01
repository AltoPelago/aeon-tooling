# AEON Studio

Edit multiple UTF-8 AEON documents in separate tabs. Analysis runs in a browser worker.
Document text stays in the browser. Choose the compiler when starting Vite.

## Local workspace storage

Studio uses the experimental Cassette TypeScript build when available. From
the tooling repository root, prepare a sibling checkout before starting Vite.

```sh
npm ci --ignore-scripts --prefix ../cassette/implementations/typescript
npm run build --prefix ../cassette/implementations/typescript
npm run test:cassette --prefix web/ide
```

Set `CASSETTE_ROOT` to the path of another Cassette checkout if needed.
Restart Vite after rebuilding Cassette. Both compiler modes use the same
storage adapter. Without the sibling build, a standalone build still runs
in **Session only** mode. An explicit invalid path fails the build.

**Saved locally** means the open documents are committed to
`aeon-studio/workspace.cassette` in the browser's origin-private file system.
Hover over the status for the revision. Names, text (including invalid drafts),
original text, tab order, active document, selections, folds and scroll offsets
survive reloads. Undo history stays in memory. Studio saves after a short pause
and periodically during continuous editing. Wait for the save before leaving.

Use localhost or HTTPS. Storage belongs to this profile and origin, including
the port. Clearing site data or browser eviction can remove it. **Session only**
means local recovery is unavailable. Download important work separately.

Open another browser tab at the same URL to share this workspace. Each tab
keeps its own active editor while open. Workers acquire a Web Lock for each
database operation and release the OPFS handle before notifying other tabs.
A stale write reads the latest revision and combines independent changes.
Conflicting versions of a document remain open separately under the original
and a recovered name. Closing a document removes its draft across browser
tabs. Concurrent edits survive a close.

The versioned manifest tracks stable document IDs. Each ID addresses a Cassette
record with a type, name, source, original text and editor-specific state.
Only the AEON editor is enabled. An unsupported workspace opens in session-only
mode without replacing stored data.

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

Type `:` at the start of a document for header templates. Choose `version`
to insert `:version = ^1.0` or `mode` to
insert `:mode = ` and pick `|transport|`, `|custom|` or `|strict|`. Use `brief:prose = `
to get a prose literal suggestion. For example, this document declares strict
mode and gives the body an explicit datatype.

```aeon
:version = ^1.0
:mode = |strict|

brief:prose = >`
  Map the lunar surface.
  Identify potential landing sites.
`
```

The compiler withholds events on errors, so the outline clears until the
document is valid. Reference suggestions can still use earlier bindings while
you type. The full document always supplies diagnostics.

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

- After `<tag`, select `@{}` for attributes, `()` for children, or `>` to
  finish the node. Studio places the cursor inside the chosen pair and
  reuses the closing angle bracket. Press Escape before Enter to expand
  the node without choosing a suggestion.
- In the header/prose grammar, a leading `:` offers header fields before
  the payload. In lists, tuples and node children, it offers datatypes for
  anonymous values, including on an indented line. Use `<page:node(:string = "Hi")>`
  to give a node an anonymous string child.
- Type `@` after a key, node tag or structural identity, or at the start
  of an anonymous value, to insert `@{}` with the cursor inside. Type
  `\` to start a paired structural identity before attributes or a datatype.
  For example, `items = [\A1\@{unit = "cm"}:int = 3]` combines all three.
- Click the gutter arrow beside a multiline object, list, node or prose
  literal to fold or unfold it. Nested folds retain their state. Use
  Ctrl+Shift+[ and Ctrl+Shift+] for the current line (Cmd+Option+[ and
  Cmd+Option+] on macOS). Ctrl+Alt+[ and Ctrl+Alt+] fold and unfold all.

- Type an opening brace, bracket, parenthesis, angle bracket, single quote,
  double quote, backtick or symbol pipe (`|`) to insert its partner.
  Pipes stay literal inside strings, prose and comments. Type the closing character
  to move past it, or use Backspace between an empty pair to remove both.
  With text selected, typing the opener wraps the selection.
  Place the cursor on either side of a delimiter to highlight its partner,
  including angle brackets, quotes, backticks and symbol pipes.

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
- Type a complete datatype or choose one from the menu to get an assignment
  suggestion. For example, type `name:string` and accept `= ""` to write
  between the quotes. For `status:symbol`, accept `= ||` and type a name
  between the pipes. Scalar examples are selected so you can replace them.
  For a prefixed literal, accept the sigil and continue typing or choose
  a matching example. For instance, `a:null` offers `= !`, then `!none`,
  `!notSet` and other null values. SANSA offers both `= $` and `= ?`.
  Press Escape to dismiss the menu and keep typing.
- Custom types from earlier bindings appear after the built-in types. With
  `a:name = "Bob"`, select `name` after `b:` to get the string template `= ""`.
  When earlier uses disagree, the name stays available without a template.
  Names like `yes` and compound types like `Name<T>` or `Name[1]` work too.
  Studio skips replacement if a type contains spaces or comments between
  its tokens. These suggestions do not change compiler validation.
- Add `:` after a key that already has a value to narrow the datatype menu.
  For example, with `title:Label = "Welcome"` in the document, typing the colon
  in `hello: = "hello"` offers `string` and `Label`. Studio uses literal kinds
  from this document. Unknown values keep the full menu.
- Type `ready:` to select a datatype or `ready:boolean = ` to see boolean values.
  Type `path:sansa = ` for root or contextual addresses, or `start:wtc = `
  for a named zone or local time. The menu includes the reserved datatypes
  and aliases for the active compiler. Use `<scene:` for the node annotation.
  Use **Suggest** or Ctrl+Space on a blank line for binding templates.
- Type `path:sansa` and accept `= $` for the document root, or `= ?` for
  a contextual address. A dot offers selectors such as `<"">` for a local
  namespace and `[""]` for a quoted member. Rooted paths also offer matching
  document members. Given `a = { list = [1, 2, 3] }`, completing `$.a.list`
  offers `[]` with the cursor inside and indices 0, 1 and 2. The menu shows
  up to 50 indices. You can type any index directly.
- Type `copy = ~` or `link = ~>` to see paths from earlier bindings, including
  nested fields. Type `mission.` to narrow the list, then press Enter to
  accept a path.
- Select a key in the outline to jump to it and see a writing hint. On narrow
  screens use the panel button at the top right.
- Use **Open** or Ctrl/Cmd+O to read a local file. **Download** or Ctrl/Cmd+S
  creates a copy of the active tab with LF line endings. Keep the download
  before closing the document. The dot shows changes since
  opening the document. A download request leaves the discard warning active
  because the browser does not tell the editor whether you kept the file.
