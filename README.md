# Note Scratchpad

**Note Scratchpad** is an Obsidian plugin that gives every note its own scratchpad in the sidebar: a canvas for freehand drawing and a text area for quick jottings. The scratchpad follows the note you are working in, so each daily note (or any other note) has a pad of its own.

![A physics note open in Obsidian, with its scratchpad in the sidebar showing a colored sketch of the launch angle and flight paths](https://raw.githubusercontent.com/gamesinplay/obsidian-note-scratchpad/main/docs/media/overview.png)

This is a fork of [Scratchpad](https://github.com/kvh03/obsidian-scratchpad) by KVH, which provides a single scratchpad shared by the whole vault. See [Credits](#credits).

## What it does

- **One scratchpad per note.** Move to another note and the sidebar shows that note's pad.
- **Saves automatically.** Text and drawings are saved about a second after you stop, and whenever you change notes or close Obsidian. There is no Save button.
- **Stored as ordinary files in your vault.** Each pad is a markdown file (plus a PNG if you draw), so pads sync, appear in search, and remain if the plugin is removed.
- **Pin.** Hold the scratchpad on one note while you move around the vault.
- **Stays with its note.** Renaming or moving a note moves its pad; deleting a note sends its pad to the trash (optional).
- **Keyboard commands** for everything except the drawing itself.

## A quick tour

### Draw it or type it

Every pad has a **Drawing** tab and a **Text** tab. Pick a pen color, pen size and background for the sketch, and type everything else.

![Three views of one note's scratchpad: a colored garden sketch, the pen color palette open over it, and the Text tab with typed notes](https://raw.githubusercontent.com/gamesinplay/obsidian-note-scratchpad/main/docs/media/draw-and-type.png)

### Keep loose ends out of the note

Reference numbers, half-formed questions and shopping lists can go in the pad, so the note itself stays tidy.

![A daily note with a short task list, and its scratchpad beside it holding quick typed reminders](https://raw.githubusercontent.com/gamesinplay/obsidian-note-scratchpad/main/docs/media/text-notes.png)

### Collect from other notes

Pin the pad to one note, then open any other. **Copy selection to scratchpad** adds the selected text to the pinned pad.

![A note about bridges with a sentence selected, and the pinned scratchpad of another note, Essay outline, holding that sentence and two others](https://raw.githubusercontent.com/gamesinplay/obsidian-note-scratchpad/main/docs/media/pin-and-collect.png)

## Where scratchpads are stored

Pads live in a folder you choose (default `Scratchpads`). The note's own folders are mirrored inside it:

| Note | Scratchpad text | Scratchpad drawing |
|---|---|---|
| `261218.md` | `Scratchpads/261218 scratchpad.md` | `Scratchpads/261218 scratchpad.png` |
| `Projects/Plan.md` | `Scratchpads/Projects/Plan scratchpad.md` | `Scratchpads/Projects/Plan scratchpad.png` |

A pad's file is created the first time you write or draw in it, and removed (sent to the trash) when you clear it, so empty pads leave no files behind.

Because they are ordinary files, you can embed a drawing or a pad's text in any note:

![The Scratchpads folder in the file explorer, next to a note that embeds a scratchpad's drawing and its text](https://raw.githubusercontent.com/gamesinplay/obsidian-note-scratchpad/main/docs/media/files.png)

## Installation

Note Scratchpad is in the Obsidian community plugin directory.

1. In Obsidian, open **Settings → Community plugins** and select **Browse**.
2. Search for **Note Scratchpad** and select **Install**, then **Enable**.

You can also start from its [directory page](https://community.obsidian.md/plugins/note-scratchpad) and select **Add to Obsidian**.

### Manually

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/gamesinplay/obsidian-note-scratchpad/releases).
2. Put them in a new folder at `<your vault>/.obsidian/plugins/note-scratchpad/`.
3. Restart Obsidian and enable **Note Scratchpad** in **Settings → Community plugins**.

Note Scratchpad has its own plugin id, so it can be installed alongside the original Scratchpad.

## Usage

Open the scratchpad from the command palette (**Note Scratchpad: Open and focus the scratchpad**) or with the Note Scratchpad icon (a page with a pen squiggle) in the ribbon. The name of the note the pad belongs to is shown at the top, next to the pin.

The pane has two tabs, **Drawing** and **Text**. It opens on Drawing unless you choose Text in the settings. A dot appears on a tab when it holds something, so you can see that a note has text even while the drawing is showing. Under the canvas you can set the pen color, pen size, and background color. The two round color buttons open a small palette; choosing a color applies it and closes the palette. All three stay with each note: a note keeps what it was last drawn or set with, and a note that has none starts with the values you chose most recently.

### Commands

None of these has a default hotkey. Assign your own in **Settings → Hotkeys** by searching for "Note Scratchpad".

| Command | What it does |
|---|---|
| Open and focus the scratchpad | Opens the sidebar pane and puts the focus in the tab that is showing |
| Switch focus between note and scratchpad | Jumps into the pad, or back to the note you came from |
| Show drawing tab / Show text tab | Switches tabs |
| Pin or unpin the scratchpad to the current note | Holds the pad on one note, or lets it follow again |
| Copy selection to scratchpad | Appends the selected text to the pad (also in the editor's right-click menu) |
| Undo last drawing stroke or clear | Takes back the most recent stroke, or an accidental clear; repeat to step further back (also a button under the canvas) |
| Clear scratchpad text / Clear scratchpad drawing | Empties that part of the pad |
| Open the scratchpad's file as a note | Opens the pad's markdown file in the editor |

In the text area and on the canvas, `Ctrl/Cmd + Z` undoes and `Ctrl/Cmd + Shift + Z` or `Ctrl/Cmd + Y` redoes.

### Settings

| Setting | Default | Notes |
|---|---|---|
| Scratchpad folder | `Scratchpads` | Changing it does not move existing pads; rename the old folder in your vault to match |
| Notes that get a scratchpad | Every note | "Daily notes only" uses the folder and date format from the Daily notes core plugin |
| Tab shown first | Drawing | The tab on top when the pane opens and each time it changes to another note |
| Open in | Right sidebar | Applies the next time the pane is opened |
| Remove scratchpad with its note | On | Deleted pads go to the trash, following your "Deleted files" preference |

## Things to know

- With plugins that show several notes in one tab (for example Daily Notes Editor), the pad follows the note that has the cursor.
- A pinned scratchpad collects **Copy selection to scratchpad** from any note.
- A drawing's PNG shows the pen strokes on that note's background color, so it looks the same when you open the file or embed it in a note. The strokes alone are also stored inside the same file, which is how the background can still be changed later. If the PNG is edited in another program, that hidden copy may be lost and the background becomes a fixed part of the drawing.
- Each note's pen color, pen size, and background color are kept in the plugin's own settings file, not in the vault files, so they reach your other devices only if you sync plugin settings.
- Drawings are saved at the size of the canvas they were drawn on and are stretched to fit when the sidebar is a different size.
- If a pad's file changes on another device, the text updates the next time sync delivers it, unless you have unsaved typing in the pad.

## Development

```bash
npm install
npm run dev     # rebuilds main.js on every change
npm run build   # type-checks and makes a production build
```

To release, publish a GitHub release (or push a tag) whose tag matches the version in `manifest.json`, for example `1.0.0`. A GitHub Action then builds the plugin and attaches `main.js`, `manifest.json`, and `styles.css` to the release.

## Credits

Note Scratchpad is based on [Scratchpad](https://github.com/kvh03/obsidian-scratchpad) by KVH. The sidebar pane, text area, drawing canvas, and undo history come from that project. The per-note pads, vault storage, automatic saving, pinning, and commands were added in this fork.

## License

MIT. The original copyright notice is kept in [LICENSE](LICENSE), as the license requires.
