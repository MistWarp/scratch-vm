const {test} = require('node:test');
const assert = require('node:assert');

// Simulate the network being down or filtered
// Run this before fetch-with-timeout.js is gets loaded.
global.fetch = () => Promise.reject(new Error('Simulated network error'));

const Scratch3TranslateBlocks = require('../../src/extensions/scratch3_translate/index');

// Node 21 and later defines a navigator object, but we want to override that for the test
Object.defineProperty(global, 'navigator', {
    value: {
        language: 'en-US'
    }
});

// Translate tries to access AbortController from window, but does not require it to exist.
global.window = {};

test('translate returns original string on network error', async () => {
    const extension = new Scratch3TranslateBlocks();
    const message = await extension.getTranslate({WORDS: 'My message 123123', LANGUAGE: 'es'});
    assert.strictEqual(message, 'My message 123123');
});

test('translate bypasses numeric input and caches a successful request', async t => {
    const requests = require('../../src/util/fetch-with-timeout');
    t.after(() => requests.setFetch(global.fetch));
    const urls = [];
    requests.setFetch(url => {
        urls.push(url);
        return Promise.resolve({text: () => Promise.resolve('{"result":"hola"}')});
    });
    const extension = new Scratch3TranslateBlocks();
    assert.strictEqual(await extension.getTranslate({WORDS: 123, LANGUAGE: 'es'}), 123);
    const input = {WORDS: 'hello & hi', LANGUAGE: 'es'};
    assert.strictEqual(await extension.getTranslate(input), 'hola');
    assert.strictEqual(extension.getTranslate(input), 'hola');
    assert.strictEqual(urls.length, 1);
    assert.strictEqual(new URL(urls[0]).searchParams.get('text'), input.WORDS);
});

test('translate retries after a malformed response', async t => {
    const requests = require('../../src/util/fetch-with-timeout');
    t.after(() => requests.setFetch(global.fetch));
    const responses = ['{"error":"try again"}', '{"result":"hola"}'];
    requests.setFetch(() => Promise.resolve({text: () => Promise.resolve(responses.shift())}));
    const extension = new Scratch3TranslateBlocks();
    const input = {WORDS: 'hello', LANGUAGE: 'es'};
    assert.strictEqual(await extension.getTranslate(input), 'hello');
    assert.strictEqual(await extension.getTranslate(input), 'hola');
});
