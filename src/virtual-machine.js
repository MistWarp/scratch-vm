let _TextEncoder;
if (typeof TextEncoder === 'undefined') {
    _TextEncoder = require('text-encoding').TextEncoder;
} else {
    _TextEncoder = TextEncoder;
}
const EventEmitter = require('events');
const EditingCommands = require('./editing/commands');
const JSZip = require('@turbowarp/jszip');
const normalizeAssetData = require('./util/normalize-asset-data');
const isUncompressedWav = require('./util/is-uncompressed-wav');
const reuseCompressedAsset = require('./serialization/compressed-asset-cache');

const Buffer = require('buffer').Buffer;
const centralDispatch = require('./dispatch/central-dispatch');
const ExtensionManager = require('./extension-support/extension-manager');
const log = require('./util/log');
const MathUtil = require('./util/math-util');
const Runtime = require('./engine/runtime');
const VirtualMachineEvents = require('./virtual-machine-events');
const RenderedTarget = require('./sprites/rendered-target');
const Sprite = require('./sprites/sprite');
const StringUtil = require('./util/string-util');
const formatMessage = require('format-message');

const Variable = require('./engine/variable');
const newBlockIds = require('./util/new-block-ids');
const {ReturnType, isCompilerType} = require('./compiler/enums.js');

const {loadCostume} = require('./import/load-costume.js');
const {loadSound} = require('./import/load-sound.js');
const {serializeSounds, serializeCostumes} = require('./serialization/serialize-assets');
require('canvas-toBlob');
const {exportCostume} = require('./serialization/tw-costume-import-export');
const Base64Util = require('./util/base64-util');
const Sampler = require('./engine/tw-sampler.js');
const fractchContext = require('./serialization/fractch-context');
const {replaceTargetScripts} = require('./engine/replace-target-scripts');

const RESERVED_NAMES = ['_mouse_', '_stage_', '_edge_', '_myself_', '_random_'];

const RESERVED_METADATA_KEYS = ['semver', 'vm', 'origin', 'platform'];

if (typeof document === 'undefined') {
    global.document = {
        createElement: tagName => {
            if (String(tagName).toLowerCase() !== 'canvas') return {};
            return {
                getContext: () => null,
                width: 0,
                height: 0
            };
        }
    };
}

// Disable missing translation warnings in console
formatMessage.setup({
    missingTranslation: 'ignore'
});

const safePerformanceMark = name => {
    if (typeof performance === 'undefined' || typeof performance.mark !== 'function') return;
    try {
        performance.mark(name);
    } catch (e) {
        // Ignore
    }
};

const safePerformanceMeasure = (name, startMark, endMark) => {
    if (typeof performance === 'undefined' || typeof performance.measure !== 'function') return;
    try {
        performance.measure(name, startMark, endMark);
    } catch (e) {
        // performance.measure() can throw if either mark was GC'd or missing.
        log.error(e);
    }
};

const createRuntimeService = runtime => {
    const service = {};
    service._refreshExtensionPrimitives = runtime._refreshExtensionPrimitives.bind(runtime);
    service._registerExtensionPrimitives = runtime._registerExtensionPrimitives.bind(runtime);
    service._unregisterExtensionPrimitives = runtime._unregisterExtensionPrimitives.bind(runtime);
    service._setExtensionOrder = runtime._setExtensionOrder.bind(runtime);
    return service;
};

/**
 * Handles connections between blocks, stage, and extensions.
 * @constructor
 */
class VirtualMachine extends EventEmitter {
    constructor () {
        super();

        /**
         * VM runtime, to store blocks, I/O devices, sprites/targets, etc.
         * @type {!Runtime}
         */
        this.runtime = new Runtime();
        // Allow the runtime (and compiled jsexecute helper functions) to resolve back to the VM.
        // This is used for runtimeOptions access inside compiled code.
        this.runtime.vm = this;
        centralDispatch.setService('runtime', createRuntimeService(this.runtime)).catch(e => {
            log.error(`Failed to register runtime service: ${JSON.stringify(e)}`);
        });

        /**
         * The "currently editing"/selected target ID for the VM.
         * Block events from any Blockly workspace are routed to this target.
         * @type {Target}
         */
        this.editingTarget = null;
        this._broadcastCleanupNeeded = true;

        /**
         * The currently dragging target, for redirecting IO data.
         * @type {Target}
         */
        this._dragTarget = null;

        // Runtime emits are passed along as VM emits.
        this.runtime.on(Runtime.SCRIPT_GLOW_ON, glowData => {
            this.emit(Runtime.SCRIPT_GLOW_ON, glowData);
        });
        this.runtime.on(Runtime.SCRIPT_GLOW_OFF, glowData => {
            this.emit(Runtime.SCRIPT_GLOW_OFF, glowData);
        });
        this.runtime.on(Runtime.BLOCK_GLOW_ON, glowData => {
            this.emit(Runtime.BLOCK_GLOW_ON, glowData);
        });
        this.runtime.on(Runtime.BLOCK_GLOW_OFF, glowData => {
            this.emit(Runtime.BLOCK_GLOW_OFF, glowData);
        });
        this.runtime.on(Runtime.PROJECT_START, () => {
            this.emit(Runtime.PROJECT_START);
        });
        this.runtime.on(Runtime.PROJECT_RUN_START, () => {
            this.emit(Runtime.PROJECT_RUN_START);
        });
        this.runtime.on(Runtime.PROJECT_RUN_STOP, () => {
            this.emit(Runtime.PROJECT_RUN_STOP);
        });
        this.runtime.on(Runtime.PROJECT_CHANGED, () => {
            this.emit(Runtime.PROJECT_CHANGED);
        });
        this.runtime.on(Runtime.VISUAL_REPORT, visualReport => {
            this.emit(Runtime.VISUAL_REPORT, visualReport);
        });
        this.runtime.on(Runtime.TARGETS_UPDATE, emitProjectChanged => {
            this.emitTargetsUpdate(emitProjectChanged);
        });
        this.runtime.on(Runtime.MONITORS_UPDATE, monitorList => {
            this.emit(Runtime.MONITORS_UPDATE, monitorList);
        });
        this.runtime.on(Runtime.BLOCK_DRAG_UPDATE, areBlocksOverGui => {
            this.emit(Runtime.BLOCK_DRAG_UPDATE, areBlocksOverGui);
        });
        this.runtime.on(Runtime.BLOCK_DRAG_END, (blocks, topBlockId) => {
            this.emit(Runtime.BLOCK_DRAG_END, blocks, topBlockId);
        });
        this.runtime.on(Runtime.EXTENSION_ADDED, categoryInfo => {
            this.emit(Runtime.EXTENSION_ADDED, categoryInfo);
        });
        this.runtime.on(Runtime.EXTENSION_REMOVED, info => {
            this.emit(Runtime.EXTENSION_REMOVED, info);
        });
        this.runtime.on(Runtime.EXTENSIONS_REORDERED, info => {
            this.emit(Runtime.EXTENSIONS_REORDERED, info);
        });
        this.runtime.on(Runtime.EXTENSION_FIELD_ADDED, fieldInfo => {
            this.emit(Runtime.EXTENSION_FIELD_ADDED, fieldInfo);
        });
        this.runtime.on(Runtime.BLOCKSINFO_UPDATE, categoryInfo => {
            this.emit(Runtime.BLOCKSINFO_UPDATE, categoryInfo);
        });
        this.runtime.on(Runtime.BLOCKS_NEED_UPDATE, () => {
            this._broadcastCleanupNeeded = true;
            this.emitWorkspaceUpdate();
        });
        this.runtime.on(Runtime.TOOLBOX_EXTENSIONS_NEED_UPDATE, () => {
            this.extensionManager.refreshBlocks();
        });
        this.runtime.on(Runtime.PERIPHERAL_LIST_UPDATE, info => {
            this.emit(Runtime.PERIPHERAL_LIST_UPDATE, info);
        });
        this.runtime.on(Runtime.USER_PICKED_PERIPHERAL, info => {
            this.emit(Runtime.USER_PICKED_PERIPHERAL, info);
        });
        this.runtime.on(Runtime.PERIPHERAL_CONNECTED, () =>
            this.emit(Runtime.PERIPHERAL_CONNECTED)
        );
        this.runtime.on(Runtime.PERIPHERAL_REQUEST_ERROR, data =>
            this.emit(Runtime.PERIPHERAL_REQUEST_ERROR, data)
        );
        this.runtime.on(Runtime.PERIPHERAL_DISCONNECTED, () =>
            this.emit(Runtime.PERIPHERAL_DISCONNECTED)
        );
        this.runtime.on(Runtime.PERIPHERAL_CONNECTION_LOST_ERROR, data =>
            this.emit(Runtime.PERIPHERAL_CONNECTION_LOST_ERROR, data)
        );
        this.runtime.on(Runtime.PERIPHERAL_SCAN_TIMEOUT, () =>
            this.emit(Runtime.PERIPHERAL_SCAN_TIMEOUT)
        );
        this.runtime.on(Runtime.MIC_LISTENING, listening => {
            this.emit(Runtime.MIC_LISTENING, listening);
        });
        this.runtime.on(Runtime.RUNTIME_STARTED, () => {
            this.emit(Runtime.RUNTIME_STARTED);
        });
        this.runtime.on(Runtime.RUNTIME_STOPPED, () => {
            this.emit(Runtime.RUNTIME_STOPPED);
        });
        this.runtime.on(Runtime.RUNTIME_PAUSED, () => {
            this.emit(Runtime.RUNTIME_PAUSED);
        });
        this.runtime.on(Runtime.RUNTIME_UNPAUSED, () => {
            this.emit(Runtime.RUNTIME_UNPAUSED);
        });
        this.runtime.on(Runtime.HAS_CLOUD_DATA_UPDATE, hasCloudData => {
            this.emit(Runtime.HAS_CLOUD_DATA_UPDATE, hasCloudData);
        });
        this.runtime.on(Runtime.RUNTIME_OPTIONS_CHANGED, runtimeOptions => {
            this.emit(Runtime.RUNTIME_OPTIONS_CHANGED, runtimeOptions);
        });
        this.runtime.on(Runtime.COMPILER_OPTIONS_CHANGED, compilerOptions => {
            this.emit(Runtime.COMPILER_OPTIONS_CHANGED, compilerOptions);
        });
        this.runtime.on(Runtime.FRAMERATE_CHANGED, framerate => {
            this.emit(Runtime.FRAMERATE_CHANGED, framerate);
        });
        this.runtime.on(Runtime.INTERPOLATION_CHANGED, framerate => {
            this.emit(Runtime.INTERPOLATION_CHANGED, framerate);
        });
        this.runtime.on(Runtime.STAGE_SIZE_CHANGED, (width, height) => {
            this.emit(Runtime.STAGE_SIZE_CHANGED, width, height);
        });
        this.runtime.on(Runtime.COMPILE_ERROR, (target, error) => {
            this.emit(Runtime.COMPILE_ERROR, target, error);
        });
        this.runtime.on(Runtime.ASSET_PROGRESS, (finished, total, detail) => {
            this.emit(Runtime.ASSET_PROGRESS, finished, total, detail);
        });
        this.runtime.on(Runtime.TURBO_MODE_OFF, () => {
            this.emit(Runtime.TURBO_MODE_OFF);
        });
        this.runtime.on(Runtime.TURBO_MODE_ON, () => {
            this.emit(Runtime.TURBO_MODE_ON);
        });

        this._loadProjectInterceptors = [];
        this._projectMetadata = new Map();

        this.extensionManager = new ExtensionManager(this);
        this.securityManager = this.extensionManager.securityManager;
        this.runtime.extensionManager = this.extensionManager;

        this.editingCommands = new EditingCommands(this);
        this.blockListener = this.blockListener.bind(this);
        this.flyoutBlockListener = this.flyoutBlockListener.bind(this);
        this.monitorBlockListener = this.monitorBlockListener.bind(this);
        this.variableListener = this.variableListener.bind(this);

        /**
         * Export some internal classes for extensions.
         */
        this.exports = {
            Sprite,
            RenderedTarget,
            JSZip,
            Variable,
            Sampler,

            compiler: Object.freeze({
                types: ReturnType,
                register: (extensionId, blocks) => {
                    if (typeof extensionId !== 'string' || !extensionId || !blocks || typeof blocks !== 'object') {
                        throw new TypeError('compiler.register expects an extension ID and block descriptor object');
                    }
                    for (const opcode of Object.keys(blocks)) {
                        const descriptor = blocks[opcode];
                        if (!descriptor || typeof descriptor.compile !== 'function' ||
                            !isCompilerType(descriptor.type)) {
                            throw new TypeError(`Invalid compiler descriptor for ${extensionId}_${opcode}`);
                        }
                        this.runtime.compilerExtensions.set(`${extensionId}_${opcode}`, Object.freeze({
                            type: descriptor.type,
                            compile: descriptor.compile
                        }));
                    }
                    this.runtime.resetAllCaches();
                }
            }),

            these_broke_before_and_will_break_again: () => {
                console.warn('You are using unsupported APIs. WHEN your code breaks, do not expect help.');
                return {
                    JSGenerator: require('./compiler/jsgen.js'),
                    IRGenerator: require('./compiler/irgen.js').IRGenerator,
                    ScriptTreeGenerator: require('./compiler/irgen.js').ScriptTreeGenerator,
                    IntermediateStackBlock: require('./compiler/intermediate.js').IntermediateStackBlock,
                    IntermediateInput: require('./compiler/intermediate.js').IntermediateInput,
                    IntermediateStack: require('./compiler/intermediate.js').IntermediateStack,
                    IntermediateScript: require('./compiler/intermediate.js').IntermediateScript,
                    IntermediateRepresentation: require('./compiler/intermediate.js').IntermediateRepresentation,
                    StackOpcode: require('./compiler/enums.js').StackOpcode,
                    InputOpcode: require('./compiler/enums.js').InputOpcode,
                    InputType: require('./compiler/enums.js').InputType,
                    Thread: require('./engine/thread.js'),
                    execute: require('./engine/execute.js')
                };
            },

            i_will_not_ask_for_help_when_these_break: () => {
                this.emit(VirtualMachineEvents.LEGACY_EXTENSION_API, 'i_will_not_ask_for_help_when_these_break');

                const oldCompilerCompatibility = require('./compiler/old-compiler-compatibility.js');
                oldCompilerCompatibility.enabled = true;

                return {
                    IRGenerator: oldCompilerCompatibility.IRGeneratorStub,
                    ScriptTreeGenerator: oldCompilerCompatibility.ScriptTreeGeneratorStub,
                    JSGenerator: oldCompilerCompatibility.JSGeneratorStub,
                    Thread: require('./engine/thread.js'),
                    execute: require('./engine/execute.js')
                };
            }
        };
    }

