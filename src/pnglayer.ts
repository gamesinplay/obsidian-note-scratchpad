// A scratchpad drawing is saved as an ordinary PNG that shows the pen strokes on the
// note's background color, so it looks right anywhere it is opened. The strokes alone
// (on a transparent background) are tucked inside the same file as an extra PNG chunk,
// which image viewers ignore. That is what the scratchpad loads, so the background can
// still be changed later. Nothing here touches Obsidian or the DOM.

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * Chunk type for the strokes layer. The letter cases follow the PNG rules for a
 * private chunk that viewers may skip and editors may copy: ancillary, private,
 * reserved, safe-to-copy.
 */
const LAYER_CHUNK = "nsLy";

let crcTable: Uint32Array | null = null;

function crc32(bytes: Uint8Array): number {
    if (!crcTable) {
        crcTable = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) {
                c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            }
            crcTable[n] = c >>> 0;
        }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
        crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

export function isPng(bytes: Uint8Array): boolean {
    if (bytes.length < PNG_SIGNATURE.length) return false;
    return PNG_SIGNATURE.every((value, index) => bytes[index] === value);
}

function readUint32(bytes: Uint8Array, offset: number): number {
    return (
        ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
    );
}

function writeUint32(bytes: Uint8Array, offset: number, value: number): void {
    bytes[offset] = (value >>> 24) & 0xff;
    bytes[offset + 1] = (value >>> 16) & 0xff;
    bytes[offset + 2] = (value >>> 8) & 0xff;
    bytes[offset + 3] = value & 0xff;
}

function chunkType(bytes: Uint8Array, offset: number): string {
    return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

/** Finds a chunk by type. Returns where the chunk starts and where its data lies. */
function findChunk(
    png: Uint8Array,
    type: string
): { start: number; dataStart: number; dataLength: number } | null {
    if (!isPng(png)) return null;
    let offset = PNG_SIGNATURE.length;
    // Each chunk is: 4-byte length, 4-byte type, data, 4-byte checksum.
    while (offset + 12 <= png.length) {
        const dataLength = readUint32(png, offset);
        const dataStart = offset + 8;
        if (dataStart + dataLength + 4 > png.length) return null;
        if (chunkType(png, offset + 4) === type) return { start: offset, dataStart, dataLength };
        offset = dataStart + dataLength + 4;
    }
    return null;
}

/**
 * Returns a copy of `png` with `layer` stored inside it, just before the final chunk.
 * If the picture is not a well-formed PNG it is returned unchanged.
 */
export function embedLayer(png: Uint8Array, layer: Uint8Array): Uint8Array {
    const end = findChunk(png, "IEND");
    if (!end) return png;

    const chunk = new Uint8Array(12 + layer.length);
    writeUint32(chunk, 0, layer.length);
    for (let i = 0; i < 4; i++) chunk[4 + i] = LAYER_CHUNK.charCodeAt(i);
    chunk.set(layer, 8);
    // The checksum covers the type and the data, not the length.
    writeUint32(chunk, 8 + layer.length, crc32(chunk.subarray(4, 8 + layer.length)));

    const result = new Uint8Array(png.length + chunk.length);
    result.set(png.subarray(0, end.start), 0);
    result.set(chunk, end.start);
    result.set(png.subarray(end.start), end.start + chunk.length);
    return result;
}

/** Returns the strokes layer stored in `png`, or null when there is none. */
export function extractLayer(png: Uint8Array): Uint8Array | null {
    const found = findChunk(png, LAYER_CHUNK);
    if (!found) return null;
    const layer = png.slice(found.dataStart, found.dataStart + found.dataLength);
    return isPng(layer) ? layer : null;
}
