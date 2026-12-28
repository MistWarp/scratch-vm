import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';

execFileSync(process.execPath, ['scripts/stage-package.mjs'], {stdio: 'inherit'});
const cwd = fs.mkdtempSync(path.resolve('dist/package-test-'));
try {
    const [pack] = JSON.parse(execFileSync('npm', ['pack', './dist/package', '--ignore-scripts', '--json', '--pack-destination', cwd]));
    const files = new Set(pack.files.map(file => file.path));
    assert(![...files].some(file => file.startsWith('src/')));
    for (const entry of ['extension-worker', 'tw-iframe-extension-worker-entry', 'tw-load-script-as-plain-text']) {
        assert(files.has(`dist/src/extension-support/${entry}.js`));
    }
    assert.equal([...files].filter(file => file.endsWith('.mp3')).length, 61);
    fs.writeFileSync(path.join(cwd, 'package.json'), '{"private":true}');
    execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', './' + pack.filename],
        {cwd, stdio: 'inherit'});
    const require = createRequire(path.join(cwd, 'index.cjs'));
    assert.equal(typeof require('scratch-vm'), 'function');
    assert.equal(require('scratch-vm/argument-type').ANGLE, 'angle');
    assert.equal(require('scratch-vm/block-type'), require('scratch-vm/src/extension-support/block-type'));
    assert.equal(require('scratch-vm/core-extensions').CORE_OPCODE_PREFIXES.includes('motion'), true);
    const manifest = require('scratch-vm/package.json');
    for (const key of Object.keys(manifest.exports)) {
        if (!key.includes('*')) require.resolve('scratch-vm' + key.slice(1));
    }
    fs.writeFileSync(path.join(cwd, 'check.ts'), [
        "import {scopesUsedByProject, scopeByOpcode} from 'scratch-vm/rotur';",
        "import {RoturAccount, RoturFiles} from 'scratch-vm/rotur-extension';",
        "const account = new RoturAccount({targets: []});",
        "const field: Promise<unknown> = account.accountField({FIELD: 'username'});",
        "const file = new RoturFiles({}).fileAtPath({PATH: '/a'});",
        "const scopes: string[] = scopesUsedByProject(account.runtime);",
        "const required: string | undefined = scopeByOpcode.get('rotur_accountField');",
        "import Sprite = require('scratch-vm/sprite');",
        "import RenderedTarget = require('scratch-vm/rendered-target');",
        "import Video = require('scratch-vm/src/io/video');",
        "import BLE = require('scratch-vm/src/io/ble');",
        "import Keyboard = require('scratch-vm/src/io/keyboard');",
        "declare const video: Video;",
        "const pixels: ImageData | null = video.getFrame({format: Video.FORMAT_IMAGE_DATA});",
        "const canvas: HTMLCanvasElement | null = video.getFrame({format: Video.FORMAT_CANVAS});",
        "declare const ble: BLE;",
        "ble.startNotifications(1, 'channel', data => data.toUpperCase());",
        "declare const keyboard: Keyboard;",
        "const pressed: boolean = keyboard.getKeyIsDown(32);",
        "declare const runtime: RenderedTarget.Runtime;",
        "const sprite = new Sprite(null, runtime);",
        "const target: RenderedTarget = sprite.createClone();",
        "sprite.soundBank?.playSound(target, 'sample');",
        "const released: Sprite.Sound = {name: 'sound', asset: null};",
        "const listener = () => target.getCustomState('state');",
        "target.on('update', listener).off('update', listener);",
        "const localName: string | undefined = target.lookupVariableById('a')?.name;",
        "const cloud = target.lookupVariableByNameAndType('name', '')?.isCloud;",
        "const listId: string = target.lookupOrCreateList('id', 'list').id;",
        "const names: string[] = target.getAllVariableNamesInScopeByType('list');",
        "target.createComment('id', null, 'note', 0, 0, 100, 80, false);",
        "target.updateComment('id', {x: 3, blockId: null});",
        "const copied = target.duplicateVariable('id');",
        "const copiedName: string | undefined = copied?.name;",
        "target.postSpriteInfo({x: 0, visible: false});",
        "import Data = require('scratch-vm/src/blocks/scratch3_data');",
        "import Operators = require('scratch-vm/src/blocks/scratch3_operators');",
        "declare const data: Data;",
        "const list = data.getPrimitives().data_listcontents({LIST: {id: 'id', name: 'list'}},",
        "    {target, thread: {updateMonitor: false}, ioQuery () {}});",
        "import Utility = require('scratch-vm/src/engine/block-utility');",
        "import Thread = require('scratch-vm/src/engine/thread');",
        "import Sequencer = require('scratch-vm/src/engine/sequencer');",
        "import execute = require('scratch-vm/src/engine/execute');",
        "declare const sequencer: Sequencer;",
        "const thread = new Thread('first', true);",
        "const frame = thread.peekStackFrame();",
        "if (frame) frame.reporting = null;",
        "const reported: unknown = frame?.reported?.[0].inputValue;",
        "const utility = new Utility(sequencer, thread);",
        "sequencer.stepThread(thread);",
        "execute(sequencer, thread);",
        "const pointerX: number = utility.ioQuery('mouse', 'getScratchX');",
        "const lastKey: string = utility.ioQuery('keyboard', 'getLastKeyPressed');",
        "const procedure: [string[], string[], (string | boolean | number)[]] | null = utility.getProcedureParamNamesIdsAndDefaults('custom');",
        "import Looks = require('scratch-vm/src/blocks/scratch3_looks');",
        "import Sensing = require('scratch-vm/src/blocks/scratch3_sensing');",
        "import Sound = require('scratch-vm/src/blocks/scratch3_sound');",
        "declare const looks: Looks, sensing: Sensing, sound: Sound;",
        "const bubble: string = looks._formatBubbleText(1.25);",
        "const answer: string = sensing.getAnswer();",
        "const pitch: number = sound._getSoundState(target).effects.pitch;",
        "const operators = new Operators(runtime).getPrimitives();",
        "const sum: number = operators.operator_add({NUM1: 1, NUM2: 2, NUM3: 3, mutation: {itemcount: 3}});",
        "const duplicate: Promise<RenderedTarget> = target.duplicate();",
        "import adapter = require('scratch-vm/adapter');",
        "import AssetManager = require('scratch-vm/asset-manager');",
        "const blocks = adapter({xml: {outerHTML: '<xml/>'}});",
        "declare const manager: AssetManager;",
        "declare const bytes: Uint8Array;",
        "declare const asset: ReturnType<AssetManager['createAsset']>;",
        "manager.addAsset('item.txt', {...asset, data: bytes});",
        "const saved = manager.getAsset('item.txt')!.asset;",
        "const contents: string = saved.decodeText();",
        "const uri: string = saved.encodeDataURI('text/plain');",
        "manager.on('change', () => manager.serializeAssets());",
        "const path: string = AssetManager.normalizePath('data/item.txt');",
        "import WorkerDispatch = require('scratch-vm/src/dispatch/worker-dispatch');",
        "import central = require('scratch-vm/src/dispatch/central-dispatch');",
        "declare const worker: Worker;",
        "central.addWorker(worker);",
        "central.removeWorker(worker);",
        "import MonitorState = require('scratch-vm/monitor-state');",
        "import MonitorRecord = require('scratch-vm/monitor-record');",
        "import BlockType = require('scratch-vm/block-type');",
        "import Manifest = require('scratch-vm/music-manifest');",
        "import {getFractchContext} from 'scratch-vm/fractch-context';",
        "import ArgumentType = require('scratch-vm/argument-type');",
        "import {CORE_OPCODE_PREFIXES} from 'scratch-vm/core-extensions';",
        "const angle: 'angle' = ArgumentType.ANGLE;",
        'const prefixes: string[] = CORE_OPCODE_PREFIXES;',
        "const boolean: 'Boolean' = BlockType.BOOLEAN;",
        "const snare: string = Manifest['drums/1-snare.mp3'];",
        "const monitor: MonitorRecord | undefined = new MonitorState().get('example');",
        "import IR = require('scratch-vm/src/compiler/intermediate');",
        "import enums = require('scratch-vm/src/compiler/enums');",
        "const extension = new IR.IntermediateInput(enums.InputOpcode.EXTENSION, enums.InputType.STRING, {",
        "    compiler: {type: 'string', compile: ({input}) => input.string('ARG')},",
        "    oldNode: {emit: () => 'legacy'}",
        "});",
        "const callback = new IR.IntermediateInput(enums.InputOpcode.EXTENSION, enums.InputType.STRING, {",
        "    compiler: {type: 'string', compFunc: (args, {cast}) => cast.toString(args.ARG)}",
        "});",
        "declare const script: InstanceType<typeof IR.IntermediateScript>;",
        "const state = script.cachedAnalysisEndState!;",
        "const changed: boolean = state.clone().or(state) || state.after(state) || state.overwrite(state);",
        "import legacy = require('scratch-vm/src/compiler/old-compiler-compatibility');",
        "legacy.ScriptTreeGeneratorStub.prototype.descendInput = function (block) {",
        "    this.analyzeLoop();",
        "    return {kind: block.opcode};",
        "};",
        "legacy.JSGeneratorStub.prototype.descendInput = function (node) {",
        "    this.source += String(node.kind);",
        "    return new legacy.TypedInput('0', legacy.JSGeneratorStub.unstable_exports.TYPE_NUMBER);",
        "};",
        "type Assert<T extends true> = T;",
        "type Typed<T> = 0 extends (1 & T) ? false : true;",
        "type ParsedOpcode = Assert<Typed<typeof blocks[number]['opcode']>>;",
        "type AssetId = Assert<Typed<ReturnType<AssetManager['serializeAssets']>[number]['assetId']>>;",
        "type Copied = Assert<Typed<typeof copied>>;",
        "type FrameType = Assert<Typed<ReturnType<Video['getFrame']>>>;",
        "type FieldArgs = Assert<Typed<Parameters<typeof account.accountField>[0]['FIELD']>>;",
        "type StorageResult = Assert<Typed<typeof file>>;",
        "type List = Assert<Typed<typeof list>>;",
        "type Position = Assert<Typed<typeof target.x>>;",
        "type SpriteClone = Assert<Typed<ReturnType<Sprite['createClone']>>>;",
        "type Receiver = Assert<Parameters<typeof WorkerDispatch._onMessage>['length'] extends 1 ? true : false>;",
        "type Monitor = Assert<Typed<ReturnType<MonitorState['get']>>>;",
        "type Context = Assert<Typed<ReturnType<typeof getFractchContext>['targets'][number]>>;",
        "type Asset = Assert<Typed<typeof Manifest['drums/1-snare.mp3']>>;",
        "type Block = Assert<Typed<typeof BlockType.BOOLEAN>>;",
        "type Angle = Assert<Typed<typeof ArgumentType.ANGLE>>;",
        "type Prefix = Assert<Typed<typeof CORE_OPCODE_PREFIXES[number]>>;"
    ].join('\n'));
    execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '--ignoreConfig', '--strict', '--noEmit',
        '--module', 'node16', 'check.ts'], {cwd, stdio: 'inherit'});
} finally {
    fs.rmSync(cwd, {recursive: true, force: true});
}
