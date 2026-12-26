const {test} = require('node:test');
const assert = require('node:assert');
const VM = require('../../src/virtual-machine');
const RuntimeEvents = require('../../src/engine/runtime-events');
const oldCompiler = require('../../src/compiler/old-compiler-compatibility');

const RUN = 'globalThis.__projectCodeRan = (globalThis.__projectCodeRan || 0) + 1;';

const target = (isStage, name, blocks) => ({
    isStage, name, blocks,
    variables: {}, lists: {}, broadcasts: {}, comments: {}, currentCostume: 0, costumes: [], sounds: [],
    volume: 100, layerOrder: isStage ? 0 : 1
});

const project = (blocks, extensionURLs = {}, extensions = []) => ({
    targets: [target(true, 'Stage', blocks)],
    monitors: [],
    extensions,
    extensionURLs,
    meta: {semver: '3.0.0', vm: '0.2.0', agent: ''}
});

const script = (opcode, inputs = {}) => ({
    hat: {opcode: 'event_whenflagclicked', next: 'body', parent: null, inputs: {}, fields: {},
        topLevel: true, x: 0, y: 0},
    body: {opcode, next: null, parent: 'hat', inputs, fields: {}, topLevel: false}
});

const patching = () => script('patching_jscommand', {ARG1: [1, [10, RUN]]});

const hydrated = (opcode, inputName) => [
    {id: 'hat', opcode: 'event_whenflagclicked', next: 'body', parent: null, inputs: {}, fields: {},
        topLevel: true, shadow: false, x: 0, y: 0},
    {id: 'body', opcode, next: null, parent: 'hat', fields: {}, topLevel: false, shadow: false,
        inputs: {[inputName]: {name: inputName, block: 'text', shadow: 'text'}}},
    {id: 'text', opcode: 'text', next: null, parent: 'body', inputs: {}, topLevel: false, shadow: true,
        fields: {TEXT: {name: 'TEXT', value: RUN}}}
];

const run = vm => {
    globalThis.__projectCodeRan = 0;
    vm.greenFlag();
    for (let i = 0; i < 5; i++) vm.runtime._step();
    return globalThis.__projectCodeRan;
};

const makeVM = allowed => {
    const vm = new VM();
    vm.setCompilerOptions({enabled: true});
    vm.securityManager.canLoadExtensionFromProject = url => Promise.resolve(allowed(url));
    return vm;
};

test('a project that may not run JavaScript does not run it because an earlier project could', async () => {
    let allowed = true;
    const vm = makeVM(() => allowed);
    const changes = [];
    vm.runtime.on(RuntimeEvents.PROJECT_CODE_ALLOWED, value => changes.push(value));
    await vm.loadProject(project(patching()));
    assert.strictEqual(run(vm), 1);
    allowed = false;
    await vm.loadProject(project(patching()));
    assert.strictEqual(vm.extensionManager.projectCodeAllowed, false);
    assert.strictEqual(run(vm), 0);
    vm.extensionManager.setProjectCodeAllowed(true);
    assert.strictEqual(run(vm), 1);
    assert.deepStrictEqual(changes, [false, true]);
    vm.quit();
});

test('opening a project without JavaScript lets the user add their own', async () => {
    const vm = makeVM(() => false);
    await vm.loadProject(project(patching()));
    assert.strictEqual(vm.extensionManager.projectCodeAllowed, false);
    await vm.loadProject(project({}));
    assert.strictEqual(vm.extensionManager.projectCodeAllowed, true);
    vm.quit();
});

for (const [opcode, inputName] of [['patching_jscommand', 'ARG1'], ['mistsutils_patchcommand', 'A']]) {
    test(`${opcode} from outside the project is checked even when Patching is loaded`, async () => {
        const vm = makeVM(() => false);
        await vm.loadProject(project({}));
        await vm.extensionManager.loadExtensionURL('patching');
        const stage = vm.runtime.getTargetForStage();
        await vm.shareBlocksToTarget(hydrated(opcode, inputName), stage.id);
        assert.strictEqual(run(vm), 0);
        const body = Object.values(stage.blocks._blocks).find(block => block.opcode !== 'text' && block.parent);
        assert.strictEqual(body.opcode, 'patching_jscommand');
        vm.extensionManager.setProjectCodeAllowed(true);
        assert.strictEqual(run(vm), 1);
        vm.quit();
    });
}

test('dragging a JavaScript block to another sprite of the project does not ask again', async () => {
    const vm = makeVM(() => false);
    await vm.loadProject(project({}));
    await vm.extensionManager.loadExtensionURL('patching');
    const stage = vm.runtime.getTargetForStage();
    await vm.shareBlocksToTarget(hydrated('patching_jscommand', 'ARG1'), stage.id, stage.id);
    assert.strictEqual(vm.extensionManager.projectCodeAllowed, true);
    vm.quit();
});

