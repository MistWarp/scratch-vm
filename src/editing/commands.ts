import uid = require('../util/uid');
import VirtualMachineEvents = require('../virtual-machine-events');
import Variable = require('../engine/variable');
import Comment = require('../engine/comment');
import Frame = require('../engine/frame');
import costumes = require('../import/load-costume');
import sounds = require('../import/load-sound');
import MathUtil = require('../util/math-util');

import type Target = require('../sprites/rendered-target');
import type Sprite = require('../sprites/sprite');
import type Blocks = require('../engine/blocks');
type Runtime = Parameters<typeof costumes.loadCostume>[2] & Parameters<typeof sounds.loadSound>[1] & {
    targets: Target[];
    getTargetForStage (): Target | undefined;
    getTargetById (id: string): Target | undefined;
    getEditingTarget (): Target | null;
    setEditingTarget (target?: Target | null): void;
    emitProjectChanged (): void;
    invalidateTargetCaches (): void;
    addCloudVariable (): void;
    removeCloudVariable (): void;
    ioDevices: Target.Runtime['ioDevices'];
};
type Invoke = (...args: unknown[]) => unknown;
type Method = typeof METHODS[number];
type Extension = typeof EXTENSIONS[number];
type Operation = Method | Extension | 'selectCostume' | 'blockEvent';
type List = 'costumes' | 'sounds';
type Position = typeof SPRITE_INFO[number];
type Drag = {targetId: string; keys: Set<Position>};
type Props = {[K in Position | 'currentCostume']?: Target[K] | null};
type Descriptor = Pick<Sprite.Media, 'name' | 'md5' | 'mwEditId' | 'dataFormat' | 'assetId'> &
    Pick<Sprite.Costume, 'rotationCenterX' | 'rotationCenterY' | 'bitmapResolution'> &
    Pick<Sprite.Sound, 'rate' | 'sampleCount' | 'format'>;
type Data<T> = {[K in keyof T as T[K] extends (...args: never[]) => unknown ? never : K]: T[K]};
type Entries = {blocks: Blocks.Data; variables: Data<Variable>; comments: Data<Comment>; frames: Data<Frame>};
type State = {id: string; name: string; isStage: boolean; props: Props; costumes: Descriptor[]; sounds: Descriptor[]} &
    {[K in keyof Entries]?: Record<string, Entries[K]>};
type Patch = Partial<Pick<State, 'name' | 'costumes' | 'sounds' | 'props' | 'isStage'>> &
    {[K in keyof Entries]?: Record<string, Entries[K] | null>} &
    {id: string; deleted?: boolean; create?: unknown; state?: State};
type BlockEvent = Parameters<Blocks['blocklyListen']>[0];
type Command = {targetId?: string | null; beforeTargetId?: string | null; itemId?: string; beforeId?: string | null} &
    ({method: 'blockEvent'; args: [BlockEvent]} | {method: Exclude<Operation, 'blockEvent'>; args: unknown[]});
type Commit = {patches: Patch[]; order: string[]; assetRefs: string[]; error?: string;
    extension?: {method: Extension; args: unknown[]}};
type GetAsset = (md5: string) => Sprite.Costume['asset'] | undefined;
interface Archive {
    file (name: string, data: string | Uint8Array): void;
    generateAsync (options: {type: 'arraybuffer'}): Promise<ArrayBuffer>;
}
type VM = {
    runtime: Runtime;
    extensionManager: {isBuiltinExtension? (url: string): boolean};
    securityManager: {canLoadExtensionFromProject (url: string): boolean | Promise<boolean>};
    exports: {JSZip: new () => Archive};
    editingTarget?: Target | null;
    _dragTarget?: Target | null;
    _editCommandActive?: () => boolean;
    _editCommandContext?: boolean;
    exportSprite (id: string, type: 'arraybuffer'): Promise<ArrayBuffer>;
    emit (event: string, error: unknown): void;
    emitWorkspaceUpdate (): void;
    emitTargetsUpdate (refresh?: boolean): void;
    setEditingTarget (id: string): void;
    toJSON (id: string, options: {allowOptimization: boolean}): string;
};
const required = <T>(value: T | null | undefined): T => {
    if (value == null) throw new TypeError('Missing editing command data');
    return value;
};
const methodOf = (receiver: object, key: string) => {
    const method: unknown = Reflect.get(receiver, key);
    return callable(method) ? method : undefined;
};
const callable = (value: unknown): value is Invoke => typeof value === 'function';
const inherits = <T extends object>(value: unknown, prototype: T): value is T =>
    typeof value === 'object' && value !== null && Reflect.getPrototypeOf(value) === prototype;
