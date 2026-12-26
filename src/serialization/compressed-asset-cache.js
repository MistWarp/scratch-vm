const JSZip = require('@turbowarp/jszip');

const cache = new WeakMap();
let compressedPrototype = null;
let probe = null;

const findCompressedPrototype = () => {
    if (probe) return;
    probe = new JSZip().file('a', 'a')
        .generateAsync({type: 'uint8array'})
        .then(data => JSZip.loadAsync(data))
        .then(zip => {
            compressedPrototype = Object.getPrototypeOf(zip.files.a._data);
        })
        .catch(() => {});
};

const concatenate = chunks => {
    const result = new Uint8Array(chunks.reduce((length, chunk) => length + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.length;
    }
    return result;
};

const rememberCompression = (file, data) => {
    const compressWorker = file._compressWorker;
    file._compressWorker = function (compression, compressionOptions) {
        const worker = compressWorker.call(this, compression, compressionOptions);
        const chunks = [];
        worker.on('data', chunk => chunks.push(chunk.data));
        worker.on('end', () => {
            const {crc32, uncompressedSize} = worker.streamInfo;
            const compressedContent = concatenate(chunks);
            cache.set(data, {
                compressedContent,
                compressedSize: compressedContent.length,
                crc32,
                uncompressedSize,
                compression: worker.streamInfo.compression
            });
        });
        return worker;
    };
};

const reuseCompressedAsset = (file, data) => {
    if (!(data instanceof Uint8Array) || typeof file._compressWorker !== 'function') return;
    findCompressedPrototype();
    const cached = cache.get(data);
    if (!cached) {
        rememberCompression(file, data);
    } else if (compressedPrototype) {
        file._data = Object.assign(Object.create(compressedPrototype), cached);
        file._dataBinary = true;
    }
};

module.exports = reuseCompressedAsset;
