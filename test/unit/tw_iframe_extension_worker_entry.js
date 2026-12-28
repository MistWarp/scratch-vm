const {test} = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const nodeVM = require('vm');

const source = fs.readFileSync(
    require.resolve('../../dist/src/extension-support/tw-iframe-extension-worker-entry'), 'utf8'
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

test('the iframe loader exports the bundled worker as CommonJS text', () => {
    const {pitch} = require('../../src/extension-support/tw-load-script-as-plain-text');
    const script = 'self.postMessage("worker");\n';
    const compiler = {
        hooks: {compilation: {tap () {}}, make: {tapAsync () {}}},
        runAsChild (done) {
            done(null, [{files: ['worker.js']}], {assets: {'worker.js': {source: () => script}}});
        }
    };
    let generated;
    pitch.call({
        target: 'web',
        context: __dirname,
        cacheable () {},
        async: () => (error, text) => {
            assert.ifError(error);
            generated = text;
        },
        _compilation: {createChildCompiler: () => compiler}
    }, 'entry.js');
    const context = {module: {exports: {}}};
    nodeVM.runInNewContext(generated, context);
    assert.strictEqual(context.module.exports, script);
});
