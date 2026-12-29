interface Events {
    on <Args extends unknown[]>(event: string, listener: (...args: Args) => void): this;
    off <Args extends unknown[]>(event: string, listener: (...args: Args) => void): this;
    emit (event: string, ...args: unknown[]): boolean;
    once <Args extends unknown[]>(event: string, listener: (...args: Args) => void): this;
    removeListener <Args extends unknown[]>(event: string, listener: (...args: Args) => void): this;
    removeAllListeners (event?: string): this;
    listenerCount (event: string): number;
}
declare function require (name: 'events'): new () => Events;

declare function require (name: 'uuid'): {v1 (): string};
const EventEmitter = require('events');
const uuid = require('uuid');

import Blocks = require('./blocks');
import BlocksRuntimeCache = require('./blocks-runtime-cache');
import Profiler = require('./profiler');
import Sequencer = require('./sequencer');
import execute = require('./execute.js');
import compilerExecute = require('../compiler/jsexecute');
import listSearch = require('../compiler/list-search');
import compilers = require('../compiler/mists-utils');
const {
    mistsUtils: mistsUtilsCompiler,
    core: mistWarpCompiler,
    gallery: galleryCompiler
} = compilers;
import extensionCompiler = require('../compiler/extension-compiler');
const {resolveCompilerType} = extensionCompiler;
import TargetType = require('../extension-support/target-type');
import Thread = require('./thread');
const STATUS_DONE = Thread.STATUS_DONE;
import ArrayUtil = require('../util/array-util');
import log = require('../util/log');
import maybeFormatMessage = require('../util/maybe-format-message');
import StageLayering = require('./stage-layering');
import Variable = require('./variable');
import xmlEscape = require('../util/xml-escape');
import ScratchLinkWebSocket = require('../util/scratch-link-websocket');
import FontManager = require('./tw-font-manager');
import AssetManager = require('./mw-asset-manager');
import fetchWithTimeout = require('../util/fetch-with-timeout');
import platform = require('./tw-platform.js');
import safeStringify = require('../util/tw-safe-stringify.js');
import MonitorState = require('./tw-monitor-state.js');
import Sampler = require('./tw-sampler.js');
import RuntimeEvents = require('./runtime-events');
import ScratchBlocksToolbox = require('../extension-support/scratch-blocks-toolbox');
import ProjectOptionsComment = require('../serialization/project-options-comment');

// Virtual I/O devices.
import Clock = require('../io/clock');
import Cloud = require('../io/cloud');
import Keyboard = require('../io/keyboard');
import Mouse = require('../io/mouse');
import MouseWheel = require('../io/mouseWheel');
import UserData = require('../io/userData');
import Video = require('../io/video');

import StringUtil = require('../util/string-util');
import MathUtil = require('../util/math-util');
import uid = require('../util/uid');

import scratch3_control = require('../blocks/scratch3_control');
import scratch3_event = require('../blocks/scratch3_event');
import scratch3_looks = require('../blocks/scratch3_looks');
import scratch3_motion = require('../blocks/scratch3_motion');
import scratch3_operators = require('../blocks/scratch3_operators');
import scratch3_sound = require('../blocks/scratch3_sound');
import scratch3_sensing = require('../blocks/scratch3_sensing');
import scratch3_data = require('../blocks/scratch3_data');
import scratch3_procedures = require('../blocks/scratch3_procedures');
import scratch3_assets = require('../blocks/scratch3_assets');
import type Target = require('../sprites/rendered-target');
import type Sprite = require('../sprites/sprite');
import type ExtensionManager = require('../extension-support/extension-manager');
import type BlockUtility = require('./block-utility');
import type IR = require('../compiler/intermediate');
import type SB3 = require('../serialization/sb3');

type Dict<T> = Record<string, T>;
type Listener = () => void;
type Toolbox = typeof ScratchBlocksToolbox;
type InputOf<K extends keyof Toolbox, N extends number> = Toolbox[K] extends (...args: infer A) => unknown ? A[N] : never;
type Fill = Parameters<Toolbox['fillExtensionCategory']>;
type Category = InputOf<'getBlocksJSON', 0>[number];
type Header = Fill[1];
type Extension = Fill[2];
type Descriptor = NonNullable<InstanceType<typeof IR.IntermediateInput>['inputs']['compiler']>;
type CompilerBlock = {opcode?: string; blockType?: string; returnType?: string; type?: string;
    compFunc?: unknown};
type CompilerInfo = {id?: string; blocks?: (CompilerBlock | string)[] | null};
type ThreadOptions = {stackClick?: boolean; updateMonitor?: boolean; target?: Target | null};
type RuntimeOptions = {maxClones: number; miscLimits: boolean; fencing: boolean; caseSensitiveLists: boolean};
type CompilerOptions = {enabled: boolean; warpTimer: boolean};
type Addon = {
    procedureCode: string;
    arguments?: string[];
    argumentDefaults?: unknown[];
    return?: 1 | 2;
    yields?: boolean;
    hidden?: boolean;
    callback (args: Dict<unknown> | null, util: BlockUtility): unknown;
};
type Products = unknown[];
type ProjectSettings = {
    framerate?: number; turbo?: boolean; hq?: boolean; width?: number; height?: number;
    runtimeOptions?: Partial<RuntimeOptions>; interpolation?: boolean; products?: Products;
    items?: Products; categoryOrder?: string[]; testEntitlements?: Dict<unknown>; mistwarpTheme?: unknown;
};
type IoDevices = {
    clock: Clock; cloud: Cloud; keyboard: Keyboard; mouse: Mouse; mouseWheel: MouseWheel;
    userData: UserData; video: Video;
};
type Peripheral = {
    scan (): void; connect (id: string | number): void; disconnect (): void; isConnected (): boolean;
};
type SocketFactory = (type: string) => ScratchLinkWebSocket;
type Renderer = NonNullable<Target.Runtime['renderer']> & NonNullable<ConstructorParameters<typeof Video>[0]['renderer']> &
    ConstructorParameters<typeof scratch3_looks>[0]['renderer'] & {
        getSkinSize (id: Sprite.Costume['skinId']): [number, number];
        updateBitmapSkin (id: Sprite.Costume['skinId'], bitmap: HTMLCanvasElement, resolution: number, center: [number, number]): void;
        updateSVGSkin (id: Sprite.Costume['skinId'], svg: string, center: [number, number]): void;
        pick (x: number, y: number): number;
        draw (): void;
        setStageSize (left: number, right: number, bottom: number, top: number): void;
        setLayerGroupOrdering (layers: string[]): void;
        setUseHighQualityRender (enabled: boolean): void;
        setCustomFonts? (fonts: Dict<string>): void | Promise<void>;
        setPrivateSkinAccess? (enabled: boolean): void;
        readonly waitingSkinCount?: number;
        loadWaitingSkins? (): void;
        offscreenTouching: boolean; useHighQualityRender: boolean;
    };
type StorageServices = NonNullable<Parameters<typeof SB3.serialize>[0]['storage']> &
    NonNullable<ConstructorParameters<typeof FontManager>[0]['storage']> &
    NonNullable<ConstructorParameters<typeof AssetManager>[0]['storage']> &
    ConstructorParameters<typeof scratch3_assets>[0]['storage'] & {
        scratchFetch: {
            setMetadata (key: string, value: string): void;
            RequestMetadata: {RunId: string};
            scratchFetch: Parameters<typeof fetchWithTimeout.setFetch>[0];
        };
    };
type Storage = Omit<StorageServices, 'createAsset'> & {
    AssetType: {Project: {name: string}};
    DataFormat: {JPG: string};
    load (kind: {name: string}, id: string): Promise<{data: Uint8Array} | null>;
    createAsset (kind: {name: string} | null, format: string, data: Uint8Array, id: string | null,
        generate: boolean): NonNullable<Sprite.Costume['asset']> & AssetManager['assets'][number]['asset'];
};
type AudioEngine = Sprite.AudioEngine & {getLoudness (): number};
type AssetProgress = Parameters<ConstructorParameters<typeof import('../serialization/project-asset-load')>[0]['emitAssetProgress']>[0];
type BitmapAdapter = Parameters<typeof SB3.serialize>[0]['v2BitmapAdapter'];
type PauseMap = Map<Thread, {status: number; time: number}>;
type Script = ReturnType<typeof BlocksRuntimeCache.getScripts>[number];
type ScriptSlot = NonNullable<Thread['scriptState']>;
type Receiver = {target: Target; index: number; id: string; slot: ScriptSlot};
type State = ReturnType<typeof cloudDataManager>;
const required = <T>(value: T | null | undefined): T => {
    if (value == null) throw new TypeError('Missing VM runtime state');
    return value;
};
const executable = (thread: Thread): thread is Thread & Parameters<typeof compilerExecute>[0] =>
    thread.target !== null && (thread.compiledFunction !== null || thread.generator !== null);
const messageOf = (error: unknown) => error && typeof error === 'object' && 'message' in error ?
    error.message : undefined;
const member = (object: object, key: string) => {
    const value: unknown = Reflect.get(object, key);
    return value;
};
const isArray = (value: unknown): value is unknown[] => Array.isArray(value);
const isCompiler = (value: unknown): value is NonNullable<Descriptor['compFunc']> => typeof value === 'function';
const isRecord = (value: unknown): value is Dict<unknown> => !!value && typeof value === 'object';
const isPackageName = (key: string): key is keyof typeof defaultBlockPackages =>
    Object.prototype.hasOwnProperty.call(defaultBlockPackages, key);
const isPrimitive = (value: unknown): value is NonNullable<Fill[0]['_primitives'][string]> =>
    typeof value === 'function';
type BlockPackage = {
    getPrimitives? (): Dict<unknown>;
    getHats? (): Fill[0]['_hats'];
    getMonitored? (): object;
};

const defaultBlockPackages = {
    scratch3_control,
    scratch3_event,
    scratch3_looks,
    scratch3_motion,
    scratch3_operators,
    scratch3_sound,
    scratch3_sensing,
    scratch3_data,
    scratch3_procedures,
    scratch3_assets
};

const withListener = (listeners: Listener[] | null, listener: Listener) => (listeners === null ? [listener] : listeners.concat(listener));

const withoutListener = (listeners: Listener[] | null, listener?: Listener) => {
    if (!listener) return listeners;
    const index = listeners === null ? -1 : listeners.indexOf(listener);
    if (!listeners || index === -1) return listeners;
    if (listeners.length === 1) return null;
    return listeners.slice(0, index).concat(listeners.slice(index + 1));
};

const callListeners = (listeners: Listener[]) => {
    for (let i = 0; i < listeners.length; i++) {
        listeners[i]();
    }
};

import ThreadPause = require('./thread-pause');
import interpolate = require('./tw-interpolate');
import FrameLoop = require('./tw-frame-loop');
import MonitorRecord = require('./monitor-record.js');

/**
 * A pair of functions used to manage the cloud variable limit,
 * to be used when adding (or attempting to add) or removing a cloud variable.
 * @typedef {object} CloudDataManager
 * @property {function} canAddCloudVariable A function to call to check that
 * a cloud variable can be added.
 * @property {function} addCloudVariable A function to call to track a new
 * cloud variable on the runtime.
 * @property {function} removeCloudVariable A function to call when
 * removing an existing cloud variable.
 * @property {function} hasCloudVariables A function to call to check that
 * the runtime has any cloud variables.
 * @property {function} getNumberOfCloudVariables A function that returns the
 * number of cloud variables in the project.
 */

/**
 * Creates and manages cloud variable limit in a project,
 * and returns two functions to be used to add a new
 * cloud variable (while checking that it can be added)
 * and remove an existing cloud variable.
 * These are to be called whenever attempting to create or delete
 * a cloud variable.
 * @param {Object} cloudOptions
 * @param {number} cloudOptions.limit Maximum number of cloud variables
 * @return {CloudDataManager} The functions to be used when adding or removing a
 * cloud variable.
 */
const cloudDataManager = (cloudOptions: {limit: number}) => {
    let count = 0;

    const canAddCloudVariable = () => count < cloudOptions.limit;

    const addCloudVariable = () => {
        count++;
    };

    const removeCloudVariable = () => {
        count--;
    };

    const hasCloudVariables = () => count > 0;

    const getNumberOfCloudVariables = () => count;

    return {
        canAddCloudVariable,
        addCloudVariable,
        removeCloudVariable,
        hasCloudVariables,
        getNumberOfCloudVariables
    };
};

/**
 * Numeric ID for Runtime._step in Profiler instances.
 * @type {number}
 */
let stepProfilerId = -1;

let rendererDrawProfilerId = -1;

/**
 * Numeric ID for Sequencer.stepThreads in Profiler instances.
 * @type {number}
 */
let stepThreadsProfilerId = -1;

/**
 * Manages targets, scripts, and the sequencer.
 * @constructor
 */
const RAW_SOURCE_EXTENSION_IDS = new Set(['patching', 'mistsutils']);

