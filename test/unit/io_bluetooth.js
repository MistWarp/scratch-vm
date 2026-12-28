const {test} = require('node:test');
const assert = require('node:assert/strict');
const BT = require('../../src/io/bt');
const BLE = require('../../src/io/ble');
const Runtime = require('../../src/engine/runtime');

for (const Device of [BT, BLE]) {
    test(`${Device.name} delivers Scratch Link messages and matches replies`, async () => {
        const sent = [];
        const received = [];
        const runtime = new Runtime();
        let deliver;
        runtime.getScratchLinkSocket = () => ({
            open () {},
            setOnOpen () {},
            setOnClose () {},
            setOnError () {},
            setHandleMessage (handle) {
                deliver = handle;
            },
            sendMessage (message) {
                sent.push(message);
            }
        });
        const device = new Device(runtime, 'test', {}, () => {}, null, data => received.push(data.message));
        const notify = (method, params) => deliver({jsonrpc: '2.0', method, params});
        const lists = [];
        runtime.on(Runtime.PERIPHERAL_LIST_UPDATE, list => lists.push(list));
        notify('didDiscoverPeripheral', null);
        notify('didDiscoverPeripheral', {peripheralId: 'device', name: 'test'});
        assert.equal(lists.length, 1);
        assert.equal(lists[0].device.name, 'test');

        const pending = Device === BLE ?
            device.startNotifications(1, 2, data => received.push(data)) :
            device.sendMessage({message: 'AQ=='});
        const method = Device === BLE ? 'characteristicDidChange' : 'didReceiveMessage';
        notify(method, {message: 7});
        notify(method, {message: 'AQ=='});
        assert.deepEqual(received, ['AQ==']);
        deliver({jsonrpc: '2.0', id: sent[0].id, result: 'ok'});
        assert.equal(await pending, 'ok');
        assert.throws(() => deliver({method: 'ping'}), /version/);
    });
}
