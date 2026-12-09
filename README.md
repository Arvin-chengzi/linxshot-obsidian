# Linxshot for Obsidian

Open [Linxshot](https://linxshot.com) captures (`.lxshot` files) in Obsidian, with the links of the original page still clickable and its text still selectable and searchable.

Linxshot is a browser extension for Chrome and Edge that captures web pages together with their links. A `.lxshot` file holds the screenshot, the position of every link and, optionally, the page text and your notes on the capture.

## Features

- **View captures**: open a `.lxshot` file in your vault to see the capture. Links from the original page are clickable: hover to see the address, copy it, or open it in your browser. To open them inside Obsidian instead, turn on the Web viewer core plugin and its option to open external links in it. Colors follow your Obsidian theme.
- **Capture wall**: "Linxshot capture wall" in the menu of the Linxshot button in the left ribbon (or the command "Open the capture wall") shows every capture in the vault as a card with its thumbnail, title, site and date. Filter by words in the title or address, by folder, by the tags of the companion notes, or by whether a capture has a note; sort by date or name, and set the card size. Alt-click (or the check mark on a card) selects several captures and Shift-click a range: create their notes, move them to a folder (their notes follow), insert their embeds into the note you last worked in, or drag them together. Click a card to open the capture (Ctrl/Cmd-click for a new tab); right-click for the file menu; drag a card into a note or onto a canvas like a file.
- **Select text**: if the capture includes page text, select and copy it in reading order.
- **Quote**: select page text and click "Quote" (or run "Quote selected text"). The text goes into the note you last worked in, as a blockquote with a link back to that spot in the capture (opened with the passage highlighted) and to the original page. With no note open, the quote is copied instead.
- **Links between captures**: a link to a page that is also captured in your vault at the same address (found through the `source` of companion notes; a page reached through a redirect has the address it ended at) is marked with a dashed line; clicking it opens that capture, and its popup also offers the browser. New companion notes list the captures their page links to, so backlinks and the graph connect them.
- **Other captures of the same page**: when the vault holds several captures of one page, a clock button in the viewer's header lists them by date; pick one to open it.
- **Find**: a find bar above the capture highlights every match in the page text and notes, with a count. Ctrl+F focuses it, Enter / Shift+Enter move between matches, Esc clears.
- **Search all captures**: "Search all captures" in the menu of the Linxshot button in the left ribbon (or the command) searches the page text and notes of every capture in the vault, matched as the find bar does, and lists the captures with the most matches first, with a few words around each match. Click a result to open the capture with that match highlighted (Ctrl/Cmd-click for a new tab). Captures are read once and remembered until they change, so the first search takes longer.
- **Zoom**: Ctrl + mouse wheel, Ctrl + = / Ctrl + −, Ctrl + 0 for 100%, the toolbar buttons, or two fingers on a touch screen.
- **Embed in notes**: `![[capture.lxshot]]` shows the capture inside a note, with its links clickable, in reading view and Live Preview. Set the width with `![[capture.lxshot|600]]`, or width and height with `|600x400`; long captures scroll inside the embed. The size of embeds that set none (by default, the note's width and 600 pixels high) can be changed in the settings. The "Open" button opens the full viewer. Captures dropped onto a canvas show the same way, with their links outlined; click the card first to use them.
- **Hover preview**: with the Page preview core plugin on, hovering a link to a capture (`[[capture.lxshot]]`, or `[[capture.lxshot#y=1200-2000]]` for a part) shows it in a popover, as for notes; in the editor, hold Ctrl/Cmd. Ctrl/Cmd-hovering a card of the capture wall previews the whole capture.
- **Parts quoted in notes**: in the viewer, the parts of a capture that notes quote, link to or embed are marked, with a button at the corner that opens the note (a list when several notes refer to it). Can be turned off in the settings.
- **Embed one part**: in the viewer, click the scissors button (or run "Draw a box to embed") and drag a box over the part you want: its embed code is copied, such as `![[capture.lxshot#y=1200-2000&x=100-800]]`, which shows only that box (page pixels; `#y=1200-2000` alone is a full-width band). A link such as `[[capture.lxshot#y=1200-2000]]` opens the viewer at that part.
- **A part as a picture**: the crop button in the viewer's header (or "Draw a box and copy it as an image") copies the box you drag as a PNG, at the capture's full resolution; "Draw a box and save it as an image" saves it next to the capture instead.
- **Captures of a day**: run "Insert captures from a day", pick the day (today to start with), and that day's captures go into the note you are editing (or last worked in), as embeds or as a list of links, oldest first; with no note open they are copied.
- **File menu**: right-click a capture in the file explorer to create its note, copy its embed code, copy its links, or save a copy of its image (PNG, JPEG or WebP, as captured) next to it.
- **Link list**: "Copy link list" (file menu or command) copies the capture's links as a Markdown list, `- [text](address)`, each address once, without links to places on the captured page itself. "Draw a box and copy its links" (the viewer's header button, the command, or the Linxshot button's menu) copies only the links in a box you drag in the viewer.
- **Companion notes**: the "Create note" button (or the command "Linxshot: Create note") writes a Markdown note next to the capture, with the source address, title and capture time in its properties, a tag for the site, your notes and the page text, with the capture embedded. Obsidian's search, links and graph then reach what is in the picture. An existing note is never overwritten. Renaming or moving a capture takes its note along, and the other way round (can be turned off in the settings). To add notes to many captures at once, right-click a folder (or select several captures) and choose "Create notes for captures here", or run "Create notes for all captures without one".
- **Note template**: in the settings, pick a note of your vault as the layout of new companion notes ("Create example" writes one with the built-in layout to start from). Placeholders: `{{title}}`, `{{source}}`, `{{site}}`, `{{tag}}`, `{{captured}}`, `{{date}}`, `{{time}}`, `{{name}}`, `{{embed}}`, `{{link}}`, `{{notes}}`, `{{text}}`, `{{linked}}`. In the properties they are written as YAML, and a property left empty is dropped; `source` and `captured` are added if the template has none, since the plugin uses them.
- **Markdown article**: "Convert to Markdown article" (file menu or command) writes the page text as a new note next to the capture: the title, a line with the original page and the capture, headings where the page set larger type, links as `[text](address)`, and your notes at the end. An earlier article is never overwritten.
- **Receive captures from the browser** (desktop): in the Linxshot extension, "Send to Obsidian" saves the capture straight into your vault, in the folder set in the plugin's settings (`Linxshot/` by default), with its companion note. If several vaults are open, the capture goes to the one you used last.

Viewing, finding, embeds, the capture wall and companion notes also work on mobile. There, very long captures are drawn in pieces to fit in memory, so zooming in becomes available a few seconds after one opens.

## Network use

On desktop, the plugin runs a small server that listens only on this computer (`127.0.0.1`, ports 41622–41629). It accepts `.lxshot` files from the Linxshot browser extension, checks them, and saves them into the folder set in the plugin's settings. Requests from web pages are refused, and nothing is sent over the network. The server does not run on mobile. Its status is shown in the plugin's settings.

The plugin needs no account and collects no data. A link opens in your browser only when you click it.

## Install

Until the plugin is in the community plugin directory: download `main.js`, `manifest.json` and `styles.css` from the latest release, put them in `<vault>/.obsidian/plugins/linxshot/`, then enable Linxshot under Settings → Community plugins.

## Build

```
npm install
npm run build
```

`src/shared/` is copied from the Linxshot extension, which reads and writes the same file format. Changes to it are made there and synced here.

## License

[MIT](LICENSE)