const inherit = <T extends object>(prototype: T): T => {
    const result: unknown = Object.create(prototype);
    if (!inherits(result, prototype)) throw new TypeError('Missing editing prototype');
    return result;
};
const dictionary = <T>(): Record<string, T> => {
    const map: Record<string, T> = {};
    Reflect.setPrototypeOf(map, null);
    return map;
};
const isExtension = (name: Operation): name is Extension => EXTENSIONS.some(method => method === name);
const hasKey = <T extends object>(value: T, key: PropertyKey): key is keyof T =>
    Object.prototype.hasOwnProperty.call(value, key);
const clone = <T extends State | Blocks.Data>(value: T): T => {
    const result: unknown = JSON.parse(JSON.stringify(value));
    return result as T;
};
const fields = <T extends object, K extends keyof T>(value: T, keys: readonly K[]): Partial<Pick<T, K>> => {
    const selected: Partial<Pick<T, K>> = {};
    for (const key of keys) if (typeof value[key] !== 'undefined') selected[key] = value[key];
    return selected;
};

const METHODS = [
    'addSprite', 'duplicateSprite', 'deleteSprite', 'renameSprite', 'reorderTarget',
    'addCostume', 'addCostumeFromLibrary', 'duplicateCostume', 'deleteCostume', 'renameCostume',
    'reorderCostume', 'shareCostumeToTarget', 'updateSvg', 'updateBitmap',
    'addSound', 'duplicateSound', 'deleteSound', 'renameSound', 'reorderSound',
    'shareSoundToTarget', 'updateSoundBuffer', 'shareBlocksToTarget', 'postSpriteInfo', 'addBackdrop',
    'setVariableValue'
] as const;
const EXTENSIONS = ['loadExtensionURL', 'removeExtension', 'reorderExtension'] as const;
const INDEXED: Partial<Record<Operation, [List, number]>> = {
    duplicateCostume: ['costumes', 0],
    deleteCostume: ['costumes', 0],
    renameCostume: ['costumes', 0],
    updateSvg: ['costumes', 0],
    updateBitmap: ['costumes', 0],
    shareCostumeToTarget: ['costumes', 0],
    reorderCostume: ['costumes', 1],
    selectCostume: ['costumes', 0],
    duplicateSound: ['sounds', 0],
    deleteSound: ['sounds', 0],
    renameSound: ['sounds', 0],
    updateSoundBuffer: ['sounds', 0],
    shareSoundToTarget: ['sounds', 0],
    reorderSound: ['sounds', 1]
};
const REORDERS = ['reorderTarget', 'reorderCostume', 'reorderSound'];
const DELETES = ['deleteCostume', 'deleteSound'];
const LOADS = ['duplicateCostume', 'duplicateSound', 'shareCostumeToTarget', 'shareSoundToTarget'];
const clampIndex = (index: unknown, list: unknown[]) => MathUtil.clamp(Number(index), 0, list.length - 1);
const SPRITE_INFO = ['x', 'y', 'direction', 'size', 'visible', 'rotationStyle', 'draggable'] as const;
const CODE_METHODS = ['blockEvent', 'shareBlocksToTarget', 'addSprite', 'duplicateSprite', 'deleteSprite',
    'renameSprite', 'renameCostume', 'renameSound', 'setVariableValue', ...EXTENSIONS];
const assetFields = ['name', 'md5', 'assetId', 'dataFormat', 'rotationCenterX', 'rotationCenterY',
    'bitmapResolution', 'rate', 'sampleCount', 'format', 'mwEditId'] as const;
const assetDescriptor = (item: Descriptor): Descriptor =>
    Object.assign({name: item.name}, fields(item, assetFields));
