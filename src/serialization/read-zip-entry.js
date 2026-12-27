const readZipEntry = function (entry, maxBytes) {
    const stated = entry._data && entry._data.uncompressedSize;
    const limit = typeof maxBytes === 'number' ? maxBytes : stated;
    if (typeof limit !== 'number') return entry.async('uint8array');
    return new Promise((resolve, reject) => {
        const chunks = [];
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
            if (chunks.length === 1) {
                resolve(chunks[0]);
                return;
            }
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

const readFiles = new WeakMap();

const readZipEntryOnce = function (entry) {
    let bytes = readFiles.get(entry);
    if (!bytes) {
        bytes = readZipEntry(entry);
        readFiles.set(entry, bytes);
        bytes.catch(() => readFiles.delete(entry));
    }
    return bytes;
};

module.exports = {readZipEntry, readZipEntryOnce};
