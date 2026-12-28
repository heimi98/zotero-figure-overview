# Zotero Note Toolbox · 笔记工具箱

[![Zotero](https://img.shields.io/badge/Zotero-9.x%20%7C%2010.0.x%20%7C%2011.x-blue)](https://www.zotero.org/)
[![Release](https://img.shields.io/github/v/release/heimi98/zotero-figure-overview?display_name=tag)](https://github.com/heimi98/zotero-figure-overview/releases)
[![License](https://img.shields.io/badge/license-AGPL--3.0--or--later-green)](https://www.gnu.org/licenses/agpl-3.0.en.html)

Zotero Note Toolbox brings area annotations, text annotations and notes into
one window. Browse figures, edit notes, review flashcard blanks and copy
content into a Markdown editor. A second view in the PDF reader renders
Markdown and formulas alongside the source document.

The plugin keeps the original add-on ID and XPI filename for upgrades from
Zotero Figure Overview. The overview and plugin sidebar exclude read-only
annotations embedded in PDFs.

## Features

- Browse area annotations in columns and edit their comments below each image.
- Edit highlights, underlines, sticky notes and text boxes in their cards.
  The live preview supports Markdown, LaTeX and individually revealable blanks.
- Edit child and standalone notes in the overview or open them in Zotero's note editor.
- Filter by library, collection, annotation color and tags.
- Copy each card as Markdown, including the full text of long notes.
- The plugin name and interface follow Zotero's English or Simplified Chinese
  language setting.

## Requirements

- Zotero 9.x, 10.0.x, or 11.x
- Node.js 20 or newer for development builds

## Installation

Download the latest XPI from the
[GitHub Releases](https://github.com/heimi98/zotero-figure-overview/releases)
page and install it in Zotero through:

```text
Tools -> Plugins -> Install Plugin From File...
```

Each versioned release includes a `zotero-figure-overview.xpi` asset.

The plugin update manifest is published as `update.json` under the `release`
tag:

```text
https://github.com/heimi98/zotero-figure-overview/releases/download/release/update.json
```

## Usage

Click the note and pencil icon in Zotero's top tab bar. Select a library or
collection in the sidebar, then switch tabs to see the matching items. Use the
button to the left of the tabs to hide or show the sidebar. The plugin remembers
library and collection checkboxes, expanded branches and sidebar visibility
when you refresh or reopen the overview. New collections start checked.

The light theme uses a warm background. Annotation cards use a subtle tint
based on the annotation color. Notes use a pale yellow tint. Hover over an
icon or a floating toolbar button to see its action.

Each tab remembers its own card width. Adjust it to change the number of
columns. Text annotations show the full excerpt and comment. Note
cards show a preview, with the full content available in the note editor.

Each card shows its own tags. Use **Add tag** to search the current library
by name, pinyin or initials. Click a suggestion or choose it with the arrow
keys and press Enter. Press Enter without selecting a suggestion to save the
typed name as a new tag.
Click **×** to remove a tag from that item. **Delete** moves the annotation or
note to the Zotero trash after confirmation.

Use the toolbar tag icon to search and select tags or show untagged cards.
A card matches any selected tag within the active library, collection and color
filters. Each tab remembers its own tag selection while the overview is open.

Click the sort icon beside the tag filter to order cards by creation or
modification time, newest or oldest first. All three tabs share the setting.
The overview remembers your choice and defaults to most recently edited first.

- **Area annotations** — Adjust thumbnail size. Click the location icon or
  double-click the image to open its source in the reader. Click the comment
  to edit it, then select text to use the formatting toolbar.
- **Text annotations** — Click the preview or Edit to change the excerpt or
  comment. The plugin saves the source to Zotero after a short pause. If the
  same field changes in another window, compare both versions before choosing.
- **Notes** — Double-click a note or select the pencil to edit it in the
  overview. The note icon opens Zotero's editor.
  The location icon selects the parent item in the library, or the note
  itself for a standalone note.

Select text while editing a note or text annotation to show the floating
formatting toolbar. Notes use Zotero's rich text format and annotations use
Markdown. Both save automatically and support clickable blanks.
The toolbar includes bold, italics, underline, strikethrough, subscript,
superscript, clear formatting and cloze. Click **⋯** for text and highlight
colors, paragraphs, headings, lists, quotes, links, code and formulas.
Notes also support alignment and indentation. Select the entire paragraph
to turn it into a display formula.
Click another card to save and finish editing the current one. Use the undo and redo
buttons beside the pencil, or press Ctrl+Z and Ctrl+Shift+Z (Command on macOS).
Each field keeps up to 50 undo steps, including saved edits. Refreshing the
overview or closing the window clears the history.

### Copy to a Markdown editor

Click the copy icon on a card. Text annotations copy the excerpt and comment
with their Markdown and cloze syntax. Notes copy the full body, converting
headings, emphasis, lists, quotes, links, code, tables and formulas to Markdown.
The copy includes current edits even while autosave is pending.

Area annotations copy the cached PNG and Markdown with the comment. If the
image cache is unavailable, the Markdown includes a link to the annotation.
Embedded images use data URLs, so the destination editor needs data URL support
to display them from Markdown. Apps that accept a direct image paste can use
the PNG from the clipboard.

In text annotations, use `$x^2$` for inline math and `$$x^2$$` for display
math. For self-testing, write `The wavelength is {{speed}} divided by {{frequency}}`.
Click each blank to reveal its answer, then click again to hide it. The original
Markdown and braces remain in the annotation.

In the PDF reader, click the plugin icon in the left sidebar. Click **Add comment**
or double-click an excerpt or existing comment. Select text to use the same toolbar
as in the overview. Click another annotation or the checkmark to finish.
The formatting toolbar also appears when you select text in a PDF comment popup.
Backspace and Delete edit the text while the field is open.
The reader handles navigation, search and filters. Click the icon again or
choose Zotero's annotations tab to return to the standard view.

## Development

```bash
npm install
npm run test:unit
npx tsc --noEmit
npm run build
```

The built XPI is written to `.scaffold/build/zotero-figure-overview.xpi`.

## Release Checklist

1. Confirm `package.json` and `package-lock.json` use the intended version.
2. Run `npm run build`.
3. Inspect the packaged manifest:

   ```bash
   unzip -p .scaffold/build/zotero-figure-overview.xpi manifest.json
   ```

4. Commit the changes and publish a GitHub release with the matching version
   tag, for example `v0.3.2`.
5. Wait for the `Publish release` workflow to pass. It builds and verifies the
   XPI, uploads `zotero-figure-overview.xpi` to the versioned release, and
   refreshes `update.json` under the long-lived `release` tag for stable versions.
   To retry a release, run the workflow manually with its existing version tag.

## Repository Metadata

- Add-on ID: `zotero-figure-overview@xuan.dev`
- Namespace: `zotero-figure-overview`
- Supported Zotero versions: `9.0` through `11.*`
- License: AGPL-3.0-or-later
