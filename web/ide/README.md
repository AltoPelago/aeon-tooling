# AEON Studio

Edit multiple UTF-8 AEON documents in separate tabs. Analysis runs in a browser worker.
Document text stays in the browser. Choose the compiler when starting Vite.

## Embedding the editor

Studio uses the same `createEditor` factory as other browser hosts. Build the
standalone ES module with `npm run build:editor` or use
`npm run build:editor -- --mode header-prose` for the local grammar.
Serve the entire `dist/editor/` folder from the host's origin. Keep the
`assets/` worker alongside the module and CSS. No Studio HTML, Cassette,
application toolbar or global keyboard handlers are required.

```html
<link rel="stylesheet" href="/editor/aeon-editor.css">
<div id="source" style="height: 24rem"></div>
<script type="module">
  import { createEditor } from '/editor/aeon-editor.js'

  const editor = createEditor({
    parent: document.querySelector('#source'),
    label: 'Playground source',
    value: 'answer = 42',
    onChange(text) { console.log(text) },
    onAnalysis({ diagnostics, symbols }) { console.log(diagnostics, symbols) }
  })
</script>
```

Create one instance per mount point. Each has its own worker, analysis,
selection and undo history. Call `editor.destroy()` when unmounting.
`getValue()` returns LF-normalized text. `setValue(text)` opens a fresh
document with a new history without echoing an edit through `onChange`.
`getSelection()`, `focus()`, `suggest()`, `undo()` and `redo()` act on that
instance. `getDiagnostics()` and `getOutline()` return the last analysis.
Use `onChecking()` to flag pending results and
`onCursor({ line, column, active, hint })` for position and writing hints.
Line and column start at one. The active outline index starts at zero
and is -1 outside a binding. Initial cursor and checking callbacks run
during creation.

Source integrations can pass CodeMirror `extensions`. Studio uses this
for file shortcuts and persistence. It keeps background tabs as states
created with `editor.extensions`, reads `editor.view.state` and switches
documents through `editor.setState(state)` so analysis restarts. Only reuse
states from the same instance.

For the browser integration checks, build Studio first (`npm run build`),
then the editor (`npm run build:editor`) since Studio rebuilds `dist/`.
Run `npm run test:browser` with Chrome, the sibling &ND checkout and the
Cassette build available. The checks use an isolated browser profile.

### Wrapped lines and host diagnostics

Pass `lineWrapping: true` to soft-wrap long lines without changing the source.
Hosts with their own runtime can use `createDiagnosticMarker()` from the
same module. Include `marker.extension` in the editor extensions and pass
`capabilities: { inlineDiagnostics: false }` to hide built-in diagnostics.
Call `marker.show(editor.view, line, column)` with one-based source coordinates
after accounting for any generated headers. The marker covers the rest of the
line and the gutter. It clears on edits or `marker.show(editor.view, null)`.

## Themes and capabilities

Open **Editor settings** in Studio's header to choose System, Light or Dark
and switch individual features on or off. Changes apply immediately across
tabs. Studio saves preferences in local storage, separately from documents.
Restore defaults returns to System with all features enabled.

Embedded editors default to light and keep preferences in memory per
instance. Hosts choose whether to persist these settings.

```js
import { createEditor, capabilityDefaults } from '/editor/aeon-editor.js'

const editor = createEditor({
  parent: document.querySelector('#source'),
  theme: 'system',
  capabilities: { hover: false, lineNumbers: false },
  onThemeChange(resolved, preference) {
    console.log(resolved, preference)
  }
})

editor.setTheme('dark')
editor.setCapabilities({ lineNumbers: true })
editor.setCapabilities({ editable: false }) // Read-only viewer
editor.setCapabilities(capabilityDefaults)  // Restore all capabilities
```

- `getTheme()` returns the preference. `getResolvedTheme()` returns
  `light` or `dark`. System follows changes to the OS color scheme.
  `onThemeChange` runs on creation and when applying a theme.
- `getCapabilities()` returns an immutable snapshot. `setCapabilities(patch)`
  updates only the named options. Unknown names and non-boolean values
  throw. Settings survive `setValue` and `setState` without becoming part
  of a document's undo history.
- All capabilities default to true. The older top-level `hover` option
  remains supported. An explicit `capabilities.hover` takes precedence.

