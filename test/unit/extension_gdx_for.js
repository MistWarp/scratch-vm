const {test} = require('node:test');
const assert = require('node:assert/strict');
const GdxFor = require('../../src/extensions/scratch3_gdx_for');

test('Go Direct scales force and angular velocity and resets readings', t => {
    const previous = global.window;
    global.window = {clearInterval, setInterval};
    const blocks = new GdxFor({registerPeripheralExtension () {}, currentStepTime: 50});
    const sensor = blocks._peripheral;
    t.after(() => {
        sensor.reset();
        if (previous === undefined) delete global.window;
        else global.window = previous;
    });
    const report = (number, value) => sensor._onSensorValueChanged({number, value});
    report(1, 75);
    assert.equal(sensor.getForce(), 100);
    report(1, -5);
    assert.equal(sensor.getForce(), -10);
    report(2, 3);
    report(3, 4);
    assert.equal(blocks.accelMagnitude(), 5);
    report(5, Math.PI);
    assert.equal(blocks.getSpinSpeed({DIRECTION: 'x'}), -9);
    sensor.reset();
    assert.equal(sensor.getForce(), 0);
    assert.equal(blocks.accelMagnitude(), 0);
});
