const {test} = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('events');
const MakeyMakey = require('../../src/extensions/scratch3_makeymakey');
const RuntimeEvents = require('../../src/engine/runtime-events');

const setup = t => {
    t.mock.timers.enable({apis: ['setInterval', 'setTimeout']});
    const runtime = new EventEmitter();
    runtime.currentStepTime = 30;
    return new MakeyMakey(runtime);
};

test('Makey Makey sequences are shared across hats and expire after 100 ms', t => {
    const blocks = setup(t);
    const check = () => blocks.whenCodePressed({SEQUENCE: 'left UP'});
    const press = key => blocks.runtime.emit(RuntimeEvents.KEY_PRESSED, key);
    assert.equal(check(), false);
    press('left arrow');
    blocks.runtime.emit(RuntimeEvents.PROJECT_STOP_ALL);
    press('up arrow');
    assert.equal(check(), false);
    press('left arrow');
    press('up arrow');
    assert.equal(check(), true);
    t.mock.timers.tick(99);
    assert.equal(blocks.whenCodePressed({SEQUENCE: 'LEFT UP'}), true);
    t.mock.timers.tick(1);
    assert.equal(check(), false);
});

test('Makey Makey hats translate arrow names and alternate frames', t => {
    const blocks = setup(t);
    const util = {ioQuery: (device, method, args) => {
        assert.deepEqual([device, method, args], ['keyboard', 'getKeyIsDown', ['left arrow']]);
        return true;
    }};
    const check = () => blocks.whenMakeyKeyPressed({KEY: 'LEFT'}, util);
    assert.equal(check(), false);
    t.mock.timers.tick(30);
    assert.equal(check(), true);
    t.mock.timers.tick(30);
    assert.equal(check(), false);
});
