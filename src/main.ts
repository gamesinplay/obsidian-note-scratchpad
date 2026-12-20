import { Notice, Plugin, TAbstractFile, TFile, addIcon, debounce, moment } from "obsidian";
import { ScratchpadView, VIEW_TYPE_NOTE_SCRATCHPAD } from "./scratchpadview";
import { DEFAULT_SETTINGS, NoteColors, NoteScratchpadSettings, NoteScratchpadSettingTab } from "./settings";
import { PadStore } from "./store";
import { matchesDailyFormat } from "./paths";
import { ICON, ICON_SVG } from "./icon";

/** The part of Obsidian's unofficial internals this plugin reads (Daily notes settings). */
interface InternalPluginsHost {
    internalPlugins?: {
        getPluginById?: (id: string) =>
            | { instance?: { options?: { folder?: unknown; format?: unknown } } }
            | null
            | undefined;
    };
}

/** Strict date parsing with the moment library that Obsidian bundles. */
const parseDate = moment as unknown as (
    value: string,
    format: string,
    strict: boolean
) => { isValid(): boolean };

export default class NoteScratchpadPlugin extends Plugin {
    settings: NoteScratchpadSettings = { ...DEFAULT_SETTINGS };
    store!: PadStore;

    /** Every read and write of pad files runs through this queue, one at a time. */
    private queue: Promise<void> = Promise.resolve();

    async onload() {
        await this.loadSettings();
        addIcon(ICON, ICON_SVG);
        this.store = new PadStore(this.app, () => this.settings.folder);

        this.registerView(VIEW_TYPE_NOTE_SCRATCHPAD, (leaf) => new ScratchpadView(leaf, this));
        this.addSettingTab(new NoteScratchpadSettingTab(this.app, this));

        this.addRibbonIcon(ICON, "Toggle note scratchpad", async () => {
            await this.toggleFocus();
        });

        this.registerCommands();
        this.registerFollowEvents();

        this.registerEvent(
            this.app.workspace.on("editor-menu", (menu, editor, info) => {
                const selection = editor.getSelection();
                if (!selection) return;

                menu.addItem((item) => {
                    item
                        .setTitle("Copy to note scratchpad")
                        .setIcon(ICON)
                        .onClick(() => this.appendToScratchpad(selection, info.file));
                });
            })
        );

        // Vault events are registered once the vault has loaded, so the "create" events
        // Obsidian fires for every existing file at startup are not processed.
        this.app.workspace.onLayoutReady(() => this.registerVaultEvents());
    }

    // ----- Commands -----

    private registerCommands() {
        this.addCommand({
            id: "open",
            name: "Open and focus the scratchpad",
            callback: async () => {
                const view = await this.activateView();
                view?.focusCurrentTab();
            },
        });

        this.addCommand({
            id: "toggle-focus",
            name: "Switch focus between note and scratchpad",
            callback: () => this.toggleFocus(),
        });

        this.addCommand({
            id: "show-text",
            name: "Show text tab",
            callback: async () => {
                const view = await this.activateView();
                view?.focusText();
            },
        });

        this.addCommand({
            id: "show-drawing",
            name: "Show drawing tab",
            callback: async () => {
                const view = await this.activateView();
                view?.showTab("canvas");
            },
        });

        this.addCommand({
            id: "toggle-pin",
            name: "Pin or unpin the scratchpad to the current note",
            callback: async () => {
                const view = await this.activateView(false);
                if (!view) return;
                if (!view.getTarget()) {
                    new Notice("Open a note first, then pin its scratchpad.");
                    return;
                }
                view.togglePin();
                new Notice(
                    view.isPinned()
                        ? `Scratchpad pinned to ${view.getTarget()?.basename}`
                        : "Scratchpad follows the open note"
                );
            },
        });

        this.addCommand({
            id: "copy-selection",
            name: "Copy selection to scratchpad",
            editorCheckCallback: (checking, editor, ctx) => {
                const selection = editor.getSelection();
                if (!selection) return false;
                if (!checking) this.appendToScratchpad(selection, ctx.file);
                return true;
            },
        });

        this.addCommand({
            id: "clear-text",
            name: "Clear scratchpad text",
            checkCallback: (checking) => {
                const view = this.getViews().find((v) => v.getTarget());
                if (!view) return false;
                if (!checking) view.clearText();
                return true;
            },
        });

        this.addCommand({
            id: "undo-stroke",
            name: "Undo last drawing stroke or clear",
            checkCallback: (checking) => {
                const view = this.getViews().find((v) => v.canUndoStroke());
                if (!view) return false;
                if (!checking) view.undoStroke();
                return true;
            },
        });

        this.addCommand({
            id: "clear-drawing",
            name: "Clear scratchpad drawing",
            checkCallback: (checking) => {
                const view = this.getViews().find((v) => v.getTarget());
                if (!view) return false;
                if (!checking) view.clearDrawing();
                return true;
            },
        });

        this.addCommand({
            id: "open-file",
            name: "Open the scratchpad's file as a note",
            checkCallback: (checking) => {
                const view = this.getViews().find((v) => v.getTarget());
                if (!view) return false;
                if (!checking) void this.openPadFile(view);
                return true;
            },
        });
    }