class Runtime extends EventEmitter {
    vm?: import('../virtual-machine');
    declare static readonly SCRIPT_GLOW_ON: typeof RuntimeEvents.SCRIPT_GLOW_ON;
    declare static readonly SCRIPT_GLOW_OFF: typeof RuntimeEvents.SCRIPT_GLOW_OFF;
    declare static readonly BLOCK_GLOW_ON: typeof RuntimeEvents.BLOCK_GLOW_ON;
    declare static readonly BLOCK_GLOW_OFF: typeof RuntimeEvents.BLOCK_GLOW_OFF;
    declare static readonly HAS_CLOUD_DATA_UPDATE: typeof RuntimeEvents.HAS_CLOUD_DATA_UPDATE;
    declare static readonly TURBO_MODE_ON: typeof RuntimeEvents.TURBO_MODE_ON;
    declare static readonly TURBO_MODE_OFF: typeof RuntimeEvents.TURBO_MODE_OFF;
    declare static readonly RUNTIME_OPTIONS_CHANGED: typeof RuntimeEvents.RUNTIME_OPTIONS_CHANGED;
    declare static readonly COMPILER_OPTIONS_CHANGED: typeof RuntimeEvents.COMPILER_OPTIONS_CHANGED;
    declare static readonly FRAMERATE_CHANGED: typeof RuntimeEvents.FRAMERATE_CHANGED;
    declare static readonly INTERPOLATION_CHANGED: typeof RuntimeEvents.INTERPOLATION_CHANGED;
    declare static readonly WAITING_FOR_COSTUMES: typeof RuntimeEvents.WAITING_FOR_COSTUMES;
    declare static readonly STAGE_SIZE_CHANGED: typeof RuntimeEvents.STAGE_SIZE_CHANGED;
    declare static readonly COMPILE_ERROR: typeof RuntimeEvents.COMPILE_ERROR;
    declare static readonly BEFORE_EXECUTE: typeof RuntimeEvents.BEFORE_EXECUTE;
    declare static readonly RUNTIME_PAUSED: typeof RuntimeEvents.RUNTIME_PAUSED;
    declare static readonly RUNTIME_UNPAUSED: typeof RuntimeEvents.RUNTIME_UNPAUSED;
    declare static readonly AFTER_EXECUTE: typeof RuntimeEvents.AFTER_EXECUTE;
    declare static readonly ASSET_PROGRESS: typeof RuntimeEvents.ASSET_PROGRESS;
    declare static readonly PROJECT_START: typeof RuntimeEvents.PROJECT_START;
    declare static readonly PROJECT_RUN_START: typeof RuntimeEvents.PROJECT_RUN_START;
    declare static readonly PROJECT_RUN_STOP: typeof RuntimeEvents.PROJECT_RUN_STOP;
    declare static readonly PROJECT_STOP_ALL: typeof RuntimeEvents.PROJECT_STOP_ALL;
    declare static readonly STOP_FOR_TARGET: typeof RuntimeEvents.STOP_FOR_TARGET;
    declare static readonly VISUAL_REPORT: typeof RuntimeEvents.VISUAL_REPORT;
    declare static readonly PROJECT_LOADED: typeof RuntimeEvents.PROJECT_LOADED;
    declare static readonly PROJECT_CHANGED: typeof RuntimeEvents.PROJECT_CHANGED;
    declare static readonly TOOLBOX_EXTENSIONS_NEED_UPDATE: typeof RuntimeEvents.TOOLBOX_EXTENSIONS_NEED_UPDATE;
    declare static readonly TARGETS_UPDATE: typeof RuntimeEvents.TARGETS_UPDATE;
    declare static readonly SPRITE_INFO_CHANGED: typeof RuntimeEvents.SPRITE_INFO_CHANGED;
    declare static readonly MONITORS_UPDATE: typeof RuntimeEvents.MONITORS_UPDATE;
    declare static readonly BLOCK_DRAG_UPDATE: typeof RuntimeEvents.BLOCK_DRAG_UPDATE;
    declare static readonly BLOCK_DRAG_END: typeof RuntimeEvents.BLOCK_DRAG_END;
    declare static readonly EXTENSION_ADDED: typeof RuntimeEvents.EXTENSION_ADDED;
    declare static readonly EXTENSION_REMOVED: typeof RuntimeEvents.EXTENSION_REMOVED;
    declare static readonly EXTENSIONS_REORDERED: typeof RuntimeEvents.EXTENSIONS_REORDERED;
    declare static readonly EXTENSION_FIELD_ADDED: typeof RuntimeEvents.EXTENSION_FIELD_ADDED;
    declare static readonly PERIPHERAL_LIST_UPDATE: typeof RuntimeEvents.PERIPHERAL_LIST_UPDATE;
    declare static readonly USER_PICKED_PERIPHERAL: typeof RuntimeEvents.USER_PICKED_PERIPHERAL;
    declare static readonly PERIPHERAL_CONNECTED: typeof RuntimeEvents.PERIPHERAL_CONNECTED;
    declare static readonly PERIPHERAL_DISCONNECTED: typeof RuntimeEvents.PERIPHERAL_DISCONNECTED;
    declare static readonly PERIPHERAL_REQUEST_ERROR: typeof RuntimeEvents.PERIPHERAL_REQUEST_ERROR;
    declare static readonly PERIPHERAL_CONNECTION_LOST_ERROR: typeof RuntimeEvents.PERIPHERAL_CONNECTION_LOST_ERROR;
    declare static readonly PERIPHERAL_SCAN_TIMEOUT: typeof RuntimeEvents.PERIPHERAL_SCAN_TIMEOUT;
    declare static readonly MIC_LISTENING: typeof RuntimeEvents.MIC_LISTENING;
    declare static readonly BLOCKSINFO_UPDATE: typeof RuntimeEvents.BLOCKSINFO_UPDATE;
    declare static readonly RUNTIME_STARTED: typeof RuntimeEvents.RUNTIME_STARTED;
    declare static readonly RUNTIME_STOPPED: typeof RuntimeEvents.RUNTIME_STOPPED;
    declare static readonly RUNTIME_DISPOSED: typeof RuntimeEvents.RUNTIME_DISPOSED;
    declare static readonly BLOCKS_NEED_UPDATE: typeof RuntimeEvents.BLOCKS_NEED_UPDATE;
    declare static readonly PLATFORM_MISMATCH: typeof RuntimeEvents.PLATFORM_MISMATCH;
    declare static readonly THREAD_ERROR: typeof RuntimeEvents.THREAD_ERROR;
    declare static readonly THREAD_STARTED: typeof RuntimeEvents.THREAD_STARTED;
    declare static readonly HATS_STARTED: typeof RuntimeEvents.HATS_STARTED;
    declare static readonly CLONE_LIMIT_REACHED: typeof RuntimeEvents.CLONE_LIMIT_REACHED;
    declare static readonly BREAKPOINT_HIT: typeof RuntimeEvents.BREAKPOINT_HIT;
    declare static readonly PRODUCTS_CHANGED: typeof RuntimeEvents.PRODUCTS_CHANGED;
    declare static readonly ITEMS_CHANGED: typeof RuntimeEvents.ITEMS_CHANGED;
    declare static readonly ENTITLEMENTS_CHANGED: typeof RuntimeEvents.ENTITLEMENTS_CHANGED;
    declare static readonly EXTENSION_CONSOLE: typeof RuntimeEvents.EXTENSION_CONSOLE;
    declare static readonly EXTENSION_ERROR: typeof RuntimeEvents.EXTENSION_ERROR;
    declare static readonly EXTENSION_RELOADED: typeof RuntimeEvents.EXTENSION_RELOADED;
    declare static readonly PROJECT_CODE_ALLOWED: typeof RuntimeEvents.PROJECT_CODE_ALLOWED;
    declare static readonly TARGET_SCRIPTS_REPLACED: typeof RuntimeEvents.TARGET_SCRIPTS_REPLACED;
    declare static readonly KEY_PRESSED: typeof RuntimeEvents.KEY_PRESSED;
    declare static readonly SAY: typeof RuntimeEvents.SAY;
    declare static readonly QUESTION: typeof RuntimeEvents.QUESTION;
    declare static readonly ANSWER: typeof RuntimeEvents.ANSWER;
    declare static readonly PLAY_NOTE: typeof RuntimeEvents.PLAY_NOTE;
    declare static readonly TARGET_WAS_CREATED: typeof RuntimeEvents.TARGET_WAS_CREATED;
    declare static readonly TARGET_WAS_REMOVED: typeof RuntimeEvents.TARGET_WAS_REMOVED;
    _cloneCounter;
    _defaultStoredSettings;
    _lastDrawTime;
    _nonMonitorThreadCount;
    _paused;
    _refreshTargets;
    _targetCachesDirty;
    _threadMapStale;
    _threadsKilled;
    addCloudVariable;
    breakpointsRevision;
    canAddCloudVariable;
    cloudOptions;
    compiledRawSource;
    currentStepTime;
    debug;
    enforcePrivacy;
    extendableOperators;
    externalCommunicationMethods;
    finishedAssetRequests;
    getNumberOfCloudVariables;
    hasCloudData;
    interpolationEnabled;
    loadsOtherCostumesLater;
    waitingForCostumes;
    _greenFlagWaitsForCostumes;
    isPackaged;
    nameFlowStale;
    platform;
    privacyRestrictionsActive;
    projectName;
    redrawRequested;
    removeCloudVariable;
    screenRefreshTime;
    stageHeight;
    stageWidth;
    totalAssetRequests;
    turboMode;
    _targets: Target[];
    _targetsById: Map<string, Target>;
    _spriteTargetsByName: Map<string, Target>;
    executableTargets: Target[];
    _broadcastReceivers: Map<string, Receiver[]> | null = null;
    threads: Thread[];
    _threadMap: Map<string, Thread>;
    _beforeStepListeners: Listener[] | null;
    _afterStepListeners: Listener[] | null;
    _pausedThreads: PauseMap | null;
    _monitorThreads: Map<string, Thread>;
    sequencer: Sequencer;
    flyoutBlocks: Blocks;
    monitorBlocks: Blocks;
    _editingTarget: Target | null;
    _primitives: Fill[0]['_primitives'];
    _blockInfo: Category[];
    _hats: Fill[0]['_hats'];
    _flowing: Fill[0]['_flowing'];
    _scriptGlowsPreviousFrame: string[];
    _lastStepDoneThreads: Thread[] | null;
    monitorBlockInfo: Dict<{isSpriteSpecific?: boolean; getId (targetId: string | null | undefined, fields: Blocks.Data['fields']): string}>;
    _monitorState: MonitorState;
    frameLoop: FrameLoop;
    currentMSecs!: number;
    ioDevices: IoDevices;
    peripheralExtensions: Dict<Peripheral>;
    profiler: Profiler | null;
    sampler: Sampler;
    origin: string | null;
    _stageTarget: Target | null;
    _linkSocketFactory?: SocketFactory;
    addonBlocks: Dict<Addon & {namesIdsDefaults: [string[], string[], string[]]}>;
    runtimeOptions: RuntimeOptions;
    compilerOptions: CompilerOptions;
    compilerExtensions: Map<string, Descriptor>;
    _seededCompilers: Map<string, Descriptor>;
    _userSuppliedExtensionIds: Set<string>;
    _loggedScriptErrors: Map<string, boolean>;
    _extensionCompilerOpcodes: Map<string, Set<string>>;
    breakpoints: Set<string> | null;
    _storedProjectOptions?: Dict<unknown> | null;
    _products?: Products;
    _items?: Products;
    _testEntitlements?: Dict<unknown>;
    extensionButtons: Map<string, () => void>;
    fontManager: FontManager;
    assetManager: AssetManager;
    extensionStorage: Dict<unknown>;
    extensionManager?: ExtensionManager;
    renderer?: Renderer;
    storage?: Storage;
    audioEngine?: AudioEngine;
    v2BitmapAdapter?: BitmapAdapter;
    [key: `ext_${string}`]: object | undefined;

    constructor () {
        super();

        /**
         * Target management and storage.
         * @type {Array.<!Target>}
         */
        this._targets = [];

        /**
         * Lookup tables for `getTargetById` and `getSpriteTargetByName`, which are
         * hot enough that a linear scan of every clone shows up on profiles.
         * @type {Map.<string, !Target>}
         */
        this._targetsById = new Map<string, Target>();
        this._spriteTargetsByName = new Map<string, Target>();
        this._targetCachesDirty = true;

        /**
         * Targets in reverse order of execution. Shares its order with drawables.
         * @type {Array.<!Target>}
         */
        this.executableTargets = [];

        /**
         * A list of threads that are currently running in the VM.
         * Threads are added when execution starts and pruned when execution ends.
         * @type {Array.<Thread>}
         */
        this.threads = [];

        this._threadMap = new Map<string, Thread>();

        this._threadMapStale = false;

        this._threadsKilled = false;

        this._beforeStepListeners = null;
        this._afterStepListeners = null;

        this._paused = false;
        this._pausedThreads = null;

        /**
         * Live monitor threads by the block that started them. Saves a scan of every
         * thread for every monitored block, on every frame.
         * @type {Map.<string, Thread>}
         */
        this._monitorThreads = new Map<string, Thread>();

        /** @type {!Sequencer} */
        this.sequencer = new Sequencer(this);

        this.nameFlowStale = false;
        this.compiledRawSource = false;

        /**
         * Storage container for flyout blocks.
         * These will execute on `_editingTarget.`
         * @type {!Blocks}
         */
        this.flyoutBlocks = new Blocks(this, true /* force no glow */);

        /**
         * Storage container for monitor blocks.
         * These will execute on a target maybe
         * @type {!Blocks}
         */
        this.monitorBlocks = new Blocks(this, true /* force no glow */);

        /**
         * Currently known editing target for the VM.
         * @type {?Target}
         */
        this._editingTarget = null;

        /**
         * Map to look up a block primitive's implementation function by its opcode.
         * This is a two-step lookup: package name first, then primitive name.
         * @type {Object.<string, Function>}
         */
        this._primitives = {};

        /**
         * Map to look up all block information by extended opcode.
         * @type {Array.<CategoryInfo>}
         * @private
         */
        this._blockInfo = [];

        /**
         * Map to look up hat blocks' metadata.
         * Keys are opcode for hat, values are metadata objects.
         * @type {Object.<string, Object>}
         */
        this._hats = {};

        /**
         * Map of opcode to information about whether the block's return value should be interpreted
         * for control flow purposes.
         * @type {Record<string, {conditional: boolean}>}
         */
        this._flowing = {};

        /**
         * A list of script block IDs that were glowing during the previous frame.
         * @type {!Array.<!string>}
         */
        this._scriptGlowsPreviousFrame = [];

        /**
         * Number of non-monitor threads running during the previous frame.
         * @type {number}
         */
        this._nonMonitorThreadCount = 0;

        /**
         * All threads that finished running and were removed from this.threads
         * by behaviour in Sequencer.stepThreads.
         * @type {Array<Thread>}
         */
        this._lastStepDoneThreads = null;

        /**
         * Currently known number of clones, used to enforce clone limit.
         * @type {number}
         */
        this._cloneCounter = 0;

        /**
         * Flag to emit a targets update at the end of a step. When target data
         * changes, this flag is set to true.
         * @type {boolean}
         */
        this._refreshTargets = false;

        /**
         * Map to look up all monitor block information by opcode.
         * @type {object}
         * @private
         */
        this.monitorBlockInfo = {};

        /**
         * Ordered map of all monitors, which are MonitorRecord objects.
         */
        this._monitorState = new MonitorState();

        /**
         * Whether the project is in "turbo mode."
         * @type {Boolean}
         */
        this.turboMode = false;

        this.projectName = '';

        /**
         * tw: Responsible for managing the VM's many timers.
         */
        this.frameLoop = new FrameLoop(this);

        /**
         * Current length of a step.
         * Changes as mode switches, and used by the sequencer to calculate
         * WORK_TIME.
         * @type {!number}
         */
        this.currentStepTime = 1000 / 30;

        // Set an intial value for this.currentMSecs
        this.updateCurrentMSecs();

        /**
         * Whether any primitive has requested a redraw.
         * Affects whether `Sequencer.stepThreads` will yield
         * after stepping each thread.
         * Reset on every frame.
         * @type {boolean}
         */
        this.redrawRequested = false;

        // Register all given block packages.
        this._registerBlockPackages();

        // Register and initialize "IO devices", containers for processing
        // I/O related data.
        /** @type {Object.<string, Object>} */
        this.ioDevices = {
            clock: new Clock(this),
            cloud: new Cloud(this),
            keyboard: new Keyboard(this),
            mouse: new Mouse(this),
            mouseWheel: new MouseWheel(this),
            userData: new UserData(),
            video: new Video(this)
        };

        /**
         * A list of extensions, used to manage hardware connection.
         */
        this.peripheralExtensions = {};

        /**
         * A runtime profiler that records timed events for later playback to
         * diagnose Scratch performance.
         * @type {Profiler}
         */
        this.profiler = null;

        this.sampler = new Sampler(this);

        this.cloudOptions = {
            limit: 10
        };

        const newCloudDataManager = cloudDataManager(this.cloudOptions);

        /**
         * Check wether the runtime has any cloud data.
         * @type {function}
         * @return {boolean} Whether or not the runtime currently has any
         * cloud variables.
         */
        this.hasCloudData = newCloudDataManager.hasCloudVariables;

        /**
         * A function which checks whether a new cloud variable can be added
         * to the runtime.
         * @type {function}
         * @return {boolean} Whether or not a new cloud variable can be added
         * to the runtime.
         */
        this.canAddCloudVariable = newCloudDataManager.canAddCloudVariable;

        /**
         * A function which returns the number of cloud variables in the runtime.
         * @returns {number}
         */
        this.getNumberOfCloudVariables = newCloudDataManager.getNumberOfCloudVariables;

        /**
         * A function that tracks a new cloud variable in the runtime,
         * updating the cloud variable limit. Calling this function will
         * emit a cloud data update event if this is the first cloud variable
         * being added.
         * @type {function}
         */
        this.addCloudVariable = this._initializeAddCloudVariable(newCloudDataManager);

        /**
         * A function which updates the runtime's cloud variable limit
         * when removing a cloud variable and emits a cloud update event
         * if the last of the cloud variables is being removed.
         * @type {function}
         */
        this.removeCloudVariable = this._initializeRemoveCloudVariable(newCloudDataManager);

        /**
         * A string representing the origin of the current project from outside of the
         * Scratch community, such as CSFirst.
         * @type {?string}
         */
        this.origin = null;

        /**
         * Metadata about the platform this VM is part of.
         */
        this.platform = Object.assign({}, platform);

        /**
         * Screen refresh time speculated from screen refresh rate, in milliseconds.
         * Indicates time passed between two screen refreshments.
         * Based on site isolation status, the resolution could be ~0.1ms or lower.
         * @type {!number}
         */
        this.screenRefreshTime = 0;

        this._lastDrawTime = 0;

        this._initScratchLink();

        this.resetRunId();

        this._stageTarget = null;

        this.addonBlocks = {};

        this.stageWidth = Runtime.STAGE_WIDTH;
        this.stageHeight = Runtime.STAGE_HEIGHT;

        this.runtimeOptions = {
            maxClones: Runtime.MAX_CLONES,
            miscLimits: true,
            fencing: true,
            caseSensitiveLists: false
        };

        this.compilerOptions = {
            enabled: true,
            warpTimer: false
        };

        // Compiler implementations registered by unsandboxed extensions.
        this.compilerExtensions = new Map<string, Descriptor>();
        for (const [opcode, compiler] of Object.entries(mistsUtilsCompiler)) {
            this.compilerExtensions.set(`mistsutils_${opcode}`, compiler);
        }
        for (const [opcode, compiler] of Object.entries(mistWarpCompiler)) {
            this.compilerExtensions.set(opcode, compiler);
        }
        for (const [opcode, compiler] of Object.entries(galleryCompiler)) {
            this.compilerExtensions.set(opcode, compiler);
        }

        this._seededCompilers = new Map(this.compilerExtensions);

        this._userSuppliedExtensionIds = new Set<string>();

        this._loggedScriptErrors = new Map<string, boolean>();
        this._extensionCompilerOpcodes = new Map<string, Set<string>>();

        this.debug = false;

        /**
         * Block ids that stop a thread before they run, or null when there are none.
         * @type {?Set<string>}
         */
        this.breakpoints = null;

        this.breakpointsRevision = 0;

        this.interpolationEnabled = false;

        this.loadsOtherCostumesLater = false;

        this.waitingForCostumes = false;

        this._greenFlagWaitsForCostumes = false;

        this.extendableOperators = true;

        this._defaultStoredSettings = this._generateAllProjectOptions();

        /**
         * TW: We support a "packaged runtime" mode. This can be used when:
         *  - there will never be an editor attached such as scratch-gui or scratch-blocks
         *  - the project will never be exported with saveProjectSb3()
         *  - original costume and sound data is not needed
         * In this mode, the runtime is able to discard large amounts of data and avoid some processing
         * to make projects load faster and use less memory.
         * This is not designed to protect projects from copying as someone can still copy the data that
         * gets fed into the runtime in the first place.
         * This mode is used by the TurboWarp Packager.
         */
        this.isPackaged = false;

        /**
         * Contains information about the external communication methods that the scripts inside the project
         * can use to send data from inside the project to an external server.
         * Do not update this directly. Use Runtime.setExternalCommunicationMethod() instead.
         */
        this.externalCommunicationMethods = {
            cloudVariables: false,
            customExtensions: false
        };
        this.on(Runtime.HAS_CLOUD_DATA_UPDATE, (enabled: boolean) => {
            this.setExternalCommunicationMethod('cloudVariables', enabled);
        });

        /**
         * If set to true, features such as reading colors from the user's webcam will be disabled
         * when the project has access to any external communication method to protect user privacy.
         * Requires TurboWarp/scratch-render.
         * Do not update this directly. Use Runtime.setEnforcePrivacy() instead.
         */
        this.enforcePrivacy = true;

        /**
         * If true, an external communication method exists and enforcePrivacy is enabled.
         * Do not update this directly. Must be changed via public functions that call Runtime.updatePrivacy().
         */
        this.privacyRestrictionsActive = false;

        /**
         * Internal map of opaque identifiers to the callback to run that function.
         * @type {Map<string, function>}
         */
        this.extensionButtons = new Map<string, () => void>();

        /**
         * Responsible for managing custom fonts.
         */
        this.fontManager = new FontManager(this);

        /**
         * Responsible for managing custom assets.
         */
        this.assetManager = new AssetManager(this);

        /**
         * Maps extension ID to a JSON-serializable value.
         * @type {Object.<string, object>}
         */
        this.extensionStorage = {};

        /**
         * Total number of scratch-storage load() requests since the runtime was created or cleared.
         */
        this.totalAssetRequests = 0;

        /**
         * Total number of finished or errored scratch-storage load() requests since the runtime was created or cleared.
         */
        this.finishedAssetRequests = 0;
    }