| Options | Effect |
| --- | --- |
| `editable` | Host control for read-only mode. Disables user edits, suggestions and editing commands while retaining navigation and selection. Hosts can still load documents. |
| `lineNumbers`, `activeLine` | Number gutter and current line highlighting |
| `hover`, `inlineDiagnostics` | Built-in hover cards, diagnostic marks and gutter. Data queries remain available. |
| `navigation`, `referenceHighlighting`, `breadcrumbs` | Definition and reference commands, highlighting and breadcrumb trails. Definition and reference queries remain available. |
| `autoPairs`, `completions` | Automatic delimiter pairing and suggestion menus |
| `quickFixes`, `rename`, `formatting` | Diagnostic fixes, semantic rename and formatting |
| `structuralSelection`, `moveStructures` | Expand/shrink selection and move siblings |
| `docCommentEditing`, `docCommentPreview` | &ND editing shortcuts and suggestions, and rendered documentation comments |

The editor root exposes the resolved theme in `data-aeon-theme`. Its
stylesheet uses CSS `light-dark()` with a scoped color scheme, so embeds
on one page can use different themes.

## Definition and reference navigation

Place the cursor on a key or on a resolved clone (`~`) or pointer (`~>`)
to highlight its declaration and direct uses in the current document.
Use F12 or Cmd+click (Ctrl+click on Windows and Linux) on a reference to
jump to its definition, expanding enclosing folds. Shift+F12 opens the
reference list. Choose a row to jump, or press Escape to close the list.

For example, either use below leads to the same nested key.

```aeon
mission = { name = "Aurora" }
callsign = ~mission.name
label = ~>mission.name
```

The engine uses the compiler's structural paths, including quoted keys,
list indices and attributes. A reference to a binding that itself holds
a reference goes to that binding. SANSA literals, strings and comment text
do not count as clone or pointer uses. Navigation needs compiler events,
which can be unavailable for invalid drafts in the local grammar.

Hosts can call these methods with an optional UTF-16 source offset.
Omitting the offset uses the primary caret.

- `getDefinition(pos)` returns a location or `null`. `findReferences(pos)`
  returns direct uses in source order, excluding the declaration.
- `goToDefinition(pos)` and `showReferences(pos)` return whether a target
  was found. Pass `onReferences({ path, definition, references })` to
  `createEditor` to replace the built-in list with a host results view.
- Locations carry `from` (inclusive), `to` (exclusive), one-based `line` and
  `column`, and `kind` (`definition`, `clone` or `pointer`). Offsets refer
  to the current LF-normalized editor text. Discard host results on
  `onChecking`. Query after `onAnalysis` as edits clear the index immediately.
  Keyboard commands wait for pending analysis of the same revision.

## Diagnostic quick fixes

Use Cmd+. on macOS or Ctrl+. on Windows and Linux to check the nearest
supported diagnostic on the current line. You can also choose **Quick Fix…**
in a diagnostic tooltip or Studio’s Problems panel. Use the arrow keys and
Enter to apply a choice, or Escape to cancel. One Undo restores the source.

Fixes cover common missing separators, assignment signs, closing delimiters,
quotes and block comments, literal casing, datatype mismatches and simple
misspellings in clone and pointer paths. The local grammar also supports
missing strict-mode types and mode header symbols. For `count:int32 = "42"`
you can either keep the number type and remove the quotes, or keep the text
and change the type to `:string`.

The worker checks proposed edits on demand. It recompiles each candidate
and only offers edits that clear the selected problem without introducing
new diagnostics. A diagnostic with `hasQuickFix` is eligible for this check.
There may be no verified edits. Duplicate keys, forward references and
self references require an author decision.

- `await editor.getQuickFixes(pos)` returns verified choices. Omit the UTF-16
  offset for the primary caret, or pass a current diagnostic object instead.
- `await editor.showQuickFixes(pos)` opens the keyboard-accessible menu.
  A host can provide `onQuickFixes(fixes)` to replace the menu.
- Each choice has a `title` and a replacement described by `from`, `to` and
  `insert`. Pass the original choice to `editor.applyQuickFix(fix)`. It returns
  false for stale, copied or foreign choices, and for a read-only editor.
  Discard old choices on edits, document switches and teardown.

## Moving structures

Use the up and down buttons beside Studio's breadcrumbs or the editor
shortcuts. Press Cmd+K on macOS or Ctrl+K elsewhere, release, then press
↑ or ↓. Alt+↑ and Alt+↓ still move individual lines.