test('a JavaScript block that may not run never reaches a compiler patched by an extension', async () => {
    const stub = oldCompiler.ScriptTreeGeneratorStub.prototype;
    const original = stub.descendStackedBlock;
    const wasEnabled = oldCompiler.enabled;
    const seen = [];
    oldCompiler.enabled = true;
    stub.descendStackedBlock = block => {
        seen.push(block.opcode);
        return null;
    };
    try {
        const vm = makeVM(() => false);
        await vm.loadProject(project(patching()));
        await vm.extensionManager.loadExtensionURL('patching');
        run(vm);
        assert.deepStrictEqual(seen, []);
        vm.extensionManager.setProjectCodeAllowed(true);
        assert.strictEqual(run(vm), 1);
        vm.quit();
    } finally {
        stub.descendStackedBlock = original;
        oldCompiler.enabled = wasEnabled;
    }
});

const loadedUnsandboxed = (vm, id, url) => {
    const manager = vm.extensionManager;
    const workerId = manager.nextExtensionWorker++;
    const serviceName = `unsandboxed.${workerId}.${id}`;
    const dispatch = require('../../src/dispatch/central-dispatch');
    const instance = {
        getInfo: () => ({id, name: id, blocks: [{opcode: 'go', blockType: 'command', text: 'go'}]}),
        go: () => {
            globalThis.__projectCodeRan++;
        }
    };
    dispatch.setServiceSync(serviceName, instance);
    manager.registerExtensionServiceSync(serviceName);
    manager._loadedExtensions.set(id, serviceName);
    manager.workerURLs[workerId] = url;
    manager._workerModes[workerId] = 'unsandboxed';
    return instance;
};

test('undoing a sprite deletion keeps its JavaScript running', async () => {
    const vm = makeVM(() => false);
    const saved = project({});
    saved.targets.push(target(false, 'Sprite', patching()));
    vm.securityManager.canLoadExtensionFromProject = () => Promise.resolve(true);
    await vm.loadProject(saved);
    vm.securityManager.canLoadExtensionFromProject = () => Promise.resolve(false);
    vm.exportSprite = () => Promise.resolve(JSON.stringify(target(false, 'Sprite', patching())));
    const restore = vm.deleteSprite(vm.runtime.targets.find(item => !item.isStage).id);
    assert.strictEqual(run(vm), 0);
    await restore();
    assert.strictEqual(run(vm), 1);
    await vm.addSprite(JSON.stringify(target(false, 'Imported', patching())));
    assert.strictEqual(run(vm), 0);
    vm.quit();
});

test('checking incoming code drops full access without loading anything', async () => {
    const vm = makeVM(() => false);
    loadedUnsandboxed(vm, 'runner', 'https://example.com/runner.js');
    await vm.extensionManager.loadExtensionURL('patching');
    vm.securityManager.canKeepExtension = () => Promise.resolve(false);
    await vm.checkIncomingCode(['runner', 'patching']);
    assert.strictEqual(vm.extensionManager.projectCodeAllowed, false);
    assert.strictEqual(vm.extensionManager.isExtensionUnloaded('runner'), true);
    vm.quit();
});

test('an extension with full access is dropped when the next project may not use it', async () => {
    const url = 'https://example.com/runner.js';
    const vm = makeVM(() => false);
    loadedUnsandboxed(vm, 'runner', url);
    const asked = [];
    vm.securityManager.canKeepExtension = (...args) => {
        asked.push(args);
        return Promise.resolve(false);
    };
    await vm.loadProject(project(script('runner_go'), {}, ['runner']));
    assert.deepStrictEqual(asked, [[url, {wholeProject: true}], ['builtin:patching', {wholeProject: true}]]);
    assert.strictEqual(vm.extensionManager.isExtensionLoaded('runner'), false);
    assert.strictEqual(vm.extensionManager.isExtensionUnloaded('runner'), true);
    assert.strictEqual(run(vm), 0);
    vm.quit();
});

test('an extension with full access stays loaded unless the host says otherwise', async () => {
    const vm = makeVM(() => false);
    loadedUnsandboxed(vm, 'runner', 'https://example.com/runner.js');
    await vm.loadProject(project(script('runner_go'), {}, ['runner']));
    assert.strictEqual(vm.extensionManager.isExtensionLoaded('runner'), true);
    vm.quit();
});

test('an extension can not take over another one by changing its id', async () => {
    const vm = makeVM(() => false);
    const manager = vm.extensionManager;
    loadedUnsandboxed(vm, 'victim', 'https://example.com/victim.js');
    const spoofer = loadedUnsandboxed(vm, 'spoofer', 'https://example.com/spoofer.js');
    const before = manager._getHolder('victim').serviceName;
    spoofer.getInfo = () => ({id: 'victim', blocks: []});
    await manager.refreshBlocks('spoofer');
    assert.strictEqual(manager._getHolder('victim').serviceName, before);
    vm.quit();
});