    /**
     * Width of the stage, in pixels.
     * @const {number}
     */
    static get STAGE_WIDTH () {
        // tw: stage size is set per-runtime, this is only the initial value
        return 480;
    }

    /**
     * Height of the stage, in pixels.
     * @const {number}
     */
    static get STAGE_HEIGHT () {
        // tw: stage size is set per-runtime, this is only the initial value
        return 360;
    }

    /**
     * How rapidly we try to step threads by default, in ms.
     */
    static get THREAD_STEP_INTERVAL () {
        // tw: not used, only exists for compatibility
        return 1000 / 60;
    }

    /**
     * In compatibility mode, how rapidly we try to step threads, in ms.
     */
    static get THREAD_STEP_INTERVAL_COMPATIBILITY () {
        // tw: not used, only exists for compatibility
        return 1000 / 30;
    }

    /**
     * How many clones can be created at a time.
     * @const {number}
     */
    static get MAX_CLONES () {
        // tw: clone limit is set per-runtime in runtimeOptions, this is only the initial value
        return 300;
    }

    // -----------------------------------------------------------------------------
    // -----------------------------------------------------------------------------

    // Helper function for initializing the addCloudVariable function
    _initializeAddCloudVariable (newCloudDataManager: State) {
        // The addCloudVariable function
        return (() => {
            const hadCloudVarsBefore = this.hasCloudData();
            newCloudDataManager.addCloudVariable();
            if (!hadCloudVarsBefore && this.hasCloudData()) {
                this.emit(Runtime.HAS_CLOUD_DATA_UPDATE, true);
            }
        });
    }

    // Helper function for initializing the removeCloudVariable function
    _initializeRemoveCloudVariable (newCloudDataManager: State) {
        return (() => {
            const hadCloudVarsBefore = this.hasCloudData();
            newCloudDataManager.removeCloudVariable();
            if (hadCloudVarsBefore && !this.hasCloudData()) {
                this.emit(Runtime.HAS_CLOUD_DATA_UPDATE, false);
            }
        });
    }

    /**
     * Register default block packages with this runtime.
     * @todo Prefix opcodes with package name.
     * @private
     */
    _registerBlockPackages () {
        for (const packageName in defaultBlockPackages) {
            if (isPackageName(packageName)) {
                // @todo pass a different runtime depending on package privilege?
                const packageObject: BlockPackage = new (defaultBlockPackages[packageName])(this);
                // Collect primitives from package.
                if (packageObject.getPrimitives) {
                    const packagePrimitives = packageObject.getPrimitives();
                    for (const op in packagePrimitives) {
                        if (Object.prototype.hasOwnProperty.call(packagePrimitives, op)) {
                            const primitive = packagePrimitives[op];
                            if (!isPrimitive(primitive)) throw new TypeError('Invalid block primitive');
                            this._primitives[op] = primitive.bind(packageObject);
                        }
                    }
                }
                // Collect hat metadata from package.
                if (packageObject.getHats) {
                    const packageHats = packageObject.getHats();
                    for (const hatName in packageHats) {
                        if (Object.prototype.hasOwnProperty.call(packageHats, hatName)) {
                            this._hats[hatName] = packageHats[hatName];
                        }
                    }
                }
                // Collect monitored from package.
                if (packageObject.getMonitored) {
                    this.monitorBlockInfo = Object.assign({}, this.monitorBlockInfo, packageObject.getMonitored());
                }

                this.compilerRegisterExtension(packageName, packageObject);
            }
        }
    }

    compilerRegisterExtension (name: string, extensionObject: object & {getInfo? (): CompilerInfo}): void;
    compilerRegisterExtension (name: string, extensionObject: object, extensionInfo: CompilerInfo): void;
    compilerRegisterExtension (name: string, ...[extensionObject, extensionInfo]:
        [object & {getInfo? (): CompilerInfo}, undefined?] | [object, CompilerInfo]) {
        this[`ext_${name}`] = extensionObject;

        // Core block packages register before the compiler-extension map exists.
        if (!extensionObject || !this.compilerExtensions) return;

        let info = extensionInfo;
        if (!extensionInfo && typeof extensionObject.getInfo === 'function') {
            try {
                info = extensionObject.getInfo();
            } catch (e) {
                log.warn(`Could not read extension info for compiler registration: ${messageOf(e)}`);
                return;
            }
        }
        if (!info || !Array.isArray(info.blocks)) return;

        const extensionId = info.id || name;
        let registered = false;
        for (const blockInfo of info.blocks) {
            if (!blockInfo || typeof blockInfo !== 'object' || !blockInfo.opcode || !blockInfo.compFunc) {
                continue;
            }

            const opcode = `${extensionId}_${blockInfo.opcode}`;
            // An explicit compiler.register entry always wins.
            if (this.compilerExtensions.has(opcode)) continue;

            let type: ReturnType<typeof resolveCompilerType>;
            try {
                type = resolveCompilerType(blockInfo.blockType, blockInfo.returnType || blockInfo.type);
            } catch (e) {
                log.warn(`Invalid compiler returnType for ${opcode}: ${messageOf(e)}`);
                continue;
            }
            if (!type) {
                log.warn(`Cannot compile block ${opcode}: unsupported block type "${blockInfo.blockType}"`);
                continue;
            }

            const compFunc: unknown = typeof blockInfo.compFunc === 'string' ?
                member(extensionObject, blockInfo.compFunc) :
                blockInfo.compFunc;
            if (!isCompiler(compFunc)) {
                log.warn(`Could not find compiler function "${blockInfo.compFunc}" for block ${opcode}`);
                continue;
            }

            this.compilerExtensions.set(opcode, Object.freeze({
                type,
                compFunc: compFunc.bind(extensionObject)
            }));
            if (!this._extensionCompilerOpcodes.has(extensionId)) {
                this._extensionCompilerOpcodes.set(extensionId, new Set<string>());
            }
            required(this._extensionCompilerOpcodes.get(extensionId)).add(opcode);
            registered = true;
        }

        if (registered) this.resetAllCaches();
    }

    /**
     * Report an error thrown by a script or hat. Emits THREAD_ERROR every time and logs once per
     * script and message, so a block that throws every frame does not flood the console.
     * @param {Thread} thread The thread that threw.
     * @param {*} error The thrown value.
     */
    reportScriptError (thread: Thread, error: unknown) {
        const message = messageOf(error) || String(error);
        const target = thread.target;
        const original = target && target.sprite && target.sprite.clones[0];
        const owner = original ? original.id : (target ? target.id : '');
        const key = `${owner}:${thread.topBlock}:${message}`;
        if (!this._loggedScriptErrors.has(key)) {
            if (this._loggedScriptErrors.size >= 1000) this._loggedScriptErrors.clear();
            this._loggedScriptErrors.set(key, true);
            log.error('Script threw an error', error);
        }
        this.emit(RuntimeEvents.THREAD_ERROR, {thread, error});
    }

    /**
     * Remove the compilers an extension registered, restoring any built-in compiler they replaced,
     * and drop compiled scripts that may have inlined them or captured its block functions.
     * @param {string} extensionId The extension ID.
     */
    compilerUnregisterExtension (extensionId: string) {
        const prefix = `${extensionId}_`;
        const opcodes = new Set(this._extensionCompilerOpcodes.get(extensionId));
        for (const opcode of this.compilerExtensions.keys()) {
            if (opcode.startsWith(prefix)) opcodes.add(opcode);
        }
        for (const opcode of this._seededCompilers.keys()) {
            if (opcode.startsWith(prefix)) opcodes.add(opcode);
        }
        const suppressed = this._userSuppliedExtensionIds.has(extensionId);
        for (const opcode of opcodes) {
            if (this._seededCompilers.has(opcode) && !suppressed) {
                this.compilerExtensions.set(opcode, required(this._seededCompilers.get(opcode)));
            } else {
                this.compilerExtensions.delete(opcode);
            }
        }
        this._extensionCompilerOpcodes.delete(extensionId);
        this.resetAllCaches();
    }

    suppressSeededCompilers (extensionId: string) {
        this._userSuppliedExtensionIds.add(extensionId);
        const prefix = `${extensionId}_`;
        let dropped = false;
        for (const [opcode, entry] of this._seededCompilers.entries()) {
            if (opcode.startsWith(prefix) && this.compilerExtensions.get(opcode) === entry) {
                this.compilerExtensions.delete(opcode);
                dropped = true;
            }
        }
        if (dropped) this.resetAllCaches();
    }

    getMonitorState () {
        return this._monitorState;
    }

    /**
     * Generate an extension-specific menu ID.
     * @param {string} menuName - the name of the menu.
     * @param {string} extensionId - the ID of the extension hosting the menu.
     * @returns {string} - the constructed ID.
     * @private
     */
    _makeExtensionMenuId (
        menuName: InputOf<'makeExtensionMenuId', 0>,
        extensionId: InputOf<'makeExtensionMenuId', 1>
    ): ReturnType<Toolbox['makeExtensionMenuId']> {
        return ScratchBlocksToolbox.makeExtensionMenuId(menuName, extensionId);
    }

    /**
     * Create a context ("args") object for use with `formatMessage` on messages which might be target-specific.
     * @param {Target} [target] - the target to use as context. If a target is not provided, default to the current
     * editing target or the stage.
     */
    makeMessageContextForTarget (target?: Target | null) {
        const context: {targetType?: string} = {};
        target = target || this.getEditingTarget() || this.getTargetForStage();
        if (target) {
            context.targetType = (target.isStage ? TargetType.STAGE : TargetType.SPRITE);
        }
        return context;
    }

    /**
     * Register the primitives provided by an extension.
     * @param {ExtensionMetadata} extensionInfo - information about the extension (id, blocks, etc.)
     * @private
     */
    _registerExtensionPrimitives (extensionInfo: Extension) {
        const categoryInfo = {id: extensionInfo.id};
        this._fillExtensionCategoryHeader(categoryInfo, extensionInfo);

        const categories: Header[] = this._blockInfo;
        categories.push(categoryInfo);

        this._fillExtensionCategory(categoryInfo, extensionInfo);

        for (const fieldTypeName in categoryInfo.customFieldTypes) {
            if (Object.prototype.hasOwnProperty.call(extensionInfo.customFieldTypes, fieldTypeName)) {
                const fieldTypeInfo = categoryInfo.customFieldTypes[fieldTypeName];

                // Emit events for custom field types from extension
                this.emit(Runtime.EXTENSION_FIELD_ADDED, {
                    name: `field_${fieldTypeInfo.extendedName}`,
                    implementation: fieldTypeInfo.fieldImplementation
                });
            }
        }

        this.emit(Runtime.EXTENSION_ADDED, categoryInfo);
        if (RAW_SOURCE_EXTENSION_IDS.has(categoryInfo.id)) this.resetAllCaches();
    }

    _fillExtensionCategoryHeader (
        categoryInfo: InputOf<'fillExtensionCategoryHeader', 0>,
        extensionInfo: InputOf<'fillExtensionCategoryHeader', 1>
    ): ReturnType<Toolbox['fillExtensionCategoryHeader']> {
        return ScratchBlocksToolbox.fillExtensionCategoryHeader(categoryInfo, extensionInfo);
    }

    /**
     * Reregister the primitives for an extension
     * @param  {ExtensionMetadata} extensionInfo - new info (results of running getInfo) for an extension
     * @param {boolean} [replace] - true to drop the old primitives first and refresh the header
     * @private
     */
    _refreshExtensionPrimitives (extensionInfo: Extension, replace = false) {
        const categoryInfo = this._blockInfo.find(info => info.id === extensionInfo.id);
        if (categoryInfo) {
            if (replace) {
                this._purgeExtensionPrimitives(extensionInfo.id);
                this._fillExtensionCategoryHeader(categoryInfo, extensionInfo);
            } else {
                categoryInfo.name = maybeFormatMessage(extensionInfo.name);
            }
            this._fillExtensionCategory(categoryInfo, extensionInfo);

            this.emit(Runtime.BLOCKSINFO_UPDATE, categoryInfo);
        }
    }

    _purgeExtensionPrimitives (extensionId: string) {
        const opcodePrefix = `${extensionId}_`;
        const deleteByPrefix = (obj: Dict<unknown>) => {
            for (const key of Object.keys(obj)) {
                if (key.startsWith(opcodePrefix)) {
                    delete obj[key];
                }
            }
        };
        deleteByPrefix(this._primitives);
        deleteByPrefix(this._hats);
        deleteByPrefix(this._flowing);
        for (const key of Array.from(this.extensionButtons.keys())) {
            if (key.startsWith(opcodePrefix)) this.extensionButtons.delete(key);
        }
    }

    stopThreadsUsingOpcodes (test: (opcode: string) => boolean) {
        for (const thread of this.threads) {
            if (thread.isKilled || !thread.blockContainer) continue;
            const blocks = thread.blockContainer;
            const visited = new Set<string>();
            const pending: (string | null | undefined)[] = [thread.topBlock];
            let uses = false;
            while (pending.length) {
                const id = pending.pop();
                if (!id || visited.has(id)) continue;
                visited.add(id);
                const block = blocks.getBlock(id);
                if (!block) continue;
                if (test(block.opcode)) {
                    uses = true;
                    break;
                }
                if (block.next) pending.push(block.next);
                for (const name in block.inputs) pending.push(block.inputs[name].block);
                if (block.opcode === 'procedures_call' && block.mutation) {
                    pending.push(blocks.getProcedureDefinition(String(block.mutation.proccode)));
                }
            }
            if (uses) this._stopThread(thread);
        }
    }

    /**
     * Unregister an extension's primitives and remove its category from blocks info.
     * @param {string} extensionId - the extension ID
     * @private
     */
    _unregisterExtensionPrimitives (extensionId: string) {
        // Remove category from block info
        const index = this._blockInfo.findIndex(info => info.id === extensionId);
        if (index !== -1) {
            this._blockInfo.splice(index, 1);
        }

        this._purgeExtensionPrimitives(extensionId);

        this.emit(Runtime.EXTENSION_REMOVED, {id: extensionId});
        if (RAW_SOURCE_EXTENSION_IDS.has(extensionId)) this.resetAllCaches();
    }

    /**
     * Reorder extension categories within runtime blocks info.
     * @param {Array<string>} extensionIds - desired extension order
     * @private
     */
    _setExtensionOrder (extensionIds: string[]) {
        const idSet = new Set(extensionIds);
        const removed = new Map<string, Category>();
        const nextBlockInfo: Category[] = [];
        for (const info of this._blockInfo) {
            if (info && idSet.has(info.id)) {
                removed.set(info.id, info);
            } else {
                nextBlockInfo.push(info);
            }
        }

        for (const id of extensionIds) {
            if (removed.has(id)) {
                nextBlockInfo.push(required(removed.get(id)));
            }
        }

        this._blockInfo = nextBlockInfo;
        this.emit(Runtime.EXTENSIONS_REORDERED, {ids: extensionIds});
    }

    /**
     * Read extension information, convert menus, blocks and custom field types
     * and store the results in the provided category object.
     * @param {CategoryInfo} categoryInfo - the category to be filled
     * @param {ExtensionMetadata} extensionInfo - the extension metadata to read
     * @private
     */
    _fillExtensionCategory (
        categoryInfo: InputOf<'fillExtensionCategory', 1>,
        extensionInfo: InputOf<'fillExtensionCategory', 2>
    ): asserts categoryInfo is Category {
        return ScratchBlocksToolbox.fillExtensionCategory(this, categoryInfo, extensionInfo);
    }

    /**
     * Convert the given extension menu items into the scratch-blocks style of list of pairs.
     * If the menu is dynamic (e.g. the passed in argument is a function), return the input unmodified.
     * @param {object} menuItems - an array of menu items or a function to retrieve such an array
     * @returns {object} - an array of 2 element arrays or the original input function
     * @private
     */
    _convertMenuItems (menuItems: InputOf<'convertMenuItems', 1>): ReturnType<Toolbox['convertMenuItems']> {
        return ScratchBlocksToolbox.convertMenuItems(this, menuItems);
    }

    /**
     * Build the scratch-blocks JSON for a menu. Note that scratch-blocks treats menus as a special kind of block.
     * @param {string} menuName - the name of the menu
     * @param {object} menuInfo - a description of this menu and its items
     * @property {*} items - an array of menu items or a function to retrieve such an array
     * @property {boolean} [acceptReporters] - if true, allow dropping reporters onto this menu
     * @param {CategoryInfo} categoryInfo - the category for this block
     * @returns {object} - a JSON-esque object ready for scratch-blocks' consumption
     * @private
     */
    _buildMenuForScratchBlocks (
        menuName: InputOf<'buildMenuForScratchBlocks', 1>,
        menuInfo: InputOf<'buildMenuForScratchBlocks', 2>,
        categoryInfo: InputOf<'buildMenuForScratchBlocks', 3>
    ): ReturnType<Toolbox['buildMenuForScratchBlocks']> {
        return ScratchBlocksToolbox.buildMenuForScratchBlocks(this, menuName, menuInfo, categoryInfo);
    }

    _buildCustomFieldInfo (
        fieldName: InputOf<'buildCustomFieldInfo', 1>,
        fieldInfo: InputOf<'buildCustomFieldInfo', 2>,
        extensionId: InputOf<'buildCustomFieldInfo', 3>,
        categoryInfo: InputOf<'buildCustomFieldInfo', 4>
    ): ReturnType<Toolbox['buildCustomFieldInfo']> {
        return ScratchBlocksToolbox.buildCustomFieldInfo(this, fieldName, fieldInfo, extensionId, categoryInfo);
    }