const dictDiff = <T>(before?: Record<string, T>, after?: Record<string, T>) => {
    const changes: Record<string, T | null> = {};
    for (const key of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
        if (JSON.stringify(before && before[key]) !== JSON.stringify(after && after[key])) {
            changes[key] = after && Object.prototype.hasOwnProperty.call(after, key) ? after[key] : null;
        }
    }
    return changes;
};

/** VM editing boundary. Only the host executes requests. Every peer consumes
 * the resulting concrete mutations, including IDs generated by native VM code.
 * Runtime notifications are deliberately not editing commands. */
class EditingCommands {
    static METHODS: typeof METHODS;
    static EXTENSIONS: typeof EXTENSIONS;
    vm: VM;
    handler: ((command: Command) => unknown) | null;
    canLoadExtension: (url: string) => boolean | Promise<boolean>;
    captureEvent?: (event: BlockEvent, flyout?: boolean) => boolean;
    originals: Partial<Record<Method, Invoke>>;
    extensions: Partial<Record<Extension, Invoke>>;
    drag: Drag | null;
    loadingSnapshot?: boolean;
    deferRefresh?: boolean;
    refreshPending?: boolean;

    constructor (vm: VM) {
        this.vm = vm;
        this.handler = null;
        this.canLoadExtension = () => Promise.resolve(true);
        this.originals = {};
        for (const method of METHODS) {
            const original = methodOf(vm, method);
            if (!original) continue;
            this.originals[method] = original;
            Reflect.set(vm, method, (...args: unknown[]) => {
                if (!this.handler) return required(this.originals[method]).apply(vm, args);
                if (method === 'postSpriteInfo' && vm._dragTarget) {
                    this.trackDrag(vm._dragTarget, args[0]);
                    return required(this.originals[method]).apply(vm, args);
                }
                return this.request(method, args);
            });
        }
        this.drag = null;
        const stopDrag = methodOf(vm, 'stopDrag');
        if (stopDrag) {
            Reflect.set(vm, 'stopDrag', (...args: unknown[]) => {
                const drag = this.drag;
                this.drag = null;
                const result = stopDrag.apply(vm, args);
                if (this.handler && drag) this.finishDrag(drag);
                return result;
            });
        }
        this.extensions = {};
        for (const method of EXTENSIONS) {
            const extension = methodOf(vm.extensionManager, method);
            if (!extension) continue;
            this.extensions[method] = extension.bind(vm.extensionManager);
            Reflect.set(vm.extensionManager, method, (...args: unknown[]) => (this.handler && !this.loadingSnapshot ?
                this.request(method, args) : required(this.extensions[method])(...args)));
        }
    }

    trackDrag (target: Target, data: unknown) {
        if (!target.isOriginal || !data) return;
        if (!this.drag || this.drag.targetId !== target.id) this.drag = {targetId: target.id, keys: new Set()};
        for (const key of SPRITE_INFO) {
            if (Object.prototype.hasOwnProperty.call(data, key)) this.drag.keys.add(key);
        }
    }

    finishDrag (drag: Drag) {
        const target = this.vm.runtime.getTargetById(drag.targetId);
        if (!target || !drag.keys.size) return;
        this.request('postSpriteInfo', [fields(target, Array.from(drag.keys))], target.id);
    }

