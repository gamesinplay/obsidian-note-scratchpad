import { App, PluginSettingTab, Setting } from "obsidian";
import type NoteScratchpadPlugin from "./main";
import { DEFAULT_FOLDER } from "./paths";

export interface NoteScratchpadSettings {
    /** Vault folder that holds the scratchpad files. */
    folder: string;
    /** Which notes get a scratchpad. */
    scope: "all" | "daily";
    /** Sidebar the scratchpad opens in. */
    side: "left" | "right";
    /** Send a note's scratchpad to the trash when the note is deleted. */
    removeWithNote: boolean;
    /** Pen color and size chosen in the drawing tab; null uses the theme default. */
    brushColor: string | null;
    brushSize: number | null;
    /** Background color of the drawing surface. */
    canvasBackground: string;
}

export const DEFAULT_SETTINGS: NoteScratchpadSettings = {
    folder: DEFAULT_FOLDER,
    scope: "all",
    side: "right",
    removeWithNote: true,
    brushColor: null,
    brushSize: null,
    canvasBackground: "#1b1b1b",
};

export class NoteScratchpadSettingTab extends PluginSettingTab {
    constructor(app: App, private plugin: NoteScratchpadPlugin) {
        super(app, plugin);
    }

    display(): void {
        const { containerEl } = this;
        containerEl.empty();

        new Setting(containerEl)
            .setName("Scratchpad folder")
            .setDesc(
                "Vault folder where scratchpads are kept, one markdown file per note " +
                "(plus a PNG when the note has a drawing). Changing this does not move " +
                "existing scratchpads; rename the old folder in your vault to match."
            )
            .addText((text) =>
                text
                    .setPlaceholder(DEFAULT_FOLDER)
                    .setValue(this.plugin.settings.folder)
                    .onChange((value) => this.plugin.changeFolder(value))
            );

        new Setting(containerEl)
            .setName("Notes that get a scratchpad")
            .setDesc(
                "Daily notes are recognised by the folder and date format set in the " +
                "Daily notes core plugin."
            )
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
            .setName("Open in")
            .setDesc("Sidebar used when the scratchpad is first opened.")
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
            .setDesc(
                "When a note is deleted, send its scratchpad to the trash too. " +
                "Turn off to keep scratchpads of deleted notes."
            )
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
