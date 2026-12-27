const {test} = require('node:test');
const assert = require('node:assert');
const JSZip = require('@turbowarp/jszip');
const {readZipEntry, readZipEntryOnce} = require('../../src/serialization/read-zip-entry');
const validateProject = require('../../src/serialization/validate-project');
const {deserializeCostume} = require('../../src/serialization/deserialize-assets');

const CENTRAL_FILE = [0x50, 0x4b, 1, 2];

const zipWith = async (files, compression = 'DEFLATE') => {
    const zip = new JSZip();
    for (const [name, data] of Object.entries(files)) zip.file(name, data);
    return zip.generateAsync({type: 'uint8array', compression});
};

const stateSize = (bytes, name, size) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < bytes.length - 46; i++) {
        if (!CENTRAL_FILE.every((byte, offset) => bytes[i + offset] === byte)) continue;
        const length = view.getUint16(i + 28, true);
        if (Buffer.from(bytes.subarray(i + 46, i + 46 + length)).toString() === name) {
            view.setUint32(i + 24, size, true);
        }
    }
    return bytes;
};

test('an entry gives the bytes that were zipped', async () => {
    const data = new Uint8Array(200000).map((_, index) => index);
    for (const contents of [data, new Uint8Array(0)]) {
        const zip = await JSZip.loadAsync(await zipWith({a: contents}));
        assert.deepStrictEqual(await readZipEntry(zip.file('a')), contents);
    }
});

test('an entry has a buffer of its own, for decoders that ignore where a view starts', async () => {
    const data = new Uint8Array(500).map((_, index) => index);
    for (const compression of ['STORE', 'DEFLATE']) {
        const zip = await JSZip.loadAsync(await zipWith({before: 'text', a: data, after: 'text'}, compression));
        const bytes = await readZipEntry(zip.file('a'));
        assert.deepStrictEqual(new Uint8Array(bytes.buffer), data);
    }
});

test('an entry stops when it is larger than the zip states', async () => {
    const bytes = stateSize(await zipWith({a: new Uint8Array(200 * 1024 * 1024)}), 'a', 1000);
    const entry = (await JSZip.loadAsync(bytes)).file('a');
    let unzipped = 0;
    const {internalStream} = entry;
    entry.internalStream = type => {
        const stream = internalStream.call(entry, type);
        stream.on('data', chunk => {
            unzipped += chunk.length;
        });
        return stream;
    };
    await assert.rejects(readZipEntry(entry), /larger than it should be/);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.ok(unzipped < 80 * 1024 * 1024, `${unzipped} bytes were unzipped`);
});

test('an entry is unzipped once for every asset made from it', async () => {
    const zip = await JSZip.loadAsync(await zipWith({'a.png': 'picture'}));
    const entry = zip.file('a.png');
    assert.strictEqual(readZipEntryOnce(entry), readZipEntryOnce(entry));

    const read = [];
    const storage = {
        AssetType: {ImageBitmap: {name: 'ImageBitmap'}},
        createAsset: (assetType, dataFormat, data) => {
            read.push(data);
            return {assetId: 'a', dataFormat, data};
        }
    };
    const found = {file: () => entry};
    await Promise.all(['png', 'jpg', 'gif'].map(dataFormat => (
        deserializeCostume({assetId: 'a', dataFormat, name: dataFormat}, {storage}, found)
    )));
    assert.strictEqual(read.length, 3);
    assert.strictEqual(new Set(read).size, 1);
});

test('a project still opens when the zip states another size for its json', async () => {
    const project = {targets: [], monitors: [], extensions: [], meta: {semver: '3.0.0', vm: '0.2.0', agent: ''}};
    const json = JSON.stringify(project);
    for (const size of [1, json.length, json.length * 2]) {
        const bytes = stateSize(await zipWith({'project.json': json}), 'project.json', size);
        const [opened] = await new Promise((resolve, reject) => {
            validateProject(bytes, false, (error, result) => (error ? reject(error) : resolve(result)));
        });
        assert.strictEqual(opened.projectVersion, 3);
    }
});
