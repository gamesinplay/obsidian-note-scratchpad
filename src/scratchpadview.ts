import { ItemView, Scope, TFile, WorkspaceLeaf, debounce, setIcon } from "obsidian";
import type NoteScratchpadPlugin from "./main";
import { ICON } from "./icon";
import { embedLayer, extractLayer } from "./pnglayer";

export const VIEW_TYPE_NOTE_SCRATCHPAD = "note-scratchpad-view";

const SAVE_DELAY_MS = 1000;
const MAX_CANVAS_HISTORY_SIZE = 20;
const MAX_TEXT_HISTORY_SIZE = 50;

export class ScratchpadView extends ItemView {
    private textarea!: HTMLTextAreaElement;
    private canvas: HTMLCanvasElement;
    private ctx: CanvasRenderingContext2D | null = null;

    private noteTitleEl!: HTMLElement;
    private pinButton!: HTMLElement;
    private textTab!: HTMLElement;
    private canvasTab!: HTMLElement;
    private textContainer!: HTMLDivElement;
    private canvasContainer!: HTMLDivElement;

    /** The note whose scratchpad is showing, or null when there is none. */
    private target: TFile | null = null;
    private activeTab: "text" | "canvas" = "canvas";
    private pinned = false;
    private textDirty = false;
    private drawingDirty = false;
    private loadToken = 0;

    private drawing = false;
    /** Whether the pen has left a mark since it went down. */
    private strokeDrew = false;
    private lastX = 0;
    private lastY = 0;
    private brushColor: string;
    private backgroundColor: string;
    private penSwatch!: HTMLButtonElement;
    private backgroundSwatch!: HTMLButtonElement;
    private controlsEl!: HTMLElement;
    /** The open color palette, if any, and the button that opened it. */
    private palette: { el: HTMLElement; trigger: HTMLElement } | null = null;
    private penSizeInput!: HTMLInputElement;
    private undoButton!: HTMLButtonElement;
    private brushSize: number;

    private canvasHistory: ImageData[] = [];
    /** For each undo step, whether the canvas was blank at that point. */
    private canvasBlank: boolean[] = [];
    private canvasIndex = -1;

    private textHistory: string[] = [];
    private textIndex = -1;

    private plugin: NoteScratchpadPlugin;
    private debouncedTextSnapshot: ReturnType<typeof debounce>;
    private debouncedSave: ReturnType<typeof debounce>;

    constructor(leaf: WorkspaceLeaf, plugin: NoteScratchpadPlugin) {
        super(leaf);
        this.canvas = createEl("canvas");
        this.plugin = plugin;
        this.brushColor = plugin.settings.brushColor ?? this.getBrushColorFromCSS();
        this.backgroundColor = plugin.settings.canvasBackground;
        this.brushSize = plugin.settings.brushSize ?? this.getBrushSizeFromCSS();

        this.debouncedTextSnapshot = debounce(() => this.saveTextSnapshot(), 600, true);
        this.debouncedSave = debounce(() => void this.flush(), SAVE_DELAY_MS, true);
    }

    getViewType(): string {
        return VIEW_TYPE_NOTE_SCRATCHPAD;
    }

    getDisplayText(): string {
        return "Note Scratchpad";
    }

    getIcon(): string {
        return ICON;
    }

