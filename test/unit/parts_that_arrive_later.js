const {test, afterEach} = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const VirtualMachine = require('../../src/virtual-machine');
const parts = require('../../src/parts');
const compilerParts = require('../../src/compiler/parts');
const makeTestStorage = require('../fixtures/make-test-storage');

const original = {...parts, extensions: parts.extensions};
const originalCompiler = {...compilerParts};
const read = name => fs.readFileSync(path.resolve(__dirname, '../fixtures', name));
const later = load => () => new Promise(resolve => {
    setTimeout(() => resolve(load()), 5);
});

const makeVM = () => {
    parts.extensions = Object.fromEntries(
        Object.entries(original.extensions).map(([id, load]) => [id, later(load)])
    );
    parts.validateProject = later(original.validateProject);
    parts.sb1 = later(original.sb1);
    parts.sb2 = later(original.sb2);
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());
    return vm;
};

afterEach(() => {
    Object.assign(parts, original);
    Object.assign(compilerParts, originalCompiler);
});

test('a built in extension whose code arrives later loads once', async () => {
    const vm = makeVM();
    const manager = vm.extensionManager;
    await Promise.all([manager.loadExtensionURL('pen'), manager.loadExtensionURL('pen')]);
    assert.strictEqual(manager.isExtensionLoaded('pen'), true);
    assert.strictEqual(vm.runtime._blockInfo.filter(category => category.id === 'pen').length, 1);
});

test('loading by ID works at once when the code is ready', async () => {
    const vm = makeVM();
    await vm.extensionManager.prepareBuiltinExtensions();
    assert.strictEqual(vm.extensionManager.loadExtensionIdSync('music'), undefined);
    assert.strictEqual(vm.extensionManager.isExtensionLoaded('music'), true);
});

test('an extension is not added when it is no longer wanted', async () => {
    const vm = makeVM();
    let active = true;
    const loading = vm.extensionManager.loadExtensionIdSync('pen', () => active);
    active = false;
    await loading;
    assert.strictEqual(vm.extensionManager.isExtensionLoaded('pen'), false);
    await vm.extensionManager.loadExtensionURL('pen');
    assert.strictEqual(vm.extensionManager.isExtensionLoaded('pen'), true);
});

test('an extension can load again after its code failed to arrive', async () => {
    const vm = makeVM();
    const load = vm.extensionManager.builtinExtensions.pen;
    vm.extensionManager.builtinExtensions.pen = () => Promise.reject(new Error('offline'));
    await assert.rejects(vm.extensionManager.loadExtensionURL('pen'), /offline/);
    vm.extensionManager.builtinExtensions.pen = load;
    await vm.extensionManager.loadExtensionURL('pen');
    assert.strictEqual(vm.extensionManager.isExtensionLoaded('pen'), true);
});

test('Scratch 1, 2 and 3 projects open with parts that arrive later', async () => {
    const vm = makeVM();
    for (const name of ['tw-asset-progress.sb', 'pen.sb2', 'load-extensions/confirm-load/pen-simple-project.sb3']) {
        await vm.loadProject(read(name));
        assert.ok(vm.runtime.targets.length > 0, name);
    }
});

const target = (name, isStage, blocks = {}) => ({
    name, isStage, blocks, currentCostume: 0, costumes: [], sounds: [], comments: {}, broadcasts: {}, lists: {},
    variables: isStage ? {count: ['count', 0]} : {}, volume: 100, layerOrder: isStage ? 0 : 1
});
const starter = JSON.stringify({
    targets: [target('Stage', true, {
        hat: {opcode: 'event_whenflagclicked', next: 'add', parent: null, inputs: {}, fields: {},
            shadow: false, topLevel: true, x: 0, y: 0},
        add: {opcode: 'data_changevariableby', next: null, parent: 'hat', inputs: {VALUE: [1, [4, '1']]},
            fields: {VARIABLE: ['count', 'count']}, shadow: false, topLevel: false}
    })],
    monitors: [], extensions: [], meta: {semver: '3.0.0', vm: '0.2.0', agent: ''}
});
const neverLoads = () => {
    throw new Error('should not load');
};

test('a starter project opens without the project checker or the compiler', async () => {
    const vm = makeVM();
    parts.validateProject = neverLoads;
    parts.sb1 = neverLoads;
    compilerParts.compile = neverLoads;
    await vm.loadProject(starter, {shippedWithHost: true});
    assert.deepStrictEqual(vm.runtime.targets.map(({sprite}) => sprite.name), ['Stage']);
    await vm.loadProject(new TextEncoder().encode(starter), {shippedWithHost: true});
    assert.strictEqual(vm.runtime.targets.length, 1);
});

test('a project that replaces the starter project is checked', async () => {
    const vm = makeVM();
    vm.addLoadProjectInterceptor((input, options, next) => next('{"targets": []}', options));
    await assert.rejects(vm.loadProject(starter, {shippedWithHost: true}), /Could not parse/);
});

test('scripts run interpreted until the compiler arrives, then compiled', async () => {
    const vm = makeVM();
    let arrived = false;
    compilerParts.compile = () => (arrived ? originalCompiler.compile() : Promise.resolve(originalCompiler.compile()));
    await vm.loadProject(starter, {shippedWithHost: true});
    const count = () => vm.runtime.targets[0].variables.count.value;
    vm.greenFlag();
    assert.deepStrictEqual(vm.runtime.threads.map(thread => thread.isCompiled), [false]);
    vm.runtime._step();
    assert.strictEqual(count(), 1);
    arrived = true;
    vm.greenFlag();
    assert.deepStrictEqual(vm.runtime.threads.map(thread => thread.isCompiled), [true]);
    vm.runtime._step();
    assert.strictEqual(count(), 2);
});

test('a project waits for the compiler', async () => {
    const vm = makeVM();
    let arrived = false;
    compilerParts.compile = () => (arrived ? originalCompiler.compile() : new Promise(resolve => {
        setTimeout(() => {
            arrived = true;
            resolve(originalCompiler.compile());
        }, 20);
    }));
    await vm.loadProject(starter);
    assert.strictEqual(arrived, true);
});
