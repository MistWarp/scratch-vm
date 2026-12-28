const {test} = require('node:test');
const assert = require('node:assert/strict');
const MicroBit = require('../../src/extensions/scratch3_microbit');

const createBlocks = () => new MicroBit({registerPeripheralExtension () {}});

test('micro:bit encodes text and LED rows with the device command byte', async t => {
    const blocks = createBlocks();
    const writes = [];
    const peripheral = blocks._peripheral;
    const previous = global.window;
    global.window = {setTimeout, clearTimeout};
    t.after(() => {
        if (previous === undefined) delete global.window;
        else global.window = previous;
    });
    peripheral._ble = {
        isConnected: () => true,
        write: async (service, characteristic, data, encoding, withResponse) => {
            assert.equal(encoding, 'base64');
            assert.equal(withResponse, true);
            writes.push(Array.from(Buffer.from(data, encoding)));
        }
    };
    peripheral.displayText('AB');
    await Promise.resolve();
    peripheral.displayMatrix(new Uint8Array([31, 17, 17, 17, 31]));
    await Promise.resolve();
    assert.deepEqual(writes, [[0x81, 65, 66], [0x82, 31, 17, 17, 17, 31]]);
});

test('micro:bit decodes signed tilt, button, touch and gesture data', t => {
    const blocks = createBlocks();
    const previous = global.window;
    global.window = {setTimeout, clearTimeout};
    t.after(() => {
        blocks._peripheral.reset();
        if (previous === undefined) delete global.window;
        else global.window = previous;
    });
    blocks._peripheral._onMessage(Buffer.from([255, 56, 1, 44, 1, 0, 0, 1, 0, 4]).toString('base64'));
    assert.equal(blocks.getTiltAngle({DIRECTION: 'left'}), 20);
    assert.equal(blocks.getTiltAngle({DIRECTION: 'back'}), 30);
    assert.equal(blocks.isButtonPressed({BTN: 'any'}), true);
    assert.equal(blocks.whenPinConnected({PIN: '1'}), 1);
    assert.equal(blocks.whenPinConnected({PIN: 3}), false);
    assert.equal(blocks.whenGesture({GESTURE: 'moved'}), 1);
});
