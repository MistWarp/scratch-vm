const {test} = require('node:test');
const assert = require('node:assert/strict');
const Boost = require('../../src/extensions/scratch3_boost');

const createHub = () => {
    const blocks = new Boost({on () {}, registerPeripheralExtension () {}});
    const hub = blocks._peripheral;
    const report = bytes => hub._onMessage(Buffer.from(bytes).toString('base64'));
    return {blocks, hub, report};
};

test('BOOST motor rotation waits for completion and decodes signed position', async () => {
    const {blocks, hub, report} = createHub();
    report([6, 0, 4, 0, 1, 0x27]);
    report([8, 0, 0x45, 0, 246, 255, 255, 255]);
    assert.equal(hub.motor(0).position, -10);
    assert.equal(blocks.getMotorPosition({MOTOR_REPORTER_ID: 'A'}), 10);
    const done = blocks.motorOnForRotation({MOTOR_ID: 'A', ROTATION: 1});
    report([5, 0, 0x82, 0, 1]);
    assert.equal(typeof hub.motor(0).pendingRotationPromise, 'function');
    report([5, 0, 0x82, 0, 2]);
    await done;
    assert.equal(hub.motor(0).pendingRotationPromise, null);
});

test('BOOST color samples must agree before a color is reported', () => {
    const {hub, report} = createHub();
    report([6, 0, 4, 1, 1, 0x25]);
    for (let i = 0; i < 5; i++) report([5, 0, 0x45, 1, 9]);
    assert.equal(hub.color, 'none');
    report([5, 0, 0x45, 1, 9]);
    assert.equal(hub.color, 'red');
    report([5, 0, 0x45, 1, 3]);
    assert.equal(hub.color, 'none');
});