    /**
     * Start running the VM - do this before anything else.
     */
    start () {
        this.runtime.start();
    }

    /**
     * @deprecated Used by old versions of TurboWarp. Superceded by upstream's quit()
     */
    stop () {
        this.quit();
    }

    /**
     * Quit the VM, clearing any handles which might keep the process alive.
     * Do not use the runtime after calling this method. This method is meant for test shutdown.
     */
    quit () {
        this.runtime.quit();
    }

    /**
     * "Green flag" handler - start all threads starting with a green flag.
     */
    greenFlag () {
        this.runtime.greenFlag();
    }

    /**
     * Set whether the VM is in "turbo mode."
     * When true, loops don't yield to redraw.
     * @param {boolean} turboModeOn Whether turbo mode should be set.
     */
    setTurboMode (turboModeOn) {
        this.runtime.setTurboMode(turboModeOn);
    }

    /**
     * Set whether the VM is in 2.0 "compatibility mode."
     * When true, ticks go at 2.0 speed (30 TPS).
     * @param {boolean} compatibilityModeOn Whether compatibility mode is set.
     */
    setCompatibilityMode (compatibilityModeOn) {
        this.runtime.setCompatibilityMode(!!compatibilityModeOn);
    }

    setFramerate (framerate) {
        this.runtime.setFramerate(framerate);
    }

    setInterpolation (interpolationEnabled) {
        this.runtime.setInterpolation(interpolationEnabled);
    }

    setExtendableOperators (extendableOperators) {
        this.runtime.setExtendableOperators(extendableOperators);
    }

    setRuntimeOptions (runtimeOptions) {
        this.runtime.setRuntimeOptions(runtimeOptions);
    }

    setCompilerOptions (compilerOptions) {
        this.runtime.setCompilerOptions(compilerOptions);
    }

    setStageSize (width, height) {
        this.runtime.setStageSize(width, height);
    }

    setPaused (paused) {
        this.runtime.setPaused(paused);
    }

    isPaused () {
        return this.runtime.isPaused();
    }

    setProjectName (name) {
        this.runtime.setProjectName(name);
    }

    setInEditor (inEditor) {
        this.runtime.setInEditor(inEditor);
    }

    convertToPackagedRuntime () {
        this.runtime.convertToPackagedRuntime();
    }

    addAddonBlock (options) {
        this.runtime.addAddonBlock(options);
    }

    getAddonBlock (procedureCode) {
        return this.runtime.getAddonBlock(procedureCode);
    }

    storeProjectOptions (extraOptions = null) {
        this.runtime.storeProjectOptions(extraOptions);
        if (this.editingTarget.isStage) {
            this.emitWorkspaceUpdate();
        }
    }

    getProducts () {
        return this.runtime.getProducts();
    }

    setProducts (products) {
        this.runtime.setProducts(products);
        if (this.editingTarget) {
            this.emitWorkspaceUpdate();
        }
    }

    getItems () {
        return this.runtime.getItems();
    }

    setItems (items) {
        this.runtime.setItems(items);
        if (this.editingTarget) {
            this.emitWorkspaceUpdate();
        }
    }

    getTestEntitlements () {
        return this.runtime.getTestEntitlements();
    }

    setTestEntitlements (entitlements) {
        this.runtime.setTestEntitlements(entitlements);
        if (this.editingTarget) {
            this.emitWorkspaceUpdate();
        }
    }

    grantProduct (productId, username) {
        return this.runtime.grantProduct(productId, username);
    }

    revokeProduct (productId, username) {
        return this.runtime.revokeProduct(productId, username);
    }

    ownsProduct (productId, username) {
        return this.runtime.ownsProduct(productId, username);
    }

    enableDebug () {
        this.runtime.enableDebug();
        return 'enabled debug mode';
    }

    disableDebug () {
        this.runtime.disableDebug();
        return 'disabled debug mode';
    }

    handleExtensionButtonPress (buttonData) {
        this.runtime.handleExtensionButtonPress(buttonData);
    }

    /**
     * Stop all threads and running activities.
     */
    stopAll () {
        this.runtime.stopAll();
    }

    /**
     * Clear out current running project data.
     */
    clear () {
        this.runtime.dispose();
        this.editingTarget = null;
        this._broadcastCleanupNeeded = true;
        this.emitTargetsUpdate(false /* Don't emit project change */);
    }

    /**
     * Get data for playground. Data comes back in an emitted event.
     */
    getPlaygroundData () {
        const instance = this;
        // Only send back thread data for the current editingTarget.
        const threadData = this.runtime.threads.filter(thread => thread.target === instance.editingTarget);
        // Remove the target key, since it's a circular reference.
        const filteredThreadData = JSON.stringify(threadData, (key, value) => {
            if (key === 'target' || key === 'blockContainer') return;
            return value;
        }, 2);
        this.emit(VirtualMachineEvents.PLAYGROUND_DATA, {
            blocks: this.editingTarget.blocks,
            threads: filteredThreadData
        });
    }

    /**
     * Post I/O data to the virtual devices.
     * @param {?string} device Name of virtual I/O device.
     * @param {object} data Any data object to post to the I/O device.
     */
    postIOData (device, data) {
        if (this.runtime.ioDevices[device]) {
            this.runtime.ioDevices[device].postData(data);
        }
    }

    setVideoProvider (videoProvider) {
        this.runtime.ioDevices.video.setProvider(videoProvider);
    }

    setCloudProvider (cloudProvider) {
        this.runtime.ioDevices.cloud.setProvider(cloudProvider);
    }

    /**
     * Tell the specified extension to scan for a peripheral.
     * @param {string} extensionId - the id of the extension.
     */
    scanForPeripheral (extensionId) {
        this.runtime.scanForPeripheral(extensionId);
    }

    /**
     * Connect to the extension's specified peripheral.
     * @param {string} extensionId - the id of the extension.
     * @param {number} peripheralId - the id of the peripheral.
     */
    connectPeripheral (extensionId, peripheralId) {
        this.runtime.connectPeripheral(extensionId, peripheralId);
    }

    /**
     * Disconnect from the extension's connected peripheral.
     * @param {string} extensionId - the id of the extension.
     */
    disconnectPeripheral (extensionId) {
        this.runtime.disconnectPeripheral(extensionId);
    }

    /**
     * Returns whether the extension has a currently connected peripheral.
     * @param {string} extensionId - the id of the extension.
     * @return {boolean} - whether the extension has a connected peripheral.
     */
    getPeripheralIsConnected (extensionId) {
        return this.runtime.getPeripheralIsConnected(extensionId);
    }

    /**
     * Load a Scratch project from a .sb, .sb2, .sb3 or json string.
     * @param {string | object} input A json string, object, or ArrayBuffer representing the project to load.
     * @return {!Promise} Promise that resolves after targets are installed.
     */
    loadProject (input, options = {}) {
        if (this._loadProjectInterceptors.length === 0) return this._loadProjectDirectly(input, options);
        const interceptors = this._loadProjectInterceptors.slice();
        const run = (index, currentInput, currentOptions) => {
            if (index < 0) return this._loadProjectDirectly(currentInput, currentOptions);
            const next = (nextInput = currentInput, nextOptions = currentOptions) =>
                run(index - 1, nextInput, nextOptions);
            try {
                return Promise.resolve(interceptors[index](currentInput, currentOptions, next));
            } catch (error) {
                return Promise.reject(error);
            }
        };
        return run(interceptors.length - 1, input, options);
    }

    addLoadProjectInterceptor (interceptor) {
        if (typeof interceptor !== 'function') throw new TypeError('A load project interceptor must be a function');
        this._loadProjectInterceptors.push(interceptor);
        let removed = false;
        return () => {
            if (removed) return;
            removed = true;
            const index = this._loadProjectInterceptors.indexOf(interceptor);
            if (index !== -1) this._loadProjectInterceptors.splice(index, 1);
        };
    }

    _loadProjectDirectly (input, options = {}) {
        const generation = (this._projectLoadGeneration || 0) + 1;
        this._projectLoadGeneration = generation;
        const active = () => this._projectLoadGeneration === generation &&
            (!options.editSessionActive || options.editSessionActive());
        if (typeof input === 'object' && !(input instanceof ArrayBuffer) &&
          !ArrayBuffer.isView(input)) {
            // If the input is an object and not any ArrayBuffer
            // or an ArrayBuffer view (this includes all typed arrays and DataViews)
            // turn the object into a JSON string, because we suspect
            // this is a project.json as an object
            // validate expects a string or buffer as input
            // TODO not sure if we need to check that it also isn't a data view
            input = JSON.stringify(input);
        }
        if ((input instanceof ArrayBuffer || ArrayBuffer.isView(input)) && input.byteLength === 0) {
            return Promise.reject(new Error('The project file is empty.'));
        }
        const validationPromise = new Promise((resolve, reject) => {
            const validate = require('./serialization/validate-project');
            // The second argument of false below indicates to the validator that the
            // input should be parsed/validated as an entire project (and not a single sprite)
            validate(input, false, (error, res) => {
                if (error) {
                    return reject(error);
                }
                resolve(res);
            }, (stage, loaded, total) => this.emitLoadProgress(stage, loaded, total));
        })
            .catch(error => {
                const {SB1File, ValidationError} = require('scratch-sb1-converter');

                try {
                    const sb1 = new SB1File(input);
                    const json = sb1.json;
                    json.projectVersion = 2;
                    return Promise.resolve([json, sb1.zip]);
                } catch (sb1Error) {
                    if (
                        sb1Error instanceof ValidationError ||
                        `${sb1Error}`.includes('Non-ascii character in FixedAsciiString')
                    ) {
                        // The input does not validate as a Scratch 1 file.
                    } else {
                        // The project appears to be a Scratch 1 file but it
                        // could not be successfully translated into a Scratch 2
                        // project.
                        return Promise.reject(sb1Error);
                    }
                }
                // Throw original error since the input does not appear to be
                // an SB1File.
                return Promise.reject(error);
            });

        return validationPromise
            .then(validatedInput => {
                if (!active()) throw new Error('Project load cancelled');
                return this.deserializeProject(validatedInput[0], validatedInput[1], active);
            })
            .then(() => {
                if (!active()) throw new Error('Project load cancelled');
                return this.runtime.handleProjectLoaded();
            })
            .then(result => result)
            .catch(error => {
                // Intentionally rejecting here (want errors to be handled by caller)
                if (Object.prototype.hasOwnProperty.call(error, 'validationError')) {
                    return Promise.reject(JSON.stringify(error));
                }
                return Promise.reject(error);
            });
    }