    async onOpen(): Promise<void> {
        this.contentEl.empty();
        this.contentEl.addClass("note-scratchpad-container");

        // Header: which note this pad belongs to, and the pin toggle
        const header = this.contentEl.createDiv({ cls: "note-scratchpad-header" });
        this.noteTitleEl = header.createDiv({ cls: "note-scratchpad-title" });
        this.pinButton = header.createDiv({ cls: "clickable-icon note-scratchpad-pin" });
        this.makeKeyboardClickable(this.pinButton, () => this.togglePin());

        // Tabs
        const tabContainer = this.contentEl.createDiv({ cls: "note-scratchpad-tabs" });
        this.canvasTab = tabContainer.createDiv({ cls: "note-scratchpad-tab active", text: "Drawing" });
        this.textTab = tabContainer.createDiv({ cls: "note-scratchpad-tab", text: "Text" });
        this.makeKeyboardClickable(this.canvasTab, () => this.showTab("canvas"));
        this.makeKeyboardClickable(this.textTab, () => this.showTab("text"));

        // Containers
        this.canvasContainer = this.contentEl.createDiv({ cls: "note-scratchpad-view-area active" });
        this.textContainer = this.contentEl.createDiv({ cls: "note-scratchpad-view-area" });

        this.setupCanvas(this.canvasContainer);
        this.setupCanvasControls(this.canvasContainer);
        this.setupTextarea(this.textContainer);
        this.setupTextControls(this.textContainer);
        this.registerDrawingEvents();

        this.scope = new Scope(this.app.scope);
        this.scope.register(["Mod"], "z", (evt) => this.handleUndo(evt));
        this.scope.register(["Mod", "Shift"], "z", (evt) => this.handleRedo(evt));
        this.scope.register(["Mod"], "y", (evt) => this.handleRedo(evt));

        this.showEmptyPad();
        this.renderHeader();
        this.showStartTab();

        // Pick up the note that is open once the workspace has finished loading.
        this.app.workspace.onLayoutReady(() => this.plugin.syncView(this));
    }

    async onClose(): Promise<void> {
        await this.flush();
    }

    onResize(): void {
        super.onResize();
        this.resizeCanvas();
    }

    // ----- Which note the pad belongs to -----

    getTarget(): TFile | null {
        return this.target;
    }

    isPinned(): boolean {
        return this.pinned;
    }

    /**
     * Shows the scratchpad of `note` (or the empty state for null). Whatever is on screen
     * is saved to its own note first. Ignored while pinned unless `force` is set.
     */
    showNote(note: TFile | null, force = false): void {
        if (this.pinned && !force) return;
        if (note === this.target) return;
        void this.plugin.enqueue(async () => {
            if (note === this.target) return;
            await this.saveNow();
            this.target = note;
            if (note) this.showStartTab();
            await this.loadTarget();
        });
    }

    /** Re-reads the current pad from disk (after the storage folder setting changes). */
    reload(): void {
        void this.plugin.enqueue(async () => {
            await this.loadTarget();
        });
    }

    /** Drops the current pad without saving it. Used when its note has been deleted. */
    forget(): void {
        this.textDirty = false;
        this.drawingDirty = false;
        this.target = null;
        this.pinned = false;
        this.loadToken++;
        this.showEmptyPad();
        this.renderHeader();
    }

    togglePin(): void {
        if (!this.target) return;
        this.pinned = !this.pinned;
        this.renderHeader();
        if (!this.pinned) this.plugin.syncView(this);
    }

    refreshHeader(): void {
        this.renderHeader();
    }

    /** Saves anything unsaved. Safe to call at any time. */
    flush(): Promise<unknown> {
        return this.plugin.enqueue(() => this.saveNow());
    }

    /** The pad's text file changed on disk (another device, or edited as a note). */
    onPadTextChangedOnDisk(): void {
        if (!this.target || this.textDirty) return;
        void this.plugin.enqueue(async () => {
            const note = this.target;
            if (!note || this.textDirty) return;
            const text = await this.plugin.store.readText(note.path);
            if (note !== this.target || this.textDirty || text === this.textarea.value) return;
            this.textarea.value = text;
            this.saveTextSnapshot();
            this.updateTabIndicators();
        });
    }

    private async saveNow(): Promise<void> {
        const note = this.target;
        if (!note) return;
        if (this.textDirty) {
            this.textDirty = false;
            try {
                await this.plugin.store.writeText(note.path, this.textarea.value);
            } catch (error) {
                this.textDirty = true;
                throw error;
            }
        }
        if (this.drawingDirty) {
            this.drawingDirty = false;
            try {
                if (!this.hasDrawing()) {
                    await this.plugin.store.writeDrawing(note.path, null);
                } else {
                    const data = await this.canvasToPng();
                    // No usable image (canvas has no size yet): leave the saved file alone.
                    if (data) await this.plugin.store.writeDrawing(note.path, data);
                }
            } catch (error) {
                this.drawingDirty = true;
                throw error;
            }
        }
    }

