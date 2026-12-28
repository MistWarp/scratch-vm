const {test} = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const vm = require('vm');
const source = fs.readFileSync(require.resolve('../../dist/src/extension-support/extension-worker'), 'utf8');

const startWorker = behavior => {
    let finish;
    const timers = [];
    const errors = new Map();
    const shown = [];
    const result = new Promise(resolve => { finish = resolve; });
    const context = {
        module: {exports: {}},
        exports: {},
        setTimeout: (callback, ms) => {
            timers.push({callback, ms, cleared: false});
            return timers.length;
        },
        clearTimeout: handle => {
            if (timers[handle - 1]) timers[handle - 1].cleared = true;
        },
        self: {
            alert: message => { shown.push(message); },
            prompt: () => 'typed',
            addEventListener: (type, callback) => errors.set(type, callback),
            removeEventListener: type => errors.delete(type)
        },
        document: {
            createElement: () => ({}),
            body: {appendChild: script => Promise.resolve().then(() => behavior({
                script,
                register: object => context.Scratch.extensions.register(object),
                crash: () => errors.get('error')({message: 'Extension requires VM access'}),
                alert: message => context.self.alert(message),
                timeout: () => timers.find(timer => timer.ms === 30000).callback()
            }))}
        }
    };
    const dispatch = {
        waitForConnection: Promise.resolve(),
        setService: () => Promise.resolve(),
        call: (service, method, ...args) => {
            if (method === 'allocateWorker') return Promise.resolve([1, 'https://example.com/extension.js']);
            if (method === 'onWorkerInit') { finish(args); return Promise.resolve(); }
            if (method === 'registerExtensionService') return behavior.registrationError ?
                Promise.reject(new Error('Invalid extension metadata')) : Promise.resolve();
            return Promise.resolve();
        }
    };
    context.global = context;
    context.require = name => ({
        './tw-extension-api-common': {},
        './tw-scratchx-compatibility-layer': () => ({}),
        '../dispatch/worker-dispatch': dispatch,
        '../util/log': {error: () => {}},
        './tw-extension-worker-context': {isWorker: false},
        './tw-l10n': () => () => '',
        './tw-console-capture': require('../../src/extension-support/tw-console-capture'),
        './tw-load-script-element': url => new Promise((resolve, reject) => {
            const script = context.document.createElement('script');
            script.onload = () => resolve();
            script.onerror = () => reject(new Error(`${url} could not be loaded`));
            script.src = url;
            context.document.body.appendChild(script);
        })
    })[name];
    vm.runInNewContext(source, context);
    const fire = async ms => {
        for (let i = 0; i < 20 && !timers.some(timer => timer.ms === ms); i++) await new Promise(setImmediate);
        const timer = timers.find(candidate => candidate.ms === ms);
        if (timer && !timer.cleared) timer.callback();
    };
    return {result, errors, fire, shown, context, timers};
};

test('a script which loads without registering fails instead of hanging', async () => {
    const worker = startWorker(({script, timeout}) => { script.onload(); setImmediate(timeout); });
    const [, error] = await worker.result;
    assert.match(error, /did not finish registering/);
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(worker.errors.size, 0, 'startup error listener removed');
});

test('a runtime error before registration reaches the host', async () => {
    const worker = startWorker(({script, crash}) => { crash(); script.onload(); });
    const [, error] = await worker.result;
    assert.match(error, /requires VM access/);
});

test('registration rejection reaches the host', async () => {
    const behavior = ({script, register}) => { register({}); script.onload(); };
    behavior.registrationError = true;
    const [, error] = await startWorker(behavior).result;
    assert.match(error, /Invalid extension metadata/);
});

test('valid sandboxed extensions still initialize', async () => {
    const [id, error] = await startWorker(({script, register}) => { register({}); script.onload(); }).result;
    assert.strictEqual(id, 1);
    assert.strictEqual(error, undefined);
});

test('a script that never arrives says it did not finish loading', async () => {
    const worker = startWorker(({timeout}) => { timeout(); });
    const [, error] = await worker.result;
    assert.match(error, /did not finish loading/);
});

test('an extension that alerts and stops before registering fails after a short wait', async () => {
    const worker = startWorker(({script, alert}) => {
        alert('Tile Grids must run unsandboxed');
        script.onload();
    });
    await worker.fire(1000);
    const [, error] = await worker.result;
    assert.match(error, /Tile Grids must run unsandboxed/);
});

test('an extension that alerts and then registers still loads', async () => {
    const [, error] = await startWorker(({script, alert, register}) => {
        alert('Welcome');
        register({});
        script.onload();
    }).result;
    assert.strictEqual(error, undefined);
});

test('an extension that alerts and registers a moment later still loads', async () => {
    const worker = startWorker(({script, alert, register}) => {
        alert('Extension v1.2 loaded');
        script.onload();
        setImmediate(() => register({}));
    });
    const [, error] = await worker.result;
    assert.strictEqual(error, undefined);
});

const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise(setImmediate);
};

test('alerts from an extension that loads are shown once it has loaded', async () => {
    let savedAlert;
    const worker = startWorker(({script, alert, register}) => {
        savedAlert = worker.context.self.alert;
        alert('Welcome');
        assert.deepStrictEqual(worker.shown, []);
        register({});
        script.onload();
    });
    await worker.result;
    await settle();
    assert.deepStrictEqual(worker.shown, ['Welcome']);
    worker.context.self.alert('From a block');
    savedAlert('From a saved reference');
    assert.deepStrictEqual(worker.shown, ['Welcome', 'From a block', 'From a saved reference']);
});

test('an alert reported as the load error is not shown a second time', async () => {
    const worker = startWorker(({script, alert}) => {
        alert('Tile Grids must run unsandboxed');
        script.onload();
    });
    await worker.fire(1000);
    await worker.result;
    await settle();
    assert.deepStrictEqual(worker.shown, []);
});

test('an extension that alerts and then crashes reports both', async () => {
    const worker = startWorker(({script, alert, crash}) => {
        alert('Turn off the sandbox first');
        crash();
        script.onload();
    });
    const [, error] = await worker.result;
    assert.strictEqual(error, 'Turn off the sandbox first (Extension requires VM access)');
    assert.deepStrictEqual(worker.shown, []);
});

test('blocks can still alert when another extension in the same script failed', async () => {
    const behavior = ({script, alert, register}) => {
        alert('Welcome');
        register({});
        script.onload();
    };
    behavior.registrationError = true;
    const worker = startWorker(behavior);
    await worker.result;
    await settle();
    worker.context.self.alert('From a block');
    assert.deepStrictEqual(worker.shown, ['From a block']);
});

test('answering a dialog while loading restarts the load timeout', async () => {
    let answer;
    const worker = startWorker(({script, register}) => {
        answer = worker.context.self.prompt('Server?');
        const loadTimers = worker.timers.filter(timer => timer.ms === 30000);
        assert.deepStrictEqual(loadTimers.map(timer => timer.cleared), [true, false]);
        register({});
        script.onload();
    });
    const [, error] = await worker.result;
    await settle();
    assert.strictEqual(error, undefined);
    assert.strictEqual(answer, 'typed');
    assert.ok(worker.timers.every(timer => timer.cleared));
    worker.context.self.prompt('Later?');
    assert.ok(worker.timers.every(timer => timer.cleared));
});
