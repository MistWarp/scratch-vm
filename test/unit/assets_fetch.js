const {test} = require('node:test');
const assert = require('node:assert/strict');
const Assets = require('../../src/blocks/scratch3_assets');

test('denied custom asset URLs never fetch or replace project data', async t => {
    const requests = [];
    const writes = [];
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('unexpected'));
    const blocks = new Assets({
        extensionManager: {securityManager: {canFetch: async url => {
            requests.push(url);
            return false;
        }}},
        assetManager: {getAsset: () => null, createAsset: (...args) => writes.push(args)}
    });
    await blocks.set({ASSET: 'notes.txt', FORMAT: 'url', VALUE: 'https://example.org/files/../notes.txt'});
    assert.deepEqual(requests, ['https://example.org/notes.txt']);
    assert.equal(fetch.mock.callCount(), 0);
    assert.deepEqual(writes, []);
    await blocks.set({ASSET: 'notes.txt', FORMAT: 'url', VALUE: 'data:text/plain;base64,SGk='});
    assert.deepEqual(writes, [['notes.txt', new Uint8Array([72, 105]), 'txt']]);
    assert.equal(fetch.mock.callCount(), 0);
});