    private async loadTarget(): Promise<void> {
        const token = ++this.loadToken;
        const note = this.target;
        this.renderHeader();
        this.applyNoteColors();
        if (!note) {
            this.showEmptyPad();
            return;
        }

        const text = await this.plugin.store.readText(note.path);
        const drawing = await this.plugin.store.readDrawing(note.path);
        if (token !== this.loadToken) return;

        this.textarea.disabled = false;
        this.textarea.placeholder = "Quick notes for this note...";
        this.textarea.value = text;
        this.textHistory = [text];
        this.textIndex = 0;
        this.textDirty = false;

        this.drawingDirty = false;
        if (drawing) {
            this.showDrawing(drawing, token);
        } else {
            this.resetCanvas();
        }
        this.updateTabIndicators();
    }

    private showEmptyPad(): void {
        this.textarea.value = "";
        this.textarea.disabled = true;
        this.textarea.placeholder =
            this.plugin.settings.scope === "daily"
                ? "Open a daily note to use its scratchpad."
                : "Open a note to use its scratchpad.";
        this.textHistory = [""];
        this.textIndex = 0;
        this.textDirty = false;
        this.drawingDirty = false;
        this.resetCanvas();
        this.applyNoteColors();
        this.updateTabIndicators();
    }

    private renderHeader(): void {
        this.noteTitleEl.setText(this.target ? this.target.basename : "No note");
        this.noteTitleEl.setAttribute("aria-label", this.target ? this.target.path : "");
        setIcon(this.pinButton, this.pinned ? "pin" : "pin-off");
        this.pinButton.toggleClass("is-active", this.pinned);
        this.pinButton.setAttribute(
            "aria-label",
            this.pinned ? "Unpin (follow the open note)" : "Pin to this note"
        );
    }

    /** Marks each tab that holds something, so content on the hidden tab is not missed. */
    private updateTabIndicators(): void {
        const hasText = this.textarea.value.trim() !== "";
        const hasDrawing = this.hasDrawing();
        this.textTab.toggleClass("has-content", hasText);
        this.textTab.setAttribute("aria-label", hasText ? "Text (has content)" : "Text (empty)");
        this.canvasTab.toggleClass("has-content", hasDrawing);
        this.canvasTab.setAttribute("aria-label", hasDrawing ? "Drawing (has content)" : "Drawing (empty)");
        this.undoButton.disabled = !this.canUndoStroke();
    }

    private makeKeyboardClickable(el: HTMLElement, action: () => void): void {
        el.tabIndex = 0;
        el.setAttribute("role", "button");
        this.registerDomEvent(el, "click", () => action());
        this.registerDomEvent(el, "keydown", (evt: KeyboardEvent) => {
            if (evt.key === "Enter" || evt.key === " ") {
                evt.preventDefault();
                action();
            }
        });
    }

    // ----- Tabs and focus -----

    /** Shows a tab. `focus` moves the keyboard focus onto the canvas when it is shown. */
    showTab(tab: "text" | "canvas", focus = true): void {
        this.activeTab = tab;
        this.textTab.toggleClass("active", tab === "text");
        this.canvasTab.toggleClass("active", tab === "canvas");
        this.textContainer.toggleClass("active", tab === "text");
        this.canvasContainer.toggleClass("active", tab === "canvas");
        if (tab === "canvas") {
            this.resizeCanvas();
            if (focus) this.canvas.focus();
        }
    }

    /** Shows the tab chosen in settings, without taking the focus away from the note. */
    private showStartTab(): void {
        this.showTab(this.plugin.settings.startTab === "text" ? "text" : "canvas", false);
    }

    focusText(): void {
        this.showTab("text");
        this.textarea.focus();
    }

    /** Puts the keyboard focus in whichever tab is showing. */
    focusCurrentTab(): void {
        if (this.activeTab === "text") {
            this.textarea.focus();
        } else {
            this.canvas.focus();
        }
    }

    // ----- Text -----

    private setupTextarea(container: HTMLElement) {
        this.textarea = container.createEl("textarea", {
            cls: "note-scratchpad-textarea",
        });
        this.registerDomEvent(this.textarea, "input", () => {
            this.debouncedTextSnapshot();
            this.markTextDirty();
        });
    }

    private setupTextControls(container: HTMLElement) {
        const controls = container.createDiv({ cls: "note-scratchpad-controls" });
        const clearButton = controls.createEl("button", { attr: { "aria-label": "Clear text" } });
        setIcon(clearButton, "eraser");
        this.registerDomEvent(clearButton, "click", () => this.clearText());
    }

