const {test} = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const nodeVM = require('vm');

const source = fs.readFileSync(
    require.resolve('../../src/extension-support/tw-iframe-extension-worker-entry'), 'utf8'
);

test('a sandboxed extension only takes messages from the page that made it', () => {
    const received = [];
    const parent = {postMessage: () => {}};
    const context = {exports: {}, __WRAPPED_IFRAME_ID__: 'frame', parent};
    context.window = context;
    context.global = context;
    context.require = name => {
        if (name === './extension-worker') context.onmessage = event => received.push(event.data);
        return {};
    };
    nodeVM.runInNewContext(source, context);
    context.onmessage({source: {}, data: 'another extension'});
    context.onmessage({source: null, data: 'no source'});
    context.onmessage({source: parent, data: 'the page'});
    assert.deepStrictEqual(received, ['the page']);
});
