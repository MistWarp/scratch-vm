const {test} = require('node:test');
const assert = require('node:assert');
const VM = require('../../src/virtual-machine');
const {getDependencies, getExtensionStorage, getLoadOrder, getURL, portIDs} = require(
    '../../src/extension-support/mw-penguinmod-extensions');

const PORTS_URL = 'https://extensions.mistium.com/files/penguinmod/';

const createVM = ({allow = () => true, load = () => Promise.resolve()} = {}) => {
    const vm = new VM();
    const loads = [];
    const loaded = new Set();
    vm.securityManager.canLoadExtensionFromProject = url => allow(url);
    vm.extensionManager.isExtensionLoaded = id => loaded.has(id);
    vm.extensionManager.recordUnloadedExtension = () => {};
    vm.extensionManager.loadExtensionURL = async (url, id) => {
        const entry = {id, url, loadedBefore: [...loaded]};
        loads.push(entry);
        await load(id);
        loaded.add(id);
    };
    return {vm, loads, find: id => loads.find(entry => entry.id === id)};
};

test('a PenguinMod built-in without a URL loads its port', async () => {
    const {vm, loads} = createVM();
    await vm._loadExtensions(['jgJSON', 'fr3d']);
    assert.deepStrictEqual(loads.map(({id, url}) => [id, url]), [
        ['jgJSON', `${PORTS_URL}JSON.js`],
        ['jg3d', `${PORTS_URL}3D.js`],
        ['fr3d', `${PORTS_URL}3D%20Physics.js`]
    ]);
});

test('PenguinMod built-ins that are gallery extensions load from the gallery', async () => {
    const {vm, loads} = createVM();
    await vm._loadExtensions(['Gamepad']);
    assert.strictEqual(loads[0].url, 'https://extensions.turbowarp.org/gamepad.js');
});

test('a port loads after everything it builds on, whatever the project order', async () => {
    const {vm, loads, find} = createVM({load: () => new Promise(resolve => setTimeout(resolve, 2))});
    await vm._loadExtensions(['jwPsychic', 'jgJSON', 'jwVector']);
    assert.deepStrictEqual(new Set(loads.map(({id}) => id)),
        new Set(['jwPsychic', 'jgJSON', 'jwVector', 'jwArray', 'jwTargets']));
    assert.strictEqual(loads.length, 5);
    assert.ok(find('jwTargets').loadedBefore.includes('jwArray'));
    for (const id of getDependencies('jwPsychic')) assert.ok(find('jwPsychic').loadedBefore.includes(id), id);
});

test('a URL in the project is used instead of the port, and its missing extensions are not added', async () => {
    const url = 'https://example.com/targets.js';
    const {vm, loads} = createVM();
    await vm._loadExtensions(['jwTargets'], new Map([['jwTargets', url]]));
    assert.deepStrictEqual(loads.map(entry => entry.url), [url]);
});

test('a saved project that lists the port still gets the extensions it builds on', async () => {
    const {vm, loads} = createVM();
    await vm._loadExtensions(['jwTargets'], new Map([['jwTargets', getURL('jwTargets')]]));
    assert.deepStrictEqual(loads.map(({id}) => id), ['jwArray', 'jwTargets']);
});

test('ports still load when the extension they build on fails or is refused', async () => {
    const failing = createVM({load: id => (id === 'jwArray' ? Promise.reject(new Error('offline')) : null)});
    await failing.vm._loadExtensions(['jwScope']);
    assert.deepStrictEqual(failing.loads.map(({id}) => id), ['jwArray', 'jwScope']);
    const refused = createVM({allow: url => !url.endsWith('Arrays.js')});
    await refused.vm._loadExtensions(['jwScope']);
    assert.deepStrictEqual(refused.loads.map(({id}) => id), ['jwScope']);
});

test('an extension nobody knows is still an error', async () => {
    const {vm} = createVM();
    for (const id of ['notAnExtension', 'toString', 'constructor']) {
        await assert.rejects(vm._loadExtensions([id]), new RegExp(`Unknown extension: ${id}`));
    }
});

test('no port replaces an extension that is built in, and every dependency has a URL', () => {
    const vm = new VM();
    for (const id of portIDs) {
        assert.ok(!vm.extensionManager.isBuiltinExtension(id), id);
        for (const dependency of getDependencies(id)) assert.ok(getURL(dependency), dependency);
    }
});

test('load order keeps unrelated extensions together', () => {
    assert.deepStrictEqual(getLoadOrder([]), []);
    assert.deepStrictEqual(getLoadOrder(['b', 'a']), [['b', 'a']]);
    assert.deepStrictEqual(getLoadOrder(['jwTargets', 'a', 'jwArray']), [['a', 'jwArray'], ['jwTargets']]);
});

test('canvases saved by PenguinMod reach the canvas port', () => {
    const targets = [
        {customVars: [{type: 'canvas', id: 'a', info: ['a', 'one', 'data:,1']}, {type: 'other', id: 'b', info: ['b', 'two']}]},
        {customVars: [['canvas', 'c', 'three', 'data:,3'], null, {type: 'canvas'}]},
        {}
    ];
    const canvases = [['a', 'one', 'data:,1'], ['c', 'three', 'data:,3']];
    assert.deepStrictEqual(getExtensionStorage({targets}), {newCanvas: {canvases}});
    assert.deepStrictEqual(getExtensionStorage({targets, extensionStorage: {x: 1}}), {x: 1, newCanvas: {canvases}});
});

test('canvases already saved by the port are kept, and other projects are left alone', () => {
    const saved = {newCanvas: {canvases: []}};
    const targets = [{customVars: [['canvas', 'c', 'three', 'data:,3']]}];
    assert.strictEqual(getExtensionStorage({targets, extensionStorage: saved}), saved);
    assert.strictEqual(getExtensionStorage({targets: [{customVars: []}]}), undefined);
});

test('opening a PenguinMod project keeps its canvases', async () => {
    const vm = new VM();
    const stage = {
        isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, blocks: {}, comments: {},
        currentCostume: 0, sounds: [], volume: 100, layerOrder: 0,
        customVars: [{type: 'canvas', id: 'a', info: ['a', 'one', 'data:,1']}],
        costumes: [{name: 'c', dataFormat: 'svg', assetId: 'cd21514d0531fdffb22204e0ec5ed84a',
            md5ext: 'cd21514d0531fdffb22204e0ec5ed84a.svg', rotationCenterX: 0, rotationCenterY: 0}]
    };
    await vm.loadProject({targets: [stage], monitors: [], extensions: [], meta: {semver: '3.0.0'}});
    assert.deepStrictEqual(vm.runtime.extensionStorage.newCanvas, {canvases: [['a', 'one', 'data:,1']]});
});