    private markTextDirty(): void {
        this.updateTabIndicators();
        if (!this.target) return;
        this.textDirty = true;
        this.debouncedSave();
    }

    clearText(): void {
        if (!this.target) return;
        this.textarea.value = "";
        this.saveTextSnapshot(); // keeps the cleared text reachable with undo
        this.markTextDirty();
    }

    /** Adds text to the end of the pad on screen. Returns false when no pad is showing. */
    appendText(addition: string): boolean {
        if (!this.target) return false;
        const current = this.textarea.value;
        this.textarea.value = current ? `${current}\n\n${addition}` : addition;
        this.saveTextSnapshot();
        this.markTextDirty();
        return true;
    }

    private saveTextSnapshot() {
        const value = this.textarea.value;
        if (this.textIndex < 0 || value !== this.textHistory[this.textIndex]) {
            if (this.textIndex < this.textHistory.length - 1) {
                this.textHistory = this.textHistory.slice(0, this.textIndex + 1);
            }
            this.textHistory.push(value);
            this.textIndex = this.textHistory.length - 1;

            if (this.textHistory.length > MAX_TEXT_HISTORY_SIZE) {
                this.textHistory.shift();
                this.textIndex--;
            }
        }
    }

    private undoText() {
        this.saveTextSnapshot(); // capture anything typed since the last snapshot
        if (this.textIndex <= 0) return;
        this.textIndex--;
        this.textarea.value = this.textHistory[this.textIndex];
        this.markTextDirty();
    }

    private redoText() {
        if (this.textIndex >= this.textHistory.length - 1) return;
        this.textIndex++;
        this.textarea.value = this.textHistory[this.textIndex];
        this.markTextDirty();
    }

    // ----- Drawing -----

    private getBrushColorFromCSS(): string {
        return getComputedStyle(activeDocument.documentElement).getPropertyValue("--note-scratchpad-brush-color").trim() || "#FFFFFF";
    }

    private getBrushSizeFromCSS(): number {
        const val = getComputedStyle(activeDocument.documentElement).getPropertyValue("--note-scratchpad-brush-size").trim();
        const size = parseInt(val, 10);
        return isNaN(size) ? 2 : size;
    }

    private setupCanvas(container: HTMLElement) {
        this.canvas.classList.add("note-scratchpad-canvas");
        this.canvas.tabIndex = 0;
        this.ctx = this.canvas.getContext("2d", { willReadFrequently: true });
        container.appendChild(this.canvas);
        this.applyCanvasBackground();
    }

    /**
     * Shows the pen color, pen size, and background color that belong to the note on
     * screen. A note keeps what it was last drawn or set with; a note without any uses
     * the values chosen most recently.
     */
    private applyNoteColors(): void {
        const saved = this.target ? this.plugin.getNoteColors(this.target.path) : undefined;
        this.brushColor = saved?.pen ?? this.plugin.settings.brushColor ?? this.getBrushColorFromCSS();
        this.backgroundColor = saved?.background ?? this.plugin.settings.canvasBackground;
        this.brushSize = saved?.size ?? this.plugin.settings.brushSize ?? this.getBrushSizeFromCSS();
        this.penSizeInput.value = this.brushSize.toString();
        this.closePalette();
        this.updateSwatches();
        this.applyCanvasBackground();
    }

    /** Records the pen and background on screen as this note's own. */
    private rememberNoteColors(): void {
        if (!this.target) return;
        this.plugin.setNoteColors(this.target.path, {
            pen: this.brushColor,
            background: this.backgroundColor,
            size: this.brushSize,
        });
    }

    /** Colors the drawing surface. The background is not part of the saved drawing. */
    private applyCanvasBackground(): void {
        const color = this.backgroundColor;
        this.canvas.style.setProperty("--note-scratchpad-canvas-background", color);
        // A dark pen cursor on light backgrounds, a light one on dark backgrounds.
        this.canvas.toggleClass("is-light", isLightColor(color));
    }

