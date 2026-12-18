# Markdown in messages

Code: `markdown.js` (`parseMarkdown`, `plainOf`; pure, no DOM), `syntax.js`
(`highlight`; pure), `markdown-view.js` (`renderMarkdown`), `markdown.css`.

- Rendered: messages, posts, the article view.
- Plain text through `plainOf`: cards of posts, labels of replies, the list of pins,
  a comment on the screen of the studio.
- Raw source: the composer, the editor, `Copy text`, forwarding, search and the
  stored record.

## Syntax

Blocks:

- Paragraphs split by blank lines; a single newline is a line break, as in
  GitHub comments (kept as `\n` and shown with `white-space: pre-wrap`)
- ATX headings `#` to `######` followed by a space; a closing run of `#` is
  dropped. No setext headings: `text` over `---` is a paragraph and a rule,
  since chat users type `---` as a separator
- Fenced code with three or more backticks or tildes, an info string whose
  first word is the language, closed by a fence of the same character at
  least as long, or by the end of the message. Indented code: four spaces
  or a tab, not interrupting a paragraph
- Block quotes `>`, nested, with lazy continuation of a paragraph
- Lists: `-`, `*`, `+` and `1.` or `1)` with the start number; content
  indent is the marker width plus 1-4 spaces; lines indented to the
  content belong to the item; nested lists by indent; lazy paragraph
  continuation; a blank line between items makes the list loose
  (paragraphs with spacing), otherwise tight. An ordered list interrupts
  a paragraph only when it starts at 1; a list item may be empty
- Task items: `- [ ]` is a [vote choice](messages.md#votes), `- [x]` a checked box
- Thematic breaks: three or more `-`, `*`, or `_`, optionally spaced
- GFM tables: a header row, a delimiter row (`---`, `:--`, `:-:`, `--:`)
  with the same number of cells, then body rows until a blank line or
  another block; leading and trailing pipes optional; `\|` is a pipe in a
  cell; missing cells at the end of a row become one empty cell and extra
  cells are dropped
- Link reference definitions `[label]: url "title"` are removed from the
  output and used by `[text][label]`, `[label][]`, and `[label]`; labels
  match case-insensitively with collapsed whitespace

Inlines:

- Backslash escapes before ASCII punctuation
- Code spans with any backtick run length; one leading and trailing space
  is stripped when both exist; no parsing inside
- Emphasis with `*` and `_`, strong with `**` and `__`, using the
  CommonMark delimiter run rules (left- and right-flanking, no intraword
  `_`, the rule of 3) with the `openers_bottom` optimization so input stays
  linear; `***both***` nests strong and em
- Strikethrough `~~text~~` (two tildes only; one `~` stays text)
- Links `[text](url "title")` with `<url>` destinations and balanced
  parentheses; images `![alt](src "title")`
- Autolinks `<https://...>` and `<name@host>`; bare `http://`, `https://`,
  and `www.` URLs (GFM), trailing punctuation trimmed, a closing
  `)` kept only when balanced
- Entities `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#39;`, `&nbsp;`, `&#N;`,
  `&#xH;`; other `&` text stays as typed
- Raw HTML is never interpreted: it shows as typed

Not supported: setext headings, raw HTML, footnotes, math, definition
lists, emoji shortcodes, and loading images.

## Safety

- Nodes are built with `createElement` and `textContent`, never from a string of
  HTML.
- Links have `http:`, `https:` or `mailto:`. A label with any other address, such as
  `javascript:`, `data:` or a relative path, is shown as plain text. Links open with
  `noopener noreferrer`.
- An image is shown as a link, `🖼 alt`. It never loads, so a message cannot find out
  who reads it.

| Limit                       | Value                   |
| --------------------------- | ----------------------- |
| Nesting of quotes and lists | 10                      |
| Nesting of inlines          | 24                      |
| Address, title, label       | 2 048, 1 024, 999       |
| Highlighted code            | up to 20 000 characters |

Parsing time is linear in the length of the message.

## Rendering

- A message of one paragraph renders its inlines directly. Anything else renders
  blocks inside an element with the class `md`.
- Headings stay modest in a message. In an article, levels 1 to 3 form the outline.
- A code block has the name of its language and a `copy` button. Code and tables
  scroll inside the row and never widen the page.
- Code blocks, tables and rules are told apart by background, without border lines.
- Clicks on links, buttons and checkboxes do not select the message.

## Highlighting

`highlight(code, lang)` is a small tokenizer per language. Token types and their classes: `keyword`, `string`, `number`,
`comment`, `function`, `type`, `literal` (`true`, `false`, `null`, ...),
`operator`, `punctuation`, `property`, `tag`, `attr`, `meta` (decorators,
preprocessor lines, shebangs), `regexp`, `inserted`, `deleted`. Each
renders as `span.tok-<type>`; plain text stays a text node. Colors are
CSS tokens in both palettes.

| Language   | Aliases                                 |
| ---------- | --------------------------------------- |
| JavaScript | `js`, `javascript`, `mjs`, `cjs`, `jsx` |
| TypeScript | `ts`, `typescript`, `tsx`               |
| JSON       | `json`, `jsonc`                         |
| HTML, XML  | `html`, `xml`, `svg`                    |
| CSS        | `css`                                   |
| Shell      | `sh`, `bash`, `shell`, `zsh`, `console` |
| Python     | `py`, `python`                          |
| SQL        | `sql`                                   |
| Go         | `go`                                    |
| Rust       | `rs`, `rust`                            |
| C, C++     | `c`, `h`, `cpp`, `c++`, `hpp`           |
| Java       | `java`                                  |
| C#         | `cs`, `csharp`                          |
| PHP        | `php`                                   |
| Ruby       | `rb`, `ruby`                            |
| YAML       | `yaml`, `yml`                           |
| TOML, INI  | `toml`, `ini`                           |
| Diff       | `diff`, `patch`                         |

Aliases match case-insensitively. An unknown language or no info string
renders the code unhighlighted.

## Composer

- `Enter` inside an open code fence makes a new line instead of sending.
- `Ctrl+B` and `Ctrl+I` wrap the selection in `**` and `_`.