    /**
     * Load a project from the Scratch web site, by ID.
     * @param {string} id - the ID of the project to download, as a string.
     */
    downloadProjectId (id) {
        const storage = this.runtime.storage;
        if (!storage) {
            log.error('No storage module present; cannot load project: ', id);
            return;
        }
        const vm = this;
        const promise = storage.load(storage.AssetType.Project, id);
        promise.then(projectAsset => {
            if (!projectAsset) {
                log.error(`Failed to fetch project with id: ${id}`);
                return null;
            }
            return vm.loadProject(projectAsset.data);
        });
    }

    /**
     * @param {object} [options] Options for saving the project
     * @param {boolean} [options.allowOptimization=true] Whether to optimize block and comment IDs
     * @returns {JSZip} JSZip zip object representing the sb3.
     */
    _saveProjectZip (options = {}) {
        const projectJson = this.toJSON(null, options);

        // TODO want to eventually move zip creation out of here, and perhaps
        // into scratch-storage
        const zip = new JSZip();
        const fileDescs = this.serializeAssets();

        // Put everything in a zip file
        zip.file('project.json', new _TextEncoder().encode(projectJson));
        this._addFileDescsToZip(fileDescs, zip);

        // Use a fixed modification date for the files in the zip instead of letting JSZip use the
        // current time to avoid a very small metadata leak and make zipping deterministic. The magic
        // number is from the first TurboWarp/scratch-vm commit after forking
        // (4a93dab4fa3704ab7a1374b9794026b3330f3433).
        const date = new Date(1591657163000);
        for (const file of Object.values(zip.files)) {
            file.date = date;
        }

        // Tell JSZip to only compress file formats where there will be a significant gain.
        const COMPRESSABLE_FORMATS = [
            '.json',
            '.svg',
            '.ttf',
            '.otf'
        ];
        const fileContents = new Map(fileDescs.map(desc => [desc.fileName, desc.fileContent]));
        for (const file of Object.values(zip.files)) {
            if (file.name.endsWith('.wav')) {
                if (isUncompressedWav(fileContents.get(file.name))) {
                    file.options.compression = 'DEFLATE';
                    file.options.compressionOptions = {level: 1};
                } else {
                    file.options.compression = 'STORE';
                }
            } else if (COMPRESSABLE_FORMATS.some(ext => file.name.endsWith(ext))) {
                file.options.compression = 'DEFLATE';
                reuseCompressedAsset(file, fileContents.get(file.name));
            } else {
                file.options.compression = 'STORE';
            }
        }

        return zip;
    }

    /**
     * @param {JSZip.OutputType} [type] JSZip output type. Defaults to 'blob' for Scratch compatibility.
     * @param {object} [options] Options for saving the project
     * @param {boolean} [options.allowOptimization=true] Whether to optimize block and comment IDs
     * @returns {Promise<unknown>} Compressed sb3 file in a type determined by the type argument.
     */
    saveProjectSb3 (type, options) {
        return this._saveProjectZip(options).generateAsync({
            // Don't configure compression here. _saveProjectZip() will set it for each file.
            type: type || 'blob',
            mimeType: 'application/x.scratch.sb3'
        });
    }

    /**
     * @param {JSZip.OutputType} [type] JSZip output type. Defaults to 'arraybuffer'.
     * @param {object} [options] Options for saving the project
     * @param {boolean} [options.allowOptimization=true] Whether to optimize block and comment IDs
     * @returns {StreamHelper} JSZip StreamHelper object generating the compressed sb3.
     * See: https://stuk.github.io/jszip/documentation/api_streamhelper.html
     */
    saveProjectSb3Stream (type, options) {
        return this._saveProjectZip(options).generateInternalStream({
            type: type || 'arraybuffer',
            mimeType: 'application/x.scratch.sb3',
            compression: 'DEFLATE'
        });
    }

    /**
     * tw: Serialize the project into a map of files without actually zipping the project.
     * The buffers returned are the exact same ones used internally, not copies. Avoid directly
     * manipulating them (except project.json, which is created by this function).
     * @param {object} [options] Options for saving the project
     * @param {boolean} [options.allowOptimization=true] Whether to optimize block and comment IDs
     * @returns {Record<string, Uint8Array>} Map of file name to the raw data for that file.
     */
    saveProjectSb3DontZip (options) {
        const projectJson = this.toJSON(null, options);

        const files = {
            'project.json': new _TextEncoder().encode(projectJson)
        };
        for (const fileDesc of this.serializeAssets()) {
            files[fileDesc.fileName] = fileDesc.fileContent;
        }

        return files;
    }

    /**
     * @type {Array<object>} Array of all assets currently in the runtime
     */
    get assets () {
        const costumesAndSounds = this.runtime.targets.reduce((acc, target) => (
            acc
                .concat(target.sprite.sounds.map(sound => sound.asset))
                .concat(target.sprite.costumes.map(costume => costume.asset))
        ), []);
        const fonts = this.runtime.fontManager.serializeAssets();
        const customAssets = this.runtime.assetManager.serializeAssets();
        return [
            ...costumesAndSounds,
            ...fonts,
            ...customAssets
        ];
    }

    /**
     * @param {string} targetId Optional ID of target to export
     * @returns {Array<{fileName: string; fileContent: Uint8Array;}} list of file descs
     */
    serializeAssets (targetId) {
        const costumeDescs = serializeCostumes(this.runtime, targetId);
        const soundDescs = serializeSounds(this.runtime, targetId);
        const fontDescs = this.runtime.fontManager.serializeAssets().map(asset => ({
            fileName: `${asset.assetId}.${asset.dataFormat}`,
            fileContent: asset.data
        }));
        const customAssetDescs = targetId ? [] : this.runtime.assetManager.serializeAssets().map(asset => ({
            fileName: `${asset.assetId}.${asset.dataFormat}`,
            fileContent: asset.data
        }));
        return [
            ...costumeDescs,
            ...soundDescs,
            ...fontDescs,
            ...customAssetDescs
        ].map(file => ({
            fileName: file.fileName,
            fileContent: normalizeAssetData(file.fileContent, file.fileName)
        }));
    }

    _addFileDescsToZip (fileDescs, zip) {
        // TODO: sort files, smallest first
        for (let i = 0; i < fileDescs.length; i++) {
            const currFileDesc = fileDescs[i];
            zip.file(currFileDesc.fileName, currFileDesc.fileContent);
        }
    }

    /**
     * Exports a sprite in the sprite3 format.
     * @param {string} targetId ID of the target to export
     * @param {string=} optZipType Optional type that the resulting
     * zip should be outputted in. Options are: base64, binarystring,
     * array, uint8array, arraybuffer, blob, or nodebuffer. Defaults to
     * blob if argument not provided.
     * See https://stuk.github.io/jszip/documentation/api_jszip/generate_async.html#type-option
     * for more information about these options.
     * @return {object} A generated zip of the sprite and its assets in the format
     * specified by optZipType or blob by default.
     */
    exportSprite (targetId, optZipType) {
        const spriteJson = this.toJSON(targetId);

        const zip = new JSZip();
        zip.file('sprite.json', spriteJson);
        this._addFileDescsToZip(this.serializeAssets(targetId), zip);

        return zip.generateAsync({
            type: typeof optZipType === 'string' ? optZipType : 'blob',
            mimeType: 'application/x.scratch.sprite3',
            compression: 'DEFLATE',
            compressionOptions: {
                level: 6
            }
        });
    }

    /**
     * Export project or sprite as a Scratch 3.0 JSON representation.
     * @param {string=} optTargetId - Optional id of a sprite to serialize
     * @param {*} serializationOptions Options to pass to the serializer
     * @return {string} Serialized state of the runtime.
     */
    toJSON (optTargetId, serializationOptions) {
        const sb3 = require('./serialization/sb3');
        const json = sb3.serialize(this.runtime, optTargetId, serializationOptions);
        if (!optTargetId && this._projectMetadata.size !== 0) this._serializeProjectMetadata(json.meta);
        return StringUtil.stringify(json);
    }

    registerProjectMetadata (key, {serialize, deserialize}) {
        if (typeof key !== 'string' || key === '' || RESERVED_METADATA_KEYS.includes(key)) {
            throw new TypeError(`Project metadata cannot use the key ${key}`);
        }
        if (this._projectMetadata.has(key)) throw new Error(`Project metadata ${key} is already registered`);
        const handler = {
            serialize: typeof serialize === 'function' ? serialize : null,
            deserialize: typeof deserialize === 'function' ? deserialize : null
        };
        this._projectMetadata.set(key, handler);
        return () => {
            if (this._projectMetadata.get(key) === handler) this._projectMetadata.delete(key);
        };
    }

    _serializeProjectMetadata (meta) {
        for (const [key, handler] of this._projectMetadata) {
            if (!handler.serialize) continue;
            try {
                const value = handler.serialize(meta[key], meta);
                if (typeof value !== 'undefined') meta[key] = value;
            } catch (error) {
                log.error(`Could not save project metadata ${key}`, error);
            }
        }
    }

    _deserializeProjectMetadata (meta) {
        const loaded = meta !== null && typeof meta === 'object' ? JSON.parse(JSON.stringify(meta)) : {};
        for (const [key, handler] of this._projectMetadata) {
            if (!handler.deserialize) continue;
            try {
                handler.deserialize(Object.prototype.hasOwnProperty.call(loaded, key) ? loaded[key] : void 0, loaded);
            } catch (error) {
                log.error(`Could not load project metadata ${key}`, error);
            }
        }
    }

    // TODO do we still need this function? Keeping it here so as not to introduce
    // a breaking change.
    /**
     * Load a project from a Scratch JSON representation.
     * @param {string} json JSON string representing a project.
     * @returns {Promise} Promise that resolves after the project has loaded
     */
    fromJSON (json) {
        log.warn('fromJSON is now just a wrapper around loadProject, please use that function instead.');
        return this.loadProject(json);
    }

    /**
     * Say what the project load is currently doing, for the loading screen.
     * @param {string} stage One of unzipping, parsing, checking, building, installing.
     * @param {number} [loaded] How much of this stage is done, in bytes or items.
     * @param {number} [total] How much there is in total, in the same unit.
     */
    emitLoadProgress (stage, loaded, total) {
        this.emit(VirtualMachineEvents.LOAD_PROGRESS, {stage, loaded, total});
    }

    /**
     * Load a project from a Scratch JSON representation.
     * @param {string} projectJSON JSON string representing a project.
     * @param {?JSZip} zip Optional zipped project containing assets to be loaded.
     * @returns {Promise} Promise that resolves after the project has loaded
     */
    deserializeProject (projectJSON, zip, active = () => true) {
        if (this._projectMetadata.size !== 0) this._deserializeProjectMetadata(projectJSON && projectJSON.meta);
        // Clear the current runtime
        this.clear();

        this.emitLoadProgress('building');
        safePerformanceMark('scratch-vm-deserialize-start');
        const runtime = this.runtime;
        const deserializePromise = function () {
            const projectVersion = projectJSON.projectVersion;
            if (projectVersion === 2) {
                const sb2 = require('./serialization/sb2');
                return sb2.deserialize(projectJSON, runtime, false, zip);
            }
            if (projectVersion === 3) {
                const sb3 = require('./serialization/sb3');
                return sb3.deserialize(projectJSON, runtime, zip);
            }
            // TODO: reject with an Error (possible breaking API change!)
            // eslint-disable-next-line prefer-promise-reject-errors
            return Promise.reject('Unable to verify Scratch Project version.');
        };
        return deserializePromise()
            .then(({targets, extensions, layerOrder}) => {
                safePerformanceMark('scratch-vm-deserialize-end');
                safePerformanceMeasure(
                    'scratch-vm-deserialize',
                    'scratch-vm-deserialize-start',
                    'scratch-vm-deserialize-end'
                );

                if (!active()) throw new Error('Project load cancelled');
                this.emitLoadProgress('installing');
                safePerformanceMark('scratch-vm-installTargets-start');
                return this.installTargets(targets, extensions, true, layerOrder, active).then(result => {
                    safePerformanceMark('scratch-vm-installTargets-end');
                    safePerformanceMeasure(
                        'scratch-vm-installTargets',
                        'scratch-vm-installTargets-start',
                        'scratch-vm-installTargets-end'
                    );
                    return result;
                });
            });
    }

