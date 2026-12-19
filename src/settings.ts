import { App, PluginSettingTab, Setting, SettingDefinitionItem } from "obsidian";
import type NoteScratchpadPlugin from "./main";
import { DEFAULT_FOLDER } from "./paths";

export interface NoteScratchpadSettings {
    /** Vault folder that holds the scratchpad files. */
    folder: string;
    /** Which notes get a scratchpad. */
    scope: "all" | "daily";
    /** Tab shown when the scratchpad opens and each time it changes to another note. */
    startTab: "canvas" | "text";
    /** Sidebar the scratchpad opens in. */
    side: "left" | "right";
    /** Send a note's scratchpad to the trash when the note is deleted. */
    removeWithNote: boolean;
    /** Pen color and size chosen in the drawing tab; null uses the theme default. */
    brushColor: string | null;
    brushSize: number | null;
    /** Background color of the drawing surface. */
    canvasBackground: string;
    /** Pen color, pen size, and background color kept per note, keyed by the note's path. */
    noteColors: Record<string, NoteColors>;
}

export interface NoteColors {
    pen: string;
    background: string;
    /** Pen size; absent in entries saved before sizes were kept per note. */
    size?: number;
}

export const DEFAULT_SETTINGS: NoteScratchpadSettings = {
    folder: DEFAULT_FOLDER,
    scope: "all",
    startTab: "canvas",
    side: "right",
    removeWithNote: true,
    brushColor: null,
    brushSize: null,
    canvasBackground: "#1b1b1b",
    noteColors: {},
};

const FOLDER_DESC =
    "Vault folder where scratchpads are kept, one Markdown file per note " +
    "(plus a PNG when the note has a drawing). Changing this does not move " +
    "existing scratchpads; rename the old folder in your vault to match.";
const SCOPE_DESC =
    "Daily notes are recognised by the folder and date format set in the Daily notes core plugin.";
const START_TAB_DESC =
    "Tab on top when the scratchpad opens and each time it changes to another note. " +
    "You can still switch tabs at any time.";
const SIDE_DESC = "Sidebar used when the scratchpad is first opened.";
const REMOVE_DESC =
    "When a note is deleted, send its scratchpad to the trash too. " +
    "Turn off to keep scratchpads of deleted notes.";

export class NoteScratchpadSettingTab extends PluginSettingTab {
    constructor(app: App, private plugin: NoteScratchpadPlugin) {
        super(app, plugin);
    }

    /**
     * Declarative settings, used by Obsidian 1.13 and later. They also make these
     * settings appear in Obsidian's settings search.
     */
    getSettingDefinitions(): SettingDefinitionItem[] {
        return [
            {
                name: "Scratchpad folder",
                desc: FOLDER_DESC,
                control: { type: "text", key: "folder", placeholder: DEFAULT_FOLDER },
            },
            {
                name: "Notes that get a scratchpad",
                desc: SCOPE_DESC,
                control: {
                    type: "dropdown",
                    key: "scope",
                    options: { all: "Every note", daily: "Daily notes only" },
                },
            },
            {
                name: "Tab shown first",
                desc: START_TAB_DESC,
                control: {
                    type: "dropdown",
                    key: "startTab",
                    options: { canvas: "Drawing", text: "Text" },
                },
            },
            {
                name: "Open in",
                desc: SIDE_DESC,
                control: {
                    type: "dropdown",
                    key: "side",
                    options: { right: "Right sidebar", left: "Left sidebar" },
                },
            },
            {
                name: "Remove scratchpad with its note",
                desc: REMOVE_DESC,
                control: { type: "toggle", key: "removeWithNote" },
            },
        ];
    }

    getControlValue(key: string): unknown {
        const settings = this.plugin.settings;
        switch (key) {
            case "folder":
                return settings.folder;
            case "scope":
                return settings.scope;
            case "side":
                return settings.side;
            case "startTab":
                return settings.startTab;
            case "removeWithNote":
                return settings.removeWithNote;
            default:
                return undefined;
        }
    }

    async setControlValue(key: string, value: unknown): Promise<void> {
        const settings = this.plugin.settings;
        switch (key) {
            case "folder":
                this.plugin.changeFolder(typeof value === "string" ? value : "");
                return;
            case "scope":
                settings.scope = value === "daily" ? "daily" : "all";
                await this.plugin.saveSettings();
                this.plugin.syncViews();
                return;
            case "side":
                settings.side = value === "left" ? "left" : "right";
                break;
            case "startTab":
                settings.startTab = value === "text" ? "text" : "canvas";
                break;
            case "removeWithNote":
                settings.removeWithNote = value === true;
                break;
            default:
                return;
        }
        await this.plugin.saveSettings();
    }

    /** The same settings, drawn by hand for Obsidian versions before 1.13. */
    display(): void {
        const { containerEl } = this;
        containerEl.empty();

        new Setting(containerEl)
            .setName("Scratchpad folder")
            .setDesc(FOLDER_DESC)
            .addText((text) =>
                text
                    .setPlaceholder(DEFAULT_FOLDER)
                    .setValue(this.plugin.settings.folder)
                    .onChange((value) => this.plugin.changeFolder(value))
            );

        new Setting(containerEl)
            .setName("Notes that get a scratchpad")
            .setDesc(SCOPE_DESC)
            .addDropdown((dropdown) =>
                dropdown
                    .addOption("all", "Every note")
                    .addOption("daily", "Daily notes only")
                    .setValue(this.plugin.settings.scope)
                    .onChange(async (value) => {
                        this.plugin.settings.scope = value === "daily" ? "daily" : "all";
                        await this.plugin.saveSettings();
                        this.plugin.syncViews();
                    })
            );

        new Setting(containerEl)
            .setName("Tab shown first")
            .setDesc(START_TAB_DESC)
            .addDropdown((dropdown) =>
                dropdown
                    .addOption("canvas", "Drawing")
                    .addOption("text", "Text")
                    .setValue(this.plugin.settings.startTab)
                    .onChange(async (value) => {
                        this.plugin.settings.startTab = value === "text" ? "text" : "canvas";
                        await this.plugin.saveSettings();
                    })
            );

        new Setting(containerEl)
            .setName("Open in")
            .setDesc(SIDE_DESC)
            .addDropdown((dropdown) =>
                dropdown
                    .addOption("right", "Right sidebar")
                    .addOption("left", "Left sidebar")
                    .setValue(this.plugin.settings.side)
                    .onChange(async (value) => {
                        this.plugin.settings.side = value === "left" ? "left" : "right";
                        await this.plugin.saveSettings();
                    })
            );

        new Setting(containerEl)
            .setName("Remove scratchpad with its note")
            .setDesc(REMOVE_DESC)
            .addToggle((toggle) =>
                toggle
                    .setValue(this.plugin.settings.removeWithNote)
                    .onChange(async (value) => {
                        this.plugin.settings.removeWithNote = value;
                        await this.plugin.saveSettings();
                    })
            );
    }
}
