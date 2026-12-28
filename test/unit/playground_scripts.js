const assert = require('node:assert/strict');
const fs = require('node:fs');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');

const script = name => fs.readFileSync(require.resolve(`../../dist/src/playground/${name}.js`), 'utf8');

test('benchmark suite executes as a classic script without CommonJS globals', async () => {
    const window = {};
    const suite = {};
    const frame = {contentWindow: {location: {assign: url => {
        frame.url = url;
    }}}};
    window.addEventListener = (name, fn) => {
        window[name] = fn;
    };
    const document = {
        createElement: () => ({appendChild: () => {}}),
        getElementsByTagName: () => [frame],
        getElementsByClassName: () => [{appendChild: element => {
            suite.element = element;
        }}]
    };
    runInNewContext(script('suite'), {window, document, btoa});
    window.onload();
    assert.ok(suite.element);
    assert.strictEqual(frame.url, 'index.html#130041250,0,2000');
    window.message({data: {type: 'BENCH_MESSAGE_COMPLETE', frames: 'bad'}});
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(frame.url, 'index.html#130041250,0,2000');
    const frames = [];
    frames[3] = {name: 'Sequencer.stepThreads#inner', executions: 12, totalTime: 500};
    window.message({data: {type: 'BENCH_MESSAGE_COMPLETE', frames, opcodes: {}}});
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(frame.url, 'index.html#130041250,4000,6000');
});

test('video debug script requests video only from a synthetic navigator', () => {
    const stop = new Error('end of synthetic capture');
    const navigator = {getUserMedia: constraints => {
        assert.strictEqual(constraints.audio, false);
        assert.strictEqual(constraints.video.width.min, 480);
        throw stop;
    }};
    const document = {createElement: () => ({})};
    assert.throws(() => runInNewContext(script('video-sensing'), {navigator, document}), error => error === stop);
});
