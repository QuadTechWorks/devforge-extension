<div align="center">

<img src="icons/icon128.png" alt="DevForge logo" width="96" height="96" />

# DevForge

**A Chrome side-panel developer toolkit — 19 tools, zero dependencies, no build step.**

_Encode/decode utilities · text diff · API tester · color picker & converter · snippet & token vaults · localhost port switcher · a games break room._

![Manifest V3](https://img.shields.io/badge/Manifest-V3-4285F4?logo=googlechrome&logoColor=white)
![Vanilla JS](https://img.shields.io/badge/Vanilla-JS-f7df1e?logo=javascript&logoColor=black)
![No build step](https://img.shields.io/badge/build-none-success)
![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![Version](https://img.shields.io/badge/version-1.8.0-7c3aed)
![License](https://img.shields.io/badge/license-Apache--2.0-blue)

<sub>Built by <strong><a href="https://quadtechworks.in">QuadTechWorks</a></strong></sub>

<br/>

<img src="docs/screenshot.png" alt="DevForge side panel — Base64 tool with auto-detect, find-in-output, and the QuadTechWorks theme" width="420" />

</div>

---

DevForge lives in Chrome's **side panel**, so it stays open next to whatever you're working on. It's pure Manifest V3 + vanilla JavaScript — no bundler, no npm install, no frameworks. Clone it and load it.

## Contents

- [Install](#install)
- [Opening the panel](#opening-the-panel)
- [Tools](#tools)
- [Features](#features)
- [Workflow tools](#workflow-tools)
- [API Tester](#api-tester)
- [Color Picker & Converter](#color-picker--converter)
- [Games](#games)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Project structure](#project-structure)
- [Architecture](#architecture)
- [Contributing](#contributing)
- [License](#license)

## Install

```bash
git clone https://github.com/QuadTechWorks/devforge-extension.git
```

Then load it into Chrome:

1. Go to `chrome://extensions`
2. Enable **Developer mode** (top-right toggle)
3. Click **Load unpacked**
4. Select the cloned `devforge-extension` folder

The DevForge icon appears in your toolbar. To update later, `git pull` and click the refresh icon on the extension card.

> Works in any Chromium browser with side-panel + Manifest V3 support (Chrome 114+, Edge, Brave, Arc).

## Opening the panel

| Method | Action |
|--------|--------|
| Toolbar icon | Click the DevForge icon |
| Keyboard shortcut | `Ctrl+Shift+D` (Windows/Linux) · `Cmd+Shift+D` (Mac) |
| Omnibox | Type `dt <text>` in the address bar and press Enter |

The omnibox keyword `dt` runs Auto-Detect on the text and opens the panel with the result.

## Tools

| Tool | Description |
|------|-------------|
| **Auto-Detect** | Paste anything — identifies the format (JWT, base64, hex, JSON, URL, timestamp, Unicode) and decodes it |
| **Base64** | Encode/decode Base64 with UTF-8 support and URL-safe variant; **auto-detects** plain text vs Base64 and picks the Encode/Decode tab for you (`✨ Auto` toggle; any manual tab click turns it off) |
| **URL Encode** | Percent-encode or decode URL components (`encodeURIComponent`) |
| **HTML Entities** | Encode/decode `&amp;`, `&lt;`, `&#x27;`, etc. |
| **JWT Decode** | Split, base64url-decode, and pretty-print JWT header/payload; flags `exp` and `nbf` |
| **Hex ↔ ASCII** | Convert text to hex bytes or decode hex back to UTF-8; accepts spaces and `0x` prefixes |
| **Unicode Escape** | Convert between `\uNNNN` / `\xNN` escape sequences and plain text |
| **JSON Tools** | Prettify, minify, or escape JSON for embedding inside another JSON value |
| **Diff Checker** | Compare two texts line by line with inline word highlights; unified or split view, ignore whitespace/case, copy a unified diff |
| **Hash** | Compute MD5, SHA-1, SHA-256, SHA-512 hashes (live, on every keystroke) |
| **UUID v4** | Generate 1–100 cryptographically random UUIDs |
| **Timestamp** | Convert Unix timestamps (seconds or ms) to ISO dates and back; shows local + UTC |
| **Cron** | Parse 5- or 6-field cron expressions, describe them in plain English, list next 5 fire times |
| **Color** | Pick a color and convert it between HEX, RGB, HSL, HSV, HWB, CMYK, LAB, LCH, OKLAB, OKLCH, CSS names, and more; WCAG contrast and color harmonies included |
| **Snippet Vault** | Saved text snippets with `{{placeholder}}` substitution, tags, search, and JSON import/export |
| **Token Vault** | Store JWTs grouped by environment; decode, track live expiry, copy as raw / Bearer / curl |
| **Port Switcher** | Jump between localhost dev ports; swap the current tab to another port on the same path |
| **API Tester** | A small Postman: send HTTP requests with params, headers, auth, JSON/text/form bodies and `{{variables}}`; inspect the response; save requests; import/export cURL |
| **Games** | Take a break — Snake, 2048, Memory, Simon, Slide, Lights Out, Tic-Tac-Toe, Chess |

## Features

- **Live updates** — output recalculates as you type (debounced).
- **Theme + palettes** — System / Light / Dark, plus a colour-palette picker in Settings: **QuadTechWorks** (default — sampled from quadtechworks.in: navy `#0b0f19` with a cyan→blue→violet brand gradient), Classic, Dracula, Sunset, Synthwave, Emerald, Ocean. Each is a gradient swatch that re-themes the whole app instantly.
- **Font size** — Small / Medium / Large for monospace areas.
- **Per-tool history** — last 10 inputs per tool via the 🕒 button (saved after 2 s idle); restore or delete entries.
- **File drop** — drag a file onto any input. Text loads as UTF-8, binary as base64 (5 MB cap).
- **Shareable links** — copy a self-contained `…/sidepanel.html#tool=base64&input=<base64url>` link that re-opens the tool with the same input.
- **Find in output** — a 🔍 find bar on Base64, JWT Decode, and Token Vault highlights matches (cyan; active match in violet) with an `n/m` count; `Enter` / `Shift+Enter` cycle and scroll to the match.
- **Expandable output** — the Base64 decoded box has an `⤢` expand toggle (plus native drag-resize).
- **State persistence** — last-used tool and per-tool input saved in `chrome.storage.local`.
- **Command palette** — `Cmd/Ctrl + K` to jump to any tool.
- **Data safety** — snippets/tokens/ports live under their own keys. "Clear all history" removes only saved tool inputs, recent API requests, and recent colors (`history:*`). **Clear all stored data** (type-`DELETE` confirm) wipes the snippet, token, and port vaults, saved API requests and variables, and saved game scores. Settings, tool drafts, and the chess engine choice stay.
- **Resilient** — invalid input shows a friendly inline message; tools never throw or blank the UI.

## Workflow tools

### Snippet Vault

A keyed store of reusable text snippets — title, comma-separated tags, body. Two-pane layout: searchable list + editor that auto-saves on blur and after 1.5 s idle.

- **Placeholders** — write `{{name}}` in a body. The Render panel lists every placeholder with an input and shows live substituted output to copy. Names allow letters, digits, `_`, `.`, `-` (e.g. `{{db.host}}`). Empty values keep the literal `{{token}}`.
- **Tags** — free-form, comma-separated. Click a chip (or type `tag:kube`) to filter.
- **Import / export** — Export copies the whole vault as a JSON array of `{ id, title, tags, body, createdAt, updatedAt }`; Import replaces it from a matching `.json` (after confirmation).
- **File drop** — drop a text file onto the body to load it.

### Token Vault

A managed list of JWTs grouped by a free-form `env` (rendered as a colour chip whose hue is a stable hash of the env). Each row shows the label, env chip, and a live expiry indicator (✓ valid · ⚠ expiring within the hour · ✗ expired · — no `exp`), refreshed every 30 s.

- **Add** — paste a raw JWT (or drop a file containing one), optionally set an env. Label auto-fills from the payload's `sub` / `email` / `name`.
- **Detail** — decoded header + payload, editable label/env, notes, and three copy buttons: raw, `Authorization: Bearer <token>`, and `curl -H 'Authorization: Bearer <token>'`.
- Stored as `{ id, label, env, token, createdAt, notes }`. **Decoding is local only — tokens are never verified or sent anywhere.**

### Port Switcher

A grid of your common localhost dev ports, sorted ascending. Click a card (or **Open**) to launch `http://localhost:<port><path>` in a new tab.

- If the active tab is on `localhost`, a banner shows the current port, the matching card is highlighted, and **Swap to** redirects the current tab to the same path on another port.
- Add ports inline (port, label, optional path). Stored as `{ id, port, label, path }` (path defaults to `/`).
- Requires the **`tabs`** permission — used only to read the active tab's URL and open/redirect tabs. No page content is read or injected (justification is documented inline in `manifest.json`).

## API Tester

Build a request, press **Send** (or `Enter` in the URL field), read the response.

- **Request** — method (GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS), URL, and tabs for **Params**, **Headers**, **Auth** (Bearer, Basic, API key in a header or the query), **Body** (JSON with Beautify, text, or form-encoded) and **Vars**. A missing scheme is added for you (`http` for localhost and private addresses, `https` otherwise). Paste a `curl …` command into the URL field to import it; **Copy cURL** exports the current request.
- **Variables** — write `{{name}}` in the URL, params, headers, auth or body and define the values on the Vars tab. Unresolved names are flagged before sending.
- **Response** — status, time and size; Body (Pretty with JSON highlighting, or Raw) and Headers. Images are previewed, other binary bodies get a download link, and very large bodies show the first 1,000,000 characters while Copy still copies everything. Redirects are followed and marked.
- **Saved and History** — name and keep up to 50 requests; the last 25 sent are listed under History. History blanks the Auth tab's token, password and API-key value plus secret headers (Authorization, Cookie, API-key style names), keeping `{{variable}}` references; a secret you type straight into the URL or body is kept, so put secrets in the Auth tab or a variable. Saved requests and variables are stored as typed in `chrome.storage.local`.
- **Permissions** — the first request to a new site makes Chrome ask for access to it (optional host permission, so there is no install-time warning). Allowed requests skip CORS, as extension pages do. You can revoke a site under the extension's site access.
- **Limits** — the browser sets `Origin` itself and ignores `Host`, `Cookie`, `Referer` and other forbidden headers you add. Cookies are only sent if **Send cookies** is ticked. No multipart file uploads, no scripting or collections. Requests time out after 60 seconds. The tool does not read the Token Vault.

## Color Picker & Converter

Pick a color, or paste one in any format and read it back in all the others. Nothing leaves your browser.

- **Pick** — click the swatch for the browser's color picker, use the **Eyedropper** to sample any pixel on screen (where the browser supports it), press **Random**, or drag the sliders. Sliders work in RGB, HSL, or HSV, plus an alpha slider, and their tracks show what each channel will do.
- **Type or paste anything** — `#f00`, `#ff5733`, `#ff573380`, `rgb(255 87 51 / 50%)`, `hsl(11 100% 60%)`, `hsv(...)`, `hwb(...)`, `cmyk(...)`, `lab(...)`, `lch(...)`, `oklab(...)`, `oklch(...)`, `color(srgb ...)`, a CSS name like `tomato`, `0xFFFF5733` / `Color(0xFFFF5733)`, a bare `255, 87, 51`, or a whole CSS line such as `color: #ff5733;`. Comma and space syntax, percentages, alpha, and hue units (`deg`, `turn`, `rad`, `grad`) all work. A color outside the sRGB range is clamped, and you are told so.
- **Formats** — HEX, HEX with alpha, RGB, RGB %, HSL, HSV/HSB, HWB, CMYK, LAB, LCH, OKLAB, OKLCH, decimal, and the CSS name (or the closest one, marked `≈`). Click a row to copy it. Under **Code formats** are a CSS variable, Android ARGB, Flutter, and Swift `UIColor`. A toggle switches HEX between upper and lower case.
- **Contrast** — the WCAG contrast ratio of white and black text on the color, with AA / AAA pass marks for normal and large text. Transparency is ignored.
- **Harmonies** — complementary, analogous, triadic, split-complementary, tetradic, and tints & shades. Click any swatch to switch to it.
- **Recent** — the last 16 colors you picked, kept across sessions. **Clear all history** removes them.

Notes: LAB and LCH use the D50 white point, as CSS does. HSL, HSV, HWB and CMYK are shown as whole numbers, so converting those back may differ from the original by a step or two; HEX and RGB are exact. A pasted 8-digit `#` hex is read as CSS `#RRGGBBAA`, so Android's `#AARRGGBB` will not paste back correctly; use the `0x…` form for that.

## Games

A break room with eight games. High scores persist locally and are independent of the data vaults; game loops and listeners tear themselves down when you switch tools.

| Game | Controls |
|------|----------|
| **Snake** | Arrow keys / WASD · `Space` to pause |
| **2048** | Arrow keys / WASD · `R` for new game |
| **Memory** | Click to flip — match all 8 pairs (tracks fewest moves) |
| **Simon** | Repeat the growing colour sequence (tracks best round) |
| **Slide** | 3×3 sliding puzzle — order tiles 1–8 in fewest moves |
| **Lights Out** | 5×5 grid — clicking toggles a cell + neighbours; turn them all off |
| **Tic-Tac-Toe** | You're X vs a simple AI; keeps a win/loss/draw tally |
| **Chess** | 1 player (you pick White or Black) against the built-in engine or Stockfish, or 2 players on the same board. Stockfish’s rating runs from 100 to 3200 (3200 is full strength). A bar beside the board shows who is better. Click a piece, then a legal square |

Stockfish is optional and off by default. The files in `vendor/stockfish/` are the unmodified Stockfish 17.1 lite single-threaded build (GPL-3.0). The rest of DevForge stays Apache-2.0. Source for that build: [stockfish.js 17.1.0](https://github.com/nmrugg/stockfish.js).

## Keyboard shortcuts

| Shortcut | Action |
|----------|--------|
| `/` | Focus tool search (when not typing in an input) |
| `Cmd/Ctrl + K` | Open command palette (anywhere) |
| `Cmd/Ctrl + Enter` | Copy output |
| `Cmd/Ctrl + Shift + Backspace` | Clear input |
| `Cmd/Ctrl + Shift + S` | Swap input ↔ output (where supported) |
| `Esc` | Close overlay, or blur the current input |
| `?` | Toggle the keyboard cheatsheet |

## Project structure

```
devforge-extension/
├── manifest.json          # MV3 manifest (side panel, omnibox, tabs, optional site access)
├── background.js          # service worker (omnibox + open-panel command)
├── sidepanel.html         # shell markup
├── sidepanel.css          # theme variables, palettes, all styling
├── sidepanel.js           # router, settings, history, file drop, share, palette
├── icons/                 # app icons (16–128) + QuadTechWorks wordmark
└── tools/
    ├── _jwt-util.js        # shared: JWT decode + expiry helpers
    ├── _find-util.js       # shared: find-in-output bar
    ├── md5.js              # shared: MD5 for the Hash tool
    ├── base64.js · url.js · html.js · jwt.js · hex.js · unicode.js
    ├── json.js · diff.js · hash.js · uuid.js · timestamp.js · cron.js · autodetect.js
    ├── api.js              # the API tester
    ├── color.js            # the color picker & converter
    ├── snippets.js · tokens.js · ports.js   # workflow vaults
    └── games.js            # the games break room
```

## Architecture

- **Tool module pattern.** Each tool is a global object:

  ```js
  window.ToolExample = {
    id: 'example',
    label: 'Example',
    icon: '🔧',
    description: '…',
    render(container) { /* build UI into container */ },
  };
  ```

  Tools are listed in `<script>` tags in `sidepanel.html` and registered in the `TOOLS` array in `sidepanel.js`, which builds the rail, command palette, and search from it.

- **Shell enhancement layer.** After a tool renders, `sidepanel.js` decorates any `textarea` whose `id` ends in `-input` with shared behaviours — per-tool history, file drop, and a Share button — so individual tools don't reimplement them. Managed-store tools (snippet/token/port vaults, games) opt out simply by not using that id suffix.
- **Storage.** Everything persists in `chrome.storage.local`: per-tool input as `tool_<id>_input`, history as `history:<id>`, settings as `settings`, vaults as `snippets` / `tokens` / `ports`, API tester data as `tool_api_state` / `api_saved` / `api_vars`, the color tool as `tool_color_state` plus `history:color`, and game scores under `game_*`.
- **No build step.** It's plain ES — edit a file, reload the extension, done.

## Contributing

To add a tool:

1. Create `tools/<name>.js` exporting `window.Tool<Name>` with `{ id, label, icon, description, render(container) }`.
2. Add a `<script src="tools/<name>.js"></script>` line in `sidepanel.html` (before `sidepanel.js`).
3. Add `window.Tool<Name>` to the `TOOLS` array in `sidepanel.js`.
4. Reuse the existing CSS variables (`--bg`, `--accent`, `--text`, …) so your tool inherits theming and every palette.

There's no build or test harness — `node --check tools/<name>.js` is a quick syntax sanity check. Keep it vanilla (no dependencies).

See [`CHANGELOG.md`](CHANGELOG.md) for release history.

## License

Licensed under the **Apache License 2.0** — see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).

You're free to use, modify, and distribute this software, including commercially, provided you retain the license and copyright notices and state significant changes. Apache 2.0 also includes an express patent grant. Contributions are accepted under the same license.

Copyright © 2026 [QuadTechWorks](https://quadtechworks.in).

---

<div align="center"><sub>DevForge — crafted by <a href="https://quadtechworks.in">QuadTechWorks</a></sub></div>
