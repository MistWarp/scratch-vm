const {test} = require('node:test');
const assert = require('node:assert/strict');
const WeDo = require('../../src/extensions/scratch3_wedo2');

test('WeDo attachment and Stop preserve motor port, power and limiter commands', () => {
    const blocks = new WeDo({on () {}, registerPeripheralExtension () {}});
    const hub = blocks._peripheral;
    const commands = [];
    hub.send = (characteristic, data, limited) => commands.push({data, limited});
    const report = data => hub._onMessage(Buffer.from(data).toString('base64'));
    report([2, 1, 0, 1]);
    const motor = hub.motor(1);
    motor.power = 50;
    motor.direction = -1;
    motor.turnOn();
    assert.deepEqual(commands[0].data, [2, 1, 1, -65]);
    hub.stopAllMotors();
    assert.equal(motor.isOn, false);
    assert.equal(commands[1].limited, false);
    report([2, 0]);
    assert.equal(hub.motor(1), null);
});

test('WeDo tilt reports use signed angles and detach clears both axes', () => {
    const blocks = new WeDo({on () {}, registerPeripheralExtension () {}});
    const hub = blocks._peripheral;
    hub._ble = {isConnected: () => false, startNotifications () {}};
    const report = data => hub._onMessage(Buffer.from(data).toString('base64'));
    report([1, 1, 0, 34]);
    report([0, 1, 236, 30]);
    assert.equal(blocks.getTiltAngle({TILT_DIRECTION: 'left'}), 20);
    assert.equal(blocks.getTiltAngle({TILT_DIRECTION: 'down'}), 30);
    report([1, 0]);
    assert.equal(hub.tiltX, 0);
    assert.equal(hub.tiltY, 0);
});