The innermost binding, attribute, list or tuple element, or node under the
caret trades places with its previous or next sibling. Put the caret on
the key, opening delimiter or node tag to move the entire container.
A single selection within one item also works. The caret or selection
travels with the item, and one undo reverses the move.

The worker keeps adjacent leading comment lines and trailing comments with
their items. It preserves the intervening spacing and commas. Headers stay
fixed. Moves require a document without compiler errors. Moves that cross
a parent boundary, introduce errors, change a clone or pointer target, or
cannot safely retain comments leave the document unchanged.

Hosts can call `await editor.moveStructureUp()` or
`await editor.moveStructureDown()`. Both return `{ ok: true }` or
`{ ok: false, message }`. A stale request returns `cancelled: true`.
The optional `onMoveError(message)` callback reports shortcut failures.

## Breadcrumbs

Studio shows the cursor's structural path below the document tabs. Choose a
breadcrumb to jump to its declaration. For example, inside `"Ada"` in
`items = [{ "full name" = "Ada" }]`, the trail reads
`items › [0] › "full name"`. A reference shows the binding containing the
reference. F12 jumps to the target.

Embedded hosts can supply `onBreadcrumbs(trail)` to `createEditor` or query
`editor.getBreadcrumbs(pos)` synchronously. The optional offset defaults to
the head of the main selection. The callback runs initially and when the
active trail changes. It can run during editor creation.

Items run from outermost to innermost. Each contains the following fields.

- `label` preserves quoted names and distinguishes nodes and attributes.
- `path` is the compiler path with concrete indices, or a header name such
  as `:profile`.
- `kind` is `binding`, `node`, `attribute`, `index` or `header`.
- `type` gives the declared or inferred value type.
- `from` and `to` are zero-based UTF-16 offsets covering the declaration or
  item, with an exclusive end. `line` and `column` are one-based.

The trail is empty outside a declaration and while analysis is pending
after an edit or tab switch. In incomplete or invalid documents only
recoverable structures appear. Render labels as text, since they come
from the document.

## Structural selection

| Command | macOS | Windows / Linux | Engine API |
| --- | --- | --- | --- |
| Expand selection | Ctrl+Shift+Cmd+→ | Shift+Alt+→ | `await editor.expandSelection()` |
| Shrink selection | Ctrl+Shift+Cmd+← | Shift+Alt+← | `await editor.shrinkSelection()` |

Cmd+I on macOS or Ctrl+I elsewhere also expands. For example, start inside
`hello` in `tags = ["hello world", "next"]`. Expand selects the word, the
string contents, the quoted string, the list contents, the list and the
binding. Further expansions include enclosing structures and the document.

Shrink retraces those steps, including the original selection direction and
multiple cursors. Moving the selection manually or editing resets the trail.
Each tab keeps its own trail while open. The first expansion after editing
requests syntax ranges from the worker. Incomplete documents can still use
words, tokens and matched delimiters. Both methods resolve to a boolean
indicating whether the selection changed.

## Formatting

Studio's **Format** button formats selected text or the entire document when
there is no selection. Embedded editors include both commands and shortcuts.

| Command | macOS | Windows / Linux | Engine API |
| --- | --- | --- | --- |
| Format document | Shift+Option+F | Shift+Alt+F | `await editor.formatDocument()` |
| Format selection | Cmd+K then Cmd+F | Ctrl+K then Ctrl+F | `await editor.formatSelection()` |

The formatter uses two spaces per nesting level and keeps existing line
breaks. For example, `items=[1,2]` becomes `items = [1, 2]`. Strings,
prose and comment contents stay intact. Selection formatting uses surrounding
nesting and changes only whitespace within nonempty selections. With no
selection the selection command leaves the document unchanged.

Both methods return `{ ok: true, editCount }` (zero for already formatted
text) or `{ ok: false, message }`. The worker declines formatting on lexer
errors or changes to tokens or compiler diagnostics. Edits and document
switches cancel pending formatting. Undo reverses one format in a single step.

## Semantic rename

Press F2 on a binding key, named node tag, attribute or named segment of
a clone or pointer path. Enter the new name as text, without adding quotes.
The panel shows the target path and number of affected references. Enter
applies the rename in one undo step. Escape cancels.

In `~mission.name`, renaming `mission` updates the object and all paths
through it. Renaming `name` changes just that field and references to it.
On the operator, F2 chooses the final target. The engine preserves existing
quoting and quotes new names when needed. It leaves strings, comments,
prose, headers and SANSA literals alone. Numeric indices have no editable
name. The operation is local to the active document.