    private setupCanvasControls(container: HTMLElement) {
        const controls = container.createDiv({ cls: "note-scratchpad-controls" });

        this.controlsEl = controls;

        const penGroup = controls.createDiv({ cls: "note-scratchpad-control-group" });
        setIcon(penGroup.createSpan({ cls: "note-scratchpad-control-icon" }), "pen");
        this.penSwatch = this.createSwatchButton(penGroup, "Pen color", () => ({
            current: this.brushColor,
            pick: (color) => this.setPenColor(color),
        }));

        const sizeSlider = (this.penSizeInput = penGroup.createEl("input", {
            type: "range",
            value: this.brushSize.toString(),
            attr: { min: "1", max: "20", "aria-label": "Pen size" },
        }));
        this.registerDomEvent(sizeSlider, "input", () => {
            this.brushSize = parseInt(sizeSlider.value, 10);
        });
        this.registerDomEvent(sizeSlider, "change", () => {
            this.plugin.settings.brushSize = this.brushSize;
            this.rememberNoteColors();
            void this.plugin.saveSettings();
        });

        const backgroundGroup = controls.createDiv({ cls: "note-scratchpad-control-group" });
        setIcon(backgroundGroup.createSpan({ cls: "note-scratchpad-control-icon" }), "paint-bucket");
        this.backgroundSwatch = this.createSwatchButton(backgroundGroup, "Background color", () => ({
            current: this.backgroundColor,
            pick: (color) => this.setBackgroundColor(color),
        }));

        // A tap or click anywhere outside an open palette closes it.
        this.registerDomEvent(activeDocument, "pointerdown", (evt: PointerEvent) => {
            const target = evt.target as Node | null;
            if (!this.palette || !target) return;
            if (this.palette.el.contains(target) || this.palette.trigger.contains(target)) return;
            this.closePalette();
        });
        this.updateSwatches();

        const actions = controls.createDiv({ cls: "note-scratchpad-control-group" });
        this.undoButton = actions.createEl("button", { attr: { "aria-label": "Undo last stroke or clear" } });
        setIcon(this.undoButton, "undo-2");
        this.registerDomEvent(this.undoButton, "click", () => this.undoStroke());

        const clearButton = actions.createEl("button", { attr: { "aria-label": "Clear drawing" } });
        setIcon(clearButton, "eraser");
        this.registerDomEvent(clearButton, "click", () => this.clearDrawing());
    }

    // ----- Color palette -----

    private setPenColor(color: string): void {
        this.brushColor = color;
        this.plugin.settings.brushColor = color;
        this.updateSwatches();
        this.rememberNoteColors();
        void this.plugin.saveSettings();
    }

    private setBackgroundColor(color: string): void {
        this.backgroundColor = color;
        this.plugin.settings.canvasBackground = color;
        this.updateSwatches();
        this.applyCanvasBackground();
        this.rememberNoteColors();
        void this.plugin.saveSettings();
        // The saved picture includes the background, so save it again in the new color.
        if (this.hasDrawing()) this.markDrawingDirty();
    }

    private updateSwatches(): void {
        this.penSwatch.style.setProperty("--note-scratchpad-swatch", this.brushColor);
        this.backgroundSwatch.style.setProperty("--note-scratchpad-swatch", this.backgroundColor);
    }

    /** A round button showing a color; pressing it opens the palette to change that color. */
    private createSwatchButton(
        parent: HTMLElement,
        label: string,
        binding: () => { current: string; pick: (color: string) => void }
    ): HTMLButtonElement {
        const button = parent.createEl("button", {
            cls: "note-scratchpad-swatch-button",
            attr: { "aria-label": label, "aria-haspopup": "true" },
        });
        this.registerDomEvent(button, "click", () => {
            if (this.palette?.trigger === button) {
                this.closePalette();
                return;
            }
            const { current, pick } = binding();
            this.openPalette(button, label, current, pick);
        });
        return button;
    }