    /**
     * Build the scratch-blocks JSON needed for a fieldType.
     * Custom field types need to be namespaced to the extension so that extensions can't interfere with each other
     * @param  {string} fieldName - The name of the field
     * @param {string} output - The output of the field
     * @param {number} outputShape - Shape of the field (from ScratchBlocksConstants)
     * @param {object} categoryInfo - The category the field belongs to (Used to set its colors)
     * @returns {object} - Object to be inserted into scratch-blocks
     */
    _buildCustomFieldTypeForScratchBlocks (
        fieldName: InputOf<'buildCustomFieldTypeForScratchBlocks', 0>,
        output: InputOf<'buildCustomFieldTypeForScratchBlocks', 1>,
        outputShape: InputOf<'buildCustomFieldTypeForScratchBlocks', 2>,
        categoryInfo: InputOf<'buildCustomFieldTypeForScratchBlocks', 3>
    ): ReturnType<Toolbox['buildCustomFieldTypeForScratchBlocks']> {
        return ScratchBlocksToolbox.buildCustomFieldTypeForScratchBlocks(fieldName, output, outputShape, categoryInfo);
    }

    /**
     * Convert ExtensionBlockMetadata into data ready for scratch-blocks.
     * @param {ExtensionBlockMetadata} blockInfo - the block info to convert
     * @param {CategoryInfo} categoryInfo - the category for this block
     * @returns {ConvertedBlockInfo} - the converted & original block information
     * @private
     */
    _convertForScratchBlocks (
        blockInfo: InputOf<'convertForScratchBlocks', 1>,
        categoryInfo: InputOf<'convertForScratchBlocks', 2>
    ): ReturnType<Toolbox['convertForScratchBlocks']> {
        return ScratchBlocksToolbox.convertForScratchBlocks(this, blockInfo, categoryInfo);
    }

    /**
     * Convert ExtensionBlockMetadata into scratch-blocks JSON & XML, and generate a proxy function.
     * @param {ExtensionBlockMetadata} blockInfo - the block to convert
     * @param {CategoryInfo} categoryInfo - the category for this block
     * @returns {ConvertedBlockInfo} - the converted & original block information
     * @private
     */
    _convertBlockForScratchBlocks (
        blockInfo: InputOf<'convertBlockForScratchBlocks', 1>,
        categoryInfo: InputOf<'convertBlockForScratchBlocks', 2>
    ): ReturnType<Toolbox['convertBlockForScratchBlocks']> {
        return ScratchBlocksToolbox.convertBlockForScratchBlocks(this, blockInfo, categoryInfo);
    }

    /**
     * Generate a separator between blocks categories or sub-categories.
     * @param {ExtensionBlockMetadata} blockInfo - the block to convert
     * @param {CategoryInfo} categoryInfo - the category for this block
     * @returns {ConvertedBlockInfo} - the converted & original block information
     * @private
     */
    _convertSeparatorForScratchBlocks (
        blockInfo: InputOf<'convertSeparatorForScratchBlocks', 0>
    ): ReturnType<Toolbox['convertSeparatorForScratchBlocks']> {
        return ScratchBlocksToolbox.convertSeparatorForScratchBlocks(blockInfo);
    }

    /**
     * Generate a label between blocks categories or sub-categories.
     * @param {ExtensionBlockMetadata} blockInfo - the block to convert
     * @returns {ConvertedBlockInfo} - the converted & original block information
     * @private
     */
    _convertLabelForScratchBlocks (
        blockInfo: InputOf<'convertLabelForScratchBlocks', 0>
    ): ReturnType<Toolbox['convertLabelForScratchBlocks']> {
        return ScratchBlocksToolbox.convertLabelForScratchBlocks(blockInfo);
    }
    
    /**
     * Convert a button for scratch-blocks. A button has no opcode but specifies a callback name in the `func` field.
     * @param {ExtensionBlockMetadata} buttonInfo - the button to convert
     * @property {string} func - the callback name
     * @param {CategoryInfo} categoryInfo - the category for this button
     * @returns {ConvertedBlockInfo} - the converted & original button information
     * @private
     */
    _convertButtonForScratchBlocks (
        buttonInfo: InputOf<'convertButtonForScratchBlocks', 1>,
        categoryInfo: InputOf<'convertButtonForScratchBlocks', 2>
    ): ReturnType<Toolbox['convertButtonForScratchBlocks']> {
        return ScratchBlocksToolbox.convertButtonForScratchBlocks(this, buttonInfo, categoryInfo);
    }

    _convertXmlForScratchBlocks (
        xmlInfo: InputOf<'convertXmlForScratchBlocks', 0>
    ): ReturnType<Toolbox['convertXmlForScratchBlocks']> {
        return ScratchBlocksToolbox.convertXmlForScratchBlocks(xmlInfo);
    }

    handleExtensionButtonPress (buttonData: string) {
        const callback = this.extensionButtons.get(buttonData);
        if (callback) callback();
    }

    /**
     * Helper for _convertPlaceholdes which handles inline images which are a specialized case of block "arguments".
     * @param {object} argInfo Metadata about the inline image as specified by the extension
     * @return {object} JSON blob for a scratch-blocks image field.
     * @private
     */
    _constructInlineImageJson (
        argInfo: InputOf<'constructInlineImageJson', 0>
    ): ReturnType<Toolbox['constructInlineImageJson']> {
        return ScratchBlocksToolbox.constructInlineImageJson(argInfo);
    }

    /**
     * Helper for _convertForScratchBlocks which handles linearization of argument placeholders. Called as a callback
     * from string#replace. In addition to the return value the JSON and XML items in the context will be filled.
     * @param {object} context - information shared with _convertForScratchBlocks about the block, etc.
     * @param {string} match - the overall string matched by the placeholder regex, including brackets: '[FOO]'.
     * @param {string} placeholder - the name of the placeholder being matched: 'FOO'.
     * @return {string} scratch-blocks placeholder for the argument: '%1'.
     * @private
     */
    _convertPlaceholders (
        context: InputOf<'convertPlaceholders', 1>,
        match: InputOf<'convertPlaceholders', 2>,
        placeholder: InputOf<'convertPlaceholders', 3>
    ): ReturnType<Toolbox['convertPlaceholders']> {
        return ScratchBlocksToolbox.convertPlaceholders(this, context, match, placeholder);
    }

    /**
     * @returns {Array.<object>} scratch-blocks XML for each category of extension blocks, in category order.
     * @param {?Target} [target] - the active editing target (optional)
     * @property {string} id - the category / extension ID
     * @property {string} xml - the XML text for this category, starting with `<category>` and ending with `</category>`
     */
    getBlocksXML (target?: Target | null) {
        return ScratchBlocksToolbox.getBlocksXML(this._blockInfo, target);
    }

    getBlocksJSON (): ReturnType<Toolbox['getBlocksJSON']> {
        return ScratchBlocksToolbox.getBlocksJSON(this._blockInfo);
    }

    /**
     * One-time initialization for Scratch Link support.
     */
    _initScratchLink () {
        // Check that we're actually in a real browser, not Node.js or JSDOM, and we have a valid-looking origin.
        // note that `if (self?....)` will throw if `self` is undefined, so check for that first!
        if (typeof self !== 'undefined' &&
            typeof document !== 'undefined' &&
            document.getElementById &&
            self.origin &&
            self.origin !== 'null' && // note this is a string comparison, not a null check
            self.navigator &&
            self.navigator.userAgent &&
            !(
                self.navigator.userAgent.includes('Node.js') ||
                self.navigator.userAgent.includes('jsdom')
            )
        ) {
            // Create a script tag for the Scratch Link browser extension, unless one already exists
            const scriptElement = document.getElementById('scratch-link-extension-script');
            if (!scriptElement) {
                const script = document.createElement('script');
                script.id = 'scratch-link-extension-script';
                document.body.appendChild(script);

                // Tell the browser extension to inject its script.
                // If the extension isn't present or isn't active, this will do nothing.
                self.postMessage('inject-scratch-link-script', self.origin);
            }
        }
    }

    /**
     * Get a scratch link socket.
     * @param {string} type Either BLE or BT
     * @returns {ScratchLinkSocket} The scratch link socket.
     */
    getScratchLinkSocket (type: string) {
        const factory = this._linkSocketFactory || this._defaultScratchLinkSocketFactory;
        return factory(type);
    }

    /**
     * Configure how ScratchLink sockets are created. Factory must consume a "type" parameter
     * either BT or BLE.
     * @param {Function} factory The new factory for creating ScratchLink sockets.
     */
    configureScratchLinkSocketFactory (factory: SocketFactory) {
        this._linkSocketFactory = factory;
    }

    /**
     * The default scratch link socket creator, using websockets to the installed device manager.
     * @param {string} type Either BLE or BT
     * @returns {ScratchLinkSocket} The new scratch link socket (a WebSocket object)
     */
    _defaultScratchLinkSocketFactory (type: string) {
        const Scratch: {ScratchLinkSafariSocket?: typeof ScratchLinkWebSocket & {isSafariHelperCompatible (): boolean}; vm?: unknown} | undefined = self.Scratch;
        const ScratchLinkSafariSocket = Scratch && Scratch.ScratchLinkSafariSocket;
        // detect this every time in case the user turns on the extension after loading the page
        const useSafariSocket = ScratchLinkSafariSocket && ScratchLinkSafariSocket.isSafariHelperCompatible();
        return useSafariSocket ? new ScratchLinkSafariSocket(type) : new ScratchLinkWebSocket(type);
    }

    /**
     * Register an extension that communications with a hardware peripheral by id,
     * to have access to it and its peripheral functions in the future.
     * @param {string} extensionId - the id of the extension.
     * @param {object} extension - the extension to register.
     */
    registerPeripheralExtension (extensionId: string, extension: Peripheral) {
        this.peripheralExtensions[extensionId] = extension;
    }

    /**
     * Tell the specified extension to scan for a peripheral.
     * @param {string} extensionId - the id of the extension.
     */
    scanForPeripheral (extensionId: string) {
        if (this.peripheralExtensions[extensionId]) {
            this.peripheralExtensions[extensionId].scan();
        }
    }

    /**
     * Connect to the extension's specified peripheral.
     * @param {string} extensionId - the id of the extension.
     * @param {number} peripheralId - the id of the peripheral.
     */
    connectPeripheral (extensionId: string, peripheralId: string | number) {
        if (this.peripheralExtensions[extensionId]) {
            this.peripheralExtensions[extensionId].connect(peripheralId);
        }
    }

    /**
     * Disconnect from the extension's connected peripheral.
     * @param {string} extensionId - the id of the extension.
     */
    disconnectPeripheral (extensionId: string) {
        if (this.peripheralExtensions[extensionId]) {
            this.peripheralExtensions[extensionId].disconnect();
        }
    }

    /**
     * Returns whether the extension has a currently connected peripheral.
     * @param {string} extensionId - the id of the extension.
     * @return {boolean} - whether the extension has a connected peripheral.
     */
    getPeripheralIsConnected (extensionId: string) {
        let isConnected = false;
        if (this.peripheralExtensions[extensionId]) {
            isConnected = this.peripheralExtensions[extensionId].isConnected();
        }
        return isConnected;
    }

    /**
     * Emit an event to indicate that the microphone is being used to stream audio.
     * @param {boolean} listening - true if the microphone is currently listening.
     */
    emitMicListening (listening: boolean) {
        this.emit(Runtime.MIC_LISTENING, listening);
    }

    /**
     * Retrieve the function associated with the given opcode.
     * @param {!string} opcode The opcode to look up.
     * @return {Function} The function which implements the opcode.
     */
    emit (type: string, ...values: unknown[]) {
        listSearch.listsMayHaveChanged();
        return super.emit(type, ...values);
    }

    getOpcodeFunction (opcode: string) {
        let found: ReturnType<execute.Runtime['getOpcodeFunction']>;
        if (Object.prototype.hasOwnProperty.call(this._primitives, opcode)) found = this._primitives[opcode];
        return found;
    }

    getHatInfo (opcode: string) {
        return Object.prototype.hasOwnProperty.call(this._hats, opcode) ? this._hats[opcode] : null;
    }

    getFlowInfo (opcode: string) {
        return Object.prototype.hasOwnProperty.call(this._flowing, opcode) ? this._flowing[opcode] : null;
    }

    /**
     * Return whether an opcode represents a hat block.
     * @param {!string} opcode The opcode to look up.
     * @return {boolean} True if the op is known to be a hat.
     */
    getIsHat (opcode: string) {
        return Object.prototype.hasOwnProperty.call(this._hats, opcode);
    }

    /**
     * Return whether an opcode represents an edge-activated hat block.
     * @param {!string} opcode The opcode to look up.
     * @return {boolean} True if the op is known to be a edge-activated hat.
     */
    getIsEdgeActivatedHat (opcode: string) {
        return Object.prototype.hasOwnProperty.call(this._hats, opcode) &&
            this._hats[opcode].edgeActivated;
    }


    /**
     * Attach the audio engine
     * @param {!AudioEngine} audioEngine The audio engine to attach
     */
    attachAudioEngine (audioEngine: AudioEngine) {
        this.audioEngine = audioEngine;
    }

    /**
     * Attach the renderer
     * @param {!RenderWebGL} renderer The renderer to attach
     */
    attachRenderer (renderer: Renderer) {
        this.renderer = renderer;
        this.renderer.setLayerGroupOrdering(StageLayering.LAYER_GROUPS);
        this.renderer.offscreenTouching = !this.runtimeOptions.fencing;
        this.updatePrivacy();
    }

    /**
     * Set the bitmap adapter for the VM/runtime, which converts scratch 2
     * bitmaps to scratch 3 bitmaps. (Scratch 3 bitmaps are all bitmap resolution 2)
     * @param {!function} bitmapAdapter The adapter to attach
     */
    attachV2BitmapAdapter (bitmapAdapter: BitmapAdapter) {
        this.v2BitmapAdapter = bitmapAdapter;
    }

    /**
     * Attach the storage module
     * @param {!ScratchStorage} storage The storage module to attach
     */
    attachStorage (storage: Storage) {
        this.storage = storage;

        if (this.isPackaged) {
            // In packaged runtime mode, generating real asset IDs is a waste of time.
            // We do still want to preserve every asset having a unique ID.
            const originalCreateAsset = storage.createAsset;
            let assetIdCounter = 0;
            // eslint-disable-next-line no-unused-vars
            storage.createAsset = function packagedCreateAsset (assetType, dataFormat, data, assetId, generateId) {
                if (!assetId) {
                    assetId = (++assetIdCounter).toString();
                }
                return originalCreateAsset.call(
                    this,
                    assetType,
                    dataFormat,
                    data,
                    assetId,
                    // Never generate real asset ID
                    false
                );
            };
        }

        fetchWithTimeout.setFetch(storage.scratchFetch.scratchFetch);
        this.resetRunId();
    }

    // -----------------------------------------------------------------------------
    // -----------------------------------------------------------------------------

    /**
     * Create a thread and push it to the list of threads.
     * @param {!string} id ID of block that starts the stack.
     * @param {!Target} target Target to run thread on.
     * @param {?object} opts optional arguments
     * @param {?boolean} opts.stackClick true if the script was activated by clicking on the stack
     * @param {?boolean} opts.updateMonitor true if the script should update a monitor value
     * @return {!Thread} The newly created thread.
     */
    _pushThread (id: string, target: Target | null, opts?: ThreadOptions, slot?: ScriptSlot) {
        const stackClick = Boolean(opts && opts.stackClick);
        const updateMonitor = Boolean(opts && opts.updateMonitor);
        const state = stackClick || updateMonitor ? null : slot || Thread.scriptStateFor(required(target), id);
        const thread = new Thread(id, true, state);
        thread.target = target;
        thread.stackClick = stackClick;
        thread.updateMonitor = updateMonitor;
        thread.blockContainer = updateMonitor ?
            this.monitorBlocks :
            required(target).blocks;

        thread.threadIndex = this.threads.push(thread) - 1;
        thread.inThreadList = true;
        if (state) {
            state.attach(thread);
            this._threadMapStale = true;
        }

        // tw: compile new threads. Do not attempt to compile monitor threads.
        if (!updateMonitor && this.compilerOptions.enabled) {
            thread.tryCompile();
        }

        if (!updateMonitor && this.listenerCount(RuntimeEvents.THREAD_STARTED)) {
            this.emit(RuntimeEvents.THREAD_STARTED, thread);
        }
        return thread;
    }

    /**
     * Stop a thread: stop running it immediately, and remove it from the thread list later.
     * @param {!Thread} thread Thread object to remove from actives
     */
    _stopThread (thread: Thread) {
        // Mark the thread for later removal
        thread.isKilled = true;
        this._threadsKilled = true;
        // Inform sequencer to stop executing that thread.
        this.sequencer.retireThread(thread);
    }

    /**
     * Restart a thread in place, maintaining its position in the list of threads.
     * This is used by `startHats` to and is necessary to ensure 2.0-like execution order.
     * Test project: https://scratch.mit.edu/projects/130183108/
     * @param {!Thread} thread Thread object to restart.
     * @return {Thread} The restarted thread.
     */
    _restartThread (thread: Thread) {
        const state = thread.stackClick || thread.updateMonitor ? null :
            thread.scriptState || Thread.scriptStateFor(required(thread.target), thread.topBlock);
        const newThread = new Thread(thread.topBlock, true, state);
        newThread.target = thread.target;
        newThread.stackClick = thread.stackClick;
        newThread.updateMonitor = thread.updateMonitor;
        newThread.blockContainer = thread.blockContainer;
        if (state) {
            state.attach(newThread);
            this._threadMapStale = true;
        }
        // tw: when a thread is restarted, we have to check whether the previous script was attempted to be compiled.
        if (thread.triedToCompile && this.compilerOptions.enabled) {
            newThread.tryCompile();
        }
        if (!newThread.updateMonitor && this.listenerCount(RuntimeEvents.THREAD_STARTED)) {
            this.emit(RuntimeEvents.THREAD_STARTED, newThread);
        }
        // Restarting every receiver of a broadcast would search the whole list once each.
        const i = this.threads[thread.threadIndex] === thread ? thread.threadIndex : this.threads.indexOf(thread);
        if (i > -1) {
            this.threads[i] = newThread;
            newThread.threadIndex = i;
            thread.inThreadList = false;
            newThread.inThreadList = true;
            return newThread;
        }
        newThread.threadIndex = this.threads.push(newThread) - 1;
        newThread.inThreadList = true;
        return newThread;
    }

