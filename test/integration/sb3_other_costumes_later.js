const {test} = require('node:test');
const assert = require('node:assert');
const Runtime = require('../../src/engine/runtime');
const sb3 = require('../../src/serialization/sb3');
const makeTestStorage = require('../fixtures/make-test-storage');
const FakeRenderer = require('../fixtures/fake-renderer');

const svg = name => `<svg xmlns="http://www.w3.org/2000/svg" id="${name}"/>`;
const costume = name => ({
    name, assetId: name, dataFormat: 'svg', md5ext: `${name}.svg`, rotationCenterX: 1, rotationCenterY: 1
});
const target = (name, isStage, currentCostume, costumes) => ({
    name, isStage, currentCostume, costumes: costumes.map(costume),
    variables: {}, lists: {}, broadcasts: {}, blocks: {}, comments: {}, sounds: [], volume: 100, layerOrder: isStage ? 0 : 1
});
const stage = target('Stage', true, 0, ['back-0', 'back-1']);
const sprite = target('Sprite', false, 2, ['walk-0', 'walk-1', 'walk-2']);

const load = async (json, {enabled, isSingleSprite = false}) => {
    const runtime = new Runtime();
    const storage = makeTestStorage();
    storage.load = (type, id) => Promise.resolve(storage.createAsset(type, 'svg', new TextEncoder().encode(svg(id)), id));
    runtime.attachStorage(storage);
    const renderer = new FakeRenderer();
    const later = {};
    const createSkin = isLater => text => {
        later[text.match(/id="([^"]+)"/)[1]] = isLater;
        return Object.keys(later).length;
    };
    renderer.createSVGSkin = createSkin(false);
    renderer.createSVGSkinForLater = createSkin(true);
    renderer.getSkinSize = () => [20, 10];
    runtime.attachRenderer(renderer);
    runtime.setLoadsOtherCostumesLater(enabled);
    const {targets} = await sb3.deserialize(json, runtime, null, isSingleSprite);
    return {later, targets};
};
const project = () => JSON.parse(JSON.stringify({targets: [stage, sprite], monitors: [], extensions: [], meta: {}}));

test('only the costumes in use load straight away when asked', async () => {
    const {later, targets} = await load(project(), {enabled: true});
    assert.deepStrictEqual(later, {
        'back-0': false, 'back-1': true, 'walk-0': true, 'walk-1': true, 'walk-2': false
    });
    for (const {sprite: {costumes}} of targets) {
        for (const loaded of costumes) {
            assert.strictEqual(typeof loaded.skinId, 'number');
            assert.deepStrictEqual(loaded.size, [20, 10]);
            assert.ok(loaded.asset);
        }
    }
});

test('a costume number out of range uses the costume that will be shown', async () => {
    const json = project();
    json.targets[1].currentCostume = 9;
    const {later} = await load(json, {enabled: true});
    assert.strictEqual(later['walk-2'], false);
});

test('every costume loads straight away by default and for a single sprite', async () => {
    const byDefault = await load(project(), {enabled: false});
    assert.ok(Object.values(byDefault.later).every(isLater => !isLater));
    const single = await load(project().targets[1], {enabled: true, isSingleSprite: true});
    assert.strictEqual(Object.keys(single.later).length, 3);
    assert.ok(Object.values(single.later).every(isLater => !isLater));
});