    /**
     * @param {string[]} extensionIDs The IDs of the extensions
     * @param {Map<string, string>} extensionURLs A map of extension ID to URL
     * @param {function(): boolean} active Whether the load that asked for these extensions is still current
     * @param {boolean} wholeProject Whether these are the extensions of a whole project being opened
     */
    async _loadExtensions (extensionIDs, extensionURLs = new Map(), active = () => true, wholeProject = false) {
        const checkOptions = {wholeProject: wholeProject === true};
        const defaultExtensionURLs = require('./extension-support/tw-default-extension-urls');
        const penguinMod = require('./extension-support/mw-penguinmod-extensions');
        const extensionPromises = [];
        const pendingLoads = new Map();
        const reportedURLs = new Set();
        const ensureActive = () => {
            if (!active()) throw new Error('Project load cancelled');
        };
        const loadFromProject = async (extensionID, url) => {
            const failed = error => {
                if (!active()) return;
                this.extensionManager.recordUnloadedExtension(extensionID, url, {error});
                if (reportedURLs.has(url)) return;
                reportedURLs.add(url);
                log.error(`Could not load extension ${extensionID} from ${url}`, error);
                this.emit(VirtualMachineEvents.EXTENSION_LOAD_ERROR, {extensionID, url, error});
            };
            ensureActive();
            if (this.extensionManager.isBuiltinExtension(url)) {
                failed(new Error(`${url} is not the address of an extension`));
                return;
            }
            const allowed = await this.securityManager.canLoadExtensionFromProject(url, checkOptions);
            ensureActive();
            if (!allowed) {
                this.extensionManager.recordUnloadedExtension(extensionID, url, {denied: true});
                return;
            }
            let load = pendingLoads.get(url);
            if (!load) {
                load = this.extensionManager.loadExtensionURL(url, extensionID);
                pendingLoads.set(url, load);
            }
            extensionPromises.push(load.then(() => {
                if (active() && !this.extensionManager.isExtensionLoaded(extensionID)) {
                    log.warn(`${url} did not register the extension ${extensionID}`);
                    this.extensionManager.recordUnloadedExtension(extensionID, url, {
                        error: new Error(`The script did not register the extension ${extensionID}.`)
                    });
                }
            }, failed));
        };
        if (wholeProject === true) {
            this._unloadOutdatedExtensions(extensionIDs, extensionURLs);
        }
        const unloadedURLs = await this.extensionManager.unloadUnwelcomeExtensions(
            extensionIDs, checkOptions, ensureActive
        );
        ensureActive();
        extensionIDs = new Set([...extensionIDs, ...(wholeProject === true ? [] : unloadedURLs.keys())]);
        if (wholeProject === true && !extensionIDs.has('patching')) {
            const allowed = Boolean(await this.securityManager.canKeepExtension('builtin:patching', checkOptions));
            ensureActive();
            this.extensionManager.setProjectCodeAllowed(allowed);
            if (!allowed && this.extensionManager.isExtensionLoaded('patching')) {
                this.extensionManager.removeExtension('patching');
            }
        }
        const customExtensions = new Map();
        const wantedExtensions = new Set(extensionIDs);
        for (const extensionID of wantedExtensions) {
            ensureActive();
            if (extensionID === 'patching') {
                const allowed = Boolean(
                    await this.securityManager.canLoadExtensionFromProject('builtin:patching', checkOptions)
                );
                ensureActive();
                this.extensionManager.setProjectCodeAllowed(allowed);
                if (!allowed) continue;
            }
            ensureActive();
            if (this.extensionManager.isExtensionLoaded(extensionID)) {
                // Already loaded
            } else if (this.extensionManager.isBuiltinExtension(extensionID)) {
                // Builtin extension
                this.extensionManager.loadExtensionIdSync(extensionID);
            } else {
                // Custom extension
                let url = extensionURLs.get(extensionID) || unloadedURLs.get(extensionID);
                if (!url && Object.prototype.hasOwnProperty.call(defaultExtensionURLs, extensionID)) {
                    url = defaultExtensionURLs[extensionID];
                }
                const penguinModURL = penguinMod.getURL(extensionID);
                url = url || penguinModURL;
                if (url && url === penguinModURL) {
                    penguinMod.getDependencies(extensionID).forEach(id => wantedExtensions.add(id));
                }
                if (!url) {
                    throw new Error(`Unknown extension: ${extensionID}`);
                }
                customExtensions.set(extensionID, url);
            }
        }
        for (const group of penguinMod.getLoadOrder([...customExtensions.keys()])) {
            await Promise.all(extensionPromises);
            await Promise.all(group.map(id => loadFromProject(id, customExtensions.get(id))));
        }
        return Promise.all(extensionPromises);
    }

    checkIncomingCode (extensionIDs, extensionURLs = new Map()) {
        const generation = this._projectLoadGeneration;
        const known = id => extensionURLs.has(id) ||
            this.extensionManager.isBuiltinExtension(id) || this.extensionManager.isExtensionLoaded(id);
        return this._loadExtensions(
            new Set(Array.from(extensionIDs).filter(known)), extensionURLs,
            () => this._projectLoadGeneration === generation
        );
    }

    /**
     * Unload custom extensions that the project being opened stores with different code, along with
     * every other extension registered by the same script, so the project runs its own version.
     * @param {string[]} extensionIDs The IDs of the extensions the project uses.
     * @param {Map<string, string>} extensionURLs A map of extension ID to URL from the project.
     */
    _unloadOutdatedExtensions (extensionIDs, extensionURLs) {
        const loadedURLs = this.extensionManager.getExtensionURLs();
        const outdatedURLs = new Set();
        for (const extensionID of extensionIDs) {
            const projectURL = extensionURLs.get(extensionID);
            const loadedURL = loadedURLs[extensionID];
            if (
                projectURL &&
                loadedURL &&
                projectURL !== loadedURL &&
                this.extensionManager.isExtensionLoaded(extensionID) &&
                !this.extensionManager.isBuiltinExtension(extensionID)
            ) {
                outdatedURLs.add(loadedURL);
            }
        }
        for (const [extensionID, loadedURL] of Object.entries(loadedURLs)) {
            if (outdatedURLs.has(loadedURL) && this.extensionManager.isExtensionLoaded(extensionID)) {
                this.extensionManager.removeExtension(extensionID);
            }
        }
    }

    /**
     * Install `deserialize` results: zero or more targets after the extensions (if any) used by those targets.
     * @param {Array.<Target>} targets - the targets to be installed
     * @param {ImportedExtensionsInfo} extensions - metadata about extensions used by these targets
     * @param {boolean} wholeProject - set to true if installing a whole project, as opposed to a single sprite.
     * @param {number[]} [layerOrder] - layer order of each target, same order as targets.
     * @param {function} [active] - returns false if the install was cancelled.
     * @returns {Promise} resolved once targets have been installed
     */
    async installTargets (targets, extensions, wholeProject, layerOrder, active = () => true) {
        safePerformanceMark('scratch-vm-installTargets-waitAsyncExtensions-start');
        await this.extensionManager.allAsyncExtensionsLoaded();
        safePerformanceMark('scratch-vm-installTargets-waitAsyncExtensions-end');
        safePerformanceMeasure(
            'scratch-vm-installTargets-waitAsyncExtensions',
            'scratch-vm-installTargets-waitAsyncExtensions-start',
            'scratch-vm-installTargets-waitAsyncExtensions-end'
        );

        let layerOrders = null;
        if (layerOrder) {
            layerOrders = new Map();
            targets.forEach((target, index) => {
                if (target) {
                    layerOrders.set(target, layerOrder[index]);
                }
            });
        }

        if (!active() || (this._editCommandActive && !this._editCommandActive())) {
            throw new Error('Editing session ended');
        }
        targets = targets.filter(target => !!target);

        safePerformanceMark('scratch-vm-installTargets-loadExtensions-start');
        // Flag for security policies (e.g. MistWarp's platform rewrite): only extensions
        // installed as part of a whole project were saved with that project. Sprites added
        // later may reference foreign extensions with no pinned server copy.
        const installToken = {};
        this._mwInstallToken = installToken;
        this._mwInstallingWholeProject = wholeProject;
        if (wholeProject) {
            this.extensionManager.resetProjectExtensions(extensions.extensionIDs);
        }
        try {
            await this._loadExtensions(extensions.extensionIDs, extensions.extensionURLs, active, wholeProject);
        } finally {
            if (this._mwInstallToken === installToken) {
                this._mwInstallToken = null;
                this._mwInstallingWholeProject = null;
            }
        }
        if (wholeProject && typeof this.extensionManager.setExtensionOrder === 'function') {
            await this.extensionManager.setExtensionOrder(extensions.extensionIDs);
        }
        safePerformanceMark('scratch-vm-installTargets-loadExtensions-end');
        safePerformanceMeasure(
            'scratch-vm-installTargets-loadExtensions',
            'scratch-vm-installTargets-loadExtensions-start',
            'scratch-vm-installTargets-loadExtensions-end'
        );

        if (!active() || (this._editCommandActive && !this._editCommandActive())) {
            throw new Error('Editing session ended');
        }
        safePerformanceMark('scratch-vm-installTargets-addTargets-start');
        const seenSpriteNames = new Set(
            this.runtime.targets
                .filter(target => target && target.isSprite && target.isSprite())
                .map(target => target.getName())
                .filter(name => name)
        );
        targets.forEach(target => {
            this.runtime.addTarget(target);
            (/** @type RenderedTarget */ target).updateAllDrawableProperties();

            // Ensure unique sprite name.
            // renameSprite() is O(number of sprites) due to scanning runtime.targets.
            // Most projects already have unique names, so only call it when needed.
            if (target.isSprite()) {
                const name = target.getName();
                if (name && seenSpriteNames.has(name)) {
                    this.renameSprite(target.id, name);
                }
                seenSpriteNames.add(target.getName());
            }
        });
        safePerformanceMark('scratch-vm-installTargets-addTargets-end');
        safePerformanceMeasure(
            'scratch-vm-installTargets-addTargets',
            'scratch-vm-installTargets-addTargets-start',
            'scratch-vm-installTargets-addTargets-end'
        );

        safePerformanceMark('scratch-vm-installTargets-finalize-start');
        if (layerOrders) {
            // Sort the executable targets by layer order.
            this.runtime.executableTargets.sort((a, b) => layerOrders.get(a) - layerOrders.get(b));
        }

        // Select the first target for editing, e.g., the first sprite.
        if (wholeProject && (targets.length > 1)) {
            this.editingTarget = targets[1];
        } else {
            this.editingTarget = targets[0];
        }

        if (!wholeProject) {
            this.editingTarget.fixUpVariableReferences();
        }

        if (wholeProject) {
            this.runtime.parseProjectOptions();
            this.runtime.clampMonitorsToStage();
        }

        this._broadcastCleanupNeeded = true;
        if (!this._editCommandContext) this.runtime.setEditingTarget(this.editingTarget);
        // Update the VM user's knowledge of targets and blocks on the workspace.
        this.emitTargetsUpdate(false /* Don't emit project change */);
        this.emitWorkspaceUpdate();
        this.runtime.ioDevices.cloud.setStage(this.runtime.getTargetForStage());
        safePerformanceMark('scratch-vm-installTargets-finalize-end');
        safePerformanceMeasure(
            'scratch-vm-installTargets-finalize',
            'scratch-vm-installTargets-finalize-start',
            'scratch-vm-installTargets-finalize-end'
        );
    }

    /**
     * Add a sprite, this could be .sprite2 or .sprite3. Unpack and validate
     * such a file first.
     * @param {string | object} input A json string, object, or ArrayBuffer representing the project to load.
     * @return {!Promise} Promise that resolves after targets are installed.
     */
    addSprite (input, {restoring = false} = {}) {
        const errorPrefix = 'Sprite Upload Error:';
        const generation = this._projectLoadGeneration;
        const active = () => this._projectLoadGeneration === generation;
        if (typeof input === 'object' && !(input instanceof ArrayBuffer) &&
          !ArrayBuffer.isView(input)) {
            // If the input is an object and not any ArrayBuffer
            // or an ArrayBuffer view (this includes all typed arrays and DataViews)
            // turn the object into a JSON string, because we suspect
            // this is a project.json as an object
            // validate expects a string or buffer as input
            // TODO not sure if we need to check that it also isn't a data view
            input = JSON.stringify(input);
        }

        const validationPromise = new Promise((resolve, reject) => {
            const validate = require('./serialization/validate-project');
            // The second argument of true below indicates to the parser/validator
            // that the given input should be treated as a single sprite and not
            // an entire project
            validate(input, true, (error, res) => {
                if (error) return reject(error);
                resolve(res);
            });
        });

        return validationPromise
            .then(validatedInput => {
                const projectVersion = validatedInput[0].projectVersion;
                if (projectVersion === 2) {
                    return this._addSprite2(validatedInput[0], validatedInput[1], active);
                }
                if (projectVersion === 3) {
                    return this._addSprite3(validatedInput[0], validatedInput[1], restoring, active);
                }
                // TODO: reject with an Error (possible breaking API change!)
                // eslint-disable-next-line prefer-promise-reject-errors
                return Promise.reject(`${errorPrefix} Unable to verify sprite version.`);
            })
            .then(() => this.runtime.emitProjectChanged())
            .catch(error => {
                // Intentionally rejecting here (want errors to be handled by caller)
                if (Object.prototype.hasOwnProperty.call(error, 'validationError')) {
                    return Promise.reject(JSON.stringify(error));
                }
                // TODO: reject with an Error (possible breaking API change!)
                // eslint-disable-next-line prefer-promise-reject-errors
                return Promise.reject(`${errorPrefix} ${error}`);
            });
    }