    emitCompileError (target: Target, error: unknown) {
        this.emit(Runtime.COMPILE_ERROR, target, error);
    }

    /**
     * Return whether a thread is currently active/running.
     * @param {?Thread} thread Thread object to check.
     * @return {boolean} True if the thread is active/running.
     */
    isActiveThread (thread: Thread) {
        return (
            (
                thread.stack.length > 0 &&
                thread.status !== Thread.STATUS_DONE) &&
            thread.inThreadList);
    }

    /**
     * Return whether a thread is waiting for more information or done.
     * @param {?Thread} thread Thread object to check.
     * @return {boolean} True if the thread is waiting
     */
    isWaitingThread (thread: Thread) {
        return (
            thread.status === Thread.STATUS_PROMISE_WAIT ||
            thread.status === Thread.STATUS_YIELD_TICK ||
            !this.isActiveThread(thread)
        );
    }

    /**
     * Toggle a script.
     * @param {!string} topBlockId ID of block that starts the script.
     * @param {?object} opts optional arguments to toggle script
     * @param {?string} opts.target target ID for target to run script on. If not supplied, uses editing target.
     * @param {?boolean} opts.stackClick true if the user activated the stack by clicking, false if not. This
     *     determines whether we show a visual report when turning on the script.
     */
    toggleScript (topBlockId: string, opts?: ThreadOptions) {
        opts = Object.assign({
            target: this._editingTarget,
            stackClick: false
        }, opts);
        // Remove any existing thread.
        for (let i = 0; i < this.threads.length; i++) {
            // Toggling a script that's already running turns it off
            if (
                this.threads[i].target === opts.target &&
                this.threads[i].topBlock === topBlockId &&
                this.threads[i].status !== Thread.STATUS_DONE
            ) {
                const blockContainer = required(opts.target).blocks;
                const opcode = blockContainer.getOpcode(blockContainer.getBlock(topBlockId));

                if (this.getIsEdgeActivatedHat(String(opcode)) && this.threads[i].stackClick !== opts.stackClick) {
                    // Allow edge activated hat thread stack click to coexist with
                    // edge activated hat thread that runs every frame
                    continue;
                }
                this._stopThread(this.threads[i]);
                return;
            }
        }
        // Otherwise add it.
        this._pushThread(topBlockId, required(opts.target), opts);
    }

    /**
     * Enqueue a script that when finished will update the monitor for the block.
     * @param {!string} topBlockId ID of block that starts the script.
     * @param {?Target} optTarget target Target to run script on. If not supplied, uses editing target.
     */
    addMonitorScript (topBlockId: string, optTarget?: Target | null) {
        if (!optTarget) optTarget = this._editingTarget;
        // Don't re-add the script if it's already running.
        const existingThread = this._monitorThreads.get(topBlockId);
        if (existingThread && existingThread.status !== Thread.STATUS_DONE && !existingThread.isKilled) {
            return;
        }
        // Otherwise add it.
        this._monitorThreads.set(topBlockId, this._pushThread(topBlockId, optTarget, {updateMonitor: true}));
    }

    /**
     * Run a function `f` for all scripts in a workspace.
     * `f` will be called with two parameters:
     *  - the top block ID of the script.
     *  - the target that owns the script.
     * @param {!Function} f Function to call for each script.
     * @param {Target=} optTarget Optionally, a target to restrict to.
     */
    allScriptsDo (f: (id: string, target: Target) => void, optTarget?: Target | null) {
        let targets = this.executableTargets;
        if (optTarget) {
            targets = [optTarget];
        }
        for (let t = targets.length - 1; t >= 0; t--) {
            const target = targets[t];
            const scripts = target.blocks.getScripts();
            for (let j = 0; j < scripts.length; j++) {
                const topBlockId = scripts[j];
                f(topBlockId, target);
            }
        }
    }

    allScriptsByOpcodeDo (opcode: string, f: (script: Script, target: Target) => void, optTarget?: Target | null) {
        let targets = this.executableTargets;
        if (optTarget) {
            targets = [optTarget];
        }
        for (let t = targets.length - 1; t >= 0; t--) {
            const target = targets[t];
            const scripts = BlocksRuntimeCache.getScripts(target.blocks, opcode);
            for (let j = 0; j < scripts.length; j++) {
                f(scripts[j], target);
            }
        }
    }

    _receiversFor (message: string) {
        const cache = this._broadcastReceivers || (this._broadcastReceivers = new Map<string, Receiver[]>());
        const previous = cache.get(message);
        if (previous) return previous;
        const receivers: Receiver[] = [];
        const targets = this.executableTargets;
        for (let t = targets.length - 1; t >= 0; t--) {
            const target = targets[t];
            const scripts = BlocksRuntimeCache.getScripts(target.blocks, 'event_whenbroadcastreceived');
            for (const script of BlocksRuntimeCache.getScriptsWithField(scripts, 'BROADCAST_OPTION', message)) {
                const id = script.blockId;
                receivers.push({target, index: t, id, slot: Thread.scriptStateFor(target, id)});
            }
        }
        if (receivers.length && message.length <= 256) {
            if (cache.size >= 256) cache.clear();
            cache.set(message, receivers);
        }
        return receivers;
    }

    /**
     * Start all relevant hats.
     * @param {!string} requestedHatOpcode Opcode of hats to start.
     * @param {object=} optMatchFields Optionally, fields to match on the hat.
     * @param {Target=} optTarget Optionally, a target to restrict to.
     * @return {Array.<Thread>} List of threads started by this function.
     */
    startHats (requestedHatOpcode: string, optMatchFields?: Dict<string> | null, optTarget?: Target | null) {
        if (!Object.prototype.hasOwnProperty.call(this._hats, requestedHatOpcode)) {
            // No known hat with this opcode.
            return;
        }
        const instance = this;
        const newThreads: Thread[] = [];
        // Look up metadata for the relevant hat.
        const hatMeta = required(instance.getHatInfo(requestedHatOpcode));
        if (this._paused && !hatMeta.edgeActivated && requestedHatOpcode !== 'event_whenbroadcastreceived' &&
            requestedHatOpcode !== 'control_start_as_clone') {
            return newThreads;
        }

        let fieldName: string | null = null;
        let fieldValue: string | null = null;
        let moreFields: Dict<string> | null = null;
        if (optMatchFields) {
            for (const field in optMatchFields) {
                if (!Object.prototype.hasOwnProperty.call(optMatchFields, field)) continue;
                const value = BlocksRuntimeCache.upperCase(optMatchFields[field]);
                if (fieldName === null) {
                    fieldName = field;
                    fieldValue = value;
                } else {
                    if (moreFields === null) moreFields = {};
                    moreFields[field] = value;
                }
            }
        }

        const restartExistingThreads = hatMeta.restartExistingThreads;
        const threads = this.threads;
        const targets = this.executableTargets;
        const receivers = requestedHatOpcode === 'event_whenbroadcastreceived' && restartExistingThreads &&
            !optTarget && fieldName === 'BROADCAST_OPTION' && moreFields === null && fieldValue !== null &&
            !this.listenerCount(RuntimeEvents.THREAD_STARTED) ? this._receiversFor(fieldValue) : null;
        let lastTarget = optTarget ? 0 : targets.length - 1;
        if (receivers) {
            const cache = this._broadcastReceivers;
            lastTarget = -1;
            for (let i = 0; i < receivers.length; i++) {
                const receiver = receivers[i];
                const {target, id} = receiver;
                const slot = this._broadcastReceivers === cache ? receiver.slot : Thread.scriptStateFor(target, id);
                const current = slot.thread;
                if (current && current.inThreadList &&
                    (threads[current.threadIndex] === current || threads.indexOf(current) !== -1)) {
                    newThreads.push(this._restartThread(current));
                } else {
                    newThreads.push(this._pushThread(id, target, undefined, slot));
                }
                if (this._broadcastReceivers !== cache && receivers[i + 1]?.target !== target) {
                    lastTarget = Math.min(receiver.index, targets.length) - 1;
                    break;
                }
            }
        }
        for (let t = lastTarget; t >= 0; t--) {
            const target = optTarget || targets[t];
            const all = BlocksRuntimeCache.getScripts(target.blocks, requestedHatOpcode);
            let scripts: readonly Script[] = all;
            if (fieldName !== null && scripts.length > BlocksRuntimeCache.MIN_SCRIPTS_TO_INDEX) {
                scripts = BlocksRuntimeCache.getScriptsWithField(all, fieldName, fieldValue);
            }
            const states = target.scriptStates;
            for (let j = 0; j < scripts.length; j++) {
                const script = scripts[j];
                // Match any requested fields.
                // For example: ensures that broadcasts match.
                // This needs to happen before the block is evaluated
                // (i.e., before the predicate can be run) because "broadcast and wait"
                // needs to have a precise collection of started threads.
                if (fieldName !== null) {
                    const hatFields = script.fieldsOfInputs;
                    const hatField = hatFields[fieldName];
                    if (!hatField || hatField.value !== fieldValue) continue;
                    if (moreFields !== null && !BlocksRuntimeCache.fieldsMatch(hatFields, moreFields)) continue;
                }
                const topBlockId = script.blockId;

                let listedHatThread: Thread | null = null;
                if (states !== null) {
                    const state = states.get(topBlockId);
                    if (typeof state !== 'undefined') {
                        const stateThread = state.thread;
                        if (stateThread !== null && stateThread.inThreadList && (
                            threads[stateThread.threadIndex] === stateThread ||
                            threads.indexOf(stateThread) !== -1
                        )) {
                            listedHatThread = stateThread;
                        }
                    }
                }

                if (restartExistingThreads) {
                    // If `restartExistingThreads` is true, we should stop
                    // any existing threads starting with the top block.
                    if (listedHatThread !== null) {
                        newThreads.push(this._restartThread(listedHatThread));
                        continue;
                    }
                } else if (listedHatThread !== null && listedHatThread.status !== STATUS_DONE) {
                    // If `restartExistingThreads` is false, we should
                    // give up if any threads with the top block are running.
                    continue;
                }
                // Start the thread with this top block.
                newThreads.push(this._pushThread(topBlockId, target));
            }
        }
        // For compatibility with Scratch 2, edge triggered hats need to be processed before
        // threads are stepped. See ScratchRuntime.as for original implementation
        for (let i = 0; i < newThreads.length; i++) {
            const thread = newThreads[i];
            try {
                if (thread.isCompiled) {
                    if (thread.executableHat) {
                        // It is quite likely that we are currently executing a block, so make sure
                        // that we leave the compiler's state intact at the end.
                        compilerExecute.saveGlobalState();
                        try {
                            if (!executable(thread)) throw new TypeError('Missing compiled hat');
                        compilerExecute(thread);
                        } finally {
                            compilerExecute.restoreGlobalState();
                        }
                    }
                } else {
                    execute(this.sequencer, thread);
                    thread.goToNextBlock();
                }
            } catch (error) {
                this.reportScriptError(thread, error);
                this.sequencer.retireThread(thread);
            }
        }
        if (this._pausedThreads !== null) {
            for (let i = 0; i < newThreads.length; i++) this.pauseThread(newThreads[i]);
        }
        if (this.listenerCount(RuntimeEvents.HATS_STARTED)) {
            this.emit(RuntimeEvents.HATS_STARTED, requestedHatOpcode, optMatchFields, newThreads);
        }
        return newThreads;
    }


    /**
     * Dispose all targets. Return to clean state.
     */
    dispose () {
        this.stopAll();
        // Deleting each target's variable's monitors.
        this.targets.forEach(target => {
            if (target.isOriginal) target.deleteMonitors();
        });

        this.targets.slice().forEach(this.disposeTarget, this);
        this.compiledRawSource = false;
        this.extensionStorage = {};
        // tw: explicitly emit a MONITORS_UPDATE instead of relying on implicit behavior of _step()
        if (!this._monitorState.empty()) {
            this._monitorState = new MonitorState();
            this.emit(Runtime.MONITORS_UPDATE, this._monitorState.shallowClone());
        }
        this.emit(Runtime.RUNTIME_DISPOSED);
        this.ioDevices.clock.resetProjectTimer();
        this.fontManager.clear();
        this.assetManager.clear();
        // @todo clear out extensions? turboMode? etc.

        // *********** Cloud *******************

        // If the runtime currently has cloud data,
        // emit a has cloud data update event resetting
        // it to false
        if (this.hasCloudData()) {
            this.emit(Runtime.HAS_CLOUD_DATA_UPDATE, false);
        }

        this.ioDevices.cloud.clear();

        // Reset runtime cloud data info
        const newCloudDataManager = cloudDataManager(this.cloudOptions);
        this.hasCloudData = newCloudDataManager.hasCloudVariables;
        this.canAddCloudVariable = newCloudDataManager.canAddCloudVariable;
        this.getNumberOfCloudVariables = newCloudDataManager.getNumberOfCloudVariables;
        this.addCloudVariable = this._initializeAddCloudVariable(newCloudDataManager);
        this.removeCloudVariable = this._initializeRemoveCloudVariable(newCloudDataManager);

        this.resetProgress();
    }

    /**
     * Add a target to the runtime. This tracks the sprite pane
     * ordering of the target. The target still needs to be put
     * into the correct execution order after calling this function.
     * @param {Target} target target to add
     */
    addTarget (target: Target) {
        this.targets.push(target);
        if (target.isOriginal) this.nameFlowStale = true;
        this._broadcastReceivers = null;
        this.executableTargets.push(target);
        if (target.isStage && !this._stageTarget) {
            this._stageTarget = target;
        }
        if (!this._targetCachesDirty) {
            // Appended last, so an existing entry always came earlier and still wins.
            if (!this._targetsById.has(target.id)) {
                this._targetsById.set(target.id, target);
            }
            if (!target.isStage && target.sprite && !this._spriteTargetsByName.has(target.sprite.name)) {
                this._spriteTargetsByName.set(target.sprite.name, target);
            }
        }
    }

    /**
     * Move a target in the execution order by a relative amount.
     *
     * A positve number will make the target execute earlier. A negative number
     * will make the target execute later in the order.
     *
     * @param {Target} executableTarget target to move
     * @param {number} delta number of positions to move target by
     * @returns {number} new position in execution order
     */
    moveExecutable (executableTarget: Target, delta: number) {
        return this.repositionExecutable(executableTarget, this.executableTargets.indexOf(executableTarget), delta);
    }

    /**
     * Move a target that is known to be at oldIndex by a relative amount.
     * @param {Target} executableTarget target to move
     * @param {number} oldIndex current position of the target in the execution order
     * @param {number} delta number of positions to move target by
     * @returns {number} new position in execution order
     */
    repositionExecutable (executableTarget: Target, oldIndex: number, delta: number) {
        const executableTargets = this.executableTargets;
        const lengthAfterRemoval = executableTargets.length - 1;
        let newIndex = oldIndex + delta;
        if (newIndex > lengthAfterRemoval) {
            newIndex = lengthAfterRemoval;
        }
        if (newIndex <= 0) {
            const firstAfterRemoval = oldIndex === 0 ? executableTargets[1] : executableTargets[0];
            if (lengthAfterRemoval > 0 && firstAfterRemoval.isStage) {
                newIndex = 1;
            } else {
                newIndex = 0;
            }
        }
        if (newIndex === oldIndex) {
            return newIndex;
        }
        this._broadcastReceivers = null;
        if (executableTargets[oldIndex] === executableTarget) {
            ArrayUtil.move(executableTargets, oldIndex, newIndex);
        } else {
            executableTargets.splice(oldIndex, 1);
            executableTargets.splice(newIndex, 0, executableTarget);
        }
        return newIndex;
    }

    /**
     * Set a target to execute at a specific position in the execution order.
     *
     * Infinity will set the target to execute first. 0 will set the target to
     * execute last (before the stage).
     *
     * @param {Target} executableTarget target to move
     * @param {number} newIndex position in execution order to place the target
     * @returns {number} new position in the execution order
     */
    setExecutablePosition (executableTarget: Target, newIndex: number) {
        const oldIndex = this.executableTargets.indexOf(executableTarget);
        return this.repositionExecutable(executableTarget, oldIndex, newIndex - oldIndex);
    }

    /**
     * Remove a target from the execution set.
     * @param {Target} executableTarget target to remove
     */
    removeExecutable (executableTarget: Target) {
        const oldIndex = this.executableTargets.indexOf(executableTarget);
        if (oldIndex > -1) {
            this._broadcastReceivers = null;
            ArrayUtil.removeAt(this.executableTargets, oldIndex);
        }
    }

    /**
     * Dispose of a target.
     * @param {!Target} disposingTarget Target to dispose of.
     */
    disposeTarget (disposingTarget: Target) {
        const index = this.targets.indexOf(disposingTarget);
        if (index === -1) {
            return;
        }
        ArrayUtil.removeAt(this.targets, index);
        if (disposingTarget.isOriginal) this.nameFlowStale = true;
        // Allow target to do dispose actions.
        disposingTarget.dispose();
        if (!this._targetCachesDirty) {
            if (this._targetsById.get(disposingTarget.id) === disposingTarget) {
                this._targetsById.delete(disposingTarget.id);
            }
            // Deleting a clone leaves the original mapped, so only a mapped target
            // forces a rescan to find whichever target is now first.
            const sprite = disposingTarget.sprite;
            if (sprite && this._spriteTargetsByName.get(sprite.name) === disposingTarget) {
                this._targetCachesDirty = true;
            }
        }
        if (this._stageTarget === disposingTarget) {
            this._stageTarget = null;
        }
    }

    /**
     * Stop any threads acting on the target.
     * @param {!Target} target Target to stop threads for.
     * @param {Thread=} optThreadException Optional thread to skip.
     */
    stopForTarget (target: Target, optThreadException?: Thread) {
        // Emit stop event to allow blocks to clean up any state.
        this.emit(Runtime.STOP_FOR_TARGET, target, optThreadException);

        // Stop any threads on the target.
        for (let i = 0; i < this.threads.length; i++) {
            if (this.threads[i] === optThreadException) {
                continue;
            }
            if (this.threads[i].target === target) {
                this._stopThread(this.threads[i]);
            }
        }
    }