test('a pinned copy that will not load does not give the live URL full access', async () => {
    const live = 'https://example.com/live.js';
    const vm = makeVM(() => true);
    const manager = vm.extensionManager;
    const asked = [];
    const fetched = [];
    const originalDocument = global.document;
    global.document = {
        createElement: () => ({}),
        head: {appendChild: () => {}},
        body: {
            appendChild: element => {
                fetched.push(element.src);
                setTimeout(() => element.onerror());
            }
        }
    };
    const originalWindow = global.window;
    global.window = new EventTarget();
    try {
        vm.securityManager.getSandboxMode = (url, options) => {
            asked.push([url, options]);
            return options && options.pinned === false ? 'iframe' : 'unsandboxed';
        };
        vm.securityManager.rewriteExtensionURL = () => 'https://example.com/pinned.js';
        manager._getWorkerClass = mode => Promise.reject(new Error(`loading in ${mode}`));
        await assert.rejects(manager.loadExtensionURL(live), /loading in iframe/);
        assert.deepStrictEqual(asked, [[live, void 0], [live, {pinned: false}]]);
        assert.ok(!fetched.includes(live));
    } finally {
        global.document = originalDocument;
        global.window = originalWindow;
    }
    vm.quit();
});

const patchingBlocks = () => hydrated('patching_jscommand', 'ARG1');

const hostedVM = () => {
    const vm = makeVM(() => false);
    vm.securityManager.canKeepExtension = () => Promise.resolve(false);
    return vm;
};

test('a host can keep JavaScript off in projects that have none', async () => {
    const vm = hostedVM();
    await vm.loadProject(project({}));
    assert.strictEqual(vm.extensionManager.projectCodeAllowed, false);
    await vm.extensionManager.loadExtensionURL('patching');
    vm.extensionManager.setProjectCodeAllowed(true);
    await vm.loadProject(project({}));
    assert.strictEqual(vm.extensionManager.projectCodeAllowed, false);
    assert.strictEqual(vm.extensionManager.isExtensionLoaded('patching'), false);
    await vm.extensionManager.loadExtensionURL('patching');
    vm.extensionManager.setProjectCodeAllowed(true);
    await vm.shareBlocksToTarget(patchingBlocks(), vm.runtime.targets[0].id, vm.runtime.targets[0].id);
    assert.strictEqual(run(vm), 1);
    vm.quit();
});

test('a project can not load a built-in extension under another name', async () => {
    const vm = makeVM(() => true);
    const errors = [];
    vm.on('EXTENSION_LOAD_ERROR', ({extensionID}) => errors.push(extensionID));
    await vm.loadProject(project({}, {foo: 'patching'}, ['foo']));
    assert.strictEqual(vm.extensionManager.isExtensionLoaded('patching'), false);
    assert.deepStrictEqual(errors, ['foo']);
    vm.quit();
});

test('a sprite that is still being checked does not land in the next project', async () => {
    const vm = hostedVM();
    await vm.loadProject(project({}));
    let answer;
    vm.securityManager.canLoadExtensionFromProject = () => new Promise(resolve => {
        answer = resolve;
    });
    const adding = vm.addSprite(JSON.stringify(target(false, 'Late', patching())));
    while (!answer) await new Promise(resolve => setImmediate(resolve));
    await vm.loadProject(project({}));
    answer(true);
    await assert.rejects(adding);
    assert.deepStrictEqual(vm.runtime.targets.map(item => item.sprite.name), ['Stage']);
    assert.strictEqual(vm.extensionManager.projectCodeAllowed, false);
    vm.quit();
});

test('an older load can not turn JavaScript on for the project opened after it', async () => {
    const vm = makeVM(() => false);
    const answers = [];
    vm.securityManager.canKeepExtension = () => new Promise(resolve => answers.push(resolve));
    const older = vm.loadProject(project({}));
    while (!answers.length) await new Promise(resolve => setImmediate(resolve));
    await vm.loadProject(project(patching()));
    answers[0](true);
    await assert.rejects(older);
    assert.strictEqual(vm.extensionManager.projectCodeAllowed, false);
    assert.strictEqual(run(vm), 0);
    vm.quit();
});

test('undoing a sprite deletion in another project checks its JavaScript again', async () => {
    const vm = hostedVM();
    const saved = project({});
    saved.targets.push(target(false, 'Sprite', {}));
    await vm.loadProject(saved);
    vm.exportSprite = () => Promise.resolve(JSON.stringify(target(false, 'Sprite', patching())));
    const restore = vm.deleteSprite(vm.runtime.targets.find(item => !item.isStage).id);
    await vm.loadProject(project({}));
    await vm.extensionManager.loadExtensionURL('patching');
    vm.extensionManager.setProjectCodeAllowed(true);
    await restore();
    assert.strictEqual(vm.extensionManager.projectCodeAllowed, false);
    assert.strictEqual(run(vm), 0);
    vm.quit();
});

test('checking incoming code ignores block types that are not extensions', async () => {
    const vm = makeVM(() => true);
    await vm.loadProject(project({}));
    await vm.checkIncomingCode(['math', 'colour', 'argument']);
    await assert.doesNotReject(vm.checkIncomingCode(['pen']));
    assert.strictEqual(vm.extensionManager.isExtensionLoaded('pen'), true);
    vm.quit();
});
