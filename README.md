# Linxshot for Obsidian

Read in your language: [English](https://linxshot.com/obsidian) • [Deutsch](https://linxshot.com/de/obsidian) • [Français](https://linxshot.com/fr/obsidian) • [Nederlands](https://linxshot.com/nl/obsidian) • [Dansk](https://linxshot.com/da/obsidian) • [Svenska](https://linxshot.com/sv/obsidian) • [Norsk](https://linxshot.com/nb/obsidian) • [Suomi](https://linxshot.com/fi/obsidian) • [日本語](https://linxshot.com/ja/obsidian) • [한국어](https://linxshot.com/ko/obsidian) • [简体中文](https://linxshot.com/zh/obsidian) • [繁體中文](https://linxshot.com/zh-hant/obsidian)

**Web page screenshots in your vault, with their links still clickable and their text still searchable.**

![Opening a capture in Obsidian: hovering and clicking its links, then quoting a passage into a note](https://raw.githubusercontent.com/Arvin-chengzi/linxshot-obsidian/main/docs/view.gif)

[Linxshot](https://linxshot.com) is a browser extension for Chrome and Edge that captures web pages together with their links. A `.lxshot` file holds the screenshot, the position of every link and, optionally, the page text and your notes on the capture. This plugin opens those files in Obsidian and turns them into notes you can search, quote and embed.

To make captures, add Linxshot to [Chrome](https://chromewebstore.google.com/detail/linxshot/afihpieonkenceldbakdblkmfebdcnjh) or [Edge](https://microsoftedge.microsoft.com/addons/detail/kacmohfolhlmbbbnbangmajojohchaog).

Free and open source · desktop and mobile · no account, nothing leaves your vault

Every capture keeps its picture, its links and the notes you wrote on it. The page text, which lets you select, quote, find and search it, comes in captures from [Linxshot Pro](https://linxshot.com/pricing).

## Highlights

### Send from your browser

In the Linxshot extension, choose "Send to" → "Obsidian", and the capture lands in your vault's `Linxshot/` folder with a companion note that holds the source address, title, tags and page text. Needs Linxshot 1.3.3 or later.

![Sending a capture from the browser: it appears in the Linxshot folder with its note](https://raw.githubusercontent.com/Arvin-chengzi/linxshot-obsidian/main/docs/send.gif)

### Embed a whole page, or just one part

`![[capture.lxshot]]` shows the capture inside a note, with its links clickable. Draw a box over any part to embed only that part, or to copy it as an image.

![Drawing a box over part of a capture and embedding it in a note](https://raw.githubusercontent.com/Arvin-chengzi/linxshot-obsidian/main/docs/embed.gif)

### Capture wall and search

See every capture in the vault as a card, filter by site, folder or tag, and search the text of all captures at once.

![The capture wall, then a search across all captures](https://raw.githubusercontent.com/Arvin-chengzi/linxshot-obsidian/main/docs/wall.gif)

## All features

### Viewing

- **View captures**: open a `.lxshot` file in your vault to see the capture. Links from the original page are clickable: hover to see the address, copy it, or open it in your browser. To open them inside Obsidian instead, turn on the Web viewer core plugin and its option to open external links in it. Colors follow your Obsidian theme.
- **Select text**: if the capture includes page text, select and copy it in reading order.
- **Find**: a find bar above the capture highlights every match in the page text and notes, with a count. Ctrl+F focuses it, Enter / Shift+Enter move between matches, Esc clears.
- **Zoom**: Ctrl + mouse wheel, Ctrl + = / Ctrl + −, Ctrl + 0 for 100%, the toolbar buttons, or two fingers on a touch screen.
- **Links between captures**: a link to a page you have also captured (matched by the `source` address of its companion note) gets an orange dot at its top right corner, and clicking it opens that capture. New companion notes list the captures their page links to, so backlinks and the graph connect them.
- **Other captures of the same page**: when the vault holds several captures of one page, a clock button in the viewer's header lists them by date; pick one to open it.
- **Hover preview**: with the Page preview core plugin on, hovering a link to a capture (`[[capture.lxshot]]`, or `[[capture.lxshot#y=1200-2000]]` for a part) shows it in a popover, as for notes; in the editor, hold Ctrl/Cmd. Ctrl/Cmd-hovering a card of the capture wall previews the whole capture.

### Notes and quotes

- **Quote**: select page text and click "Quote" (or run "Quote selected text"). The text goes into the note you last worked in, as a blockquote with a link back to that spot in the capture (opened with the passage highlighted) and to the original page. With no note open, the quote is copied instead.
- **Companion notes**: the "Create note" button (or the command "Linxshot: Create note") writes a Markdown note next to the capture, with the source address, title and capture time in its properties, a tag for the site, your notes and the page text, with the capture embedded. Obsidian's search, links and graph then reach what is in the picture. An existing note is never overwritten.
- **Notes for many captures**: right-click a folder (or select several captures) and choose "Create notes for captures here", or run "Create notes for all captures without one".
- **Renames stay in step**: renaming or moving a capture takes its note along, and the other way round (can be turned off in the settings).
- **Note template**: in the settings, pick a note of your vault as the layout of new companion notes ("Create example" writes one with the built-in layout to start from). Placeholders: `{{title}}`, `{{source}}`, `{{site}}`, `{{tag}}`, `{{captured}}`, `{{date}}`, `{{time}}`, `{{name}}`, `{{embed}}`, `{{link}}`, `{{notes}}`, `{{text}}`, `{{linked}}`. In the properties they are written as YAML, and a property left empty is dropped; `source` and `captured` are added if the template has none, since the plugin uses them.
- **Parts quoted in notes**: in the viewer, the parts of a capture that notes quote, link to or embed are marked, with a button at the corner that opens the note (a list when several notes refer to it). Can be turned off in the settings.
- **Markdown article**: "Convert to Markdown article" (file menu or command) writes the page text as a new note next to the capture: the title, a line with the original page and the capture, headings where the page set larger type, links as `[text](address)`, and your notes at the end. An earlier article is never overwritten.
- **Captures of a day**: run "Insert captures from a day", pick the day (today to start with), and that day's captures go into the note you are editing (or last worked in), as embeds or as a list of links, oldest first; with no note open they are copied.

### Embeds and images

- **Embed in notes**: `![[capture.lxshot]]` shows the capture inside a note, with its links clickable, in reading view and Live Preview. Set the width with `![[capture.lxshot|600]]`, or width and height with `|600x400`; long captures scroll inside the embed. The size of embeds that set none (by default, the note's width and 600 pixels high) can be changed in the settings. The "Open" button opens the full viewer. Captures dropped onto a canvas show the same way, with their links outlined; click the card first to use them.
- **Embed one part**: in the viewer, click the scissors button (or run "Draw a box to embed") and drag a box over the part you want: its embed code is copied, such as `![[capture.lxshot#y=1200-2000&x=100-800]]`, which shows only that box (page pixels; `#y=1200-2000` alone is a full-width band). A link such as `[[capture.lxshot#y=1200-2000]]` opens the viewer at that part.
- **A part as a picture**: the crop button in the viewer's header (or "Draw a box and copy it as an image") copies the box you drag as a PNG, at the capture's full resolution; "Draw a box and save it as an image" saves it next to the capture instead.

### Organizing

- **Capture wall**: "Linxshot capture wall" in the menu of the Linxshot button in the left ribbon (or the command "Open the capture wall") shows every capture in the vault as a card with its thumbnail, title, site and date. Filter by title or address, folder, tag, or whether a capture has a note; sort by date or name; set the card size. Click a card to open the capture, or drag it into a note or onto a canvas like a file.
- **Work on several captures**: on the wall, Alt-click cards (or their check marks) to select them, Shift-click for a range. Then create their notes, move them to a folder (their notes follow), insert their embeds into a note, drag them together, or delete them. Deleting asks first and can take the companion notes along; the files go wherever Obsidian's "Deleted files" setting sends them.
- **Search all captures**: "Search all captures" in the Linxshot button's menu (or the command) searches the page text and notes of every capture, lists the captures with the most matches first with a few words around each, and opens a result with its match highlighted. The first search reads every capture, so it takes longer.
- **File menu**: right-click a capture in the file explorer to create its note, copy its embed code, copy its links, or save a copy of its image (PNG, JPEG or WebP, as captured) next to it.
- **Link list**: "Copy link list" (file menu or command) copies the capture's links as a Markdown list, `- [text](address)`, each address once, without links to places on the captured page itself. "Draw a box and copy its links" (the viewer's header button, the command, or the Linxshot button's menu) copies only the links in a box you drag in the viewer.

### Receiving captures

- **From the browser** (desktop, Linxshot 1.3.3 or later): with Obsidian open on the same computer, choose "Send to" → "Obsidian" in the Linxshot viewer, or with captures selected in its library. The capture is saved straight into your vault, in the folder set in the plugin's settings (`Linxshot/` by default, created if missing; leave it empty for the vault's root), with its companion note unless you turn that off in the settings. If several vaults are open, the capture goes to the one you used last.

Viewing, finding, embeds, the capture wall and companion notes also work on mobile. There, very long captures are drawn in pieces so they stay smooth, and zooming in becomes available a few seconds after one opens.

All commands can be given a hotkey under Settings → Hotkeys (search for "Linxshot").

## Network use

On desktop, the plugin runs a small server that listens only on this computer (`127.0.0.1`, ports 41622–41629). It accepts `.lxshot` files from the Linxshot browser extension, checks them, and saves them into the folder set in the plugin's settings. Requests from web pages are refused, and nothing is sent over the network. The server does not run on mobile. Its status is shown in the plugin's settings.

The plugin needs no account and collects no data. A link opens in your browser only when you click it.

## Install

In Obsidian (1.8.7 or later), open Settings → Community plugins → Browse, search for "Linxshot", then install and enable it.

To install by hand instead: download `main.js`, `manifest.json` and `styles.css` from the latest release, put them in `<vault>/.obsidian/plugins/linxshot/`, then enable Linxshot under Settings → Community plugins.

## Build

```
npm install
npm run build
```

`src/shared/` is copied from the Linxshot extension, which reads and writes the same file format. Changes to it are made there and synced here.

## License

[MIT](LICENSE)