    request (method: Exclude<Operation, 'blockEvent'>, args: unknown[], targetId?: string): unknown {
        const vm = this.vm;
        let target = targetId ? vm.runtime.getTargetById(targetId) : vm.editingTarget;
        if (method === 'postSpriteInfo' && vm._dragTarget) target = vm._dragTarget;
        if (method === 'reorderTarget') {
            args = [clampIndex(args[0], vm.runtime.targets), clampIndex(args[1], vm.runtime.targets)];
            if (args[0] === args[1]) return false;
            target = vm.runtime.targets[Number(args[0])];
        }
        if (['reorderCostume', 'reorderSound'].includes(method)) {
            target = vm.runtime.getTargetById(String(args[0]));
            if (!target) return false;
            const list = target.sprite[method === 'reorderCostume' ? 'costumes' : 'sounds'];
            args = [args[0], clampIndex(args[1], list), clampIndex(args[2], list)];
            if (args[1] === args[2]) return false;
        }
        if (method === 'addBackdrop') target = vm.runtime.getTargetForStage();
        if (method === 'setVariableValue') {
            const owner = vm.runtime.getTargetById(String(args[0]));
            const stage = vm.runtime.getTargetForStage();
            target = owner && owner.variables[String(args[1])] ? owner :
                stage && stage.variables[String(args[1])] ? stage : null;
            if (!target || !target.isOriginal) return required(this.originals[method]).apply(vm, args);
            args = [target.id, ...args.slice(1)];
        }
        const command: Command = {method, args, targetId: target ? target.id : null};
        if (method === 'reorderTarget') {
            const without = vm.runtime.targets.filter(item => item !== target);
            command.beforeTargetId = without[Number(args[1])] ? without[Number(args[1])].id : null;
        }
        let restore: (() => unknown) | undefined;
        if (method === 'deleteCostume' && required(target).getCostumes().length <= 1) return null;
        if (method === 'deleteCostume' || method === 'deleteSound') {
            const isCostume = method === 'deleteCostume';
            const owner = required(target);
            const item = Object.assign({}, owner.sprite[isCostume ? 'costumes' : 'sounds'][Number(args[0])]);
            delete item.mwEditId;
            restore = () => this.request(isCostume ? 'addCostume' : 'addSound',
                isCostume ? [item.md5, item, owner.id] : [item, owner.id], owner.id);
        } else if (method === 'deleteSprite') {
            const sprite = vm.exportSprite(String(args[0]), 'arraybuffer');
            restore = () => sprite.then(bytes => this.request('addSprite', [bytes]));
        }
        if (INDEXED[method]) {
            const [list, index] = INDEXED[method];
            const item = target && target.sprite[list][Number(args[index])];
            if (!item) return this.refuse(method, new Error('The selected item no longer exists.'));
            command.itemId = item.mwEditId;
            if (method.startsWith('reorder')) {
                const without = required(target).sprite[list].filter(entry => entry !== item);
                command.beforeId = without[Number(args[2])] ? without[Number(args[2])].mwEditId : null;
            }
        }
        // Surface failures even for legacy UI callers which don't await void methods.
        let result: Promise<unknown>;
        try {
            result = Promise.resolve(required(this.handler).call(this, command));
        } catch (error) {
            result = Promise.reject(error);
        }
        result.catch((error: unknown) => vm.emit(VirtualMachineEvents.EDIT_COMMAND_ERROR, error));
        if (REORDERS.includes(method)) return true;
        return restore || result;
    }

    refuse (method: Operation, error: Error) {
        this.vm.emit(VirtualMachineEvents.EDIT_COMMAND_ERROR, error);
        if (DELETES.includes(method)) return null;
        if (LOADS.includes(method)) return Promise.resolve(null);
    }

    targetState (target: Target, includeCode = true): State {
        for (const list of ['costumes', 'sounds'] as const) {
            for (const item of target.sprite[list]) if (!item.mwEditId) item.mwEditId = uid();
        }
        return clone({
            id: target.id,
            name: target.getName(),
            isStage: Boolean(target.isStage),
            props: fields(target, ['x', 'y', 'direction', 'size', 'visible',
                'rotationStyle', 'draggable', 'currentCostume']),
            ...(includeCode ? {blocks: target.blocks._blocks,
                variables: target.variables,
                comments: target.comments,
                frames: target.frames || {}} : {}),
            costumes: target.getCostumes().map(item => assetDescriptor(item)),
            sounds: target.getSounds().map(item => assetDescriptor(item))
        });
    }

    snapshot (includeCode = true, targetId: string | null = null) {
        return this.vm.runtime.targets.filter(target => target.isOriginal && (!targetId || target.id === targetId))
            .map(target => this.targetState(target, includeCode));
    }