    /**
     * Reset the Run ID. Call this any time the project logically starts, stops, or changes identity.
     */
    resetRunId () {
        if (!this.storage) {
            // see also: attachStorage
            return;
        }

        const newRunId = uuid.v1();
        this.storage.scratchFetch.setMetadata(this.storage.scratchFetch.RequestMetadata.RunId, newRunId);
    }

    /**
     * Start all threads that start with the green flag.
     */
    greenFlag () {
        this.stopAll();
        this.emit(Runtime.PROJECT_START);
        this.updateCurrentMSecs();
        this.ioDevices.clock.resetProjectTimer();
        this._greenFlagWaitsForCostumes = Boolean(this.renderer?.waitingSkinCount);
        this.targets.forEach(target => target.clearEdgeActivatedValues());
        // Inform all targets of the green flag.
        for (let i = 0; i < this.targets.length; i++) {
            this.targets[i].onGreenFlag();
        }
        this.startHats('event_whenflagclicked');
    }

    /**
     * Stop "everything."
     */
    stopAll () {
        // Emit stop event to allow blocks to clean up any state.
        this.emit(Runtime.PROJECT_STOP_ALL);
        this._greenFlagWaitsForCostumes = false;
        this._loggedScriptErrors.clear();

        // Dispose all clones.
        const newTargets: Target[] = [];
        for (let i = 0; i < this.targets.length; i++) {
            this.targets[i].onStopAll();
            if (Object.prototype.hasOwnProperty.call(this.targets[i], 'isOriginal') &&
                !this.targets[i].isOriginal) {
                this.targets[i].dispose();
            } else {
                newTargets.push(this.targets[i]);
            }
        }
        this.targets = newTargets;
        // Dispose of the active thread.
        if (this.sequencer.activeThread !== null) {
            this._stopThread(this.sequencer.activeThread);
        }
        // Remove all remaining threads from executing in the next tick.
        for (let i = 0; i < this.threads.length; i++) {
            this.threads[i].inThreadList = false;
        }
        this.threads = [];
        this._threadMapStale = true;
        this._monitorThreads.clear();

        this.resetRunId();
        this.setPaused(false);
    }

    isPaused () {
        return this._paused;
    }

    setPaused (paused: boolean) {
        paused = !!paused;
        if (paused === this._paused) return;
        this._paused = paused;
        const clock = this.ioDevices.clock;
        if (paused) {
            if (!clock._paused) clock.pause();
            this._pausedThreads = new Map<Thread, {status: number; time: number}>();
            for (let i = 0; i < this.threads.length; i++) {
                this.pauseThread(this.threads[i]);
            }
            this.emit(Runtime.RUNTIME_PAUSED);
        } else {
            if (clock._paused) clock.resume();
            const pausedThreads = this._pausedThreads;
            this._pausedThreads = null;
            ThreadPause.releaseThreads(required(pausedThreads), this.threads, this.currentMSecs);
            this.emit(Runtime.RUNTIME_UNPAUSED);
        }
    }

    pauseThread (thread: Thread) {
        if (this._pausedThreads !== null) ThreadPause.holdThread(this._pausedThreads, thread, this.currentMSecs);
    }

    getPausedThreadState (thread: Thread) {
        return this._pausedThreads === null ? null : this._pausedThreads.get(thread) || null;
    }

    _renderInterpolatedPositions () {
        const frameStarted = this.frameLoop._lastStepTime;
        const now = this.frameLoop.now();
        const timeSinceStart = now - frameStarted;
        const progressInFrame = Math.min(1, Math.max(0, timeSinceStart / this.currentStepTime));

        interpolate.interpolate(this, progressInFrame);

        if (this.renderer) {
            this._drawFrame();
            if (this.sampler.enableBasic) required(this.sampler.pc)[0] = Sampler.IDLE;
        }
    }

    _drawFrame () {
        const drawTime = this.frameLoop.now();
        if (this._lastDrawTime !== 0) {
            this.screenRefreshTime = drawTime - this._lastDrawTime;
        }
        this._lastDrawTime = drawTime;
        if (typeof document === 'object' && document.hidden) return;
        if (this.profiler !== null) {
            if (rendererDrawProfilerId === -1) {
                rendererDrawProfilerId = this.profiler.idByName('RenderWebGL.draw');
            }
            this.profiler.start(rendererDrawProfilerId);
        }
        if (this.sampler.enableBasic) required(this.sampler.pc)[0] = Sampler.RENDERER;
        required(this.renderer).draw();
        if (this.profiler !== null) {
            this.profiler.stop();
        }
    }

    get threadMap () {
        if (this._threadMapStale) this._rebuildThreadMap();
        return this._threadMap;
    }

    set threadMap (threadMap: Map<string, Thread>) {
        this._threadMap = threadMap;
        this._threadMapStale = false;
    }

    _rebuildThreadMap () {
        this._threadMapStale = false;
        this._threadMap.clear();
        for (const thread of this.threads) {
            if (!thread.stackClick && !thread.updateMonitor) {
                this._threadMap.set(thread.getId(), thread);
            }
        }
    }

    updateThreadMap () {
        this._rebuildThreadMap();
        for (const thread of this.threads) {
            if (!thread.stackClick && !thread.updateMonitor) {
                const state = Thread.scriptStateFor(required(thread.target), thread.topBlock);
                state.attach(thread);
                thread.inThreadList = true;
            }
        }
    }

    /**
     * Repeatedly run `sequencer.stepThreads` and filter out
     * inactive threads after each iteration.
     */
    _step () {
        if (this.sampler.enableBasic) required(this.sampler.pc)[0] = Sampler.RUNTIME;
        if (this._beforeStepListeners !== null) callListeners(this._beforeStepListeners);

        if (this.interpolationEnabled) {
            interpolate.setupInitialState(this);
        }

        if (this.profiler !== null) {
            if (stepProfilerId === -1) {
                stepProfilerId = this.profiler.idByName('Runtime._step');
            }
            this.profiler.start(stepProfilerId);
        }

        // Clean up threads that were told to stop during or since the last step.
        // The thread map is maintained incrementally everywhere else, so it only goes
        // stale when a killed thread is dropped here before the sequencer can retire it.
        if (this._threadsKilled) {
            this._threadsKilled = false;
            let nextThreadIndex = 0;
            for (let i = 0; i < this.threads.length; i++) {
                const thread = this.threads[i];
                if (thread.isKilled) {
                    thread.inThreadList = false;
                } else {
                    this.threads[nextThreadIndex] = thread;
                    thread.threadIndex = nextThreadIndex;
                    nextThreadIndex++;
                }
            }
            if (nextThreadIndex !== this.threads.length) {
                this.threads.length = nextThreadIndex;
                this._threadMapStale = true;
            }
        }

        // Find all edge-activated hats, and add them to threads to be evaluated.
        if (!this._paused && !this.renderer?.waitingSkinCount) {
            for (const hatType in this._hats) {
                if (!Object.prototype.hasOwnProperty.call(this._hats, hatType)) continue;
                const hat = this._hats[hatType];
                if (hat.edgeActivated) {
                    this.startHats(hatType);
                }
            }
        }
        this.redrawRequested = false;
        this._pushMonitors();
        if (this.profiler !== null) {
            if (stepThreadsProfilerId === -1) {
                stepThreadsProfilerId = this.profiler.idByName('Sequencer.stepThreads');
            }
            this.profiler.start(stepThreadsProfilerId);
        }
        if (this._pausedThreads !== null) ThreadPause.keepThreadsHeld(this._pausedThreads, this.threads);
        this.emit(Runtime.BEFORE_EXECUTE);
        const doneThreads = this._scriptsWaitForCostumes() ? [] : this.sequencer.stepThreads();
        if (this.profiler !== null) {
            this.profiler.stop();
        }
        this.emit(Runtime.AFTER_EXECUTE);
        this._updateGlows(doneThreads);
        // Add done threads so that even if a thread finishes within 1 frame, the green
        // flag will still indicate that a script ran.
        this._emitProjectRunStatus(
            this.threads.length + doneThreads.length + this.sequencer.doneThreadsNotKept -
                this._getMonitorThreadCount(this.threads) -
                this._getMonitorThreadCount(doneThreads));
        // Store threads that completed this iteration for testing and other
        // internal purposes.
        this._lastStepDoneThreads = doneThreads;

        if (this.renderer && !this.frameLoop._interpolationAnimation && !this.frameLoop.deferDraw) {
            this._drawFrame();
            if (this.sampler.enableBasic) required(this.sampler.pc)[0] = Sampler.RUNTIME;
        }

        if (this._refreshTargets) {
            this.emit(Runtime.TARGETS_UPDATE, false /* Don't emit project changed */);
            this._refreshTargets = false;
        }

        if (this._monitorState.dirty) {
            this.emit(Runtime.MONITORS_UPDATE, this._monitorState.shallowClone());
            this._monitorState.dirty = false;
        }

        if (this.profiler !== null) {
            this.profiler.stop();
            this.profiler.reportFrames();
        }

        if (this._afterStepListeners !== null) callListeners(this._afterStepListeners);
        if (this.sampler.enableBasic) required(this.sampler.pc)[0] = Sampler.IDLE;
    }

    addStepListener ({before, after}: {before?: Listener; after?: Listener}) {
        if (typeof before !== 'function' && typeof after !== 'function') {
            throw new TypeError('A step listener needs a before or after function');
        }
        if (typeof before === 'function') this._beforeStepListeners = withListener(this._beforeStepListeners, before);
        if (typeof after === 'function') this._afterStepListeners = withListener(this._afterStepListeners, after);
        let removed = false;
        return () => {
            if (removed) return;
            removed = true;
            this._beforeStepListeners = withoutListener(this._beforeStepListeners, before);
            this._afterStepListeners = withoutListener(this._afterStepListeners, after);
        };
    }

    /**
     * Get the number of threads in the given array that are monitor threads (threads
     * that update monitor values, and don't count as running a script).
     * @param {!Array.<Thread>} threads The set of threads to look through.
     * @return {number} The number of monitor threads in threads.
     */
    _getMonitorThreadCount (threads: Thread[]) {
        let count = 0;
        for (let i = 0; i < threads.length; i++) {
            if (threads[i].updateMonitor) count++;
        }
        if (this._pausedThreads !== null) count += ThreadPause.countHeldThreads(this._pausedThreads, threads);
        return count;
    }

    /**
     * Queue monitor blocks to sequencer to be run.
     */
    _pushMonitors () {
        if (this.targets.length === 0) {
            // Project is not loaded yet, but monitors might be. Don't try to start anything.
            return;
        }
        this.monitorBlocks.runAllMonitored(this);
    }

    /**
     * Set the current editing target known by the runtime.
     * @param {!Target} editingTarget New editing target.
     */
    setEditingTarget (editingTarget: Target | null) {
        const oldEditingTarget = this._editingTarget;
        this._editingTarget = editingTarget;
        // Script glows must be cleared.
        this._scriptGlowsPreviousFrame = [];
        this._updateGlows();

        if (oldEditingTarget !== this._editingTarget) {
            this.requestToolboxExtensionsUpdate();
        }
    }

    setProjectName (name: string) {
        this.projectName = typeof name === 'string' ? name : '';
    }

    setTurboMode (turboModeOn: boolean) {
        this.turboMode = !!turboModeOn;
        this.emit(this.turboMode ? Runtime.TURBO_MODE_ON : Runtime.TURBO_MODE_OFF);
    }

    /**
     * Set whether we are in 30 TPS compatibility mode.
     * @param {boolean} compatibilityModeOn True iff in compatibility mode.
     */
    setCompatibilityMode (compatibilityModeOn: boolean) {
        // tw: "compatibility mode" is replaced with a generic framerate setter,
        // but this method is kept for compatibility
        if (compatibilityModeOn) {
            this.setFramerate(30);
        } else {
            this.setFramerate(60);
        }
    }

    /**
     * tw: Change runtime target frames per second
     * @param {number} framerate Target frames per second
     */
    setFramerate (framerate: number) {
        // Convert negative framerates to 1FPS
        // Note that 0 is a special value which means "matching device screen refresh rate"
        if (framerate < 0) framerate = 1;
        this.frameLoop.setFramerate(framerate);
        this.emit(Runtime.FRAMERATE_CHANGED, framerate);
    }

    /**
     * tw: Enable or disable interpolation.
     * @param {boolean} interpolationEnabled True if interpolation should be enabled.
     */
    setInterpolation (interpolationEnabled: boolean) {
        this.interpolationEnabled = interpolationEnabled;
        this.frameLoop.setInterpolation(this.interpolationEnabled);
        this.emit(Runtime.INTERPOLATION_CHANGED, interpolationEnabled);
    }

    setLoadsOtherCostumesLater (loadsOtherCostumesLater: boolean) {
        this.loadsOtherCostumesLater = loadsOtherCostumesLater;
    }

    _scriptsWaitForCostumes () {
        const waiting = Boolean(this.renderer?.waitingSkinCount) &&
            (this._greenFlagWaitsForCostumes || this.threads.some(thread => !thread.updateMonitor));
        if (waiting) this.renderer?.loadWaitingSkins?.();
        if (waiting !== this.waitingForCostumes) {
            this.waitingForCostumes = waiting;
            this.emit(Runtime.WAITING_FOR_COSTUMES, waiting);
        }
        if (this._greenFlagWaitsForCostumes && !waiting) {
            this._greenFlagWaitsForCostumes = false;
            this.updateCurrentMSecs();
            this.ioDevices.clock.resetProjectTimer();
        }
        return waiting;
    }

    setExtendableOperators (extendableOperators: boolean) {
        this.extendableOperators = !!extendableOperators;
    }

    /**
     * tw: Update runtime options
     * @param {*} runtimeOptions New options
     */
    setRuntimeOptions (runtimeOptions: Partial<RuntimeOptions>) {
        this.runtimeOptions = Object.assign({}, this.runtimeOptions, runtimeOptions);
        this.emit(Runtime.RUNTIME_OPTIONS_CHANGED, this.runtimeOptions);
        if (this.renderer) {
            this.renderer.offscreenTouching = !this.runtimeOptions.fencing;
        }
    }

    /**
     * tw: Update compiler options
     * @param {*} compilerOptions New options
     */
    setCompilerOptions (compilerOptions: Partial<CompilerOptions>) {
        this.compilerOptions = Object.assign({}, this.compilerOptions, compilerOptions);
        this.resetAllCaches();
        this.emit(Runtime.COMPILER_OPTIONS_CHANGED, this.compilerOptions);
    }

    /**
     * Change width and height of stage. This will also inform the renderer of the new stage size.
     * @param {number} width New stage width
     * @param {number} height New stage height
     */
    setStageSize (width: number, height: number) {
        width = Math.round(Math.max(1, width));
        height = Math.round(Math.max(1, height));
        if (this.stageWidth !== width || this.stageHeight !== height) {
            const deltaX = width - this.stageWidth;
            const deltaY = height - this.stageHeight;
            // Preserve monitor location relative to the center of the stage
            if (this._monitorState.size > 0) {
                const offsetX = deltaX / 2;
                const offsetY = deltaY / 2;
                for (const monitor of this._monitorState.valueSeq()) {
                    const x = monitor.get('x');
                    const y = monitor.get('y');
                    if (typeof x !== 'number' || typeof y !== 'number') continue;
                    this.requestUpdateMonitor({
                        id: monitor.id,
                        x: x + offsetX,
                        y: y + offsetY
                    });
                }
                this.emit(Runtime.MONITORS_UPDATE, this._monitorState.shallowClone());
            }

            this.stageWidth = width;
            this.stageHeight = height;
            if (this.renderer) {
                this.renderer.setStageSize(
                    -width / 2,
                    width / 2,
                    -height / 2,
                    height / 2
                );
            }

            this.emit(Runtime.STAGE_SIZE_CHANGED, width, height);
        }
    }

    // eslint-disable-next-line no-unused-vars
    setInEditor (inEditor: boolean) {
        // no-op
    }

    /**
     * TW: Enable "packaged runtime" mode. This is a one-way operation.
     */
    convertToPackagedRuntime () {
        if (this.storage) {
            throw new Error('convertToPackagedRuntime must be called before attachStorage');
        }

        this.isPackaged = true;
    }

    /**
     * tw: Reset the cache of all block containers.
     */
    /**
     * Replace the set of breakpointed block ids.
     * @param {?Iterable<string>} blockIds Block ids, or null to clear.
     */
    setBreakpoints (blockIds: Iterable<string, unknown, unknown> | null) {
        const next = new Set(blockIds || []);
        this.breakpoints = next.size ? next : null;
        this.breakpointsRevision++;
    }

    /**
     * Whether any block of a script, or of a procedure it calls, matches a test.
     * @param {!Blocks} blocks Block container of the script.
     * @param {string} topBlockId Top block of the script.
     * @param {function(string, object): boolean} matches Test called with each block id and block.
     * @return {boolean} True if a block matched.
     */
    _someScriptBlock (blocks: Blocks, topBlockId: string, matches: (id: string, block: Blocks.Data) => boolean) {
        const seen = new Set<string>();
        const pending: (string | null | undefined)[] = [topBlockId];
        while (pending.length) {
            const id = pending.pop();
            if (!id || seen.has(id)) continue;
            seen.add(id);
            const block = blocks.getBlock(id);
            if (!block) continue;
            if (matches(id, block)) return true;
            pending.push(block.next);
            for (const name in block.inputs) pending.push(block.inputs[name].block);
            if (block.opcode === 'procedures_call' && block.mutation) {
                pending.push(blocks.getProcedureDefinition(String(block.mutation.proccode)));
            }
        }
        return false;
    }

