// Pure path helpers. Nothing here touches Obsidian, so it can be tested on its own.

export const DEFAULT_FOLDER = "Scratchpads";
export const PAD_SUFFIX = " scratchpad";

/** Normalises the folder setting; an empty value falls back to the default folder. */
export function cleanFolder(folder: string): string {
    const cleaned = (folder ?? "")
        .replace(/\\/g, "/")
        .split("/")
        .map((part) => part.trim())
        .filter((part) => part.length > 0)
        .join("/");
    return cleaned || DEFAULT_FOLDER;
}

export function isInFolder(path: string, folder: string): boolean {
    const root = cleanFolder(folder);
    return path === root || path.startsWith(root + "/");
}

/**
 * A note at "Daily/261218.md" keeps its scratchpad at
 * "<folder>/Daily/261218 scratchpad" (+ ".md" for text, ".png" for the drawing).
 * The note's own folders are mirrored so two notes with the same name never share a pad,
 * and the suffix keeps the pad from competing with the note for [[links]].
 */
export function padBasePath(folder: string, notePath: string): string {
    const withoutExtension = notePath.replace(/\.md$/i, "");
    return `${cleanFolder(folder)}/${withoutExtension}${PAD_SUFFIX}`;
}

export function padTextPath(folder: string, notePath: string): string {
    return padBasePath(folder, notePath) + ".md";
}

export function padDrawingPath(folder: string, notePath: string): string {
    return padBasePath(folder, notePath) + ".png";
}

export function parentPath(path: string): string {
    const index = path.lastIndexOf("/");
    return index === -1 ? "" : path.slice(0, index);
}

/**
 * Whether a note is a daily note, judged by the Daily Notes core plugin's folder and
 * date format. `isValidDate` does the strict date parsing (moment in the plugin).
 */
export function matchesDailyFormat(
    notePath: string,
    dailyFolder: string,
    format: string,
    isValidDate: (value: string, format: string) => boolean
): boolean {
    if (!/\.md$/i.test(notePath)) return false;
    let relative = notePath.replace(/\.md$/i, "");
    const folder = (dailyFolder ?? "")
        .replace(/\\/g, "/")
        .split("/")
        .filter((part) => part.length > 0)
        .join("/");
    if (folder) {
        if (!relative.startsWith(folder + "/")) return false;
        relative = relative.slice(folder.length + 1);
    }
    return isValidDate(relative, format || "YYYY-MM-DD");
}
