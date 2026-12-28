const {test} = require('node:test');
const assert = require('node:assert/strict');
const Adapter = require('../../src/extensions/scratch3_gdx_for/scratch-link-device-adapter');
const MistWarp = require('../../src/extensions/tw');
const Patching = require('../../src/extensions/mistwarp_patching');

test('Scratch Link sends raw command bytes and returns notification bytes as a DataView', async () => {
    let notify;
    const adapter = new Adapter({
        write: (...args) => {
            assert.deepEqual(args, ['service', 'command', 'AP8B', 'base64']);
            return Promise.resolve('sent');
        },
        startNotifications: (service, characteristic, callback) => {
            assert.equal(service, 'service');
            assert.equal(characteristic, 'response');
            notify = callback;
            return Promise.resolve('ready');
        }
    }, {service: 'service', commandChar: 'command', responseChar: 'response'});
    const bytes = new Uint8Array([45, 0, 255, 1, 32]);
    assert.equal(await adapter.writeCommand(bytes.subarray(1, 4)), 'sent');
    let response;
    assert.equal(await adapter.setup({onResponse: view => {
        response = view;
    }}), 'ready');
    notify('AP8B');
    assert.ok(response instanceof DataView);
    assert.deepEqual([...new Uint8Array(response.buffer)], [0, 255, 1]);
});

test('MistWarp queries the keyboard and converts the mouse button before querying', () => {
    const blocks = new MistWarp({});
    const util = {ioQuery: (...args) => args};
    assert.deepEqual(blocks.getLastKeyPressed({}, util), ['keyboard', 'getLastKeyPressed']);
    assert.deepEqual(blocks.getButtonIsDown({MOUSE_BUTTON: '2'}, util), ['mouse', 'getButtonIsDown', [2]]);
});

test('interpreted patching blocks warn once and return an empty string', () => {
    const target = {};
    const errors = [];
    const blocks = new Patching({emitCompileError: (...args) => errors.push(args)});
    assert.equal(blocks.unsupported({}, {target}), '');
    assert.equal(blocks.unsupported({}, {target}), '');
    assert.equal(errors.length, 1);
    assert.equal(errors[0][0], target);
    assert.match(errors[0][1].message, /require the compiler/);
});