    /**
     * Whether a script, or a procedure it calls, contains a breakpointed block.
     * @param {!Blocks} blocks Block container of the script.
     * @param {string} topBlockId Top block of the script.
     * @return {boolean} True if a breakpoint can stop the script.
     */
    scriptHasBreakpoint (blocks: Blocks, topBlockId: string) {
        const breakpoints = this.breakpoints;
        if (breakpoints === null) return false;
        return this._someScriptBlock(blocks, topBlockId, id => breakpoints.has(id));
    }

    /**
     * Whether a script, or a procedure it calls, uses a block that only the compiler can run.
     * @param {!Blocks} blocks Block container of the script.
     * @param {string} topBlockId Top block of the script.
     * @return {boolean} True if the interpreter has no implementation for one of its blocks.
     */
    scriptNeedsCompiler (blocks: Blocks, topBlockId: string) {
        return this._someScriptBlock(blocks, topBlockId, (id, block) => !block.shadow &&
            !Object.prototype.hasOwnProperty.call(this._primitives, block.opcode) &&
            !Object.prototype.hasOwnProperty.call(this._hats, block.opcode));
    }

    /**
     * Whether a compiled thread's script contains a breakpoint, cached per breakpoint revision.
     * @param {!Thread} thread Compiled thread.
     * @return {boolean} True if the thread should stop at its next yield point.
     */
    compiledThreadHasBreakpoint (thread: Thread) {
        if (thread.breakpointsRevision !== this.breakpointsRevision) {
            thread.breakpointsRevision = this.breakpointsRevision;
            thread.hasBreakpoint = this.scriptHasBreakpoint(required(thread.blockContainer), thread.topBlock);
        }
        return thread.hasBreakpoint;
    }

    resetAllCaches () {
        for (const target of this.targets) {
            if (target.isOriginal) {
                target.blocks.resetCache();
            }
        }
        this.flyoutBlocks.resetCache();
        this.monitorBlocks.resetCache();
    }

    /**
     * Add an "addon block"
     * @param {object} options Options object
     * @param {string} options.procedureCode The ID of the block
     * @param {function} options.callback The callback, called with (args, BlockUtility). May return a promise.
     * @param {string[]} [options.arguments] Names of the arguments accepted. Optional if no arguments.
     * @param {boolean} [options.hidden] True to not include this block in the block palette
     * @param {1|2} [options.return] 1 for round reporter, 2 for boolean reported, leave empty for statement.
     * @param {boolean} [options.yields] False if the callback never yields, waits or returns a promise. The compiler
     * then calls it directly, so a custom block that uses it does not have to be able to pause.
     */
    addAddonBlock (options: Addon) {
        const procedureCode = options.procedureCode;

        const argumentNames = options.arguments || [];
        const names = argumentNames;
        const ids = argumentNames.map((_, i) => `arg${i}`);
        const argumentDefaults = options.argumentDefaults || [];
        const defaults = argumentNames.map((_, i) => (
            typeof argumentDefaults[i] === 'undefined' ? '' : `${argumentDefaults[i]}`
        ));
        this.addonBlocks[procedureCode] = {
            namesIdsDefaults: [names, ids, defaults],
            ...options
        };

        if (!options.hidden) {
            const ID = 'a-b';
            let blockInfo = this._blockInfo.find(i => i.id === ID);
            if (!blockInfo) {
                // eslint-disable-next-line max-len
                const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><path d="M14.92 1.053A13.835 13.835 0 0 0 1.052 14.919v18.162a13.835 13.835 0 0 0 13.866 13.866h18.162a13.835 13.835 0 0 0 13.866-13.866V14.919A13.835 13.835 0 0 0 33.081 1.053zm16.6 12.746L41.72 24 31.52 34.201l-3.276-3.275L35.17 24l-6.926-6.926Zm-15.116.073 3.278 3.278L12.83 24l6.926 6.926L16.48 34.2 6.28 24Z" style="fill:#29beb8;fill-opacity:1;stroke:none;stroke-width:1.51371;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1"/></svg>';
                blockInfo = {
                    id: ID,
                    name: maybeFormatMessage({
                        id: 'tw.blocks.addons',
                        default: 'Addons',
                        description: 'Name of the addon block category in the extension list'
                    }),
                    color1: '#29beb8',
                    color2: '#3aa8a4',
                    color3: '#3aa8a4',
                    menuIconURI: `data:image/svg+xml;,${encodeURIComponent(ICON)}`,
                    blocks: [],
                    customFieldTypes: {},
                    menuInfo: {},
                    menus: []
                };
                this._blockInfo.unshift(blockInfo);
            }

            const argumentTypes = procedureCode.match(/%[nbs]/g) || [];
            const shadows = argumentTypes.map((type, i) => {
                if (defaults[i] === '' || (type !== '%s' && type !== '%n')) {
                    return '';
                }
                const shadowType = type === '%n' ? 'math_number' : 'text';
                const fieldName = type === '%n' ? 'NUM' : 'TEXT';
                return `<value name="${xmlEscape(ids[i])}"><shadow type="${shadowType}">` +
                    `<field name="${fieldName}">${xmlEscape(defaults[i])}</field></shadow></value>`;
            }).join('');

            blockInfo.blocks.push({
                info: {},
                xml:
                   '<block type="procedures_call" gap="16"><mutation generateshadows="true" warp="false"' +
                    ` proccode="${xmlEscape(procedureCode)}"` +
                    ` argumentnames="${xmlEscape(JSON.stringify(names))}"` +
                    ` argumentids="${xmlEscape(JSON.stringify(ids))}"` +
                    ` argumentdefaults="${xmlEscape(JSON.stringify(defaults))}"` +
                    `${options.return ? ` return="${xmlEscape(options.return.toString())}"` : ''}` +
                    `></mutation>${shadows}</block>`
            });
        }

        this.resetAllCaches();
    }

    getAddonBlock (procedureCode: string | null | undefined) {
        if (Object.prototype.hasOwnProperty.call(this.addonBlocks, String(procedureCode))) {
            return this.addonBlocks[String(procedureCode)];
        }
        return null;
    }

    findProjectOptionsComment () {
        const target = this.getTargetForStage();
        if (!target || !target.comments) return null;
        const comments = target.comments;
        for (const comment of Object.values(comments)) {
            if (ProjectOptionsComment.isProjectOptionsText(comment.text)) {
                return comment;
            }
        }
        return null;
    }

    parseProjectOptions () {
        this._storedProjectOptions = null;
        const comment = this.findProjectOptionsComment();
        if (!comment) return;
        const result = ProjectOptionsComment.parseProjectOptionsText(comment.text);
        if (result.error === ProjectOptionsComment.NO_OPTIONS_LINE) {
            log.warn('Config comment does not contain valid line');
            return;
        }
        if (result.error) {
            log.warn('Config comment has invalid JSON', result.cause);
            return;
        }

        const parsed = result.options;
        if (!isRecord(parsed)) return;
        this._storedProjectOptions = parsed;

        if (isArray(parsed.products)) {
            this._products = parsed.products;
        } else {
            this._products = [];
        }
        if (isArray(parsed.items)) {
            this._items = parsed.items;
        } else {
            this._items = [];
        }
        if (isRecord(parsed.testEntitlements)) {
            this._testEntitlements = parsed.testEntitlements;
        } else {
            this._testEntitlements = {};
        }

        if (typeof parsed.framerate === 'number') {
            this.setFramerate(parsed.framerate);
        }
        if (parsed.turbo) {
            this.setTurboMode(true);
        }
        if (parsed.interpolation) {
            this.setInterpolation(true);
        }
        if (parsed.runtimeOptions) {
            this.setRuntimeOptions(Object.assign({}, parsed.runtimeOptions));
        }
        if (parsed.hq && this.renderer) {
            this.renderer.setUseHighQualityRender(true);
        }
        const storedWidth = Number(parsed.width) || this.stageWidth;
        const storedHeight = Number(parsed.height) || this.stageHeight;
        if (storedWidth !== this.stageWidth || storedHeight !== this.stageHeight) {
            this.setStageSize(storedWidth, storedHeight);
        }
    }

    clampMonitorsToStage () {
        const isNum = (n: unknown): n is number => typeof n === 'number' && !isNaN(n);
        for (const monitor of this._monitorState.values()) {
            if (!isNum(monitor.x) || !isNum(monitor.y)) continue;
            const x = MathUtil.clamp(monitor.x, 0, this.stageWidth);
            const y = MathUtil.clamp(monitor.y, 0, this.stageHeight);
            if (x !== monitor.x || y !== monitor.y) {
                this.requestUpdateMonitor({id: monitor.id, x, y});
            }
        }
    }

    getStoredProjectOptions () {
        return this._storedProjectOptions;
    }

    _generateAllProjectOptions () {
        return {
            framerate: this.frameLoop.framerate,
            runtimeOptions: this.runtimeOptions,
            interpolation: this.interpolationEnabled,
            turbo: this.turboMode,
            hq: this.renderer ? this.renderer.useHighQualityRender : false,
            width: this.stageWidth,
            height: this.stageHeight
        };
    }

    generateDifferingProjectOptions (): ReturnType<typeof ProjectOptionsComment.differingProjectOptions> {
        return ProjectOptionsComment.differingProjectOptions(
            this._defaultStoredSettings,
            this._generateAllProjectOptions()
        );
    }

    storeProjectOptions (extraOptions: ProjectSettings | null = null) {
        const options: Dict<unknown> = this.generateDifferingProjectOptions();

        if (this._storedProjectOptions && this._storedProjectOptions.mistwarpTheme) {
            options.mistwarpTheme = this._storedProjectOptions.mistwarpTheme;
        }

        const currentProducts = this.getProducts();
        if (currentProducts && currentProducts.length > 0) {
            options.products = currentProducts;
        }

        const currentItems = this.getItems();
        if (currentItems && currentItems.length > 0) {
            options.items = currentItems;
        }

        const currentTestEntitlements = this.getTestEntitlements();
        if (currentTestEntitlements && Object.keys(currentTestEntitlements).length > 0) {
            options.testEntitlements = currentTestEntitlements;
        }

        const currentCategoryOrder = this.getCategoryOrder();
        if (currentCategoryOrder.length > 0) {
            options.categoryOrder = currentCategoryOrder;
        }

        if (extraOptions && typeof extraOptions === 'object') {
            if (Object.prototype.hasOwnProperty.call(extraOptions, 'mistwarpTheme')) {
                options.mistwarpTheme = extraOptions.mistwarpTheme;
            }
            if (Object.prototype.hasOwnProperty.call(extraOptions, 'products')) {
                options.products = extraOptions.products;
                this._products = extraOptions.products;
            }
            if (Object.prototype.hasOwnProperty.call(extraOptions, 'items')) {
                options.items = extraOptions.items;
                this._items = extraOptions.items;
            }
            if (Object.prototype.hasOwnProperty.call(extraOptions, 'testEntitlements')) {
                options.testEntitlements = extraOptions.testEntitlements;
                this._testEntitlements = extraOptions.testEntitlements;
            }
            if (Object.prototype.hasOwnProperty.call(extraOptions, 'categoryOrder')) {
                const categoryOrder = extraOptions.categoryOrder;
                if (Array.isArray(categoryOrder) && categoryOrder.length > 0) {
                    options.categoryOrder = categoryOrder;
                } else {
                    delete options.categoryOrder;
                }
            }
        }
        this._storedProjectOptions = {...(this._storedProjectOptions || {}), ...options};
        if (!options.categoryOrder) {
            delete this._storedProjectOptions.categoryOrder;
        }
        const text = ProjectOptionsComment.serializeProjectOptionsText(options);
        const existingComment = this.findProjectOptionsComment();
        if (existingComment) {
            required(this.getTargetForStage()).updateComment(existingComment.id, {text});
        } else {
            const target = this.getTargetForStage();
            if (target) {
                // TODO: smarter position logic
                target.createComment(uid(), null, text, 50, 50, 350, 170, false);
            }
        }
        this.emitProjectChanged();
    }

    getCategoryOrder () {
        const stored = this._storedProjectOptions;
        if (!stored || !isArray(stored.categoryOrder)) return [];
        const order: unknown[] = stored.categoryOrder;
        return order.filter(id => typeof id === 'string');
    }

    setCategoryOrder (categoryOrder: string[]) {
        this.storeProjectOptions({categoryOrder: Array.isArray(categoryOrder) ? categoryOrder : []});
    }

    getProducts () {
        if (Array.isArray(this._products)) return this._products;
        if (this._storedProjectOptions && isArray(this._storedProjectOptions.products)) {
            return this._storedProjectOptions.products;
        }
        return [];
    }

    setProducts (products: Products) {
        this._products = Array.isArray(products) ? products : [];
        this.storeProjectOptions({products: this._products});
        this.emit(RuntimeEvents.PRODUCTS_CHANGED, this._products);
    }

    getItems () {
        if (Array.isArray(this._items)) return this._items;
        if (this._storedProjectOptions && isArray(this._storedProjectOptions.items)) {
            return this._storedProjectOptions.items;
        }
        return [];
    }

    setItems (items: Products) {
        this._items = Array.isArray(items) ? items : [];
        this.storeProjectOptions({items: this._items});
        this.emit(RuntimeEvents.ITEMS_CHANGED, this._items);
    }

    getTestEntitlements () {
        if (this._testEntitlements && typeof this._testEntitlements === 'object') {
            return this._testEntitlements;
        }
        if (this._storedProjectOptions && isRecord(this._storedProjectOptions.testEntitlements)) {
            return this._storedProjectOptions.testEntitlements;
        }
        return {};
    }

    setTestEntitlements (entitlements: Dict<unknown>) {
        this._testEntitlements = (entitlements && typeof entitlements === 'object') ? entitlements : {};
        this.storeProjectOptions({testEntitlements: this._testEntitlements});
        this.emit(RuntimeEvents.ENTITLEMENTS_CHANGED, this._testEntitlements);
    }

    grantProduct (productId: string, username: string) {
        const pid = String(productId || '').trim();
        const user = String(username || '').trim()
            .toLowerCase();
        if (!pid || !user) return false;
        const entitlements = {...this.getTestEntitlements()};
        const currentList = isArray(entitlements[pid]) ? [...entitlements[pid]] : [];
        if (!currentList.includes(user)) {
            currentList.push(user);
            entitlements[pid] = currentList;
            this.setTestEntitlements(entitlements);
        }
        return true;
    }

    revokeProduct (productId: string, username: string) {
        const pid = String(productId || '').trim();
        const user = String(username || '').trim()
            .toLowerCase();
        if (!pid || !user) return false;
        const entitlements = {...this.getTestEntitlements()};
        if (!isArray(entitlements[pid])) return false;
        const filtered = entitlements[pid].filter(u => typeof u !== 'string' || u.toLowerCase() !== user);
        entitlements[pid] = filtered;
        this.setTestEntitlements(entitlements);
        return true;
    }

    ownsProduct (productId: string, username: string) {
        const pid = String(productId || '').trim();
        const user = String(username || '').trim()
            .toLowerCase();
        if (!pid || !user) return false;
        const entitlements = this.getTestEntitlements();
        const list = isArray(entitlements[pid]) ? entitlements[pid] : [];
        return list.some(u => typeof u === 'string' && u.toLowerCase() === user);
    }

    /**
     * Eagerly (re)compile all scripts within this project.
     */
    precompile () {
        this.allScriptsDo((topBlockId, target) => {
            const topBlock = target.blocks.getBlock(topBlockId);
            if (this.getIsHat(required(topBlock).opcode)) {
                const thread = new Thread(topBlockId);
                thread.target = target;
                thread.blockContainer = target.blocks;
                thread.tryCompile();
            }
        });
    }

    enableDebug () {
        this.resetAllCaches();
        this.debug = true;
    }

    disableDebug () {
        this.resetAllCaches();
        this.debug = false;
    }

    /**
     * Emit glows/glow clears for scripts after a single tick.
     * Looks at `this.threads` and notices which have turned on/off new glows.
     * @param {Array.<Thread>=} optExtraThreads Optional list of inactive threads.
     */
    _collectRequestedGlows (threads: Thread[], requestedGlowsThisFrame: string[]) {
        for (let i = 0; i < threads.length; i++) {
            const thread = threads[i];
            const target = thread.target;
            if (target === this._editingTarget) {
                const blockForThread = thread.blockGlowInFrame;
                if (thread.requestScriptGlowInFrame || thread.stackClick) {
                    let script = required(target).blocks.getTopLevelScript(blockForThread);
                    if (!script) {
                        // Attempt to find in flyout blocks.
                        script = this.flyoutBlocks.getTopLevelScript(
                            blockForThread
                        );
                    }
                    if (script) {
                        requestedGlowsThisFrame.push(script);
                    }
                }
            }
        }
    }

    /**
     * Emit glows/glow clears for scripts after a single tick.
     * Looks at `this.threads` and notices which have turned on/off new glows.
     * @param {Array.<Thread>=} optExtraThreads Optional list of inactive threads.
     */
    _updateGlows (optExtraThreads?: Thread[] | null) {
        // Without an editing target no thread can request a glow, so there is only
        // work to do if glows from a previous frame still need clearing.
        if (!this._editingTarget && this._scriptGlowsPreviousFrame.length === 0) {
            return;
        }
        // Set of scripts that request a glow this frame.
        const requestedGlowsThisFrame: string[] = [];
        // Final set of scripts glowing during this frame.
        const finalScriptGlows: string[] = [];
        // Find all scripts that should be glowing.
        this._collectRequestedGlows(this.threads, requestedGlowsThisFrame);
        if (optExtraThreads) {
            this._collectRequestedGlows(optExtraThreads, requestedGlowsThisFrame);
        }
        // Compare to previous frame.
        for (let j = 0; j < this._scriptGlowsPreviousFrame.length; j++) {
            const previousFrameGlow = this._scriptGlowsPreviousFrame[j];
            if (requestedGlowsThisFrame.indexOf(previousFrameGlow) < 0) {
                // Glow turned off.
                this.glowScript(previousFrameGlow, false);
            } else {
                // Still glowing.
                finalScriptGlows.push(previousFrameGlow);
            }
        }
        for (let k = 0; k < requestedGlowsThisFrame.length; k++) {
            const currentFrameGlow = requestedGlowsThisFrame[k];
            if (this._scriptGlowsPreviousFrame.indexOf(currentFrameGlow) < 0) {
                // Glow turned on.
                this.glowScript(currentFrameGlow, true);
                finalScriptGlows.push(currentFrameGlow);
            }
        }
        this._scriptGlowsPreviousFrame = finalScriptGlows;
    }