    /**
     * Add a single sprite from the "Sprite2" (i.e., SB2 sprite) format.
     * @param {object} sprite Object representing 2.0 sprite to be added.
     * @param {?ArrayBuffer} zip Optional zip of assets being referenced by json
     * @returns {Promise} Promise that resolves after the sprite is added
     */
    _addSprite2 (sprite, zip, active) {
        // Validate & parse

        const sb2 = require('./serialization/sb2');
        return sb2.deserialize(sprite, this.runtime, true, zip)
            .then(({targets, extensions, layerOrder}) =>
                this.installTargets(targets, extensions, false, layerOrder, active));
    }

    /**
     * Add a single sb3 sprite.
     * @param {object} sprite Object rperesenting 3.0 sprite to be added.
     * @param {?ArrayBuffer} zip Optional zip of assets being referenced by target json
     * @returns {Promise} Promise that resolves after the sprite is added
     */
    _addSprite3 (sprite, zip, restoring = false, active) {
        // Validate & parse
        const sb3 = require('./serialization/sb3');
        return sb3
            .deserialize(sprite, this.runtime, zip, true)
            .then(({targets, extensions, layerOrder}) => {
                if (restoring) {
                    extensions.extensionIDs = new Set(Array.from(extensions.extensionIDs)
                        .filter(id => !this.extensionManager.isExtensionLoaded(id)));
                }
                return this.installTargets(targets, extensions, false, layerOrder, active);
            });
    }

    /**
     * Add a costume to the current editing target.
     * @param {string} md5ext - the MD5 and extension of the costume to be loaded.
     * @param {!object} costumeObject Object representing the costume.
     * @property {int} skinId - the ID of the costume's render skin, once installed.
     * @property {number} rotationCenterX - the X component of the costume's origin.
     * @property {number} rotationCenterY - the Y component of the costume's origin.
     * @property {number} [bitmapResolution] - the resolution scale for a bitmap costume.
     * @param {string} optTargetId - the id of the target to add to, if not the editing target.
     * @param {string} optVersion - if this is 2, load costume as sb2, otherwise load costume as sb3.
     * @returns {?Promise} - a promise that resolves when the costume has been added
     */
    addCostume (md5ext, costumeObject, optTargetId, optVersion) {
        const target = optTargetId ? this.runtime.getTargetById(optTargetId) :
            this.editingTarget;
        if (target) {
            return loadCostume(md5ext, costumeObject, this.runtime, optVersion).then(() => {
                if (this._editCommandActive && !this._editCommandActive()) throw new Error('Editing session ended');
                target.addCostume(costumeObject);
                target.setCostume(
                    target.getCostumes().length - 1
                );
                this.runtime.emitProjectChanged();
            });
        }
        // If the target cannot be found by id, return a rejected promise
        // TODO: reject with an Error (possible breaking API change!)
        // eslint-disable-next-line prefer-promise-reject-errors
        return Promise.reject();
    }

    /**
     * Add a costume loaded from the library to the current editing target.
     * @param {string} md5ext - the MD5 and extension of the costume to be loaded.
     * @param {!object} costumeObject Object representing the costume.
     * @property {int} skinId - the ID of the costume's render skin, once installed.
     * @property {number} rotationCenterX - the X component of the costume's origin.
     * @property {number} rotationCenterY - the Y component of the costume's origin.
     * @property {number} [bitmapResolution] - the resolution scale for a bitmap costume.
     * @returns {?Promise} - a promise that resolves when the costume has been added
     */
    addCostumeFromLibrary (md5ext, costumeObject) {
        // TODO: reject with an Error (possible breaking API change!)
        // eslint-disable-next-line prefer-promise-reject-errors
        if (!this.editingTarget) return Promise.reject();
        return this.addCostume(md5ext, costumeObject, this.editingTarget.id, 2 /* optVersion */);
    }

    /**
     * Duplicate the costume at the given index. Add it at that index + 1.
     * @param {!int} costumeIndex Index of costume to duplicate
     * @returns {?Promise} - a promise that resolves when the costume has been decoded and added
     */
    duplicateCostume (costumeIndex) {
        const target = this.editingTarget;
        const originalCostume = target.getCostumes()[costumeIndex];
        const clone = Object.assign({}, originalCostume);
        const md5ext = `${clone.assetId}.${clone.dataFormat}`;
        return loadCostume(md5ext, clone, this.runtime).then(() => {
            if (this._editCommandActive && !this._editCommandActive()) throw new Error('Editing session ended');
            target.addCostume(clone, costumeIndex + 1);
            target.setCostume(costumeIndex + 1);
            this.emitTargetsUpdate();
        });
    }

    /**
     * Duplicate the sound at the given index. Add it at that index + 1.
     * @param {!int} soundIndex Index of sound to duplicate
     * @returns {?Promise} - a promise that resolves when the sound has been decoded and added
     */
    duplicateSound (soundIndex) {
        const target = this.editingTarget;
        const originalSound = target.getSounds()[soundIndex];
        const clone = Object.assign({}, originalSound);
        return loadSound(clone, this.runtime, target.sprite.soundBank).then(() => {
            if (this._editCommandActive && !this._editCommandActive()) throw new Error('Editing session ended');
            target.addSound(clone, soundIndex + 1);
            this.emitTargetsUpdate();
        });
    }

    /**
     * Rename a costume on the current editing target.
     * @param {int} costumeIndex - the index of the costume to be renamed.
     * @param {string} newName - the desired new name of the costume (will be modified if already in use).
     */
    renameCostume (costumeIndex, newName) {
        this.editingTarget.renameCostume(costumeIndex, newName);
        this.emitTargetsUpdate();
    }

    /**
     * Delete a costume from the current editing target.
     * @param {int} costumeIndex - the index of the costume to be removed.
     * @returns {(() => Promise<void>)|null} A function to restore the deleted costume, or null
     * if no costume was deleted.
     */
    deleteCostume (costumeIndex) {
        const target = this.editingTarget;
        const deletedCostume = target.deleteCostume(costumeIndex);
        if (deletedCostume) {
            this.runtime.emitProjectChanged();
            return () => {
                const md5ext = `${deletedCostume.assetId}.${deletedCostume.dataFormat}`;
                return loadCostume(md5ext, deletedCostume, this.runtime).then(() => {
                    if (target.sprite.clones.length === 0) {
                        // Sprite was deleted while we were loading
                        if (this.runtime.renderer && typeof deletedCostume.skinId === 'number') {
                            this.runtime.renderer.destroySkin(deletedCostume.skinId);
                        }
                        return;
                    }
                    target.addCostume(deletedCostume);
                    this.emitTargetsUpdate();
                });
            };
        }
        return null;
    }

    /**
     * Add a sound to the current editing target.
     * @param {!object} soundObject Object representing the costume.
     * @param {string} optTargetId - the id of the target to add to, if not the editing target.
     * @returns {?Promise} - a promise that resolves when the sound has been decoded and added
     */
    addSound (soundObject, optTargetId) {
        const target = optTargetId ? this.runtime.getTargetById(optTargetId) :
            this.editingTarget;
        if (target) {
            return loadSound(soundObject, this.runtime, target.sprite.soundBank).then(() => {
                if (this._editCommandActive && !this._editCommandActive()) throw new Error('Editing session ended');
                target.addSound(soundObject);
                this.emitTargetsUpdate();
            });
        }
        // If the target cannot be found by id, return a rejected promise
        return Promise.reject(new Error(`No target with ID: ${optTargetId}`));
    }

    /**
     * Rename a sound on the current editing target.
     * @param {int} soundIndex - the index of the sound to be renamed.
     * @param {string} newName - the desired new name of the sound (will be modified if already in use).
     */
    renameSound (soundIndex, newName) {
        this.editingTarget.renameSound(soundIndex, newName);
        this.emitTargetsUpdate();
    }

    /**
     * Get a sound buffer from the audio engine.
     * @param {int} soundIndex - the index of the sound to be got.
     * @return {AudioBuffer} the sound's audio buffer.
     */
    getSoundBuffer (soundIndex) {
        const id = this.editingTarget.sprite.sounds[soundIndex].soundId;
        if (id && this.runtime && this.runtime.audioEngine) {
            return this.editingTarget.sprite.soundBank.getSoundPlayer(id).buffer;
        }
        return null;
    }

    /**
     * Update a sound buffer.
     * @param {int} soundIndex - the index of the sound to be updated.
     * @param {AudioBuffer} newBuffer - new audio buffer for the audio engine.
     * @param {ArrayBuffer} soundEncoding - the new (wav) encoded sound to be stored
     */
    updateSoundBuffer (soundIndex, newBuffer, soundEncoding) {
        const sound = this.editingTarget.sprite.sounds[soundIndex];
        if (sound && sound.broken) delete sound.broken;
        const id = sound ? sound.soundId : null;
        if (id && this.runtime && this.runtime.audioEngine) {
            this.editingTarget.sprite.soundBank.getSoundPlayer(id).buffer = newBuffer;
        }
        // Update sound in runtime
        if (soundEncoding) {
            // Now that we updated the sound, the format should also be updated
            // so that the sound can eventually be decoded the right way.
            // Sounds that were formerly 'adpcm', but were updated in sound editor
            // will not get decoded by the audio engine correctly unless the format
            // is updated as below.
            sound.format = '';
            const storage = this.runtime.storage;
            sound.asset = storage.createAsset(
                storage.AssetType.Sound,
                storage.DataFormat.WAV,
                soundEncoding,
                null,
                true // generate md5
            );
            sound.assetId = sound.asset.assetId;
            sound.dataFormat = storage.DataFormat.WAV;
            sound.md5 = `${sound.assetId}.${sound.dataFormat}`;
            sound.sampleCount = newBuffer.length;
            sound.rate = newBuffer.sampleRate;
        }
        // If soundEncoding is null, it's because gui had a problem
        // encoding the updated sound. We don't want to store anything in this
        // case, and gui should have logged an error.

        this.emitTargetsUpdate();
    }

    /**
     * Delete a sound from the current editing target.
     * @param {int} soundIndex - the index of the sound to be removed.
     * @returns {(() => Promise<void>)|null} A function to restore the deleted sound, or null
     * if no sound was deleted.
     */
    deleteSound (soundIndex) {
        const target = this.editingTarget;
        const deletedSound = this.editingTarget.deleteSound(soundIndex);
        if (deletedSound) {
            this.runtime.emitProjectChanged();
            const restoreFun = () => {
                const soundBank = target.sprite.soundBank;
                return loadSound(deletedSound, this.runtime, soundBank).then(() => {
                    if (target.sprite.clones.length === 0) {
                        // Sprite was deleted while we were loading
                        if (soundBank && typeof soundBank.removeSoundPlayer === 'function') {
                            soundBank.removeSoundPlayer(deletedSound.soundId);
                        }
                        return;
                    }
                    target.addSound(deletedSound);
                    this.emitTargetsUpdate();
                });
            };
            return restoreFun;
        }
        return null;
    }

    /**
     * Get a string representation of the image from storage.
     * @param {int} costumeIndex - the index of the costume to be got.
     * @return {string} the costume's SVG string if it's SVG,
     *     a dataURI if it's a PNG or JPG, or null if it couldn't be found or decoded.
     */
    getCostume (costumeIndex) {
        const costume = this.editingTarget && this.editingTarget.getCostumes()[costumeIndex];
        const asset = costume && costume.asset;
        if (!asset || !this.runtime || !this.runtime.storage) return null;
        const format = asset.dataFormat;
        if (format === this.runtime.storage.DataFormat.SVG) {
            return asset.decodeText();
        } else if (format === this.runtime.storage.DataFormat.PNG ||
                format === this.runtime.storage.DataFormat.JPG) {
            return asset.encodeDataURI();
        }
        log.error(`Unhandled format: ${asset.dataFormat}`);
        return null;
    }

    /**
     * TW: Get the raw binary data to use when exporting a costume to the user's local file system.
     * @param {Costume} costumeObject scratch-vm costume object
     * @returns {Uint8Array}
     */
    getExportedCostume (costumeObject) {
        return exportCostume(costumeObject);
    }

    /**
     * TW: Get a base64 string to use when exporting a costume to the user's local file system.
     * @param {Costume} costumeObject scratch-vm costume object
     * @returns {string} base64 string. Not a data: URI.
     */
    getExportedCostumeBase64 (costumeObject) {
        const binaryData = this.getExportedCostume(costumeObject);
        return Base64Util.uint8ArrayToBase64(binaryData);
    }