The worker requires a document that compiles without errors. It compiles
the proposed text and checks that each reference still reaches the same
binding before committing any edits. Name conflicts, blank names and control
characters are rejected. Editing or switching documents cancels pending work.

All three engine methods are asynchronous. The optional position defaults
to the primary caret and uses the same UTF-16 offsets as navigation.

- `await editor.startRename(pos)` opens the built-in prompt and reports
  whether a binding was found.
- `await editor.prepareRename(pos)` returns `{ ok: true, name, path, referenceCount }`
  for a custom prompt.
- `await editor.rename(newName, pos)` applies the change and also reports
  `newName` and `editCount`. The count includes the declaration and is zero
  for an unchanged name. Both data methods return `{ ok: false, message }`
  on failure. Keep a custom prompt tied to its document and dismiss it on edits.

## Hover information

Hover over a key, literal value or container delimiter to see its path,
declared or inferred type, a short preview and its direct reference count.
Collections show their size. Hovering over a resolved `~` or `~>` expression
shows the target's information and where it was defined. Use Shift+F1 at
the caret for the same information and Escape to dismiss the card.

Call `editor.getHover(pos)` for an optional UTF-16 offset or omit it to
use the primary caret. The result contains `from`, `to`, `kind` (key, value,
clone or pointer), `path`, `type`, `declared`, `literalType`, `preview`, an
optional `description`, the `definition` location and `referenceCount`.
The method returns `null` while analysis is pending or when there is no
matching compiler information. Pass `hover: false` to `createEditor` to
supply a custom presentation while keeping this API available.

## &ND v1 documentation comments

Studio bundles the reference parser from a sibling `and-core` checkout for
immediate formatting inside `//#` and `/# … #/` comments. Set `AND_ROOT` to
use a different checkout and restart Vite.
Without the checkout, AEON editing still works and &ND suggestions and previews are disabled.

Move the cursor outside a closed `/# … #/` block to preview its &ND formatting.
Consecutive `//#` comments render together, so tables and fenced code can span
several lines. A bare `//#` keeps a blank line inside the group. A blank line
without a marker or intervening AEON code starts a new group.
Moving anywhere onto a group’s lines or selecting across them reveals the
whole group’s source.

Click inside a block to edit it. Headings, lists, quotes, tables, rules and
code keep their original lines and line heights. Inline links show their labels
and remain editable. Preview never changes the document or its undo history.
Incomplete blocks and comments that fail &ND v1 parsing
or exceed the 64 KiB parser limit stay in source form.

Type `[` in documentation text to see the four inline forms, or use Ctrl+Space.
Type `[*`, `[/` or `[$` to open an empty span with the cursor after the space.
Type `[@` to start a link, enter its URL and press Tab to enter the label.
Picking any inline format from the menu opens the same empty fields.

To format existing text, select a word or phrase on one line and type `[`.
Choose an inline format or finish typing `[*`, `[/`, `[$` or `[@` to apply
bold, emphasis, inline code or a link immediately. Escape cancels the menu.
For links, the selected text becomes the label and the URL starts selected.

```aeon
//# Use [* bold], [/ emphasis], [$ code] or [@ https://example.com | a link].
/#
  # Field notes

  - Read the [$ status] field.
  - Check the [* required] values.
#/
```

Press Enter to continue a list or quote. Studio repeats `- ` or `> `, increments
numbered items and preserves the `//#` prefix in line comments. Press Enter on
an empty item or quote to remove its marker and keep writing in the comment.
Shift+Enter inserts an empty item above the current list item. Both Enter
and Shift+Enter renumber the following items in the same numbered list.

Tab, Shift+Tab and Enter resize table columns to fit their contents and align the pipes.
Type `|` on either side of a column divider to insert a column there across
the table. At the opening pipe it adds a first column, and at the closing
pipe it adds a last column.
The cursor moves into the new cell, or its header if you started on the separator.
On an empty data row, Delete removes the row and moves to the same column
of the next row. At the end of the table it moves up instead. Backspace
moves up after removing an empty row, skipping the separator.
Row removal takes priority over deleting a column.

Delete and Backspace remove a column only when its header and all data cells
are blank. Studio realigns the table and keeps the cursor on the same row.
Delete moves to the next cell and Backspace moves to the previous one.
At either edge the cursor stays in the nearest remaining cell. The table
keeps at least one column.

