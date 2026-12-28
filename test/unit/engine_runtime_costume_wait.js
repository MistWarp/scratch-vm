const {test} = require('node:test');
const assert = require('node:assert');
const Runtime = require('../../src/engine/runtime');
const FakeRenderer = require('../fixtures/fake-renderer');

const setup = waitingSkinCount => {
    const runtime = new Runtime();
    const renderer = new FakeRenderer();
    let fullSpeed = 0;
    let steps = 0;
    renderer.waitingSkinCount = waitingSkinCount;
    renderer.loadWaitingSkins = () => fullSpeed++;
    renderer.draw = () => {};
    runtime.attachRenderer(renderer);
    runtime.sequencer.stepThreads = () => {
        steps++;
        return [];
    };
    const events = [];
    runtime.on(Runtime.WAITING_FOR_COSTUMES, waiting => events.push(waiting));
    return {runtime, renderer, events, counts: () => ({fullSpeed, steps})};
};

test('an idle project lets costumes load in the background', () => {
    const {runtime, events, counts} = setup(3);
    runtime._step();
    assert.deepStrictEqual(counts(), {fullSpeed: 0, steps: 1});
    runtime.threads = [{updateMonitor: true}];
    runtime._scriptsWaitForCostumes();
    assert.deepStrictEqual(counts(), {fullSpeed: 0, steps: 1});
    assert.deepStrictEqual(events, []);
});

test('scripts wait until every costume is loaded', () => {
    const {runtime, renderer, events, counts} = setup(3);
    runtime._updateGlows = () => {};
    runtime.threads = [{updateMonitor: false}];
    runtime._step();
    runtime._step();
    assert.strictEqual(counts().steps, 0);
    assert.ok(counts().fullSpeed > 0);
    assert.strictEqual(runtime.waitingForCostumes, true);

    renderer.waitingSkinCount = 0;
    runtime._step();
    assert.strictEqual(counts().steps, 1);
    assert.deepStrictEqual(events, [true, false]);
});

test('the timer starts when a waiting green flag starts', () => {
    const {runtime, renderer} = setup(3);
    let resets = 0;
    runtime.ioDevices.clock.resetProjectTimer = () => resets++;
    runtime._updateGlows = () => {};
    runtime.greenFlag();
    assert.strictEqual(resets, 1);
    runtime.threads = [{updateMonitor: false}];
    runtime._step();
    assert.strictEqual(resets, 1);
    renderer.waitingSkinCount = 0;
    runtime._step();
    runtime._step();
    assert.strictEqual(resets, 2);
});

test('a green flag waits at full speed even when no script starts with it', () => {
    const {runtime, renderer, events, counts} = setup(3);
    const order = [];
    runtime.ioDevices.clock.resetProjectTimer = () => order.push('timer');
    runtime._hats = {event_whengreaterthan: {edgeActivated: true}};
    runtime.greenFlag();
    runtime.startHats = hat => order.push(hat);
    runtime._step();
    assert.ok(counts().fullSpeed > 0);
    renderer.waitingSkinCount = 0;
    const {stepThreads} = runtime.sequencer;
    runtime.sequencer.stepThreads = () => {
        order.push('scripts run');
        return stepThreads();
    };
    runtime._step();
    assert.deepStrictEqual(order, ['timer', 'event_whengreaterthan', 'timer', 'scripts run']);
    assert.deepStrictEqual(events, [true, false]);
});

test('stopping a waiting green flag goes back to loading in the background', () => {
    const {runtime, events, counts} = setup(3);
    runtime.greenFlag();
    runtime._step();
    runtime.stopAll();
    const before = counts().fullSpeed;
    runtime._step();
    assert.strictEqual(counts().fullSpeed, before);
    assert.deepStrictEqual(events, [true, false]);
});

test('stopping ends the wait', () => {
    const {runtime, events} = setup(3);
    runtime._updateGlows = () => {};
    runtime.threads = [{updateMonitor: false}];
    runtime._step();
    runtime.sequencer.activeThread = null;
    runtime.stopAll();
    runtime._step();
    assert.deepStrictEqual(events, [true, false]);
});

test('a renderer without a waiting list never holds scripts', () => {
    const {runtime, counts} = setup(0);
    delete runtime.renderer.waitingSkinCount;
    delete runtime.renderer.loadWaitingSkins;
    runtime._updateGlows = () => {};
    runtime.threads = [{updateMonitor: false}];
    runtime._step();
    assert.strictEqual(counts().steps, 1);
});

test('hats that are checked every frame begin once costumes are loaded', () => {
    const {runtime, renderer, events} = setup(3);
    const started = [];
    runtime._hats = {event_whengreaterthan: {edgeActivated: true}, event_whenflagclicked: {}};
    runtime.startHats = hat => started.push(hat);
    runtime._step();
    assert.deepStrictEqual(started, []);
    renderer.waitingSkinCount = 0;
    runtime._step();
    assert.deepStrictEqual(started, ['event_whengreaterthan']);
    assert.deepStrictEqual(events, []);
});