    /**
     * Update a costume with the given bitmap
     * @param {!int} costumeIndex - the index of the costume to be updated.
     * @param {!ImageData} bitmap - new bitmap for the renderer.
     * @param {!number} rotationCenterX x of point about which the costume rotates, relative to its upper left corner
     * @param {!number} rotationCenterY y of point about which the costume rotates, relative to its upper left corner
     * @param {!number} bitmapResolution 1 for bitmaps that have 1 pixel per unit of stage,
     *     2 for double-resolution bitmaps
     */
    updateBitmap (costumeIndex, bitmap, rotationCenterX, rotationCenterY, bitmapResolution) {
        return this._updateBitmap(
            this.editingTarget.getCostumes()[costumeIndex],
            bitmap,
            rotationCenterX,
            rotationCenterY,
            bitmapResolution
        );
    }

    _updateBitmap (costume, bitmap, rotationCenterX, rotationCenterY, bitmapResolution) {
        if (!(costume && this.runtime && this.runtime.renderer)) return;
        if (costume && costume.broken) delete costume.broken;

        costume.rotationCenterX = rotationCenterX;
        costume.rotationCenterY = rotationCenterY;

        // If the bitmap originally had a zero width or height, use that value
        const bitmapWidth = bitmap.sourceWidth === 0 ? 0 : bitmap.width;
        const bitmapHeight = bitmap.sourceHeight === 0 ? 0 : bitmap.height;
        // @todo: updateBitmapSkin does not take ImageData
        const canvas = document.createElement('canvas');
        canvas.width = bitmapWidth;
        canvas.height = bitmapHeight;
        const context = canvas.getContext('2d');
        context.putImageData(bitmap, 0, 0);

        // Divide by resolution because the renderer's definition of the rotation center
        // is the rotation center divided by the bitmap resolution
        this.runtime.renderer.updateBitmapSkin(
            costume.skinId,
            canvas,
            bitmapResolution,
            [rotationCenterX / bitmapResolution, rotationCenterY / bitmapResolution]
        );

        // @todo there should be a better way to get from ImageData to a decodable storage format
        return new Promise((resolve, reject) => canvas.toBlob(blob => {
            const reader = new FileReader();
            reader.addEventListener('load', () => {
                if (this._editCommandActive && !this._editCommandActive()) {
                    reject(new Error('Editing session ended'));
                    return;
                }
                const storage = this.runtime.storage;
                costume.dataFormat = storage.DataFormat.PNG;
                costume.bitmapResolution = bitmapResolution;
                costume.size = [bitmapWidth, bitmapHeight];
                costume.asset = storage.createAsset(
                    storage.AssetType.ImageBitmap,
                    costume.dataFormat,
                    Buffer.from(reader.result),
                    null, // id
                    true // generate md5
                );
                costume.assetId = costume.asset.assetId;
                costume.md5 = `${costume.assetId}.${costume.dataFormat}`;
                this.emitTargetsUpdate();
                resolve();
            });
            reader.addEventListener('error', () => reject(new Error('Could not encode bitmap')));
            // Bitmaps with a zero width or height return null for their blob
            if (blob){
                reader.readAsArrayBuffer(blob);
            } else {
                reject(new Error('Could not encode bitmap'));
            }
        }));
    }

    /**
     * Update a costume with the given SVG
     * @param {int} costumeIndex - the index of the costume to be updated.
     * @param {string} svg - new SVG for the renderer.
     * @param {number} rotationCenterX x of point about which the costume rotates, relative to its upper left corner
     * @param {number} rotationCenterY y of point about which the costume rotates, relative to its upper left corner
     */
    updateSvg (costumeIndex, svg, rotationCenterX, rotationCenterY) {
        return this._updateSvg(
            this.editingTarget.getCostumes()[costumeIndex],
            svg,
            rotationCenterX,
            rotationCenterY
        );
    }

    _updateSvg (costume, svg, rotationCenterX, rotationCenterY) {
        if (costume && costume.broken) delete costume.broken;
        if (costume && this.runtime && this.runtime.renderer) {
            costume.rotationCenterX = rotationCenterX;
            costume.rotationCenterY = rotationCenterY;
            this.runtime.renderer.updateSVGSkin(costume.skinId, svg, [rotationCenterX, rotationCenterY]);
            costume.size = this.runtime.renderer.getSkinSize(costume.skinId);
        }
        const storage = this.runtime.storage;
        // If we're in here, we've edited an svg in the vector editor,
        // so the dataFormat should be 'svg'
        costume.dataFormat = storage.DataFormat.SVG;
        costume.bitmapResolution = 1;
        costume.asset = storage.createAsset(
            storage.AssetType.ImageVector,
            costume.dataFormat,
            (new _TextEncoder()).encode(svg),
            null,
            true // generate md5
        );
        costume.assetId = costume.asset.assetId;
        costume.md5 = `${costume.assetId}.${costume.dataFormat}`;
        this.emitTargetsUpdate();
    }

    /**
     * Add a backdrop to the stage.
     * @param {string} md5ext - the MD5 and extension of the backdrop to be loaded.
     * @param {!object} backdropObject Object representing the backdrop.
     * @property {int} skinId - the ID of the backdrop's render skin, once installed.
     * @property {number} rotationCenterX - the X component of the backdrop's origin.
     * @property {number} rotationCenterY - the Y component of the backdrop's origin.
     * @property {number} [bitmapResolution] - the resolution scale for a bitmap backdrop.
     * @returns {?Promise} - a promise that resolves when the backdrop has been added
     */
    addBackdrop (md5ext, backdropObject) {
        return loadCostume(md5ext, backdropObject, this.runtime).then(() => {
            if (this._editCommandActive && !this._editCommandActive()) throw new Error('Editing session ended');
            const stage = this.runtime.getTargetForStage();
            stage.addCostume(backdropObject);
            stage.setCostume(stage.getCostumes().length - 1);
            this.runtime.emitProjectChanged();
        });
    }