    context (target?: Target | null) {
        const vm = this.vm;
        const context = inherit(vm);
        context.editingTarget = target;
        context._dragTarget = null;
        context._editCommandContext = true;
        context.extensionManager = inherit(vm.extensionManager);
        for (const method of Object.keys(this.extensions)) Reflect.set(context.extensionManager, method, methodOf(this.extensions, method));
        context.emitTargetsUpdate = () => {};
        context.emitWorkspaceUpdate = () => {};
        context.setEditingTarget = id => {
            context.editingTarget = vm.runtime.getTargetById(id);
        };
        // Internal method calls must never submit a second command.
        for (const method of Object.keys(this.originals)) Reflect.set(context, method, required(methodOf(this.originals, method)).bind(context));
        return context;
    }

    async execute (command: Command, active = () => true) {
        const {method} = command;
        if (!METHODS.some(name => name === method) && !isExtension(method) &&
            method !== 'blockEvent' && method !== 'selectCostume') throw new Error('Unknown editing command');
        const vm = this.vm;
        const includeCode = CODE_METHODS.some(name => name === method);
        const target = command.targetId ? vm.runtime.getTargetById(command.targetId) : null;
        const onlyTarget = (method === 'blockEvent' && !command.args[0].type.startsWith('var_')) ||
            method === 'setVariableValue' ||
            (['renameCostume', 'renameSound'].includes(method) && !(target && target.isStage)) ?
            command.targetId : null;
        const knownAssets = this.assetIds();
        const before = this.snapshot(includeCode, onlyTarget);
        const args = command.args.slice();
        if (method === 'reorderTarget') {
            args[0] = vm.runtime.targets.findIndex(item => item.id === command.targetId);
            if (Number(args[0]) < 0) throw new Error('The sprite was deleted by another editor.');
            const without = vm.runtime.targets.filter(item => item.id !== command.targetId);
            const next = without.findIndex(item => item.id === command.beforeTargetId);
            args[1] = next < 0 ? without.length : next;
        }
        if (INDEXED[method]) {
            const [list, position] = INDEXED[method];
            const items = target && target.sprite[list];
            const index = items ? items.findIndex(item => item.mwEditId === command.itemId) : -1;
            if (index < 0) throw new Error('The item was deleted by another editor.');
            args[position] = index;
            if (method.startsWith('reorder')) {
                const without = required(items).filter((item, i) => i !== index);
                const next = without.findIndex(item => item.mwEditId === command.beforeId);
                args[2] = next < 0 ? without.length : next;
            }
        }
        const context = this.context(target);
        context._editCommandActive = active;
        let failure: unknown = null;
        try {
            if (method === 'blockEvent') {
                if (!target) throw new Error('The sprite was deleted by another editor.');
                const event = command.args[0];
                if ('xml' in event && typeof event.xml === 'string') event.xml = {outerHTML: event.xml};
                if (event.type === 'move') {
                    const block = target.blocks.getBlock(event.blockId);
                    if (!block) throw new Error('The block was deleted by another editor.');
                    delete event.oldParentId;
                    delete event.oldInputName;
                    if (block.parent) {
                        event.oldParentId = block.parent;
                        const parent = target.blocks.getBlock(block.parent);
                        const input = parent && Object.values(parent.inputs).find(item => item.block === block.id);
                        if (input) event.oldInputName = input.name;
                    }
                    if (event.newParentId) {
                        const parent = target.blocks.getBlock(event.newParentId);
                        if (!parent) throw new Error('The destination block was deleted by another editor.');
                        // The destination may have been occupied since this request
                        // was made. Preserve that script by detaching it first.
                        const input = event.newInputName && parent.inputs[event.newInputName];
                        const occupiedId = event.newInputName ? input && input.block : parent.next;
                        const occupied = occupiedId && target.blocks.getBlock(occupiedId);
                        if (occupied && occupied.id !== block.id && !occupied.shadow) {
                            target.blocks.moveBlock({id: occupied.id,
                                oldParent: parent.id,
                                oldInput: event.newInputName,
                                newCoordinate: {x: 0, y: 0}});
                        }
                    }
                }
                // blocks.blocklyListen consumes a plain VM event, not a Blockly instance.
                const getTarget = vm.runtime.getEditingTarget;
                vm.runtime.getEditingTarget = () => target;
                try {
                    target.blocks.blocklyListen(event);
                } finally {
                    vm.runtime.getEditingTarget = getTarget;
                }
            } else if (method === 'selectCostume') {
                required(target).setCostume(Number(args[0]));
            } else if (isExtension(method)) {
                if (!await this.allowExtension(method, args)) throw new Error('The extension was not allowed.');
                if (!active()) throw new Error('Editing session ended');
                await required(this.extensions[method])(...args);
            } else {
                await required(methodOf(context, method)).apply(context, args);
            }
        } catch (error) {
            failure = error;
        }
        if (method !== 'blockEvent') this.assignEditIds();
        if (!active()) throw failure || new Error('Editing session ended');
        const result = this.commit(before, includeCode, onlyTarget, knownAssets);
        if (method === 'postSpriteInfo' && target && target.isOriginal) this.forceProps(result, target, args[0]);
        if (failure) {
            if (!result.patches.length) throw failure;
            result.error = String((typeof failure === 'object' && 'message' in failure && failure.message) || failure);
        } else if (isExtension(method)) {
            result.extension = {method, args};
        }
        this.refresh(result.patches);
        return result;
    }