    private async openPadFile(view: ScratchpadView) {
        await view.flush();
        const note = view.getTarget();
        if (!note) return;
        const file = this.app.vault.getAbstractFileByPath(this.store.textPath(note.path));
        if (!(file instanceof TFile)) {
            new Notice("This scratchpad has no text yet.");
            return;
        }
        await this.app.workspace.getLeaf(false).openFile(file);
    }

    // ----- Following the open note -----

    private registerFollowEvents() {
        this.registerEvent(this.app.workspace.on("file-open", () => this.syncViews()));
        this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.syncViews()));

        // Plugins that show several notes in one tab (such as Daily Notes Editor) move the
        // cursor between notes without opening a file, so focus changes are watched too.
        const onFocus = debounce(() => this.syncViews(), 150, true);
        this.registerDomEvent(activeDocument, "focusin", () => onFocus());
    }

    /**
     * The note whose scratchpad should show: a file, null for "none",
     * or undefined to leave the scratchpad as it is.
     */
    private resolveNote(evenFromScratchpad = false): TFile | null | undefined {
        const workspace = this.app.workspace;
        // Working inside the scratchpad itself never changes which pad is showing.
        if (!evenFromScratchpad && workspace.getActiveViewOfType(ScratchpadView)) return undefined;

        const file = workspace.activeEditor?.file ?? workspace.getActiveFile();
        if (!file) return null;
        if (file.extension !== "md" || this.store.isPadFile(file.path)) return undefined;
        if (this.settings.scope === "daily" && !this.isDailyNote(file)) return null;
        return file;
    }

    private isDailyNote(file: TFile): boolean {
        // The Daily notes core plugin has no public API for its settings.
        const internal = (this.app as unknown as InternalPluginsHost).internalPlugins;
        const options = internal?.getPluginById?.("daily-notes")?.instance?.options ?? {};
        return matchesDailyFormat(
            file.path,
            typeof options.folder === "string" ? options.folder : "",
            typeof options.format === "string" && options.format ? options.format : "YYYY-MM-DD",
            (value, format) => parseDate(value, format, true).isValid()
        );
    }

    syncViews(): void {
        const views = this.getViews();
        if (views.length === 0) return;
        const note = this.resolveNote();
        if (note === undefined) return;
        views.forEach((view) => view.showNote(note));
    }

    syncView(view: ScratchpadView): void {
        // A pad that is not showing anything yet picks up the open note even when the
        // scratchpad itself has focus (for example, right after Obsidian starts).
        const note = this.resolveNote(view.getTarget() === null);
        if (note === undefined) return;
        view.showNote(note);
    }

    // ----- Keeping pads in step with their notes -----

    private registerVaultEvents() {
        this.registerEvent(
            this.app.vault.on("rename", (file, oldPath) => {
                if (!this.isNote(file) || this.store.isPadFile(oldPath)) return;
                void this.enqueue(() => this.store.moveNote(oldPath, file.path));
                this.moveNoteColors(oldPath, file.path);
                this.getViews().forEach((view) => view.refreshHeader());
            })
        );

        this.registerEvent(
            this.app.vault.on("delete", (file) => {
                if (!this.isNote(file)) return;
                this.getViews()
                    .filter((view) => view.getTarget() === file)
                    .forEach((view) => view.forget());
                if (this.settings.removeWithNote) {
                    void this.enqueue(() => this.store.removeNote(file.path));
                    this.forgetNoteColors(file.path);
                }
                this.syncViews();
            })
        );

        const onPadFileChanged = (file: TAbstractFile) => {
            if (!(file instanceof TFile) || !this.store.isPadFile(file.path)) return;
            for (const view of this.getViews()) {
                const note = view.getTarget();
                if (note && this.store.textPath(note.path) === file.path) {
                    view.onPadTextChangedOnDisk();
                }
            }
        };
        this.registerEvent(this.app.vault.on("modify", onPadFileChanged));
        this.registerEvent(this.app.vault.on("create", onPadFileChanged));

        // Save anything still unsaved when Obsidian closes.
        this.registerEvent(
            this.app.workspace.on("quit", (tasks) => {
                tasks.add(() => this.flushAll());
            })
        );
    }

    private isNote(file: TAbstractFile): file is TFile {
        return file instanceof TFile && file.extension === "md" && !this.store.isPadFile(file.path);
    }

    // ----- Shared helpers -----

    /** Runs storage work one job at a time so saves, loads, and renames never interleave. */
    enqueue<T>(job: () => Promise<T>): Promise<T | undefined> {
        const run = this.queue.then(job).catch((error) => {
            console.error("Note Scratchpad:", error);
            new Notice("Note Scratchpad could not read or save a scratchpad. See the console for details.");
            return undefined;
        });
        this.queue = run.then(() => undefined);
        return run;
    }

    getViews(): ScratchpadView[] {
        return this.app.workspace
            .getLeavesOfType(VIEW_TYPE_NOTE_SCRATCHPAD)
            .map((leaf) => leaf.view)
            .filter((view): view is ScratchpadView => view instanceof ScratchpadView);
    }

    async flushAll(): Promise<void> {
        await Promise.all(this.getViews().map((view) => view.flush()));
    }

    private appendToScratchpad(text: string, source: TFile | null) {
        const view = this.getViews().find((v) => v.getTarget());
        // A pinned pad collects from any note; otherwise text goes to its own note's pad.
        if (view && (view.isPinned() || !source || view.getTarget() === source)) {
            view.appendText(text);
            new Notice(`Copied to scratchpad: ${view.getTarget()?.basename}`);
            return;
        }
        if (
            !source ||
            !this.isNote(source) ||
            (this.settings.scope === "daily" && !this.isDailyNote(source))
        ) {
            new Notice("This note has no scratchpad.");
            return;
        }
        void this.enqueue(() => this.store.appendText(source.path, text));
        new Notice(`Copied to scratchpad: ${source.basename}`);
    }

    /** Opens the scratchpad if needed and brings it forward. */
    private async activateView(focus = true): Promise<ScratchpadView | null> {
        const workspace = this.app.workspace;
        let leaf = workspace.getLeavesOfType(VIEW_TYPE_NOTE_SCRATCHPAD)[0];
        if (!leaf) {
            const sidebarLeaf =
                this.settings.side === "left" ? workspace.getLeftLeaf(false) : workspace.getRightLeaf(false);
            leaf = sidebarLeaf ?? workspace.getLeaf(true);
            await leaf.setViewState({ type: VIEW_TYPE_NOTE_SCRATCHPAD, active: false });
        }
        await workspace.revealLeaf(leaf);
        if (focus) workspace.setActiveLeaf(leaf, { focus: true });
        return leaf.view instanceof ScratchpadView ? leaf.view : null;
    }

    /** From a note: jump into the scratchpad. From the scratchpad: jump back to the note. */
    private async toggleFocus() {
        const workspace = this.app.workspace;
        if (workspace.getActiveViewOfType(ScratchpadView)) {
            const noteLeaf = workspace.getMostRecentLeaf();
            if (noteLeaf) workspace.setActiveLeaf(noteLeaf, { focus: true });
            return;
        }
        const view = await this.activateView();
        view?.focusCurrentTab();
    }

    // ----- Settings -----

    async loadSettings() {
        const saved = (await this.loadData()) as Partial<NoteScratchpadSettings> | null;
        this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
        // Never share the defaults' object, and tolerate a settings file without it.
        this.settings.noteColors = { ...(saved?.noteColors ?? {}) };
    }

    async saveSettings() {
        await this.saveData(this.settings);
    }

    // ----- Per-note colors -----

    getNoteColors(notePath: string): NoteColors | undefined {
        return this.settings.noteColors[notePath];
    }

    /** Stores a note's colors; writes the settings file only when they changed. */
    setNoteColors(notePath: string, colors: NoteColors): void {
        const current = this.settings.noteColors[notePath];
        if (
            current &&
            current.pen === colors.pen &&
            current.background === colors.background &&
            current.size === colors.size
        ) {
            return;
        }
        this.settings.noteColors[notePath] = colors;
        void this.saveSettings();
    }

    private moveNoteColors(oldPath: string, newPath: string): void {
        const colors = this.settings.noteColors[oldPath];
        if (!colors) return;
        delete this.settings.noteColors[oldPath];
        this.settings.noteColors[newPath] = colors;
        void this.saveSettings();
    }

    private forgetNoteColors(notePath: string): void {
        if (!(notePath in this.settings.noteColors)) return;
        delete this.settings.noteColors[notePath];
        void this.saveSettings();
    }

    /** Saves open pads to the old folder, switches folder, then re-reads from the new one. */
    changeFolder(value: string): void {
        const views = this.getViews();
        views.forEach((view) => void view.flush());
        void this.enqueue(async () => {
            this.settings.folder = value.trim();
            await this.saveSettings();
        });
        views.forEach((view) => view.reload());
    }
}