    /**
     * Rename a sprite.
     * @param {string} targetId ID of a target whose sprite to rename.
     * @param {string} newName New name of the sprite.
     */
    renameSprite (targetId, newName) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            if (!target.isSprite()) {
                throw new Error('Cannot rename non-sprite targets.');
            }
            const sprite = target.sprite;
            if (!sprite) {
                throw new Error('No sprite associated with this target.');
            }
            if (newName && RESERVED_NAMES.indexOf(newName) === -1) {
                const names = this.runtime.targets
                    .filter(runtimeTarget => runtimeTarget.isSprite() && runtimeTarget.id !== target.id)
                    .map(runtimeTarget => runtimeTarget.sprite.name);
                const oldName = sprite.name;
                const newUnusedName = StringUtil.unusedName(newName, names);
                sprite.name = newUnusedName;
                this.runtime.invalidateTargetCaches();
                if (oldName === newUnusedName) {
                    return;
                }
                const allTargets = this.runtime.targets;
                for (let i = 0; i < allTargets.length; i++) {
                    const currTarget = allTargets[i];
                    currTarget.blocks.updateAssetName(oldName, newUnusedName, 'sprite');
                }

                if (newUnusedName !== oldName) this.emitTargetsUpdate();
            }
        } else {
            throw new Error('No target with the provided id.');
        }
    }

    renameVariable (variableId, newName) {
        const name = typeof newName === 'string' ? newName.trim() : '';
        const originals = this.runtime.targets.filter(target => target.isOriginal);
        const owner = originals.find(target => Object.prototype.hasOwnProperty.call(target.variables, variableId));
        if (!owner || !name) return false;
        const variable = owner.variables[variableId];
        if (variable.type === Variable.BROADCAST_MESSAGE_TYPE) return false;
        if (variable.name === name) return true;
        const scope = owner.isStage ? originals : [owner, this.runtime.getTargetForStage()];
        const clash = scope.some(target => target && Object.values(target.variables).some(other =>
            other.id !== variableId && other.type === variable.type && other.name === name));
        if (clash) return false;
        owner.renameVariable(variableId, name);
        for (const target of this.runtime.targets) {
            if (!target.isOriginal && target.variables[variableId]) target.variables[variableId].name = name;
            if (target.isOriginal && (owner.isStage || target === owner)) {
                target.blocks.updateBlocksAfterVarRename(variableId, name);
            }
        }
        this.runtime.emitProjectChanged();
        return true;
    }

    renameBroadcast (broadcastId, newName) {
        const name = typeof newName === 'string' ? newName.trim() : '';
        const stage = this.runtime.getTargetForStage();
        const broadcast = stage && stage.variables[broadcastId];
        if (!broadcast || broadcast.type !== Variable.BROADCAST_MESSAGE_TYPE || !name) return false;
        if (broadcast.name === name) return true;
        const folded = name.toLowerCase();
        const clash = Object.values(stage.variables).some(other => other.id !== broadcastId &&
            other.type === Variable.BROADCAST_MESSAGE_TYPE && other.name.toLowerCase() === folded);
        if (clash) return false;
        stage.renameVariable(broadcastId, name);
        for (const target of this.runtime.targets) {
            if (!target.isOriginal) continue;
            let changed = false;
            for (const block of Object.values(target.blocks._blocks)) {
                const field = block.fields && block.fields.BROADCAST_OPTION;
                if (field && field.id === broadcastId && field.value !== name) {
                    field.value = name;
                    changed = true;
                }
            }
            if (changed) {
                target.blocks.revision++;
                target.blocks.resetCache();
            }
        }
        this.runtime.emitProjectChanged();
        return true;
    }

    /**
     * Delete a sprite and all its clones.
     * @param {string} targetId ID of a target whose sprite to delete.
     * @return {Function} Returns a function to restore the sprite that was deleted
     */
    deleteSprite (targetId) {
        const target = this.runtime.getTargetById(targetId);

        if (target) {
            if (!target.isSprite()) {
                throw new Error('Cannot delete non-sprite targets.');
            }
            const sprite = target.sprite;
            if (!sprite) {
                throw new Error('No sprite associated with this target.');
            }
            const spritePromise = this.exportSprite(targetId, 'uint8array');
            const generation = this._projectLoadGeneration;
            const restoreSprite = () => spritePromise.then(
                spriteBuffer => this.addSprite(spriteBuffer, {
                    restoring: this._projectLoadGeneration === generation
                })
            );
            // Remove monitors from the runtime state and remove the
            // target-specific monitored blocks (e.g. local variables)
            target.deleteMonitors();
            this._broadcastCleanupNeeded = true;
            const targetIndexBeforeDelete = this.runtime.targets.indexOf(target);

            // disposeTarget removes from sprite.clones, so iterate over a copy
            const clones = sprite.clones.slice();
            for (const clone of clones) {
                this.runtime.stopForTarget(clone);
                this.runtime.disposeTarget(clone);
            }

            if (this.editingTarget && this.editingTarget.sprite === sprite) {
                const targets = this.runtime.targets;
                if (targets.length > 0) {
                    this.setEditingTarget(targets[Math.min(targets.length - 1, targetIndexBeforeDelete)].id);
                } else {
                    this.editingTarget = null;
                }
            }
            // Sprite object should be deleted by GC.
            this.emitTargetsUpdate();
            return restoreSprite;
        }

        throw new Error('No target with the provided id.');
    }

    /**
     * Duplicate a sprite.
     * @param {string} targetId ID of a target whose sprite to duplicate.
     * @returns {Promise} Promise that resolves when duplicated target has
     *     been added to the runtime.
     */
    duplicateSprite (targetId) {
        const target = this.runtime.getTargetById(targetId);
        if (!target) {
            throw new Error('No target with the provided id.');
        } else if (!target.isSprite()) {
            throw new Error('Cannot duplicate non-sprite targets.');
        } else if (!target.sprite) {
            throw new Error('No sprite associated with this target.');
        }
        return target.duplicate().then(newTarget => {
            if (this._editCommandActive && !this._editCommandActive()) {
                newTarget.dispose();
                throw new Error('Editing session ended');
            }
            this.runtime.addTarget(newTarget);
            newTarget.goBehindOther(target);
            this.setEditingTarget(newTarget.id);
        });
    }

    /**
     * Set the audio engine for the VM/runtime
     * @param {!AudioEngine} audioEngine The audio engine to attach
     */
    attachAudioEngine (audioEngine) {
        this.runtime.attachAudioEngine(audioEngine);
    }

    /**
     * Set the renderer for the VM/runtime
     * @param {!RenderWebGL} renderer The renderer to attach
     */
    attachRenderer (renderer) {
        this.runtime.attachRenderer(renderer);
    }

    /**
     * @returns {RenderWebGL} The renderer attached to the vm
     */
    get renderer () {
        return this.runtime && this.runtime.renderer;
    }

    // @deprecated
    attachV2SVGAdapter () {
    }

    /**
     * Set the bitmap adapter for the VM/runtime, which converts scratch 2
     * bitmaps to scratch 3 bitmaps. (Scratch 3 bitmaps are all bitmap resolution 2)
     * @param {!function} bitmapAdapter The adapter to attach
     */
    attachV2BitmapAdapter (bitmapAdapter) {
        this.runtime.attachV2BitmapAdapter(bitmapAdapter);
    }

    /**
     * Set the storage module for the VM/runtime
     * @param {!ScratchStorage} storage The storage module to attach
     */
    attachStorage (storage) {
        this.runtime.attachStorage(storage);
    }

    /**
     * set the current locale and builtin messages for the VM
     * @param {!string} locale       current locale
     * @param {!object} messages     builtin messages map for current locale
     * @returns {Promise} Promise that resolves when all the blocks have been
     *     updated for a new locale (or empty if locale hasn't changed.)
     */
    setLocale (locale, messages) {
        if (locale !== formatMessage.setup().locale) {
            formatMessage.setup({locale: locale, translations: {[locale]: messages}});
        }
        this.emit(VirtualMachineEvents.LOCALE_CHANGED, locale);
        return this.extensionManager.refreshBlocks();
    }

    /**
     * get the current locale for the VM
     * @returns {string} the current locale in the VM
     */
    getLocale () {
        return formatMessage.setup().locale;
    }

    /**
     * Handle a Blockly event for the current editing target.
     * @param {!Blockly.Event} e Any Blockly event.
     */
    blockListener (e) {
        if (this.editingCommands.handler && this.editingCommands.captureEvent &&
            this.editingCommands.captureEvent(e)) return;
        if (this.editingTarget) {
            if (e && ['create', 'change', 'delete', 'var_create', 'var_delete'].includes(e.type)) {
                this._broadcastCleanupNeeded = true;
            }
            this.editingTarget.blocks.blocklyListen(e);
        }
    }

    /**
     * Handle a Blockly event for the flyout.
     * @param {!Blockly.Event} e Any Blockly event.
     */
    flyoutBlockListener (e) {
        this.runtime.flyoutBlocks.blocklyListen(e);
    }

    /**
     * Handle a Blockly event for the flyout to be passed to the monitor container.
     * @param {!Blockly.Event} e Any Blockly event.
     */
    monitorBlockListener (e) {
        // Filter events by type, since monitor blocks only need to listen to these events.
        // Monitor blocks shouldn't be destroyed when flyout blocks are deleted.
        if (['create', 'change'].indexOf(e.type) !== -1) {
            this.runtime.monitorBlocks.blocklyListen(e);
        }
    }

    /**
     * Handle a Blockly event for the variable map.
     * @param {!Blockly.Event} e Any Blockly event.
     */
    variableListener (e) {
        if (this.editingCommands.handler && this.editingCommands.captureEvent &&
            this.editingCommands.captureEvent(e, true)) return;
        // Filter events by type, since blocks only needs to listen to these
        // var events.
        if (['var_create', 'var_rename', 'var_delete'].indexOf(e.type) !== -1) {
            this.runtime.getTargetForStage().blocks.blocklyListen(e);
        }
    }

    /**
     * Delete all of the flyout blocks.
     */
    clearFlyoutBlocks () {
        this.runtime.flyoutBlocks.deleteAllBlocks();
    }

    /**
     * Set an editing target. An editor UI can use this function to switch
     * between editing different targets, sprites, etc.
     * After switching the editing target, the VM may emit updates
     * to the list of targets and any attached workspace blocks
     * (see `emitTargetsUpdate` and `emitWorkspaceUpdate`).
     * @param {string} targetId Id of target to set as editing.
     */
    setEditingTarget (targetId) {
        // Has the target id changed? If not, exit.
        if (this.editingTarget && targetId === this.editingTarget.id) {
            return;
        }
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            this.editingTarget = target;
            // Start target-dependent extension work before the synchronous UI
            // workspace rebuild so the two can overlap.
            this.runtime.setEditingTarget(target);
            // Emit appropriate UI updates.
            this.emitTargetsUpdate(false /* Don't emit project change */);
            this.emitWorkspaceUpdate();
        }
    }

    /**
     * @param {Block[]} blockObjects
     * @returns {object}
     */
    exportStandaloneBlocks (blockObjects) {
        const sb3 = require('./serialization/sb3');
        const serialized = sb3.serializeStandaloneBlocks(blockObjects, this.runtime);
        return serialized;
    }

    /**
     * Called when blocks are dragged from one sprite to another. Adds the blocks to the
     * workspace of the given target.
     * @param {!Array<object>} blocks Blocks to add.
     * @param {!string} targetId Id of target to add blocks to.
     * @param {?string} optFromTargetId Optional target id indicating that blocks are being
     * shared from that target. This is needed for resolving any potential variable conflicts.
     * @return {!Promise} Promise that resolves when the extensions and blocks have been added.
     */
    shareBlocksToTarget (blocks, targetId, optFromTargetId) {
        const sb3 = require('./serialization/sb3');

        const {blocks: copiedBlocks, frames, extensionURLs} = sb3.deserializeStandaloneBlocks(blocks);
        newBlockIds(copiedBlocks);
        const generation = this._projectLoadGeneration;
        const active = () => this._projectLoadGeneration === generation;
        const target = this.runtime.getTargetById(targetId);

        if (optFromTargetId) {
            // If the blocks are being shared from another target,
            // resolve any possible variable conflicts that may arise.
            const fromTarget = this.runtime.getTargetById(optFromTargetId);
            fromTarget.resolveVariableSharingConflictsWithTarget(copiedBlocks, target);
        }

        const extensionIDs = new Set(copiedBlocks
            .map(b => sb3.getExtensionIdForOpcode(b.opcode))
            .filter(id => !!id) // Remove ids that do not exist
            .filter(id => !optFromTargetId || !this.extensionManager.isExtensionLoaded(id))
            .filter(id => typeof this.extensionManager.isExtensionUnloaded !== 'function' ||
                !this.extensionManager.isExtensionUnloaded(id))
        );

        return this._loadExtensions(extensionIDs, extensionURLs, active).then(() => {
            if (!active() || (this._editCommandActive && !this._editCommandActive())) {
                throw new Error('Editing session ended');
            }
            copiedBlocks.forEach(block => {
                target.blocks.createBlock(block);
            });
            // Frames arrive expanded, so they pick their scripts back up from
            // the positions the copied blocks landed at.
            frames.forEach(frame => {
                target.createFrame(null, frame.title, frame.x, frame.y,
                    frame.width, frame.height, false, []);
            });
            target.blocks.updateTargetSpecificBlocks(target.isStage);
            this._broadcastCleanupNeeded = true;
        });
    }

    /**
     * Called when costumes are dragged from editing target to another target.
     * Sets the newly added costume as the current costume.
     * @param {!number} costumeIndex Index of the costume of the editing target to share.
     * @param {!string} targetId Id of target to add the costume.
     * @return {Promise} Promise that resolves when the new costume has been loaded.
     */
    shareCostumeToTarget (costumeIndex, targetId) {
        const originalCostume = this.editingTarget.getCostumes()[costumeIndex];
        const clone = Object.assign({}, originalCostume);
        const md5ext = `${clone.assetId}.${clone.dataFormat}`;
        return loadCostume(md5ext, clone, this.runtime).then(() => {
            if (this._editCommandActive && !this._editCommandActive()) throw new Error('Editing session ended');
            const target = this.runtime.getTargetById(targetId);
            if (target) {
                target.addCostume(clone);
                target.setCostume(
                    target.getCostumes().length - 1
                );
            }
        });
    }

    /**
     * Called when sounds are dragged from editing target to another target.
     * @param {!number} soundIndex Index of the sound of the editing target to share.
     * @param {!string} targetId Id of target to add the sound.
     * @return {Promise} Promise that resolves when the new sound has been loaded.
     */
    shareSoundToTarget (soundIndex, targetId) {
        const originalSound = this.editingTarget.getSounds()[soundIndex];
        const clone = Object.assign({}, originalSound);
        const target = this.runtime.getTargetById(targetId);
        if (!target) return Promise.resolve();
        return loadSound(clone, this.runtime, target.sprite.soundBank).then(() => {
            if (this._editCommandActive && !this._editCommandActive()) throw new Error('Editing session ended');
            target.addSound(clone);
            this.emitTargetsUpdate();
        });
    }

    /**
     * Repopulate the workspace with the blocks of the current editingTarget. This
     * allows us to get around bugs like gui#413.
     */
    refreshWorkspace () {
        if (this.editingTarget) {
            this.emitWorkspaceUpdate();
            this.runtime.setEditingTarget(this.editingTarget);
            this.emitTargetsUpdate(false /* Don't emit project change */);
        }
    }

    /**
     * Emit metadata about available targets.
     * An editor UI could use this to display a list of targets and show
     * the currently editing one.
     * @param {bool} triggerProjectChange If true, also emit a project changed event.
     * Disabled selectively by updates that don't affect project serialization.
     * Defaults to true.
     */
    emitTargetsUpdate (triggerProjectChange) {
        if (typeof triggerProjectChange === 'undefined') triggerProjectChange = true;
        let lazyTargetList;
        const getTargetListLazily = () => {
            if (!lazyTargetList) {
                lazyTargetList = this.runtime.targets
                    .filter(
                        // Don't report clones.
                        target => !Object.prototype.hasOwnProperty.call(target, 'isOriginal') || target.isOriginal
                    ).map(
                        target => target.toJSON()
                    );
            }
            return lazyTargetList;
        };
        this.emit(VirtualMachineEvents.TARGETS_UPDATE, {
            // [[target id, human readable target name], ...].
            get targetList () {
                return getTargetListLazily();
            },
            // Currently editing target id.
            editingTarget: this.editingTarget ? this.editingTarget.id : null
        });
        if (triggerProjectChange) {
            this.runtime.emitProjectChanged();
        }
    }

    /**
     * Emit an Blockly/scratch-blocks compatible XML representation
     * of the current editing target's blocks.
     */
    emitWorkspaceUpdate () {
        const stage = this.runtime.getTargetForStage();
        if (!stage || !stage.variables) return;
        const stageVariables = stage.variables;
        // This project-wide scan used to run on every sprite switch. Blocks only
        // need it after a block/variable mutation or a new project is installed.
        if (this._broadcastCleanupNeeded) {
            const messageIds = new Set();
            for (const varId in stageVariables) {
                if (stageVariables[varId].type === Variable.BROADCAST_MESSAGE_TYPE) {
                    messageIds.add(varId);
                }
            }
            const scannedBlocks = new Set();
            for (let i = 0; i < this.runtime.targets.length; i++) {
                const currBlocks = this.runtime.targets[i].blocks._blocks;
                if (scannedBlocks.has(currBlocks)) continue;
                scannedBlocks.add(currBlocks);
                for (const blockId in currBlocks) {
                    if (currBlocks[blockId].fields.BROADCAST_OPTION) {
                        messageIds.delete(currBlocks[blockId].fields.BROADCAST_OPTION.id);
                    }
                }
            }
            for (const id of messageIds) {
                stage.deleteVariable(id);
            }
            this._broadcastCleanupNeeded = false;
        }
        const globalVarMap = Object.assign({}, this.runtime.getTargetForStage().variables);
        const localVarMap = this.editingTarget.isStage ?
            Object.create(null) :
            Object.assign({}, this.editingTarget.variables);

        const globalVariables = Object.keys(globalVarMap).map(k => globalVarMap[k]);
        const localVariables = Object.keys(localVarMap).map(k => localVarMap[k]);
        const workspaceComments = Object.keys(this.editingTarget.comments)
            .map(k => this.editingTarget.comments[k])
            .filter(c => c.blockId === null && !fractchContext.isMapComment(c));
        let visibleComments = this.editingTarget.comments;
        if (Object.keys(visibleComments).some(k => fractchContext.isMapComment(visibleComments[k]))) {
            visibleComments = Object.assign({}, visibleComments);
            for (const k of Object.keys(visibleComments)) {
                if (fractchContext.isMapComment(visibleComments[k])) delete visibleComments[k];
            }
        }

        const targetFrames = this.editingTarget.frames || Object.create(null);
        const frames = Object.keys(targetFrames).map(k => targetFrames[k]);

        const target = this.editingTarget;
        // Everything except the blocks. Serializing the blocks to a string so
        // the editor can parse them back into a DOM costs more than building
        // the blocks does, so they are handed over as-is in `blocks` below and
        // `xml` is only built if something actually asks for it.
        const headerXml = `<variables>
                                ${globalVariables.map(v => v.toXML()).join()}
                                ${localVariables.map(v => v.toXML(true)).join()}
                            </variables>
                            ${frames.map(f => f.toXML()).join()}
                            ${workspaceComments.map(c => c.toXML()).join()}`;

        this.emit(VirtualMachineEvents.WORKSPACE_UPDATE, {
            get xml () {
                return `<xml xmlns="http://www.w3.org/1999/xhtml">
                            ${headerXml}
                            ${target.blocks.toXML(visibleComments)}
                        </xml>`;
            },
            headerXml: `<xml xmlns="http://www.w3.org/1999/xhtml">${headerXml}</xml>`,
            blocks: {
                blocks: target.blocks._blocks || Object.create(null),
                scripts: typeof target.blocks.getScripts === 'function' ? target.blocks.getScripts() : [],
                comments: visibleComments
            }
        });
    }

    getFractchContext (targetId) {
        return fractchContext.getFractchContext(this, targetId);
    }

    getFractchChangeKey (targetId) {
        const target = this.runtime.getTargetById(targetId);
        if (!target) return null;
        return fractchContext.getChangeKey(this.runtime, target);
    }

    getCodeStateHash (targetId) {
        const target = this.runtime.getTargetById(targetId);
        if (!target) return null;
        return fractchContext.getCodeStateHash(this.runtime, target);
    }

    replaceTargetScripts (targetId, change) {
        const result = replaceTargetScripts(this, targetId, change);
        this.runtime.emit(Runtime.TARGET_SCRIPTS_REPLACED, targetId);
        return result;
    }

    _extensionOpcodeTest (ids) {
        const sb3 = require('./serialization/sb3');
        const idSet = new Set(ids);
        return opcode => typeof opcode === 'string' && idSet.has(sb3.getExtensionIdForOpcode(opcode));
    }

    getExtensionUsage (id) {
        const isExtensionOpcode = this._extensionOpcodeTest([id]);
        const loaded = this.extensionManager.isExtensionLoaded(id);
        const monitors = this.runtime.getMonitorState().values()
            .filter(monitor => isExtensionOpcode(monitor.opcode));
        const stage = this.runtime.getTargetForStage();
        const countKeys = storage => {
            if (!storage || typeof storage[id] === 'undefined' || storage[id] === null) return 0;
            return typeof storage[id] === 'object' ? Object.keys(storage[id]).length : 1;
        };
        const usage = {id, targets: [], totalBlocks: 0, totalHatScripts: 0, totalMonitors: 0, storageKeys: 0};
        usage.storageKeys += countKeys(this.runtime.extensionStorage);
        for (const target of this.runtime.targets) {
            if (!target.isOriginal) continue;
            let blocks = 0;
            let hatScripts = 0;
            for (const block of Object.values(target.blocks._blocks)) {
                if (block.shadow || !isExtensionOpcode(block.opcode)) continue;
                blocks++;
                if (block.topLevel && (loaded ? this.runtime.getIsHat(block.opcode) : block.next !== null)) {
                    hatScripts++;
                }
            }
            const targetMonitors = monitors.filter(monitor => (
                monitor.targetId === target.id || (!monitor.targetId && target === stage)
            )).length;
            usage.storageKeys += countKeys(target.extensionStorage);
            if (blocks === 0 && targetMonitors === 0) continue;
            usage.targets.push({
                targetId: target.id,
                name: target.getName(),
                isStage: target.isStage,
                blocks,
                hatScripts,
                monitors: targetMonitors
            });
            usage.totalBlocks += blocks;
            usage.totalHatScripts += hatScripts;
            usage.totalMonitors += targetMonitors;
        }
        return usage;
    }

    _removeExtensionBlocks (target, isExtensionOpcode) {
        const container = target.blocks;
        const blocks = container._blocks;
        const deleteShadowTree = blockId => {
            const block = blocks[blockId];
            if (!block) return;
            for (const input of Object.values(block.inputs)) {
                if (input.block) deleteShadowTree(input.block);
                if (input.shadow && input.shadow !== input.block) deleteShadowTree(input.shadow);
            }
            container._deleteScript(blockId);
            delete blocks[blockId];
        };
        const depth = blockId => {
            let count = 0;
            for (let block = blocks[blockId]; block && block.parent; block = blocks[block.parent]) count++;
            return count;
        };
        const topOf = blockId => {
            let block = blocks[blockId];
            while (block && block.parent && blocks[block.parent]) block = blocks[block.parent];
            return block;
        };
        const removed = Object.keys(blocks)
            .filter(blockId => !blocks[blockId].shadow && isExtensionOpcode(blocks[blockId].opcode))
            .sort((a, b) => depth(b) - depth(a));
        if (removed.length === 0) return false;
        const offsets = new Map();
        const placeLoose = (blockId, top) => {
            const child = blocks[blockId];
            const key = top ? top.id : '';
            const offset = (offsets.get(key) || 0) + 1;
            offsets.set(key, offset);
            child.parent = null;
            child.x = ((top && top.x) || 0) + (offset * 40);
            child.y = ((top && top.y) || 0) + (offset * 40);
            container._addScript(blockId);
        };
        for (const blockId of removed) {
            const block = blocks[blockId];
            if (!block) continue;
            const top = topOf(blockId);
            for (const input of Object.values(block.inputs)) {
                if (input.block && input.block !== input.shadow && blocks[input.block]) {
                    placeLoose(input.block, top);
                    input.block = input.shadow;
                }
                if (input.shadow) deleteShadowTree(input.shadow);
            }
            const next = block.next ? blocks[block.next] : null;
            const parent = block.parent ? blocks[block.parent] : null;
            if (parent) {
                if (parent.next === blockId) {
                    parent.next = next ? next.id : null;
                } else {
                    for (const input of Object.values(parent.inputs)) {
                        if (input.block === blockId) input.block = next ? next.id : input.shadow;
                    }
                }
                if (next) next.parent = parent.id;
            } else if (next) {
                next.parent = null;
                next.x = block.x;
                next.y = block.y;
                container._addScript(next.id);
            }
            container._deleteScript(blockId);
            delete blocks[blockId];
            for (const comment of Object.values(target.comments || {})) {
                if (comment.blockId === blockId) target.updateComment(comment.id, {blockId: null});
            }
        }
        container.revision++;
        container.resetCache();
        return true;
    }

    removeExtensionFromProject (ids) {
        ids = Array.isArray(ids) ? ids : [ids];
        const isExtensionOpcode = this._extensionOpcodeTest(ids);
        this.runtime.stopThreadsUsingOpcodes(isExtensionOpcode);
        for (const target of this.runtime.targets) {
            if (target.isOriginal) this._removeExtensionBlocks(target, isExtensionOpcode);
        }
        const monitorBlocks = this.runtime.monitorBlocks;
        for (const blockId of Object.keys(monitorBlocks._blocks)) {
            const block = monitorBlocks._blocks[blockId];
            if (block && !block.shadow && isExtensionOpcode(block.opcode)) {
                monitorBlocks.deleteBlock(blockId);
                this.runtime.requestRemoveMonitor(blockId);
            }
        }
        this.runtime.getMonitorState().filter(monitor => !isExtensionOpcode(monitor.opcode));
        for (const id of ids) {
            delete this.runtime.extensionStorage[id];
            for (const target of this.runtime.targets) {
                if (target.extensionStorage) delete target.extensionStorage[id];
            }
            if (this.extensionManager.isExtensionLoaded(id)) this.extensionManager.removeExtension(id);
            this.extensionManager.forgetProjectExtension(id);
        }
        this.runtime.resetAllCaches();
        this.runtime.emitProjectChanged();
        this.emitWorkspaceUpdate();
    }

    /**
     * Get a target id for a drawable id. Useful for interacting with the renderer
     * @param {int} drawableId The drawable id to request the target id for
     * @returns {?string} The target id, if found. Will also be null if the target found is the stage.
     */
    getTargetIdForDrawableId (drawableId) {
        const target = this.runtime.getTargetByDrawableId(drawableId);
        if (target &&
            Object.prototype.hasOwnProperty.call(target, 'id') &&
            Object.prototype.hasOwnProperty.call(target, 'isStage') &&
            !target.isStage) {
            return target.id;
        }
        return null;
    }

    /**
     * Reorder target by index. Return whether a change was made.
     * @param {!string} targetIndex Index of the target.
     * @param {!number} newIndex index that the target should be moved to.
     * @returns {boolean} Whether a target was reordered.
     */
    reorderTarget (targetIndex, newIndex) {
        let targets = this.runtime.targets;
        targetIndex = MathUtil.clamp(targetIndex, 0, targets.length - 1);
        newIndex = MathUtil.clamp(newIndex, 0, targets.length - 1);
        if (targetIndex === newIndex) return false;
        const target = targets[targetIndex];
        targets = targets.slice(0, targetIndex).concat(targets.slice(targetIndex + 1));
        targets.splice(newIndex, 0, target);
        this.runtime.targets = targets;
        this.emitTargetsUpdate();
        return true;
    }

    /**
     * Reorder the costumes of a target if it exists. Return whether it succeeded.
     * @param {!string} targetId ID of the target which owns the costumes.
     * @param {!number} costumeIndex index of the costume to move.
     * @param {!number} newIndex index that the costume should be moved to.
     * @returns {boolean} Whether a costume was reordered.
     */
    reorderCostume (targetId, costumeIndex, newIndex) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            const reorderSuccessful = target.reorderCostume(costumeIndex, newIndex);
            if (reorderSuccessful) {
                this.runtime.emitProjectChanged();
            }
            return reorderSuccessful;
        }
        return false;
    }

    /**
     * Reorder the sounds of a target if it exists. Return whether it occured.
     * @param {!string} targetId ID of the target which owns the sounds.
     * @param {!number} soundIndex index of the sound to move.
     * @param {!number} newIndex index that the sound should be moved to.
     * @returns {boolean} Whether a sound was reordered.
     */
    reorderSound (targetId, soundIndex, newIndex) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            const reorderSuccessful = target.reorderSound(soundIndex, newIndex);
            if (reorderSuccessful) {
                this.runtime.emitProjectChanged();
            }
            return reorderSuccessful;
        }
        return false;
    }

    /**
     * Put a target into a "drag" state, during which its X/Y positions will be unaffected
     * by blocks.
     * @param {string} targetId The id for the target to put into a drag state
     */
    startDrag (targetId) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            this._dragTarget = target;
            target.startDrag();
        }
    }

    /**
     * Remove a target from a drag state, so blocks may begin affecting X/Y position again
     * @param {string} targetId The id for the target to remove from the drag state
     */
    stopDrag (targetId) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            this._dragTarget = null;
            target.stopDrag();
            this.setEditingTarget(target.sprite && target.sprite.clones[0] ?
                target.sprite.clones[0].id : target.id);
        }
    }

    /**
     * Post/edit sprite info for the current editing target or the drag target.
     * @param {object} data An object with sprite info data to set.
     */
    postSpriteInfo (data) {
        const target = this._dragTarget || this.editingTarget;
        if (!target) return;
        target.postSpriteInfo(data);
        // Post sprite info means the gui has changed something about a sprite,
        // either through the sprite info pane fields (e.g. direction, size) or
        // through dragging a sprite on the stage
        
        // Filter to only sync-able properties
        const validProps = ['x', 'y', 'direction', 'size', 'visible', 'rotationStyle'];
        const changedProps = {};
        for (const prop of validProps) {
            if (Object.prototype.hasOwnProperty.call(data, prop)) {
                changedProps[prop] = data[prop];
            }
        }
        
        // Emit immediate event for collaboration sync if properties changed
        if (Object.keys(changedProps).length > 0) {
            this.runtime.emit(Runtime.SPRITE_INFO_CHANGED, target, changedProps);
        }
        
        // Emit a project changed event.
        this.runtime.emitProjectChanged();
    }

    /**
     * Set a target's variable's value. Return whether it succeeded.
     * @param {!string} targetId ID of the target which owns the variable.
     * @param {!string} variableId ID of the variable to set.
     * @param {!*} value The new value of that variable.
     * @returns {boolean} whether the target and variable were found and updated.
     */
    setVariableValue (targetId, variableId, value) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            const variable = target.lookupVariableById(variableId);
            if (variable) {
                variable.value = value;
                if (variable.type === Variable.LIST_TYPE) {
                    variable._monitorUpToDate = false;
                    variable._searchIndex = null;
                }

                if (variable.isCloud) {
                    this.runtime.ioDevices.cloud.requestUpdateVariable(variable.name, variable.value);
                }

                return true;
            }
        }
        return false;
    }

    /**
     * Get a target's variable's value. Return null if the target or variable does not exist.
     * @param {!string} targetId ID of the target which owns the variable.
     * @param {!string} variableId ID of the variable to set.
     * @returns {?*} The value of the variable, or null if it could not be looked up.
     */
    getVariableValue (targetId, variableId) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            const variable = target.lookupVariableById(variableId);
            if (variable) {
                return variable.value;
            }
        }
        return null;
    }

    /**
     * Allow VM consumer to configure the ScratchLink socket creator.
     * @param {Function} factory The custom ScratchLink socket factory.
     */
    configureScratchLinkSocketFactory (factory) {
        this.runtime.configureScratchLinkSocketFactory(factory);
    }
}

module.exports = VirtualMachine;