    async allowExtension (method: Extension, args: unknown[]) {
        if (method !== 'loadExtensionURL') return true;
        const manager = this.vm.extensionManager;
        if (args[0] === 'patching') {
            return Boolean(await this.vm.securityManager.canLoadExtensionFromProject('builtin:patching'));
        }
        if (manager.isBuiltinExtension && manager.isBuiltinExtension(String(args[0]))) return true;
        return Boolean(await this.canLoadExtension(String(args[0])));
    }

    assetIds () {
        const ids = new Set<string>();
        for (const target of this.vm.runtime.targets.filter(item => item.isOriginal)) {
            for (const item of [...target.getCostumes(), ...target.getSounds()]) if (item.md5) ids.add(item.md5);
        }
        return ids;
    }

    assignEditIds () {
        const seen = new Set<string>();
        for (const target of this.vm.runtime.targets.filter(item => item.isOriginal)) {
            for (const item of [...target.getCostumes(), ...target.getSounds()]) {
                if (!item.mwEditId || seen.has(item.mwEditId)) item.mwEditId = uid();
                seen.add(item.mwEditId);
            }
        }
    }

    forceProps (result: Commit, target: Target, data: unknown) {
        const state = this.targetState(target, false);
        const keys = Object.keys(data || {}).filter((key): key is Position => hasKey(state.props, key) && SPRITE_INFO.some(name => name === key));
        if (!keys.length) return;
        let patch = result.patches.find(item => item.id === target.id);
        if (patch && (patch.create || patch.deleted)) return;
        if (!patch) {
            patch = {id: target.id};
            result.patches.push(patch);
        }
        patch.props = Object.assign(fields(state.props, keys), patch.props);
    }

    commit (before: State[], includeCode: boolean, onlyTarget: string | null | undefined, knownAssets: Set<string>): Commit {
        const vm = this.vm;
        const after = this.snapshot(includeCode, onlyTarget);
        const patches: Patch[] = [];
        for (const state of after) {
            const old = before.find(item => item.id === state.id);
            if (!old) {
                const create: unknown = JSON.parse(vm.toJSON(state.id, {allowOptimization: false}));
                patches.push({id: state.id, create, state});
                continue;
            }
            const patch: Patch = {id: state.id};
            for (const key of ['blocks', 'variables', 'comments', 'frames', 'props'] as const) {
                const diff = dictDiff<Entries[keyof Entries] | Props[keyof Props]>(old[key], state[key]);
                if (Object.keys(diff).length) Reflect.set(patch, key, diff);
            }
            for (const key of ['name', 'costumes', 'sounds'] as const) {
                if (JSON.stringify(old[key]) !== JSON.stringify(state[key])) Reflect.set(patch, key, state[key]);
            }
            if (Object.keys(patch).length > 1) patches.push(patch);
        }
        for (const state of before) {
            if (!after.some(item => item.id === state.id)) patches.push({id: state.id, deleted: true});
        }
        const assetRefs = new Set<string>();
        for (const patch of patches) {
            const state = patch.state || patch;
            for (const item of [...(state.costumes || []), ...(state.sounds || [])]) {
                if (item.md5 && !knownAssets.has(item.md5)) assetRefs.add(item.md5);
            }
        }
        return {patches,
            order: vm.runtime.targets.filter(item => item.isOriginal).map(item => item.id),
            assetRefs: Array.from(assetRefs)};
    }

