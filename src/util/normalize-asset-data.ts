const isUnknownArray: (value: unknown) => value is unknown[] = Array.isArray;
const isByteArray = (value: unknown): value is number[] =>
    isUnknownArray(value) && value.every((byte: unknown) =>
        typeof byte === 'number' && Number.isInteger(byte) && byte >= 0 && byte <= 255);

/**
 * Convert binary data from extensions and other realms to types JSZip accepts.
 * Preserve view boundaries, including DataViews and typed-array subarrays.
 * @param {*} data Asset contents
 * @param {string} fileName Asset name for diagnostics
 * @returns {*} Supported ZIP contents
 */
function normalizeAssetData (data: Uint8Array, fileName: string): Uint8Array;
function normalizeAssetData (data: unknown, fileName: string): Uint8Array | Blob | string | unknown[];
function normalizeAssetData (data: unknown, fileName: string): Uint8Array | Blob | string | unknown[] {
    if (data instanceof Uint8Array) return data;
    if (ArrayBuffer.isView(data)) {
        return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }
    const type = Object.prototype.toString.call(data);
    if (type === '[object ArrayBuffer]' || type === '[object SharedArrayBuffer]') {
        return new Uint8Array(data as ArrayBufferLike);
    }
    if (typeof data === 'string' || isUnknownArray(data) || type === '[object Blob]' || type === '[object File]') {
        return data as Blob | string | unknown[];
    }
    if (type === '[object Object]' && data && typeof data === 'object' &&
        'type' in data && data.type === 'Buffer' && 'data' in data && isByteArray(data.data)) {
        return new Uint8Array(data.data);
    }
    // Never silently omit an asset from a saved project.
    throw new TypeError(`Cannot save asset '${fileName}': unsupported asset data ${type}`);
}

export = normalizeAssetData;
