interface CompressionInfo {
    crc32: number;
    uncompressedSize: number;
    compression: object;
}
interface CompressionWorker {
    streamInfo: CompressionInfo;
    on (event: 'data', handler: (chunk: {data: Uint8Array}) => void): void;
    on (event: 'end', handler: () => void): void;
}
interface ZipFile {
    _compressWorker (compression: object, options: unknown): CompressionWorker;
    _data: object;
    _dataBinary: boolean;
}
interface Zip {
    file (name: string, content: string): Zip;
    generateAsync (options: {type: 'uint8array'}): Promise<Uint8Array>;
    files: Record<string, ZipFile>;
}
declare function require (name: '@turbowarp/jszip'): {
    new (): Zip;
    loadAsync (data: Uint8Array): Promise<Zip>;
};

const JSZip = require('@turbowarp/jszip');

const cache = new WeakMap<Uint8Array, CompressionInfo & {
    compressedContent: Uint8Array;
    compressedSize: number;
}>();
let compressedPrototype: object | null = null;
let probe: Promise<void> | null = null;

const findCompressedPrototype = () => {
    if (probe) return;
    probe = new JSZip().file('a', 'a')
        .generateAsync({type: 'uint8array'})
        .then(data => JSZip.loadAsync(data))
        .then(zip => {
            compressedPrototype = Reflect.getPrototypeOf(zip.files.a._data);
        })
        .catch(() => {});
};

const concatenate = (chunks: Uint8Array[]) => {
    const result = new Uint8Array(chunks.reduce((length, chunk) => length + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.length;
    }
    return result;
};

const rememberCompression = (file: ZipFile, data: Uint8Array) => {
    const compressWorker = file._compressWorker;
    file._compressWorker = function (compression, compressionOptions) {
        const worker = compressWorker.call(this, compression, compressionOptions);
        const chunks: Uint8Array[] = [];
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

const reuseCompressedAsset = (file: ZipFile, data: unknown) => {
    if (!(data instanceof Uint8Array) || typeof file._compressWorker !== 'function') return;
    findCompressedPrototype();
    const cached = cache.get(data);
    if (!cached) {
        rememberCompression(file, data);
    } else if (compressedPrototype) {
        const target: unknown = Object.create(compressedPrototype);
        if (!target || typeof target !== 'object') throw new TypeError('Expected a compressed object');
        file._data = Object.assign(target, cached);
        file._dataBinary = true;
    }
};

export = reuseCompressedAsset;
