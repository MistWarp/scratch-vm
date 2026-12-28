interface ZipEntry {
    name: string;
    _data?: {uncompressedSize?: number};
    async (type: 'uint8array'): Promise<Uint8Array>;
    internalStream (type: 'uint8array'): {
        on (event: 'data', handler: (chunk: Uint8Array) => void): void;
        on (event: 'error', handler: (error: unknown) => void): void;
        on (event: 'end', handler: () => void): void;
        pause (): void;
        resume (): void;
    };
}

const readZipEntry = function (entry: ZipEntry, maxBytes?: number) {
    const stated = entry._data && entry._data.uncompressedSize;
    const limit = typeof maxBytes === 'number' ? maxBytes : stated;
    if (typeof limit !== 'number') return entry.async('uint8array');
    return new Promise<Uint8Array>((resolve, reject) => {
        const chunks: Uint8Array[] = [];
        let size = 0;
        const stream = entry.internalStream('uint8array');
        stream.on('data', chunk => {
            size += chunk.length;
            if (size > limit) {
                stream.pause();
                chunks.length = 0;
                reject(new Error(`Corrupted zip: ${entry.name.slice(0, 100)} is larger than it should be`));
                return;
            }
            chunks.push(chunk);
        });
        stream.on('error', reject);
        stream.on('end', () => {
            const bytes = new Uint8Array(size);
            let offset = 0;
            for (const chunk of chunks) {
                bytes.set(chunk, offset);
                offset += chunk.length;
            }
            resolve(bytes);
        });
        stream.resume();
    });
};

const readFiles = new WeakMap<ZipEntry, Promise<Uint8Array>>();

const readZipEntryOnce = function (entry: ZipEntry) {
    let bytes = readFiles.get(entry);
    if (!bytes) {
        bytes = readZipEntry(entry);
        readFiles.set(entry, bytes);
        bytes.catch(() => readFiles.delete(entry));
    }
    return bytes;
};

export = {readZipEntry, readZipEntryOnce};
