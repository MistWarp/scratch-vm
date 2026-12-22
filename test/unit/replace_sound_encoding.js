const path = require('path');
const {test} = require('node:test');
const assert = require('node:assert');
const VirtualMachine = require('../../src/virtual-machine');
const makeTestStorage = require('../fixtures/make-test-storage');
const {readFileToBuffer} = require('../fixtures/readProjectFile');

const fixture = readFileToBuffer(path.resolve(__dirname, '../fixtures/default.sb3'));
const encoded = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 1, 2, 3]);

const makeVM = async () => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());
    await vm.loadProject(fixture);
    return vm;
};

const spriteOf = vm => vm.runtime.targets.find(target => !target.isStage);

const useAudio = (vm, decodeSoundBuffer) => {
    const target = spriteOf(vm);
    const sound = target.getSounds()[0];
    sound.soundId = 'player';
    sound.rate = 48000;
    sound.sampleCount = 48000;
    const player = {buffer: 'original'};
    target.sprite.soundBank = {getSoundPlayer: id => (id === 'player' ? player : null)};
    vm.runtime.audioEngine = {decodeSoundBuffer};
    return {target, sound, player};
};

test('replacing an encoding works on a sprite that is not being edited', async () => {
    const vm = await makeVM();
    const buffer = {duration: 1, length: 44100, sampleRate: 44100};
    const {target, sound, player} = useAudio(vm, () => Promise.resolve(buffer));
    vm.setEditingTarget(vm.runtime.getTargetForStage().id);
    let changed = 0;
    vm.runtime.on('PROJECT_CHANGED', () => changed++);

    await vm.replaceSoundEncoding(target.id, 0, encoded, 'ogg', sound.md5);

    assert.strictEqual(sound.dataFormat, 'ogg');
    assert.strictEqual(sound.md5, `${sound.assetId}.ogg`);
    assert.strictEqual(sound.asset.dataFormat, 'ogg');
    assert.deepStrictEqual(Array.from(sound.asset.data), Array.from(encoded));
    assert.strictEqual(sound.soundId, 'player');
    assert.strictEqual(player.buffer, buffer);
    assert.strictEqual(sound.sampleCount, 44100);
    assert.strictEqual(sound.rate, 44100);
    assert.ok(changed > 0);
});

test('an encoding that decodes to another length is refused', async () => {
    const vm = await makeVM();
    const silence = {duration: 1 / 48000, length: 1, sampleRate: 48000};
    const {target, sound, player} = useAudio(vm, () => Promise.resolve(silence));
    const {md5, asset} = sound;

    await assert.rejects(vm.replaceSoundEncoding(target.id, 0, encoded, 'ogg', sound.md5), /same length/);

    assert.strictEqual(sound.md5, md5);
    assert.strictEqual(sound.asset, asset);
    assert.strictEqual(player.buffer, 'original');
});

test('a sound edited while its new encoding is decoded keeps the edit', async () => {
    const vm = await makeVM();
    const edited = {edited: true};
    let sound = null;
    const audio = useAudio(vm, () => {
        sound.asset = edited;
        return Promise.resolve({duration: 1, length: 48000, sampleRate: 48000});
    });
    sound = audio.sound;

    await assert.rejects(vm.replaceSoundEncoding(audio.target.id, 0, encoded, 'ogg', sound.md5), /while/);

    assert.strictEqual(sound.asset, edited);
});

test('an edit made before the replacement runs is kept', async () => {
    const vm = await makeVM();
    const {target, sound} = useAudio(vm, () => Promise.resolve({duration: 1, length: 48000, sampleRate: 48000}));
    vm.editingCommands.handler = command => vm.editingCommands.execute(command);
    vm.editingCommands.snapshot();
    const compressedMd5 = sound.md5;
    const {storage} = vm.runtime;
    sound.asset = storage.createAsset(storage.AssetType.Sound, 'wav', new Uint8Array([9, 9]), null, true);
    sound.assetId = sound.asset.assetId;
    sound.md5 = `${sound.assetId}.wav`;
    const editedMd5 = sound.md5;

    await assert.rejects(vm.replaceSoundEncoding(target.id, 0, encoded, 'ogg', compressedMd5), /changed before/);

    assert.strictEqual(sound.md5, editedMd5);
});

test('a missing sprite or sound is refused', async () => {
    const vm = await makeVM();
    await assert.rejects(vm.replaceSoundEncoding('missing', 0, encoded, 'ogg'), /no longer exists/);
    await assert.rejects(vm.replaceSoundEncoding(spriteOf(vm).id, 99, encoded, 'ogg'), /no longer exists/);
});

test('a new encoding reaches collaborators and survives saving', async () => {
    const host = await makeVM();
    const guest = await makeVM();
    host.runtime.targets.forEach((target, index) => {
        guest.runtime.targets[index].id = target.id;
    });
    guest.runtime.invalidateTargetCaches();
    host.editingCommands.handler = command => host.editingCommands.execute(command);
    host.editingCommands.snapshot();
    host.setEditingTarget(host.runtime.getTargetForStage().id);
    const target = spriteOf(host);
    const soundCount = target.getSounds().length;

    const commit = await host.replaceSoundEncoding(target.id, 0, encoded, 'ogg', target.getSounds()[0].md5);
    const sound = target.getSounds()[0];
    assert.deepStrictEqual(commit.assetRefs, [sound.md5]);
    await guest.editingCommands.apply(JSON.parse(JSON.stringify(commit)), () => sound.asset);
    assert.strictEqual(spriteOf(guest).getSounds()[0].md5, sound.md5);
    assert.strictEqual(spriteOf(guest).getSounds().length, soundCount);

    host.editingCommands.handler = null;
    const reopened = new VirtualMachine();
    reopened.attachStorage(makeTestStorage());
    await reopened.loadProject(await host.saveProjectSb3('arraybuffer'));
    const saved = spriteOf(reopened).getSounds()[0];
    assert.strictEqual(saved.md5, sound.md5);
    assert.deepStrictEqual(Array.from(saved.asset.data), Array.from(encoded));
});
