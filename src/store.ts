import { App, TFile, TFolder } from "obsidian";
import { cleanFolder, isInFolder, padDrawingPath, padTextPath, parentPath } from "./paths";

/**
 * Reads and writes each note's scratchpad as ordinary vault files:
 * a markdown file for the text and a PNG for the drawing.
 */
export class PadStore {
    constructor(private app: App, private getFolder: () => string) {}

    get folder(): string {
        return cleanFolder(this.getFolder());
    }

    textPath(notePath: string): string {
        return padTextPath(this.folder, notePath);
    }

    drawingPath(notePath: string): string {
        return padDrawingPath(this.folder, notePath);
    }

    /** True for anything inside the scratchpad folder (pads never get pads of their own). */
    isPadFile(path: string): boolean {
        return isInFolder(path, this.folder);
    }

    async readText(notePath: string): Promise<string> {
        const path = this.textPath(notePath);
        const file = this.app.vault.getAbstractFileByPath(path);
        if (file instanceof TFile) return this.app.vault.read(file);
        // A file that sync has just delivered may not be indexed yet.
        if (await this.app.vault.adapter.exists(path)) return this.app.vault.adapter.read(path);
        return "";
    }

    /** Writes the pad text. An empty pad has no file, so clearing a pad removes its file. */
    async writeText(notePath: string, text: string): Promise<void> {
        const path = this.textPath(notePath);
        const file = this.app.vault.getAbstractFileByPath(path);
        if (text.trim() === "") {
            if (file instanceof TFile) await this.remove(file);
            return;
        }
        if (file instanceof TFile) {
            await this.app.vault.modify(file, text);
            return;
        }
        await this.ensureFolder(parentPath(path));
        try {
            await this.app.vault.create(path, text);
        } catch {
            await this.app.vault.adapter.write(path, text);
        }
    }

    async appendText(notePath: string, addition: string): Promise<void> {
        const current = await this.readText(notePath);
        await this.writeText(notePath, current ? `${current}\n\n${addition}` : addition);
    }

    async readDrawing(notePath: string): Promise<ArrayBuffer | null> {
        const path = this.drawingPath(notePath);
        const file = this.app.vault.getAbstractFileByPath(path);
        if (file instanceof TFile) return this.app.vault.readBinary(file);
        if (await this.app.vault.adapter.exists(path)) return this.app.vault.adapter.readBinary(path);
        return null;
    }

    /** Writes the drawing as a PNG; `null` means the canvas is blank and removes the file. */
    async writeDrawing(notePath: string, data: ArrayBuffer | null): Promise<void> {
        const path = this.drawingPath(notePath);
        const file = this.app.vault.getAbstractFileByPath(path);
        if (data === null) {
            if (file instanceof TFile) await this.remove(file);
            return;
        }
        if (file instanceof TFile) {
            await this.app.vault.modifyBinary(file, data);
            return;
        }
        await this.ensureFolder(parentPath(path));
        try {
            await this.app.vault.createBinary(path, data);
        } catch {
            await this.app.vault.adapter.writeBinary(path, data);
        }
    }

    /** Keeps a pad with its note when the note is renamed or moved. */
    async moveNote(oldNotePath: string, newNotePath: string): Promise<void> {
        const moves: Array<[string, string]> = [
            [this.textPath(oldNotePath), this.textPath(newNotePath)],
            [this.drawingPath(oldNotePath), this.drawingPath(newNotePath)],
        ];
        for (const [from, to] of moves) {
            if (from === to) continue;
            const source = this.app.vault.getAbstractFileByPath(from);
            if (!(source instanceof TFile)) continue;
            const oldParent = source.parent;
            if (this.app.vault.getAbstractFileByPath(to)) {
                // A pad already sits at the new location (written after the rename),
                // so the old copy is the stale one. It goes to the trash, not away for good.
                await this.app.fileManager.trashFile(source);
            } else {
                await this.ensureFolder(parentPath(to));
                await this.app.vault.rename(source, to);
            }
            await this.pruneEmptyFolders(oldParent);
        }
    }

    /** Sends a note's pad to the trash (used when the note itself is deleted). */
    async removeNote(notePath: string): Promise<void> {
        for (const path of [this.textPath(notePath), this.drawingPath(notePath)]) {
            const file = this.app.vault.getAbstractFileByPath(path);
            if (file instanceof TFile) await this.remove(file);
        }
    }

    private async remove(file: TFile): Promise<void> {
        const parent = file.parent;
        // trashFile follows the user's "Deleted files" preference, so this is recoverable.
        await this.app.fileManager.trashFile(file);
        await this.pruneEmptyFolders(parent);
    }

    private async ensureFolder(path: string): Promise<void> {
        if (!path) return;
        let current = "";
        for (const part of path.split("/")) {
            current = current ? `${current}/${part}` : part;
            if (this.app.vault.getAbstractFileByPath(current)) continue;
            try {
                await this.app.vault.createFolder(current);
            } catch {
                // Already exists (for example, created by sync a moment ago).
            }
        }
    }

    /** Removes folders left empty inside the scratchpad folder, never the folder itself. */
    private async pruneEmptyFolders(start: TFolder | null): Promise<void> {
        const root = this.folder;
        let folder = start;
        while (
            folder &&
            folder.path !== root &&
            isInFolder(folder.path, root) &&
            folder.children.length === 0
        ) {
            const parent = folder.parent;
            try {
                await this.app.fileManager.trashFile(folder);
            } catch {
                return;
            }
            folder = parent;
        }
    }
}