    /**
     * Emit run start/stop after each tick. Emits when `this.threads.length` goes
     * between non-zero and zero
     *
     * @param {number} nonMonitorThreadCount The new nonMonitorThreadCount
     */
    _emitProjectRunStatus (nonMonitorThreadCount: number) {
        if (this._nonMonitorThreadCount === 0 && nonMonitorThreadCount > 0) {
            this.emit(Runtime.PROJECT_RUN_START);
        }
        if (this._nonMonitorThreadCount > 0 && nonMonitorThreadCount === 0) {
            this.emit(Runtime.PROJECT_RUN_STOP);
        }
        this._nonMonitorThreadCount = nonMonitorThreadCount;
    }

    /**
     * "Quiet" a script's glow: stop the VM from generating glow/unglow events
     * about that script. Use when a script has just been deleted, but we may
     * still be tracking glow data about it.
     * @param {!string} scriptBlockId Id of top-level block in script to quiet.
     */
    quietGlow (scriptBlockId: string) {
        const index = this._scriptGlowsPreviousFrame.indexOf(scriptBlockId);
        if (index > -1) {
            this._scriptGlowsPreviousFrame.splice(index, 1);
        }
    }

    /**
     * Emit feedback for block glowing (used in the sequencer).
     * @param {?string} blockId ID for the block to update glow
     * @param {boolean} isGlowing True to turn on glow; false to turn off.
     */
    glowBlock (blockId: string, isGlowing: boolean) {
        if (isGlowing) {
            this.emit(Runtime.BLOCK_GLOW_ON, {id: blockId});
        } else {
            this.emit(Runtime.BLOCK_GLOW_OFF, {id: blockId});
        }
    }

    /**
     * Emit feedback for script glowing.
     * @param {?string} topBlockId ID for the top block to update glow
     * @param {boolean} isGlowing True to turn on glow; false to turn off.
     */
    glowScript (topBlockId: string, isGlowing: boolean) {
        if (isGlowing) {
            this.emit(Runtime.SCRIPT_GLOW_ON, {id: topBlockId});
        } else {
            this.emit(Runtime.SCRIPT_GLOW_OFF, {id: topBlockId});
        }
    }

    /**
     * Emit whether blocks are being dragged over gui
     * @param {boolean} areBlocksOverGui True if blocks are dragged out of blocks workspace, false otherwise
     */
    emitBlockDragUpdate (areBlocksOverGui: boolean) {
        this.emit(Runtime.BLOCK_DRAG_UPDATE, areBlocksOverGui);
    }

    /**
     * Emit event to indicate that the block drag has ended with the blocks outside the blocks workspace
     * @param {Array.<object>} blocks The set of blocks dragged to the GUI
     * @param {string} topBlockId The original id of the top block being dragged
     */
    emitBlockEndDrag (blocks: Blocks.Data[] | {blocks: Blocks.Data[]; frames: object[]}, topBlockId?: string) {
        this.emit(Runtime.BLOCK_DRAG_END, blocks, topBlockId);
    }

    /**
     * Emit value for reporter to show in the blocks.
     * @param {Target} target The target that the block was run in.
     * @param {string} blockId ID for the block.
     * @param {string} value Value to show associated with the block.
     */
    visualReport (target: Target | string | null, blockId: unknown, value?: unknown) {
        // Extensions using the legacy compiler API generated two-argument calls.
        if (arguments.length === 2) {
            value = blockId;
            blockId = target;
            target = this.getEditingTarget();
        }
        if (target === this.getEditingTarget()) {
            this.emit(Runtime.VISUAL_REPORT, {
                id: blockId,
                value: safeStringify(value)
            });
        }
    }

    /**
     * Add a monitor to the state. If the monitor already exists in the state,
     * updates those properties that are defined in the given monitor record.
     * @param {import('./monitor-record.js')} monitor Monitor to add.
     */
    requestAddMonitor (monitor: MonitorRecord) {
        if (!this.requestUpdateMonitor(monitor)) { // update monitor if it exists in the state
            // if the monitor did not exist in the state, add it
            this._monitorState.set(required(monitor.id), monitor);
        }
    }

    /**
     * Update a monitor in the state and report success/failure of update.
     * @param {import('./monitor-record.js').ExternalDelta} delta Monitor values to update. Values on the monitor will
     *     overwrite values on the old monitor with the same ID. If a value isn't defined on the new monitor,
     *     the old monitor will keep its old value.
     * @return {boolean} true if monitor exists in the state and was updated, false if it did not exist.
     */
    requestUpdateMonitor (delta: Parameters<typeof MonitorRecord.externalDeltaToJS>[0]) {
        delta = MonitorRecord.externalDeltaToJS(delta);
        const id = required(delta.id);
        if (this._monitorState.has(id)) {
            this._monitorState.set(id, delta);
            return true;
        }
        return false;
    }

    /**
     * Removes a monitor from the state. Does nothing if the monitor already does
     * not exist in the state.
     * @param {!string} monitorId ID of the monitor to remove.
     */
    requestRemoveMonitor (monitorId: string) {
        this._monitorState.delete(monitorId);
    }

    /**
     * Hides a monitor and returns success/failure of action.
     * @param {!string} monitorId ID of the monitor to hide.
     * @return {boolean} true if monitor exists and was updated, false otherwise
     */
    requestHideMonitor (monitorId: string) {
        return this.requestUpdateMonitor({
            id: monitorId,
            visible: false
        });
    }

    /**
     * Shows a monitor and returns success/failure of action.
     * not exist in the state.
     * @param {!string} monitorId ID of the monitor to show.
     * @return {boolean} true if monitor exists and was updated, false otherwise
     */
    requestShowMonitor (monitorId: string) {
        return this.requestUpdateMonitor({
            id: monitorId,
            visible: true
        });
    }

    /**
     * Removes all monitors with the given target ID from the state. Does nothing if
     * the monitor already does not exist in the state.
     * @param {!string} targetId Remove all monitors with given target ID.
     */
    requestRemoveMonitorByTargetId (targetId: string) {
        this._monitorState.filter(value => value.targetId !== targetId);
    }

    /**
     * Target management and storage.
     * @type {Array.<!Target>}
     */
    get targets () {
        return this._targets;
    }

    /**
     * Replacing the target list wholesale invalidates the lookup tables. Mutations
     * through addTarget and disposeTarget keep them up to date incrementally.
     * @param {Array.<!Target>} targets New target list.
     */
    set targets (targets: Target[]) {
        this._targets = targets;
        this.invalidateTargetCaches();
    }

    /**
     * Rebuild the target lookup tables. Both map to the first matching target in
     * `this.targets` order, which is what the linear scans these replace returned.
     */
    _rebuildTargetCaches () {
        this._targetsById.clear();
        this._spriteTargetsByName.clear();
        for (let i = 0; i < this.targets.length; i++) {
            const target = this.targets[i];
            if (!this._targetsById.has(target.id)) {
                this._targetsById.set(target.id, target);
            }
            if (!target.isStage && target.sprite && !this._spriteTargetsByName.has(target.sprite.name)) {
                this._spriteTargetsByName.set(target.sprite.name, target);
            }
        }
        this._targetCachesDirty = false;
    }

    /**
     * Mark the target lookup tables as needing a rebuild. Call after any change to
     * `this.targets` or to a sprite's name that isn't handled incrementally.
     */
    invalidateTargetCaches () {
        this._targetCachesDirty = true;
    }

    /**
     * Get a target by its id.
     * @param {string} targetId Id of target to find.
     * @return {?Target} The target, if found.
     */
    getTargetById (targetId: string) {
        if (this._targetCachesDirty) this._rebuildTargetCaches();
        return this._targetsById.get(targetId);
    }

    /**
     * Get the first original (non-clone-block-created) sprite given a name.
     * @param {string} spriteName Name of sprite to look for.
     * @return {?Target} Target representing a sprite of the given name.
     */
    getSpriteTargetByName (spriteName: string) {
        if (this._targetCachesDirty) this._rebuildTargetCaches();
        return this._spriteTargetsByName.get(spriteName);
    }

    /**
     * Get a target by its drawable id.
     * @param {number} drawableID drawable id of target to find
     * @return {?Target} The target, if found
     */
    getTargetByDrawableId (drawableID: number) {
        for (let i = 0; i < this.targets.length; i++) {
            const target = this.targets[i];
            if (target.drawableID === drawableID) return target;
        }
    }

    /**
     * Update the clone counter to track how many clones are created.
     * @param {number} changeAmount How many clones have been created/destroyed.
     */
    changeCloneCounter (changeAmount: number) {
        this._cloneCounter += changeAmount;
    }

    /**
     * Return whether there are clones available.
     * @return {boolean} True until the number of clones hits runtimeOptions.maxClones
     */
    clonesAvailable () {
        return this._cloneCounter < this.runtimeOptions.maxClones;
    }

    /**
     * Handle that the project has loaded in the Virtual Machine.
     */
    handleProjectLoaded () {
        this.emit(Runtime.PROJECT_LOADED);
        this.resetRunId();
    }

    /**
     * Report that the project has changed in a way that would affect serialization
     */
    emitProjectChanged () {
        this.emit(Runtime.PROJECT_CHANGED);
    }

    /**
     * Report that a new target has been created, possibly by cloning an existing target.
     * @param {Target} newTarget - the newly created target.
     * @param {Target} [sourceTarget] - the target used as a source for the new clone, if any.
     * @fires Runtime#targetWasCreated
     */
    fireTargetWasCreated (newTarget: Target, sourceTarget?: Target) {
        this.emit(RuntimeEvents.TARGET_WAS_CREATED, newTarget, sourceTarget);
    }

    /**
     * Report that a clone target is being removed.
     * @param {Target} target - the target being removed
     * @fires Runtime#targetWasRemoved
     */
    fireTargetWasRemoved (target: Target) {
        this.emit(RuntimeEvents.TARGET_WAS_REMOVED, target);
    }

    /**
     * Get a target representing the Scratch stage, if one exists.
     * @return {?Target} The target, if found.
     */
    getTargetForStage () {
        if (this._stageTarget) {
            return this._stageTarget;
        }
        for (let i = 0; i < this.targets.length; i++) {
            const target = this.targets[i];
            if (target.isStage) {
                this._stageTarget = target;
                return target;
            }
        }
    }

    /**
     * Get the editing target.
     * @return {?Target} The editing target.
     */
    getEditingTarget () {
        return this._editingTarget;
    }

    getAllVarNamesOfType (varType: Variable['type']) {
        let varNames: string[] = [];
        for (const target of this.targets) {
            const targetVarNames = target.getAllVariableNamesInScopeByType(varType, true);
            varNames = varNames.concat(targetVarNames);
        }
        return varNames;
    }

    /**
     * Get the label or label function for an opcode
     * @param {string} extendedOpcode - the opcode you want a label for
     * @return {object} - object with label and category
     * @property {string} category - the category for this opcode
     * @property {Function} [labelFn] - function to generate the label for this opcode
     * @property {string} [label] - the label for this opcode if `labelFn` is absent
     */
    getLabelForOpcode (extendedOpcode: string) {
        if (typeof extendedOpcode !== 'string') return;
        const [category, opcode] = StringUtil.splitFirst(extendedOpcode, '_');
        if (!(category && opcode)) return;

        const categoryInfo = this._blockInfo.find(ci => ci.id === category);
        if (!categoryInfo) return;

        const block = categoryInfo.blocks.find(b => typeof b.info === 'object' && 'opcode' in b.info && b.info.opcode === opcode);
        if (!block || typeof block.info !== 'object' || !('opcode' in block.info)) return;

        // TODO: we may want to format the label in a locale-specific way.
        return {
            category: 'extension', // This assumes that all extensions have the same monitor color.
            label: `${categoryInfo.name}: ${block.info.text}`
        };
    }

    /**
     * Create a new global variable avoiding conflicts with other variable names.
     * @param {string} variableName The desired variable name for the new global variable.
     * This can be turned into a fresh name as necessary.
     * @param {string} optVarId An optional ID to use for the variable. A new one will be generated
     * if a falsey value for this parameter is provided.
     * @param {string} optVarType The type of the variable to create. Defaults to Variable.SCALAR_TYPE.
     * @return {Variable} The new variable that was created.
     */
    createNewGlobalVariable (variableName: string, optVarId?: string | null, optVarType?: Variable['type']) {
        const varType = (typeof optVarType === 'string') ? optVarType : Variable.SCALAR_TYPE;
        const allVariableNames = this.getAllVarNamesOfType(varType);
        const newName = StringUtil.unusedName(variableName, allVariableNames);
        const variable = Variable.create(optVarId || uid(), newName, varType);
        const stage = this.getTargetForStage();
        required(stage).installVariable(variable);
        return variable;
    }

    /**
     * Tell the runtime to request a redraw.
     * Use after a clone/sprite has completed some visible operation on the stage.
     */
    requestRedraw () {
        this.redrawRequested = true;
    }

    /**
     * Emit a targets update at the end of the step if the provided target is
     * the original sprite
     * @param {!Target} target Target requesting the targets update
     */
    requestTargetsUpdate (target: Target) {
        if (!target.isOriginal) return;
        this._refreshTargets = true;
    }

    /**
     * Emit an event that indicates that the blocks on the workspace need updating.
     */
    requestBlocksUpdate () {
        this.emit(Runtime.BLOCKS_NEED_UPDATE);
    }

    /**
     * Emit an event that indicates that the toolbox extension blocks need updating.
     */
    requestToolboxExtensionsUpdate () {
        this.emit(Runtime.TOOLBOX_EXTENSIONS_NEED_UPDATE);
    }

    /**
     * Set up timers to repeatedly step in a browser.
     */
    start () {
        // Do not start if we are already running
        if (this.frameLoop.running) return;
        this.frameLoop.start();
        this.emit(Runtime.RUNTIME_STARTED);
    }

    /**
     * @deprecated Used by old versions of TurboWarp. Superceded by upstream's quit()
     */
    stop () {
        this.quit();
    }

    /**
     * Quit the Runtime, clearing any handles which might keep the process alive.
     * Do not use the runtime after calling this method. This method is meant for test shutdown.
     */
    quit () {
        if (!this.frameLoop.running) {
            return;
        }
        this.frameLoop.stop();
        this.emit(Runtime.RUNTIME_STOPPED);
    }

    /**
     * Turn on profiling.
     * @param {Profiler/FrameCallback} onFrame A callback handle passed a
     * profiling frame when the profiler reports its collected data.
     */
    enableProfiling (onFrame: ConstructorParameters<typeof Profiler>[0]) {
        if (Profiler.available()) {
            this.profiler = new Profiler(onFrame);
        }
    }

    /**
     * Turn off profiling.
     */
    disableProfiling () {
        this.profiler = null;
    }

    /**
     * Update a millisecond timestamp value that is saved on the Runtime.
     * This value is helpful in certain instances for compatibility with Scratch 2,
     * which sometimes uses a `currentMSecs` timestamp value in Interpreter.as
     */
    updateCurrentMSecs () {
        this.currentMSecs = Date.now();
    }

    updatePrivacy () {
        this.privacyRestrictionsActive = (
            this.enforcePrivacy &&
            Object.values(this.externalCommunicationMethods).some(i => i)
        );
        if (this.renderer && this.renderer.setPrivateSkinAccess) {
            this.renderer.setPrivateSkinAccess(!this.privacyRestrictionsActive);
        }
    }

    /**
     * @param {boolean} enabled True if restrictions should be enforced to protect user privacy.
     */
    setEnforcePrivacy (enabled: boolean) {
        this.enforcePrivacy = enabled;
        this.updatePrivacy();
    }

    /**
     * @param {string} method Name of the method in Runtime.externalCommunicationMethods
     * @param {boolean} enabled True if the feature is enabled.
     */
    setExternalCommunicationMethod (method: keyof Runtime['externalCommunicationMethods'], enabled: boolean) {
        if (!Object.prototype.hasOwnProperty.call(this.externalCommunicationMethods, method)) {
            throw new Error(`Unknown method: ${method}`);
        }
        this.externalCommunicationMethods[method] = enabled;
        this.updatePrivacy();
    }

    emitAssetProgress (detail?: AssetProgress) {
        this.emit(Runtime.ASSET_PROGRESS, this.finishedAssetRequests, this.totalAssetRequests, detail);
    }

    resetProgress () {
        this.finishedAssetRequests = 0;
        this.totalAssetRequests = 0;
        this.emitAssetProgress();
    }

    /**
     * Wrap an asset loading promise with progress support.
     * @template T
     * @param {() => Promise<T>} callback
     * @returns {Promise<T>}
     */
    wrapAssetRequest<T> (callback: () => Promise<T>) {
        this.totalAssetRequests++;
        this.emitAssetProgress();

        const onSuccess = (result: T) => {
            this.finishedAssetRequests++;
            this.emitAssetProgress();
            return result;
        };

        const onError = (error: unknown) => {
            this.finishedAssetRequests++;
            this.emitAssetProgress();
            throw error;
        };

        return callback().then(onSuccess, onError);
    }
}

/**
 * Event fired after a new target has been created, possibly by cloning an existing target.
 *
 * @event Runtime#targetWasCreated
 * @param {Target} newTarget - the newly created target.
 * @param {Target} [sourceTarget] - the target used as a source for the new clone, if any.
 */

for (const [eventName, value] of Object.entries(RuntimeEvents)) {
    Object.defineProperty(Runtime, eventName, {
        get: () => value,
        configurable: true
    });
}

export = Runtime;