Escaped pipes stay inside their cells. Shift+Enter inserts a matching row above
the current data row and moves to its first cell. From the header or separator,
it inserts the first data row below the separator. Enter adds a matching row and puts the
cursor in the first cell. From the header or separator, Enter reuses the
first blank row when available. Tab moves between cells and skips the
separator. Shift+Tab moves back one cell, wrapping to the previous row’s
last cell and stopping at the first header cell. In the last cell of the
table, Tab adds a matching row and moves to its first cell. Press Enter on an empty data row to end the table and
continue writing in the comment.

Paragraph starts also offer headings, lists, quotes and a horizontal rule.
Multiline comments add tables, code fences and extension blocks. Block suggestions
insert the markup with empty fields. Tab moves through table cells or from an
extension name to its body. The parser
checks the current comment through the cursor line, with a 65,536-character
budget. Invalid or incomplete markup can suppress suggestions. This check
does not add &ND diagnostics to the AEON Problems panel.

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
insert `:mode = ` and pick `|transport|`, `|custom|` or `|strict|`. Select the assignment
after `brief:prose` to start an indented prose block. For example, this document declares strict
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
- Hover over the active filename to see the pencil. Click the name or pencil, or focus the file tab and press F2 to rename the file.
  Enter or clicking away confirms the name. Escape cancels. Download uses
  the new name and adds `.aeon` if needed. The original file on disk stays
  unchanged.

- Type `<` to reuse a tag from this document. Tags appear most used first,
  with alphabetical ties. Typing `<ca` narrows the list to names starting
  with `ca`. Matching is case-sensitive. Choose `()` for children or `@{}` for
  attributes above the matching tags. Choose `>` to finish the node.
  Type `(` or choose `()` to open an indented line for children with `)>`
  below it. Ordinary tuples stay inline.
- Type `<card@{` or choose `@{}` after `<card` to see attribute names used
  on other `card` nodes. Names appear most used first and narrow as you type.
  Studio omits names already assigned on this node. Choosing a name leaves
  room for an optional datatype before `=`.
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

- Type `/` for a menu of line and block comments with descriptions.
  Type `//` to show only line comments. Selecting one adds a space after
  the marker. The host directive `//!`
  appears only at the start of the file or immediately after a shebang.
- Type `/*`, `/#`, `/@`, `/?`, `/[`, `/{` or `/(` to start an indented comment.
  Studio inserts the matching closer on the line below the cursor.
  Select text and type `/` to wrap it in
  `/* ... */` and keep the text selected.
- Shift+Enter opens an indented line below the current AEON line. Closing
  quotes, delimiters and trailing comments stay on the original line.
- Press Enter inside `{}`, `[]` or `()` to open an indented line. Each level
  adds two spaces. Typing a closing delimiter on its own line aligns it with
  its opener.
- After `=`, type `{` or choose `{}` to place the cursor on an indented line
  between the braces. The same shortcut works before and after `=` for
  `object`, `obj`, `o` and `envelope`.
- After `a =`, choose `()` for a tuple or `||` for a symbol. Both keep the
  cursor inside the pair on the same line.
- After `a:string =`, choose empty double quotes, single quotes or backticks.
  Tuple and triple suggestions insert `()`. Symbol and quoted null reason
  suggestions insert `||` and `!""` and require a value inside. Each pair leaves
  the cursor inside. Type the closing character to move past it.
- For `list`, `list<string>`, `list<number>` and other list types, choose `= []`
  after the type or `[]` after `=`. The cursor starts between the brackets
  on the same line. Type `]` to move past the closing bracket.
- After `=`, type `>` or select **prose** from the suggestions to open a multiline
  prose block. The cursor starts on the indented line between the backticks.
- Press Enter before the closing angle of `<scene>` or between the backticks
  of an empty prose literal to start a two-space indented line. The closing
  delimiter moves below it. Subsequent prose lines keep the current indent.
- Press Tab to insert two spaces at the cursor or indent selected lines.
  Shift+Tab outdents. Press Escape, then Tab or Shift+Tab to move focus
  forward or backward out of the editor. There is no timeout. Returning
  to the editor, clicking inside it or typing restores the editing keys.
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

### Large edit limits

Formatting declines nesting beyond 256 levels. Rename accepts names of up to
1,024 Unicode code points and limits the combined replacement text to
8,388,608 UTF-16 code units. Table alignment and list renumbering skip
automatic edits when the comment group or generated replacement text exceeds
65,536 UTF-16 code units. These checks run before applying edits.
