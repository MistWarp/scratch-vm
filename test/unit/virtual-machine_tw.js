const {test} = require('node:test');
const assert = require('node:assert');
const VirtualMachine = require('../../src/virtual-machine');
const RenderedTarget = require('../../src/sprites/rendered-target');
const Sprite = require('../../src/sprites/sprite');
const Variable = require('../../src/engine/variable');

test('emitTargetsUpdate targetList is lazy', () => {
    const vm = new VirtualMachine();
    let calledToJSON = false;
    vm.runtime.targets = [{
        toJSON () {
            calledToJSON = true;
            return {};
        }
    }];
    let targetsUpdateEvent;
    vm.on('targetsUpdate', e => {
        targetsUpdateEvent = e;
    });
    vm.emitTargetsUpdate();
    assert.strictEqual(calledToJSON, false);
    void targetsUpdateEvent.targetList; // should trigger lazy compute
    assert.strictEqual(calledToJSON, true);
});

test('values in lists and variables are serialized as-is', () => {
    const vm = new VirtualMachine();
    const sprite = new Sprite();
    const target = new RenderedTarget(sprite, vm.runtime);

    target.variables.var1 = Variable.create('var', 'test var', Variable.SCALAR_TYPE, false);
    target.variables.var1.value = null;

    target.variables.var2 = Variable.create('var2', 'test var', Variable.SCALAR_TYPE, false);
    target.variables.var2.value = undefined;

    target.variables.var3 = Variable.create('var3', 'test var', Variable.SCALAR_TYPE, false);
    target.variables.var3.value = {};

    target.variables.var4 = Variable.create('var4', 'test var', Variable.SCALAR_TYPE, false);
    target.variables.var4.value = 1;

    target.variables.var5 = Variable.create('var5', 'test var', Variable.SCALAR_TYPE, false);
    target.variables.var5.value = 'abc';

    target.variables.var6 = Variable.create('var6', 'test var', Variable.SCALAR_TYPE, false);
    target.variables.var6.value = false;

    target.variables.list = Variable.create('list', 'test list', Variable.LIST_TYPE, false);
    target.variables.list.value = ['abc', false, 1, null, undefined, {}];

    vm.runtime.addTarget(target);

    const json = JSON.parse(vm.toJSON());

    assert.deepEqual(json.targets[0].variables.var1[1], null);
    assert.deepEqual(json.targets[0].variables.var2[1], null); // undefined becomes null due to JSON limitations
    assert.deepEqual(json.targets[0].variables.var3[1], {});
    assert.deepEqual(json.targets[0].variables.var4[1], 1);
    assert.deepEqual(json.targets[0].variables.var5[1], 'abc');
    assert.deepEqual(json.targets[0].variables.var6[1], false);

    assert.deepEqual(json.targets[0].lists.list[1], ['abc', false, 1, null, null, {}]);
});

test('addSound error handling when sprite does not exist', async () => {
    const vm = new VirtualMachine();
    const id = 'Inva1id5pri731D$!';
    await assert.rejects(vm.addSound({
        thisObjectDoesNotMatter: true
    }, id), {
        message: `No target with ID: ${id}`
    });
});

test('projects must get permission before enabling JavaScript patching', async () => {
    const vm = new VirtualMachine();
    let loaded = false;
    vm.securityManager.canLoadExtensionFromProject = async source => {
        assert.strictEqual(source, 'builtin:patching');
        return false;
    };
    vm.extensionManager.isExtensionLoaded = () => false;
    vm.extensionManager.isBuiltinExtension = () => true;
    vm.extensionManager.loadExtensionIdSync = () => {
        loaded = true;
    };

    await vm._loadExtensions(['patching']);
    assert.strictEqual(loaded, false);
});

test('projects must get permission before loading inline extensions', async () => {
    const vm = new VirtualMachine();
    const source = 'data:application/javascript,fetch(localStorage.token)';
    vm.securityManager.canLoadExtensionFromProject = url => {
        assert.strictEqual(url, source);
        return false;
    };
    const loadedExtensions = [];
    vm.extensionManager.loadExtensionURL = url => {
        loadedExtensions.push(url);
        return Promise.resolve();
    };

    await vm._loadExtensions(['inline'], new Map([['inline', source]]));
    assert.deepStrictEqual(loadedExtensions, [], 'denied extension loaded');
});

test('convertToPackagedRuntime forwards to runtime', t => {
    t.plan(1);
    const vm = new VirtualMachine();
    vm.runtime.convertToPackagedRuntime = () => {
        t.assert.ok(true);
    };
    vm.convertToPackagedRuntime();
});

test('deleteSprite does not skip half of the clones', () => {
    const vm = new VirtualMachine();
    const sprite = new Sprite(null, vm.runtime);
    const original = sprite.createClone();
    const clones = [original];
    for (let i = 0; i < 4; i++) {
        clones.push(original.makeClone());
    }
    vm.runtime.targets = clones.slice();

    vm.deleteSprite(original.id);

    assert.strictEqual(sprite.clones.length, 0, 'all clones removed from the sprite');
    assert.strictEqual(vm.runtime.targets.length, 0, 'all clones removed from the runtime');
});

test('sharing blocks with a deleted target rejects asynchronously', async () => {
    const vm = new VirtualMachine();
    const pending = vm.shareBlocksToTarget([], 'deleted');
    await assert.rejects(pending, TypeError);
});

test('SVG edits still save after attaching a renderer to an unrendered costume', () => {
    const vm = new VirtualMachine();
    const costume = {name: 'costume'};
    vm.runtime.renderer = {
        updateSVGSkin (id) {
            assert.strictEqual(id, undefined);
        },
        getSkinSize: () => [12, 16]
    };
    vm.runtime.storage = {
        AssetType: {ImageVector: {}},
        DataFormat: {SVG: 'svg'},
        createAsset: (type, format, data) => ({assetId: 'edited', data})
    };
    vm._updateSvg(costume, '<svg/>', 6, 8);
    assert.strictEqual(costume.md5, 'edited.svg');
    assert.strictEqual(new TextDecoder().decode(costume.asset.data), '<svg/>');
});