    /**
     * Opens the color palette above the controls. Choosing a swatch applies it and closes
     * the palette at once; Done, Escape, or a tap outside closes it too.
     */
    private openPalette(
        trigger: HTMLElement,
        label: string,
        current: string,
        pick: (color: string) => void
    ): void {
        this.closePalette();
        const el = this.controlsEl.createDiv({
            cls: "note-scratchpad-palette",
            attr: { role: "dialog", "aria-label": label },
        });
        this.palette = { el, trigger };

        const grid = el.createDiv({ cls: "note-scratchpad-palette-grid" });
        let selected: HTMLButtonElement | null = null;
        for (const [name, color] of PALETTE) {
            const swatch = grid.createEl("button", {
                cls: "note-scratchpad-palette-swatch",
                attr: { "aria-label": name },
            });
            swatch.style.setProperty("--note-scratchpad-swatch", color);
            if (color.toLowerCase() === current.toLowerCase()) {
                swatch.addClass("is-selected");
                selected = swatch;
            }
            swatch.addEventListener("click", () => {
                pick(color);
                this.closePalette(true);
            });
        }

        const footer = el.createDiv({ cls: "note-scratchpad-palette-footer" });
        const customLabel = footer.createEl("label", { cls: "note-scratchpad-palette-custom", text: "Other" });
        const custom = customLabel.createEl("input", {
            type: "color",
            value: current,
            attr: { "aria-label": `${label}: other color` },
        });
        // The system color chooser is not ours to close, so it only applies the color;
        // the Done button beside it closes the palette.
        custom.addEventListener("input", () => pick(custom.value));
        const done = footer.createEl("button", { text: "Done" });
        done.addEventListener("click", () => this.closePalette(true));

        el.addEventListener("keydown", (evt: KeyboardEvent) => {
            if (evt.key === "Escape") {
                evt.preventDefault();
                evt.stopPropagation();
                this.closePalette(true);
            }
        });

        (selected ?? grid.querySelector("button"))?.focus();
    }

    private closePalette(returnFocus = false): void {
        if (!this.palette) return;
        const { el, trigger } = this.palette;
        this.palette = null;
        el.remove();
        if (returnFocus) trigger.focus();
    }

    /** Takes back the most recent stroke or clear; repeat to step further back. */
    undoStroke(): void {
        if (!this.target || this.canvasIndex <= 0) return;
        // The canvas can only be redrawn while it is showing.
        if (this.activeTab !== "canvas") this.showTab("canvas", false);
        this.undoCanvas();
    }

    canUndoStroke(): boolean {
        return this.target !== null && this.canvasIndex > 0;
    }

    /** Wipes the drawing. The wipe is one more undo step, so it can be taken back. */
    clearDrawing(): void {
        if (!this.target || !this.hasDrawing()) return;
        // The canvas can only be read and redrawn while it is showing.
        if (this.activeTab !== "canvas") this.showTab("canvas", false);
        this.clearCanvasPixels();
        this.saveCanvasSnapshot(true);
        this.markDrawingDirty();
    }

    private clearCanvasPixels(): void {
        if (!this.ctx) return;
        this.ctx.save();
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.ctx.restore();
    }

    private markDrawingDirty(): void {
        this.updateTabIndicators();
        if (!this.target) return;
        this.drawingDirty = true;
        this.debouncedSave();
    }

    private hasDrawing(): boolean {
        return this.canvasIndex >= 0 && this.canvasBlank[this.canvasIndex] === false;
    }

    /** Blank canvas with a single blank undo step. */
    private resetCanvas(): void {
        this.clearCanvasPixels();
        this.canvasHistory = [];
        this.canvasBlank = [];
        this.canvasIndex = -1;
        this.saveCanvasSnapshot(true);
    }

    /** Puts a saved PNG on the canvas as the first undo step. */
    private showDrawing(data: ArrayBuffer, token: number): void {
        this.resetCanvas();
        // Load the strokes stored inside the file. A file without them (saved by an
        // earlier version, or edited elsewhere) is used as it is.
        const strokes = extractLayer(new Uint8Array(data));
        const source = strokes ? toArrayBuffer(strokes) : data;
        const url = URL.createObjectURL(new Blob([source], { type: "image/png" }));
        const img = new Image();
        img.onload = () => {
            URL.revokeObjectURL(url);
            if (token !== this.loadToken || img.width === 0 || img.height === 0) return;
            const temp = createEl("canvas");
            temp.width = img.width;
            temp.height = img.height;
            const tempCtx = temp.getContext("2d");
            if (!tempCtx) return;
            tempCtx.drawImage(img, 0, 0);
            this.canvasHistory = [tempCtx.getImageData(0, 0, temp.width, temp.height)];
            this.canvasBlank = [false];
            this.canvasIndex = 0;
            this.resizeCanvas();
            this.updateTabIndicators();
        };
        img.onerror = () => URL.revokeObjectURL(url);
        img.src = url;
    }