    refresh (patches: Patch[]) {
        const vm = this.vm;
        if (vm.editingTarget && !vm.runtime.getTargetById(vm.editingTarget.id)) {
            vm.editingTarget = vm.runtime.targets.find(target => target.isOriginal && !target.isStage) ||
                vm.runtime.getTargetForStage();
            vm.runtime.setEditingTarget(vm.editingTarget);
        }
        vm.emitTargetsUpdate(false);
        if (vm.editingTarget && patches.some(patch =>
            (patch.id === vm.editingTarget?.id && (patch.blocks || patch.comments || patch.frames || patch.state)) ||
            patch.variables)) {
            if (this.deferRefresh) this.refreshPending = true;
            else vm.emitWorkspaceUpdate();
        }
        vm.runtime.emitProjectChanged();
    }

    async apply (result: Commit, getAsset: GetAsset, active = () => true) {
        const vm = this.vm;
        for (const patch of result.patches) {
            if (!active()) throw new Error('Editing session ended');
            let target = vm.runtime.getTargetById(patch.id);
            if (patch.deleted) {
                if (target) required(this.originals.deleteSprite).call(this.context(target), patch.id);
                continue;
            }
            if (patch.create && !target) {
                // A zip supplies bytes directly to the VM importer, without relying on a storage web fetch.
                const zip = new vm.exports.JSZip();
                zip.file('sprite.json', JSON.stringify(patch.create));
                for (const item of [...required(patch.state).costumes, ...required(patch.state).sounds]) {
                    const asset = getAsset(required(item.md5));
                    if (!asset) throw new Error(`Missing asset ${item.md5}`);
                    zip.file(required(item.md5), asset.data);
                }
                const buffer = await zip.generateAsync({type: 'arraybuffer'});
                if (!active()) throw new Error('Editing session ended');
                const context = this.context(vm.editingTarget);
                context._editCommandActive = active;
                await required(this.originals.addSprite).call(context, buffer);
                target = required(context.editingTarget);
                target.id = patch.id;
                vm.runtime.invalidateTargetCaches();
            }
            if (!target) throw new Error(`Missing target ${patch.id}`);
            await this.applyState(target, patch.state || patch, getAsset, active);
        }
        if (result.extension && await this.allowExtension(result.extension.method, result.extension.args)) {
            if (!active()) throw new Error('Editing session ended');
            await required(this.extensions[result.extension.method])(...result.extension.args);
        }
        if (!active()) throw new Error('Editing session ended');
        this.reorder(result.order);
        this.refresh(result.patches);
    }

    reorder (ids: string[]) {
        const vm = this.vm;
        const order = new Map(ids.map((id, index) => [id, index]));
        const rank = (target: Target) => order.get(target.id) ?? order.size;
        const targets = vm.runtime.targets;
        const originals = targets.filter(target => target.isOriginal).sort((a, b) => rank(a) - rank(b));
        const clones = new Map<Sprite, Target[]>();
        for (const target of targets) {
            if (target.isOriginal) continue;
            if (!clones.has(target.sprite)) clones.set(target.sprite, []);
            required(clones.get(target.sprite)).push(target);
        }
        const next: Target[] = [];
        for (const original of originals) {
            next.push(original, ...(clones.get(original.sprite) || []));
            clones.delete(original.sprite);
        }
        for (const rest of clones.values()) next.push(...rest);
        next.forEach((target, index) => {
            targets[index] = target;
        });
        vm.runtime.invalidateTargetCaches();
    }

