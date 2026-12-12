const {test} = require('node:test');
const assert = require('node:assert');
const VM = require('../../src/virtual-machine');

const tick = () => new Promise(resolve => setTimeout(resolve));

const loadPinnedCopyThatFails = async message => {
    const workers = [];
    class FakeWorker {
        constructor () {
            this.isRemote = true;
            this.sent = [];
            workers.push(this);
        }
        postMessage (data) {
            this.sent.push(data);
        }
        send (data) {
            this.onmessage({data});
        }
        response (responseId) {
            return this.sent.find(sent => sent.responseId === responseId && !sent.service);
        }
    }
    const vm = new VM();
    vm.securityManager.getSandboxMode = () => 'iframe';
    vm.securityManager.rewriteExtensionURL = () => 'https://example.com/pinned-copy.js';
    vm.extensionManager._getWorkerClass = () => Promise.resolve(FakeWorker);
    const failWorker = async worker => {
        worker.send({service: 'extensions', method: 'allocateWorker', responseId: 'a', args: []});
        await tick();
        const [workerId] = worker.response('a').result;
        worker.send({service: 'extensions', method: 'onWorkerInit', responseId: 'i', args: [workerId, message]});
    };
    const loading = vm.extensionManager.loadExtensionURL('https://example.com/original.js').then(
        () => null,
        error => error
    );
    while (!workers.length) await tick();
    await failWorker(workers[0]);
    for (let i = 0; i < 5 && workers.length === 1; i++) await tick();
    if (workers.length > 1) await failWorker(workers[1]);
    const error = await loading;
    vm.quit();
    return {error, attempts: workers.length};
};

test('a pinned copy that never registers is not loaded a second time from the original URL', async () => {
    const {error, attempts} = await loadPinnedCopyThatFails(
        'Error: Extension did not finish registering within 30 seconds: https://example.com/pinned-copy.js'
    );
    assert.match(error.message, /did not finish registering/);
    assert.strictEqual(attempts, 1);
});

test('a pinned copy that fails to load still falls back to the original URL', async () => {
    const {error, attempts} = await loadPinnedCopyThatFails(
        'Error: https://example.com/pinned-copy.js could not be loaded, usually due to a network error'
    );
    assert.ok(error);
    assert.strictEqual(attempts, 2);
});

test('a pinned copy that never finished loading still falls back to the original URL', async () => {
    const {attempts} = await loadPinnedCopyThatFails(
        'Error: Extension did not finish loading within 30 seconds: https://example.com/pinned-copy.js'
    );
    assert.strictEqual(attempts, 2);
});