    /**
     * The drawing as a PNG file: the strokes on this note's background color, so the file
     * looks the same wherever it is opened, with the strokes alone stored inside it for
     * the scratchpad to load again.
     */
    private async canvasToPng(): Promise<ArrayBuffer | null> {
        if (this.canvas.width === 0 || this.canvas.height === 0) return null;

        const strokes = await canvasToBytes(this.canvas);
        if (!strokes) return null;

        const flat = createEl("canvas");
        flat.width = this.canvas.width;
        flat.height = this.canvas.height;
        const flatCtx = flat.getContext("2d");
        if (!flatCtx) return toArrayBuffer(strokes);
        flatCtx.fillStyle = this.backgroundColor;
        flatCtx.fillRect(0, 0, flat.width, flat.height);
        flatCtx.drawImage(this.canvas, 0, 0);

        const picture = await canvasToBytes(flat);
        if (!picture) return toArrayBuffer(strokes);
        return toArrayBuffer(embedLayer(picture, strokes));
    }

    private registerDrawingEvents() {
        this.registerDomEvent(this.canvas, "mousedown", this.startDrawing);
        this.registerDomEvent(this.canvas, "mousemove", this.draw);
        this.registerDomEvent(this.canvas, "mouseup", this.stopDrawing);
        this.registerDomEvent(this.canvas, "mouseout", this.stopDrawing);
        this.registerDomEvent(this.canvas, "touchstart", this.startDrawing);
        this.registerDomEvent(this.canvas, "touchmove", this.draw);
        this.registerDomEvent(this.canvas, "touchend", this.stopDrawing);
        this.registerDomEvent(this.canvas, "touchcancel", this.stopDrawing);
    }

    private startDrawing = (e: MouseEvent | TouchEvent) => {
        e.preventDefault();
        if (!this.target) return;
        this.drawing = true;
        this.strokeDrew = false;
        this.canvas.focus();
        const { x, y } = this.getPointerPosition(e);
        this.lastX = x;
        this.lastY = y;
    };

    private draw = (e: MouseEvent | TouchEvent) => {
        e.preventDefault();
        if (!this.drawing || !this.ctx) return;
        const { x, y } = this.getPointerPosition(e);
        this.ctx.strokeStyle = this.brushColor;
        this.ctx.lineWidth = this.brushSize;
        this.ctx.lineCap = "round";
        this.ctx.lineJoin = "round";
        this.ctx.beginPath();
        this.ctx.moveTo(this.lastX, this.lastY);
        this.ctx.lineTo(x, y);
        this.ctx.stroke();
        this.strokeDrew = true;
        this.lastX = x;
        this.lastY = y;
    };

    private stopDrawing = (e: MouseEvent | TouchEvent) => {
        e.preventDefault();
        if (!this.drawing) return;
        this.drawing = false;
        // A tap that left no mark is not a stroke.
        if (!this.strokeDrew) return;
        this.saveCanvasSnapshot();
        this.markDrawingDirty();
        // A drawing keeps the pen and background it was made with, even if never changed here.
        this.rememberNoteColors();
    };

    private getPointerPosition(e: MouseEvent | TouchEvent) {
        const rect = this.canvas.getBoundingClientRect();
        let clientX = 0;
        let clientY = 0;
        if (e instanceof MouseEvent) {
            clientX = e.clientX;
            clientY = e.clientY;
        } else if (e.touches.length > 0) {
            clientX = e.touches[0].clientX;
            clientY = e.touches[0].clientY;
        }
        return { x: clientX - rect.left, y: clientY - rect.top };
    }

    /** Fits the canvas to its box and redraws the current undo step into it. */
    private resizeCanvas() {
        const rect = this.canvas.getBoundingClientRect();
        if (!this.ctx || rect.width === 0 || rect.height === 0) {
            return;
        }

        let snapshot: ImageData | null = null;
        if (this.canvasIndex >= 0 && this.canvasHistory[this.canvasIndex]) {
            snapshot = this.canvasHistory[this.canvasIndex];
        }

        this.ctx.save();
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);

