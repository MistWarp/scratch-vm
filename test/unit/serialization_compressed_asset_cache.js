const test = require('node:test');
const assert = require('node:assert');
const JSZip = require('@turbowarp/jszip');
const reuseCompressedAsset = require('../../src/serialization/compressed-asset-cache');

const save = async (data, Zip = JSZip, reuse = reuseCompressedAsset) => {
    const zip = new Zip();
    zip.file('a.svg', data, {date: new Date(1591657163000), compression: 'DEFLATE'});
    reuse(zip.files['a.svg'], data);
    const result = await zip.generateAsync({type: 'uint8array'});
    return {zip, result, reused: Boolean(zip.files['a.svg']._data.compressedContent)};
};

const svg = text => new TextEncoder().encode(`<svg>${text.repeat(20000)}</svg>`);

test('later saves reuse the deflated bytes and write the same archive', async () => {
    const data = svg('abcdefg');
    const first = await save(data);
    const second = await save(data);
    const third = await save(data);
    assert.equal(first.reused, false);
    assert.equal(third.reused, true);
    assert.deepStrictEqual(second.result, first.result);
    assert.deepStrictEqual(third.result, first.result);
    assert.deepStrictEqual(await third.zip.file('a.svg').async('uint8array'), data);
    const loaded = await JSZip.loadAsync(third.result, {checkCRC32: true});
    assert.deepStrictEqual(await loaded.file('a.svg').async('uint8array'), data);
});

test('replaced asset contents are compressed again', async () => {
    await save(svg('first'));
    const data = svg('second');
    const {result, reused} = await save(data);
    assert.equal(reused, false);
    const loaded = await JSZip.loadAsync(result, {checkCRC32: true});
    assert.deepStrictEqual(await loaded.file('a.svg').async('uint8array'), data);
});
