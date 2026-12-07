# Linxshot for Obsidian

Open [Linxshot](https://linxshot.com) captures (`.lxshot` files) in Obsidian, with the links of the original page still clickable and its text still selectable and searchable.

Linxshot is a browser extension for Chrome and Edge that captures web pages together with their links. A `.lxshot` file holds the screenshot, the position of every link and, optionally, the page text and your notes on the capture.

## Features

- **View captures**: open a `.lxshot` file in your vault to see the capture. Links from the original page are clickable: hover to see the address, copy it, or open it in your browser. Colors follow your Obsidian theme.
- **Select text**: if the capture includes page text, select and copy it in reading order.
- **Find**: a find bar above the capture highlights every match in the page text and notes, with a count. Ctrl+F focuses it, Enter / Shift+Enter move between matches, Esc clears.
- **Zoom**: Ctrl + mouse wheel, Ctrl + = / Ctrl + −, Ctrl + 0 for 100%, or the toolbar buttons.
- **Companion notes**: the "Create note" button (or the command "Linxshot: Create note") writes a Markdown note next to the capture, with the source address, title and capture time in its properties, a tag for the site, your notes and the page text. Obsidian's search, links and graph then reach what is in the picture. An existing note is never overwritten.
- **Receive captures from the browser** (desktop): in the Linxshot extension, "Send to Obsidian" saves the capture straight into your vault, in the folder set in the plugin's settings (`Linxshot/` by default), with its companion note. If several vaults are open, the capture goes to the one you used last.

Viewing, finding and companion notes also work on mobile.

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