        this.canvas.width = rect.width * window.devicePixelRatio;
        this.canvas.height = rect.height * window.devicePixelRatio;

        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

        if (snapshot) {
            const tempCanvas = createEl("canvas");
            tempCanvas.width = snapshot.width;
            tempCanvas.height = snapshot.height;
            const tempCtx = tempCanvas.getContext("2d");
            if (tempCtx) {
                tempCtx.putImageData(snapshot, 0, 0);
                this.ctx.drawImage(tempCanvas, 0, 0, this.canvas.width, this.canvas.height);
            }
        }

        this.ctx.restore();
        this.ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
    }

    /** Adds the canvas as it is now to the undo stack. `blank` marks an empty canvas. */
    private saveCanvasSnapshot(blank = false): void {
        if (!this.ctx || this.canvas.width === 0 || this.canvas.height === 0) return;

        this.ctx.save();
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        const snapshot = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
        this.ctx.restore();

        if (this.canvasIndex < this.canvasHistory.length - 1) {
            this.canvasHistory = this.canvasHistory.slice(0, this.canvasIndex + 1);
            this.canvasBlank = this.canvasBlank.slice(0, this.canvasIndex + 1);
        }

        this.canvasHistory.push(snapshot);
        this.canvasBlank.push(blank);
        this.canvasIndex = this.canvasHistory.length - 1;

        if (this.canvasHistory.length > MAX_CANVAS_HISTORY_SIZE) {
            this.canvasHistory.shift();
            this.canvasBlank.shift();
            this.canvasIndex--;
        }
    }

    private undoCanvas() {
        if (this.canvasIndex <= 0) return;
        this.canvasIndex--;
        this.resizeCanvas();
        this.markDrawingDirty();
    }

    private redoCanvas() {
        if (this.canvasIndex >= this.canvasHistory.length - 1) return;
        this.canvasIndex++;
        this.resizeCanvas();
        this.markDrawingDirty();
    }

    // ----- Undo / redo keys -----

    private handleUndo(evt: KeyboardEvent) {
        evt.preventDefault();
        const active = activeDocument.activeElement;

        if (active === this.textarea) {
            this.undoText();
        } else if (active === this.canvas) {
            this.undoCanvas();
        }
    }

    private handleRedo(evt: KeyboardEvent) {
        evt.preventDefault();
        const active = activeDocument.activeElement;

        if (active === this.textarea) {
            this.redoText();
        } else if (active === this.canvas) {
            this.redoCanvas();
        }
    }
}

/** True when a "#rrggbb" color is light enough to need dark marks on top of it. */
function isLightColor(hex: string): boolean {
    const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
    if (!match) return false;
    const [r, g, b] = match.slice(1).map((part) => parseInt(part, 16));
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6;
}


function canvasToBytes(canvas: HTMLCanvasElement): Promise<Uint8Array | null> {
    return new Promise((resolve) => {
        canvas.toBlob((blob) => {
            if (!blob) {
                resolve(null);
                return;
            }
            blob.arrayBuffer().then(
                (buffer) => resolve(new Uint8Array(buffer)),
                () => resolve(null)
            );
        }, "image/png");
    });
}

/** The bytes as a buffer of their own, whatever larger buffer they came from. */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
    const copy = new Uint8Array(bytes.length);
    copy.set(bytes);
    return copy.buffer;
}

/** Colors offered in the palette, for both pen and background. */
const PALETTE: ReadonlyArray<readonly [string, string]> = [
    ["White", "#ffffff"],
    ["Light gray", "#d0d0d0"],
    ["Gray", "#868e96"],
    ["Dark gray", "#495057"],
    ["Charcoal", "#1b1b1b"],
    ["Cream", "#fdf6e3"],
    ["Brown", "#8b5a2b"],
    ["Red", "#e03131"],
    ["Orange", "#f08c00"],
    ["Yellow", "#ffd43b"],
    ["Green", "#2f9e44"],
    ["Teal", "#0c8599"],
    ["Light blue", "#4dabf7"],
    ["Blue", "#1c4fd8"],
    ["Purple", "#7048e8"],
    ["Pink", "#e64980"],
];