    // Session commands own the mutation queue for the duration of asset decoding.
    /* eslint-disable require-atomic-updates */
    async applyState (target: Target, state: Patch, getAsset: GetAsset, active = () => true) {
        for (const list of ['costumes', 'sounds'] as const) {
            if (!state[list]) continue;
            const loaded: Sprite.Media[] = [];
            for (const descriptor of state[list]) {
                let item = target.sprite[list].find(old =>
                    (!old.mwEditId || old.mwEditId === descriptor.mwEditId) && old.md5 === descriptor.md5);
                if (item) {
                    Object.assign(item, descriptor);
                } else {
                    const md5 = required(descriptor.md5);
                    const restored = Object.assign({}, descriptor, {md5, asset: getAsset(md5)});
                    item = restored;
                    if (!item.asset) throw new Error(`Missing asset ${item.md5}`);
                    if (list === 'costumes') await costumes.loadCostume(restored.md5, restored, this.vm.runtime);
                    else await sounds.loadSound(restored, this.vm.runtime, target.sprite.soundBank);
                    if (item.md5 !== descriptor.md5) throw new Error(`Could not decode asset ${descriptor.md5}`);
                    Object.assign(item, descriptor);
                }
                if (!active()) throw new Error('Editing session ended');
                loaded.push(item);
            }
            Reflect.set(target.sprite, list, loaded);
        }
        if (!active()) throw new Error('Editing session ended');
        const oldCloudVariables = target.isStage && state.variables ?
            new Map(Object.entries(target.variables).filter(([, variable]) => variable.isCloud)
                .map(([id, variable]) => [id, {name: variable.name}])) : null;
        for (const key of ['variables', 'comments', 'frames'] as const) {
            if (!state[key]) continue;
            const previous = target.variables;
            if (!target[key] || typeof state.isStage !== 'undefined') Reflect.set(target, key, dictionary());
            for (const [id, value] of Object.entries<Entries[keyof Entries] | null>(state[key])) {
                if (value === null) {
                    delete target[key][id]; continue;
                }
                const prototype = key === 'variables' ? Variable.prototype :
                    key === 'comments' ? Comment.prototype : Frame.prototype;
                const existing = key === 'variables' && previous[id];
                const restored = existing && 'type' in value && existing.type === value.type ? existing : inherit(prototype);
                Reflect.set(target[key], id, Object.assign(restored, value));
            }
            if (key !== 'frames') target.bumpDeclRevision();
        }
        if (oldCloudVariables) {
            const runtime = this.vm.runtime;
            const cloud = runtime.ioDevices.cloud;
            for (const [id, old] of oldCloudVariables) {
                const current = target.variables[id];
                if (!current || !current.isCloud) {
                    cloud.requestDeleteVariable(old.name);
                    runtime.removeCloudVariable();
                } else if (current.name !== old.name) {
                    cloud.requestRenameVariable(old.name, current.name);
                }
            }
            for (const [id, variable] of Object.entries(target.variables)) {
                if (variable.isCloud && !oldCloudVariables.has(id)) {
                    runtime.addCloudVariable();
                    cloud.requestCreateVariable(variable);
                }
            }
        }
        if (state.blocks) {
            if (typeof state.isStage !== 'undefined') target.blocks._blocks = dictionary();
            for (const [id, block] of Object.entries(state.blocks)) {
                if (block === null) delete target.blocks._blocks[id];
                else target.blocks._blocks[id] = clone(block);
            }
            target.blocks._scripts = Object.keys(target.blocks._blocks)
                .filter(id => target.blocks._blocks[id].topLevel);
            target.blocks.revision++;
            target.blocks.resetCache();
        }
        if (typeof state.name === 'string') {
            target.sprite.name = state.name;
            this.vm.runtime.invalidateTargetCaches();
        }
        const props: Props = state.props || {};
        if ('x' in props || 'y' in props) {
            required(methodOf(target, 'setXY')).call(target,
                typeof props.x === 'undefined' ? target.x : props.x,
                typeof props.y === 'undefined' ? target.y : props.y);
        }
        const setters = {
            direction: 'setDirection',
            size: 'setSize',
            visible: 'setVisible',
            rotationStyle: 'setRotationStyle',
            draggable: 'setDraggable',
            currentCostume: 'setCostume'
        } satisfies Record<Exclude<keyof Props, 'x' | 'y'>, keyof Target>;
        for (const [key, method] of Object.entries(setters)) {
            if (hasKey(props, key)) required(methodOf(target, method)).call(target, props[key]);
        }
        if (state.costumes) target.setCostume(target.currentCostume);
    }
}

EditingCommands.METHODS = METHODS;
EditingCommands.EXTENSIONS = EXTENSIONS;
export = EditingCommands;
