/**
 * @fileoverview
 * An SB3 serializer and deserializer. Parses provided
 * JSON and then generates all needed scratch-vm runtime structures.
 */

import RuntimeEvents = require('../engine/runtime-events');
import Blocks = require('../engine/blocks');
import Sprite = require('../sprites/sprite');
import Variable = require('../engine/variable');
import Comment = require('../engine/comment');
import Frame = require('../engine/frame');
import MonitorRecord = require('../engine/monitor-record');
import StageLayering = require('../engine/stage-layering');
import log = require('../util/log');
import uid = require('../util/uid');
import MathUtil = require('../util/math-util');
import StringUtil = require('../util/string-util');
import VariableUtil = require('../util/variable-util');
import compress = require('./tw-compress-sb3');

import costumeLoader = require('../import/load-costume.js');
const {loadCostume} = costumeLoader;
import soundLoader = require('../import/load-sound.js');
const {loadSound} = soundLoader;
import assetsLoader = require('./deserialize-assets.js');
const {deserializeCostume, deserializeSound} = assetsLoader;
import ProjectAssetLoad = require('./project-asset-load');
import coreExtensions = require('../extension-support/core-extensions');
const {CORE_OPCODE_PREFIXES} = coreExtensions;
import penguin = require('../extension-support/mw-penguinmod-extensions');
const {getExtensionStorage} = penguin;

import type RenderedTarget = require('../sprites/rendered-target');
import type ExtensionManager = require('../extension-support/extension-manager');
import type FontManager = require('../engine/tw-font-manager');
import type AssetManager = require('../engine/mw-asset-manager');
import type MonitorState = require('../engine/tw-monitor-state');

type Dict<T> = Record<string, T>;
type Live = Dict<Blocks.Data>;
type Input = Blocks.Data['inputs'][string];
type Operand = Pick<Input, 'block' | 'shadow'>;
type Primitive = [number, unknown, (string | null)?, number?, number?];
type Reference = string | Primitive | null;
type PackedInput = [1 | 2, Reference] | [3, Reference, Reference];
type PackedField = [unknown, (string | null)?];
type PackedBlock = Omit<Blocks.Data, 'id' | 'fields' | 'inputs'> & {
    inputs: Dict<PackedInput>;
    fields: Dict<PackedField>;
};
type Packed = Dict<PackedBlock | Primitive>;
type Ids = Dict<Dict<Partial<Operand>>>;
type Payload = {blocks: Blocks.Data[]; frames?: Frame[]; extensionURLs?: Dict<string>};
type Constant = {name: string; value: number | string};
type Flat = ReturnType<RenderedTarget['toJSON']> & {layerOrder?: number};
type Extensions = {extensionIDs: Set<string>; extensionURLs: Map<string, string>};
type Monitor = {
    id: string; opcode: string; mode: string; params: Dict<unknown> | null; spriteName: string | null;
    targetId?: string | null; visible: boolean; width: number; height: number; x: number; y: number;
    value: unknown; sliderMin?: number; sliderMax?: number; isDiscrete?: boolean;
};
type SavedComment = Pick<Comment, 'blockId' | 'x' | 'y' | 'width' | 'height' | 'text' | 'minimized'> & {extraText?: string};
type SavedFrame = Pick<Frame, 'title' | 'x' | 'y' | 'width' | 'height' | 'collapsed'> & {blocks?: string[]};
type SavedMedia = {name: string; assetId?: string; md5ext?: string; dataFormat: string};
type SavedCostume = SavedMedia & Pick<Sprite.Costume, 'bitmapResolution' | 'rotationCenterX' | 'rotationCenterY' |
    'asset'> & {assetType?: {runtimeFormat: string}};
type SavedSound = SavedMedia & Pick<Sprite.Sound, 'format' | 'rate' | 'sampleCount'>;
type Platform = {name: string; url?: string};
type Shared = {
    extensions?: string[]; extensionURLs?: Dict<string>; extensionStorage?: Dict<unknown>;
    customFonts?: ReturnType<FontManager['serializeJSON']>; customAssets?: ReturnType<AssetManager['serializeJSON']>;
    meta?: {semver: string; vm: string; agent: string; platform: Platform; origin?: string};
};
type SavedTarget = Shared & ReturnType<typeof serializeVariables> & Pick<Flat, 'isStage' | 'name' | 'currentCostume'> &
    Partial<Pick<Flat, 'tempo' | 'volume' | 'videoState' | 'videoTransparency' | 'textToSpeechLanguage' |
        'visible' | 'x' | 'y' | 'direction' | 'size' | 'rotationStyle' | 'draggable' | 'layerOrder'>> & {
        blocks: Packed; frames?: Dict<SavedFrame>; comments: Dict<SavedComment>;
        costumes: SavedCostume[]; sounds: SavedSound[]; customVars?: unknown;
    };
type Project = Shared & {targets: SavedTarget[]; monitors?: Monitor[]};
type Zip = Parameters<typeof assetsLoader.deserializeCostume>[2];
type Asset = NonNullable<Sprite.Costume['asset']>;
type Load = ProjectAssetLoad<Asset | null, AudioBuffer, ImageBitmap | HTMLImageElement>;
type Runtime = {
    targets: RenderedTarget[]; getTargetById (id: string): RenderedTarget | undefined;
    storage?: {load (kind: {name: string}, id: string, format: string): Promise<Asset | null>} | null;
} & ConstructorParameters<typeof Blocks>[0] & ConstructorParameters<typeof Sprite>[1] &
    ConstructorParameters<typeof ProjectAssetLoad>[0] & Parameters<typeof assetsLoader.deserializeCostume>[1] &
    Parameters<typeof costumeLoader.loadCostume>[2] & Parameters<typeof soundLoader.loadSound>[1] & {
        monitorBlockInfo: Dict<{getId (id: string | null | undefined, fields: Blocks.Data['fields']): string}>;
        monitorBlocks: Blocks; requestAddMonitor (record: MonitorRecord): void;
        requestTargetsUpdate (target: RenderedTarget): void;
        canAddCloudVariable (): boolean; addCloudVariable (): void;
        fontManager: FontManager; assetManager: AssetManager; extensionManager?: ExtensionManager;
        getMonitorState (): MonitorState; stageWidth: number; stageHeight: number;
        extensionStorage: Dict<unknown>; extendableOperators: boolean; loadsOtherCostumesLater: boolean;
        platform: Platform; origin: string | null; listenerCount (name: string): number;
        emit (name: string, platform: Platform, done: () => void): void;
    };
const dictionary = <T extends object>(value: T): T => {
    Reflect.setPrototypeOf(value, null);
    return value;
};
const owns = <T, K extends keyof T>(object: T, key: K): object is T & Required<Pick<T, K>> =>
    Object.prototype.hasOwnProperty.call(object, key);
const required = <T>(value: T | null | undefined): T => {
    if (value == null) throw new TypeError('Missing project data');
    return value;
};

const hasOwnProperty = Object.prototype.hasOwnProperty;

const getOrderedExtensionIDs = (extensions: Set<string>, runtime: Runtime) => {
    const loadedExtensions = runtime.extensionManager && runtime.extensionManager._loadedExtensions;
    if (!loadedExtensions) return Array.from(extensions);

    const ordered: string[] = [];
    for (const extensionId of loadedExtensions.keys()) {
        if (extensions.has(extensionId)) ordered.push(extensionId);
    }
    for (const extensionId of extensions) {
        if (!loadedExtensions.has(extensionId)) ordered.push(extensionId);
    }
    return ordered;
};

/**
 * @typedef {object} ImportedProject
 * @property {Array.<Target>} targets - the imported Scratch 3.0 target objects.
 * @property {ImportedExtensionsInfo} extensions - the ID of each extension actually used by this project.
 * @property {number[]} layerOrder the layer order of each target, in the same order as targets.
 */

/**
 * @typedef {object} ImportedExtensionsInfo
 * @property {Set.<string>} extensionIDs - the ID of each extension actually in use by blocks in this project.
 * @property {Map.<string, string>} extensionURLs - map of ID => URL from project metadata. May not match extensionIDs.
 */

// Constants used during serialization and deserialization
const INPUT_SAME_BLOCK_SHADOW = 1; // unobscured shadow
const INPUT_BLOCK_NO_SHADOW = 2; // no shadow
const INPUT_DIFF_BLOCK_SHADOW = 3; // obscured shadow
// There shouldn't be a case where block is null, but shadow is present...

// Constants referring to 'primitive' blocks that are usually shadows,
// or in the case of variables and lists, appear quite often in projects
// math_number
const MATH_NUM_PRIMITIVE = 4; // there's no reason these constants can't collide
// math_positive_number
const POSITIVE_NUM_PRIMITIVE = 5; // with the above, but removing duplication for clarity
// math_whole_number
const WHOLE_NUM_PRIMITIVE = 6;
// math_integer
const INTEGER_NUM_PRIMITIVE = 7;
// math_angle
const ANGLE_NUM_PRIMITIVE = 8;
// colour_picker
const COLOR_PICKER_PRIMITIVE = 9;
// text
const TEXT_PRIMITIVE = 10;
// event_broadcast_menu
const BROADCAST_PRIMITIVE = 11;
// data_variable
const VAR_PRIMITIVE = 12;
// data_listcontents
const LIST_PRIMITIVE = 13;

// Map block opcodes to the above primitives and the name of the field we can use
// to find the value of the field
const primitiveOpcodeInfoMap: Dict<[number, string]> = dictionary({
    math_number: [MATH_NUM_PRIMITIVE, 'NUM'],
    math_positive_number: [POSITIVE_NUM_PRIMITIVE, 'NUM'],
    math_whole_number: [WHOLE_NUM_PRIMITIVE, 'NUM'],
    math_integer: [INTEGER_NUM_PRIMITIVE, 'NUM'],
    math_angle: [ANGLE_NUM_PRIMITIVE, 'NUM'],
    colour_picker: [COLOR_PICKER_PRIMITIVE, 'COLOUR'],
    text: [TEXT_PRIMITIVE, 'TEXT'],
    event_broadcast_menu: [BROADCAST_PRIMITIVE, 'BROADCAST_OPTION'],
    data_variable: [VAR_PRIMITIVE, 'VARIABLE'],
    data_listcontents: [LIST_PRIMITIVE, 'LIST']
});

// We don't enforce this limit, but Scratch does, so we need to handle it for compatibility.
const UPSTREAM_MAX_COMMENT_LENGTH = 8000;

const EXTENDABLE_OPERATORS: Dict<string> = dictionary({
    operator_add: 'NUM',
    operator_subtract: 'NUM',
    operator_multiply: 'NUM',
    operator_divide: 'NUM',
    operator_mod: 'NUM',
    operator_and: 'OPERAND',
    operator_or: 'OPERAND',
    operator_join: 'STRING'
});

// Blocks that vanilla Scratch has no opcode for, but which are constant enough to be saved as a
// stage variable holding the value. Vanilla runs them as an ordinary variable reporter; MistWarp
// turns them back into blocks on load. The id is the name so the same variable is reused forever.
const VANILLA_CONSTANTS: Dict<Constant> = dictionary({
    operator_pi: {name: 'mistwarp.pi', value: Math.PI},
    operator_newline: {name: 'mistwarp.newline', value: '\n'}
});

const CONSTANT_OPCODE_BY_NAME: Dict<string> = dictionary({});
for (const opcode in VANILLA_CONSTANTS) {
    CONSTANT_OPCODE_BY_NAME[VANILLA_CONSTANTS[opcode].name] = opcode;
}

const MIST_PATCHING_OPCODES: Dict<[string, number]> = dictionary({
    mistsutils_patchreporter: ['patching_jsreporter', 1],
    mistsutils_patchreporter2: ['patching_jsreporter', 2],
    mistsutils_patchreporter3: ['patching_jsreporter', 3],
    mistsutils_patchboolean: ['patching_jsboolean', 1],
    mistsutils_patchcommand: ['patching_jscommand', 1],
    mistsutils_patchcommand2: ['patching_jscommand', 2],
    mistsutils_patchcommand3: ['patching_jscommand', 3]
});

const collapseConstants = function (blocks: Live) {
    for (const id in blocks) {
        if (!hasOwnProperty.call(blocks, id)) continue;
        const block = blocks[id];
        if (!block || Array.isArray(block) || block.opcode !== 'data_variable') continue;
        const variable = block.fields && block.fields.VARIABLE;
        const opcode = variable && CONSTANT_OPCODE_BY_NAME[String(variable.value)];
        if (!opcode) continue;
        block.opcode = opcode;
        block.fields = {};
    }
    return blocks;
};

const getOperatorItemCount = (block: Blocks.Data) => {
    const mutation = block.mutation;
    if (mutation && mutation.itemcount) {
        const count = parseInt(String(mutation.itemcount), 10);
        if (count >= 2) return count;
    }
    return 2;
};

const OPERATOR_SHADOWS: Dict<[string, string]> = dictionary({
    NUM: ['math_number', 'NUM'],
    STRING: ['text', 'TEXT']
});

const repairOperatorInputs = function (blocks: Live, id: string, block: Blocks.Data) {
    const prefix = EXTENDABLE_OPERATORS[block.opcode];
    const count = getOperatorItemCount(block);
    const exists = (blockId: string | null): blockId is string => !!blockId && !!blocks[blockId] && !Array.isArray(blocks[blockId]);
    const inputs = Object.assign({}, block.inputs);
    let changed = false;
    for (const name of Object.keys(inputs)) {
        if (!name.startsWith(prefix) || !(Number(name.slice(prefix.length)) > count)) continue;
        const input = inputs[name];
        if (exists(input.block) && input.block !== input.shadow) continue;
        if (exists(input.shadow) && blocks[input.shadow].shadow) delete blocks[input.shadow];
        delete inputs[name];
        changed = true;
    }
    const shadowType = OPERATOR_SHADOWS[prefix];
    for (let i = 1; i <= count; i++) {
        const name = `${prefix}${i}`;
        const input = inputs[name];
        let shadow = input && exists(input.shadow) ? input.shadow : null;
        let target = input && exists(input.block) ? input.block : shadow;
        if (!target && shadowType) {
            shadow = uid();
            blocks[shadow] = {
                id: shadow,
                opcode: shadowType[0],
                inputs: {},
                fields: {[shadowType[1]]: {name: shadowType[1], value: ''}},
                next: null,
                topLevel: false,
                parent: id,
                shadow: true
            };
            target = shadow;
        }
        if (input && input.block === target && input.shadow === shadow) continue;
        if (target) {
            inputs[name] = {name, block: target, shadow};
            changed = true;
        } else if (input) {
            delete inputs[name];
            changed = true;
        }
    }
    return changed ? inputs : null;
};

const makeItemCountMutation = (count: number) => ({
    tagName: 'mutation',
    children: [],
    itemcount: String(count)
});

const collapseOperators = function (blocks: Live) {
    const renameInput = (input: Input, name: string) => (
        input ? {name, block: input.block, shadow: input.shadow} : {name, block: null, shadow: null}
    );
    const reparentInput = (input: Input, parentId: string) => {
        if (input.block && blocks[input.block]) blocks[input.block].parent = parentId;
        if (input.shadow && input.shadow !== input.block && blocks[input.shadow]) {
            blocks[input.shadow].parent = parentId;
        }
    };
    // A block that is the head input of a same-opcode extendable parent must not be collapsed on
    // its own: its parent absorbs the whole chain top-down. Collapsing an inner block first would
    // delete it (and its obscuredHeadShadows annotation) when the parent later merges it, losing
    // the shadows of every level below the outermost. Only start from chain tops.
    const isHeadChildOfSameOp = new Set<string>();
    for (const id in blocks) {
        if (!hasOwnProperty.call(blocks, id)) continue;
        const block = blocks[id];
        if (!block || Array.isArray(block) || !block.inputs) continue;
        const prefix = EXTENDABLE_OPERATORS[block.opcode];
        if (!prefix) continue;
        const headInput = block.inputs[`${prefix}1`];
        if (!headInput || !headInput.block) continue;
        const child = blocks[headInput.block];
        if (child && !Array.isArray(child) && child.opcode === block.opcode &&
            !child.shadow && !child.comment) {
            isHeadChildOfSameOp.add(headInput.block);
        }
    }
    for (const id in blocks) {
        if (!hasOwnProperty.call(blocks, id)) continue;
        if (isHeadChildOfSameOp.has(id)) continue;
        const block = blocks[id];
        if (!block || Array.isArray(block) || !block.inputs) continue;
        const prefix = EXTENDABLE_OPERATORS[block.opcode];
        if (!prefix) continue;
        const obscured: (string | null)[] = [];
        for (;;) {
            const count = getOperatorItemCount(block);
            const headInput = block.inputs[`${prefix}1`];
            if (!headInput || !headInput.block) break;
            const child = blocks[headInput.block];
            if (!child || Array.isArray(child) || child.opcode !== block.opcode) break;
            if (child.shadow || child.comment) break;
            const childCount = getOperatorItemCount(child);
            const tail: Input[] = [];
            for (let i = 2; i <= count; i++) tail.push(block.inputs[`${prefix}${i}`]);
            const newInputs: Blocks.Data['inputs'] = {};
            for (let i = 1; i <= childCount; i++) {
                const name = `${prefix}${i}`;
                newInputs[name] = renameInput(child.inputs[`${prefix}${i}`], name);
                reparentInput(newInputs[name], id);
            }
            for (let j = 0; j < tail.length; j++) {
                const name = `${prefix}${childCount + 1 + j}`;
                newInputs[name] = renameInput(tail[j], name);
            }
            // The shadow the child obscured in the head input has no slot in the merged block.
            // Remember it, outermost first, so expandOperators can put it back -- otherwise the
            // value the user typed before dropping a reporter on top is lost on the next save,
            // and the input is left with no shadow to fall back to.
            obscured.push(headInput.shadow && headInput.shadow !== headInput.block ?
                headInput.shadow : null);
            block.inputs = newInputs;
            block.mutation = makeItemCountMutation(childCount + count - 1);
            delete blocks[headInput.block];
        }
        if (obscured.length) block.obscuredHeadShadows = obscured;
    }
    return blocks;
};

const expandOperators = function (blocks: Live, usedConstants: Set<Constant>) {
    const result: Live = {};
    for (const id in blocks) {
        if (hasOwnProperty.call(blocks, id)) result[id] = blocks[id];
    }
    const cloneBlock = (id: string) => {
        const original = result[id];
        if (!original) return original;
        const copy = Object.assign({}, original);
        if (original.inputs) {
            copy.inputs = {};
            for (const name in original.inputs) {
                copy.inputs[name] = Object.assign({}, original.inputs[name]);
            }
        }
        result[id] = copy;
        return copy;
    };
    const reparent = (childId: string | null, parentId: string) => {
        if (childId && result[childId] && !Array.isArray(result[childId])) {
            cloneBlock(childId).parent = parentId;
        }
    };
    const originalIds = Object.keys(result);
    for (const id of originalIds) {
        const orig = result[id];
        if (!orig || Array.isArray(orig)) continue;
        const constant = VANILLA_CONSTANTS[orig.opcode];
        if (constant) {
            const block = cloneBlock(id);
            block.opcode = 'data_variable';
            block.fields = {
                VARIABLE: {
                    name: 'VARIABLE',
                    value: constant.name,
                    id: constant.name,
                    variableType: Variable.SCALAR_TYPE
                }
            };
            if (usedConstants) usedConstants.add(constant);
            continue;
        }
        if (!orig.inputs) continue;
        const prefix = EXTENDABLE_OPERATORS[orig.opcode];
        if (!prefix) continue;
        const repaired = repairOperatorInputs(result, id, orig);
        if (repaired) cloneBlock(id).inputs = repaired;
        const count = getOperatorItemCount(orig);
        if (count <= 2) {
            if (orig.mutation && orig.mutation.itemcount) {
                delete cloneBlock(id).mutation;
            }
            continue;
        }
        const opcode = orig.opcode;
        const P = cloneBlock(id);
        const operands: Operand[] = [];
        for (let i = 1; i <= count; i++) {
            operands.push(P.inputs[`${prefix}${i}`] || {block: null, shadow: null});
        }
        const makeOp = (in1: Operand, in2: Operand) => {
            const newId = uid();
            result[newId] = {
                id: newId,
                opcode,
                next: null,
                parent: null,
                inputs: {
                    [`${prefix}1`]: {name: `${prefix}1`, block: in1.block, shadow: in1.shadow},
                    [`${prefix}2`]: {name: `${prefix}2`, block: in2.block, shadow: in2.shadow}
                },
                fields: {},
                shadow: false,
                topLevel: false
            };
            reparent(in1.block, newId);
            if (in1.shadow && in1.shadow !== in1.block) reparent(in1.shadow, newId);
            reparent(in2.block, newId);
            if (in2.shadow && in2.shadow !== in2.block) reparent(in2.shadow, newId);
            return newId;
        };
        // Shadows collapseOperators had to set aside, outermost first. Each nested head input it
        // rebuilds gets its own back; the innermost merge is the last one recorded.
        const obscured = orig.obscuredHeadShadows || [];
        const obscuredAt = (index: number) => {
            const shadowId = obscured[index];
            return shadowId && result[shadowId] ? shadowId : null;
        };
        let prevId = makeOp(operands[0], operands[1]);
        for (let i = 2; i <= count - 2; i++) {
            prevId = makeOp({block: prevId, shadow: obscuredAt(count - 1 - i)}, operands[i]);
        }
        const last = operands[count - 1];
        const headShadow = obscuredAt(0);
        P.inputs = {
            [`${prefix}1`]: {name: `${prefix}1`, block: prevId, shadow: headShadow},
            [`${prefix}2`]: {name: `${prefix}2`, block: last.block, shadow: last.shadow}
        };
        reparent(prevId, id);
        if (headShadow) reparent(headShadow, id);
        reparent(last.block, id);
        if (last.shadow && last.shadow !== last.block) reparent(last.shadow, id);
        delete P.mutation;
        delete P.obscuredHeadShadows;
    }
    return result;
};

/**
 * Serializes primitives described above into a more compact format
 * @param {object} block the block to serialize
 * @return {array} An array representing the information in the block,
 * or null if the given block is not one of the primitives described above.
 */
const serializePrimitiveBlock = function (block: Blocks.Data) {
    // Returns an array represeting a primitive block or null if not one of
    // the primitive types above
    if (hasOwnProperty.call(primitiveOpcodeInfoMap, block.opcode)) {
        const primitiveInfo = primitiveOpcodeInfoMap[block.opcode];
        const primitiveConstant = primitiveInfo[0];
        const fieldName = primitiveInfo[1];
        const field = block.fields && block.fields[fieldName];
        if (!field) return null;
        const primitiveDesc: Primitive = [primitiveConstant, field.value];
        if (block.opcode === 'event_broadcast_menu') {
            primitiveDesc.push(field.id);
        } else if (block.opcode === 'data_variable' || block.opcode === 'data_listcontents') {
            primitiveDesc.push(field.id);
            if (block.topLevel) {
                primitiveDesc.push(block.x ? Math.round(Number(block.x)) : 0);
                primitiveDesc.push(block.y ? Math.round(Number(block.y)) : 0);
            }
        }
        return primitiveDesc;
    }
    return null;
};

/**
 * Serializes the inputs field of a block in a compact form using
 * constants described above to represent the relationship between the
 * inputs of this block (e.g. if there is an unobscured shadow, an obscured shadow
 * -- a block plugged into a droppable input -- or, if there is just a block).
 * Based on this relationship, serializes the ids of the block and shadow (if present)
 *
 * @param {object} inputs The inputs to serialize
 * @return {object} An object representing the serialized inputs
 */
const serializeInputs = function (inputs: Blocks.Data['inputs']) {
    const obj: Dict<PackedInput> = {};
    for (const inputName in inputs) {
        if (!hasOwnProperty.call(inputs, inputName)) continue;
        // if block and shadow refer to the same block, only serialize one
        if (inputs[inputName].block === inputs[inputName].shadow) {
            // has block and shadow, and they are the same
            obj[inputName] = [
                INPUT_SAME_BLOCK_SHADOW,
                inputs[inputName].block
            ];
        } else if (inputs[inputName].shadow === null) {
            // does not have shadow
            obj[inputName] = [
                INPUT_BLOCK_NO_SHADOW,
                inputs[inputName].block
            ];
        } else {
            // block and shadow are both present and are different
            obj[inputName] = [
                INPUT_DIFF_BLOCK_SHADOW,
                inputs[inputName].block,
                inputs[inputName].shadow
            ];
        }
    }
    return obj;
};

/**
 * Serialize the fields of a block in a more compact form.
 * @param {object} fields The fields object to serialize
 * @return {object} An object representing the serialized fields
 */
const serializeFields = function (fields: Blocks.Data['fields']) {
    const obj: Dict<PackedField> = {};
    for (const fieldName in fields) {
        if (!hasOwnProperty.call(fields, fieldName)) continue;
        obj[fieldName] = [fields[fieldName].value];
        if (Object.prototype.hasOwnProperty.call(fields[fieldName], 'id')) {
            obj[fieldName].push(fields[fieldName].id);
        }
    }
    return obj;
};

/**
 * Serialize the given block in the SB3 format with some compression of inputs,
 * fields, and primitives.
 * @param {object} block The block to serialize
 * @return {object | array} A serialized representation of the block. This is an
 * array if the block is one of the primitive types described above or an object,
 * if not.
 */
const serializeBlock = function (block: Blocks.Data) {
    const serializedPrimitive = serializePrimitiveBlock(block);
    if (serializedPrimitive) return serializedPrimitive;
    // If serializedPrimitive is null, proceed with serializing a non-primitive block
    const obj: PackedBlock = {
        opcode: block.opcode,
        next: block.next,
        parent: block.parent,
        inputs: serializeInputs(block.inputs),
        fields: serializeFields(block.fields),
        shadow: block.shadow
    };
    if (block.topLevel) {
        obj.topLevel = true;
        obj.x = block.x ? Math.round(Number(block.x)) : 0;
        obj.y = block.y ? Math.round(Number(block.y)) : 0;
    } else {
        obj.topLevel = false;
    }
    if (block.mutation) {
        obj.mutation = block.mutation;
    }
    if (block.comment) {
        obj.comment = block.comment;
    }
    return obj;
};

/**
 * Compresses the serialized inputs replacing block/shadow ids that refer to
 * one of the primitives with the primitive itself. E.g.
 *
 * blocks: {
 *      aUidForMyBlock: {
 *          inputs: {
 *               MYINPUT: [1, 'aUidForAnUnobscuredShadowPrimitive']
 *          }
 *      },
 *      aUidForAnUnobscuredShadowPrimitive: [4, 10]
 *      // the above is a primitive representing a 'math_number' with value 10
 * }
 *
 * becomes:
 *
 * blocks: {
 *      aUidForMyBlock: {
 *          inputs: {
 *               MYINPUT: [1, [4, 10]]
 *          }
 *      }
 * }
 * Note: this function modifies the given blocks object in place
 * @param {object} block The block with inputs to compress
 * @param {objec} blocks The object containing all the blocks currently getting serialized
 * @return {object} The serialized block with compressed inputs
 */
const compressInputTree = function (block: PackedBlock | Primitive, blocks: Packed) {
    // This is the second pass on the block
    // so the inputs field should be an object of key - array pairs
    if (Array.isArray(block)) return block;
    const serializedInputs = block.inputs;
    for (const inputName in serializedInputs) {
        // don't need to check for hasOwnProperty because of how we constructed
        // inputs
        const currInput = serializedInputs[inputName];
        // traverse currInput skipping the first element, which describes whether the block
        // and shadow are the same
        for (let i = 1; i < currInput.length; i++) {
            if (!currInput[i]) continue; // need this check b/c block/shadow can be null
            const blockOrShadowID = currInput[i];
            // replace element of currInput directly
            // (modifying input block directly)
            if (typeof blockOrShadowID !== 'string' && typeof blockOrShadowID !== 'number') continue;
            const blockOrShadow = blocks[blockOrShadowID];
            if (Array.isArray(blockOrShadow)) {
                currInput[i] = blockOrShadow;
                // Modifying blocks in place!
                delete blocks[blockOrShadowID];
            }
        }
    }
    return block;
};

/**
 * Get sanitized non-core extension ID for a given sb3 opcode.
 * Note that this should never return a URL. If in the future the SB3 loader supports loading extensions by URL, this
 * ID should be used to (for example) look up the extension's full URL from a table in the SB3's JSON.
 * @param {!string} opcode The opcode to examine for extension.
 * @return {?string} The extension ID, if it exists and is not a core extension.
 */
const getExtensionIdForOpcode = function (opcode: string) {
    // Allowed ID characters are those matching the regular expression [\w-]: A-Z, a-z, 0-9, and hyphen ("-").
    const index = opcode.indexOf('_');
    const forbiddenSymbols = /[^\w-]/g;
    const prefix = opcode.substring(0, index).replace(forbiddenSymbols, '-');
    if (CORE_OPCODE_PREFIXES.indexOf(prefix) === -1) {
        if (prefix !== '') return prefix;
    }
};

/**
 * @param {Set<string>|string[]} extensionIDs Project extension IDs
 * @param {Runtime} runtime
 * @returns {Record<string, string>|null} extension ID -> URL map, or null if no custom extensions.
 */
const getExtensionURLsToSave = (extensionIDs: Set<string>, runtime: Runtime) => {
    // Extension manager only exists when runtime is wrapped by VirtualMachine
    if (!runtime.extensionManager) {
        return null;
    }

    // We'll save the extensions in the format:
    // {
    //   "extensionid": "https://...",
    //   "otherid": "https://..."
    // }
    // Which lets the VM know which URLs correspond to which IDs, which is useful when the project
    // is being loaded. For example, if the extension is eventually converted to a builtin extension
    // or if it is already loaded, then it doesn't need to fetch the script again.
    const extensionURLs = runtime.extensionManager.getExtensionURLs();
    const toSave: Dict<string> = {};
    for (const extension of extensionIDs) {
        const url = extensionURLs[extension];
        if (typeof url === 'string') {
            toSave[extension] = url;
        }
    }
    if (Object.keys(toSave).length === 0) {
        return null;
    }
    return toSave;
};

/**
 * Serialize the given blocks object (representing all the blocks for the target
 * currently being serialized.)
 * @param {object} blocks The blocks to be serialized
 * @return {Array} An array of the serialized blocks with compressed inputs and
 * compressed primitives and the list of all extension IDs present
 * in the serialized blocks.
 */
const serializeBlocks = function (blocks: Live): [Packed, string[]] {
    const obj: Packed = dictionary({});
    const extensionIDs = new Set<string>();
    for (const blockID in blocks) {
        if (!Object.prototype.hasOwnProperty.call(blocks, blockID)) continue;
        obj[blockID] = serializeBlock(blocks[blockID]);
        const extensionID = getExtensionIdForOpcode(blocks[blockID].opcode);
        if (extensionID) {
            extensionIDs.add(extensionID);
        }
    }
    // once we have completed a first pass, do a second pass on block inputs
    for (const blockID in obj) {
        // don't need to do the hasOwnProperty check here since we
        // created an object that doesn't get extra properties/functions
        const serializedBlock = obj[blockID];
        // caution, this function deletes parts of this object in place as
        // it's traversing it
        obj[blockID] = compressInputTree(serializedBlock, obj);
        // second pass on connecting primitives to serialized inputs directly
    }
    // Do one last pass and remove any top level shadows (these are caused by
    // a bug: LLK/scratch-vm#1011, and this pass should be removed once that is
    // completely fixed)
    for (const blockID in obj) {
        const serializedBlock = obj[blockID];
        // If the current block is serialized as a primitive (e.g. it's an array
        // instead of an object), AND it is not one of the top level primitives
        // e.g. variable getter or list getter, then it should be deleted as it's
        // a shadow block, and there are no blocks that reference it, otherwise
        // they would have been compressed in the last pass)
        if (Array.isArray(serializedBlock) &&
            [VAR_PRIMITIVE, LIST_PRIMITIVE].indexOf(serializedBlock[0]) < 0) {
            log.warn(`Found an unexpected top level primitive with block ID: ${
                blockID}; deleting it from serialized blocks.`);
            delete obj[blockID];
        }
    }
    return [obj, Array.from(extensionIDs)];
};

const convertMistPatchingBlock = (block: {opcode: string; inputs: Dict<Input | PackedInput>; mutation?: Blocks.Data['mutation']}) => {
    if (!Object.prototype.hasOwnProperty.call(MIST_PATCHING_OPCODES, block.opcode)) return;
    const [opcode, itemCount] = MIST_PATCHING_OPCODES[block.opcode];
    block.opcode = opcode;
    block.inputs = Object.fromEntries(Object.entries(block.inputs).map(([name, input]) => {
        const newName = /^[ABC]$/.test(name) ? `ARG${name.charCodeAt(0) - 64}` : name;
        if (input && !Array.isArray(input)) input.name = newName;
        return [newName, input];
    }));
    block.mutation = {tagName: 'mutation', children: [], itemcount: String(itemCount)};
};

/**
 * @param {unknown} payload Output of serializeStandaloneBlocks
 * @returns {{blocks: Block[], frames: object[], extensionURLs: Map<string, string>}}
 */
const deserializeStandaloneBlocks = (original: Payload | Blocks.Data[]) => {
    // deep clone to ensure it's safe to modify later
    const cloned: unknown = JSON.parse(JSON.stringify(original));
    const isPayload = (value: unknown): value is Payload | Blocks.Data[] =>
        Array.isArray(value) || (!!value && typeof value === 'object' && 'blocks' in value && Array.isArray(value.blocks));
    if (!isPayload(cloned)) throw new TypeError('Missing standalone blocks');
    const payload = cloned;
    for (const block of Array.isArray(payload) ? payload : payload.blocks) convertMistPatchingBlock(block);

    // Vanilla Scratch format is just a list of block objects
    if (Array.isArray(payload)) {
        return {
            blocks: payload,
            frames: [],
            extensionURLs: new Map<string, string>()
        };
    }

    const extensionURLs = new Map<string, string>();
    for (const [id, url] of Object.entries(payload.extensionURLs || {})) {
        extensionURLs.set(id, url);
    }
    return {
        blocks: payload.blocks,
        frames: payload.frames || [],
        extensionURLs
    };
};

/**
 * @param {Block[]|object} payload List of block objects, or an object with blocks and frames.
 * @param {Runtime} runtime Runtime
 * @returns {object} Something that can be understood by deserializeStandaloneBlocks
 */
const serializeStandaloneBlocks = (payload: Payload | Blocks.Data[], runtime: Runtime) => {
    const blocks = Array.isArray(payload) ? payload : payload.blocks;
    const frames = Array.isArray(payload) ? null : payload.frames;
    const extensionIDs = new Set<string>();
    for (const block of blocks) {
        const extensionID = getExtensionIdForOpcode(block.opcode);
        if (extensionID) {
            extensionIDs.add(extensionID);
        }
    }
    const extensionURLs = getExtensionURLsToSave(extensionIDs, runtime);
    if (extensionURLs || (frames && frames.length)) {
        const serialized: Payload = {blocks};
        if (extensionURLs) {
            // same format as project.json
            serialized.extensionURLs = extensionURLs;
        }
        if (frames && frames.length) {
            serialized.frames = frames;
        }
        return serialized;
    }
    // Vanilla Scratch always just uses the block array as-is. To reduce compatibility concerns
    // we too will use that when possible.
    return blocks;
};

/**
 * Serialize the given costume.
 * @param {object} costume The costume to be serialized.
 * @return {object} A serialized representation of the costume.
 */
const serializeCostume = function (costume: Sprite.Costume) {
    const costumeToSerialize = costume.broken || costume;
    const obj: SavedCostume = dictionary({
        name: costume.name,
        bitmapResolution: costumeToSerialize.bitmapResolution,
        dataFormat: required(costumeToSerialize.dataFormat).toLowerCase(),
        assetId: costumeToSerialize.assetId,
        md5ext: costumeToSerialize.md5,
        rotationCenterX: costumeToSerialize.rotationCenterX,
        rotationCenterY: costumeToSerialize.rotationCenterY
    });
    return obj;
};

/**
 * Serialize the given sound.
 * @param {object} sound The sound to be serialized.
 * @return {object} A serialized representation of the sound.
 */
const serializeSound = function (sound: Sprite.Sound) {
    const soundToSerialize = sound.broken || sound;
    const obj: SavedSound = dictionary({
        name: sound.name,
        assetId: soundToSerialize.assetId,
        dataFormat: required(soundToSerialize.dataFormat).toLowerCase(),
        format: soundToSerialize.format,
        rate: soundToSerialize.rate,
        sampleCount: soundToSerialize.sampleCount,
        md5ext: soundToSerialize.md5
    });
    return obj;
};

/**
 * Serialize the given variables object.
 * @param {object} variables The variables to be serialized.
 * @return {object} A serialized representation of the variables. They get
 * separated by type to compress the representation of each given variable and
 * reduce duplicate information.
 */
type Variables = {
    variables: Dict<[string, Variable['value'], boolean?]>;
    lists: Dict<[string, Variable['value']]>;
    broadcasts: Dict<Variable['value']>;
};
const serializeVariables = function (variables: Flat['variables']) {
    const obj: Variables = dictionary({variables: dictionary({}), lists: dictionary({}), broadcasts: dictionary({})});
    for (const varId in variables) {
        const v = variables[varId];
        if (v.type === Variable.BROADCAST_MESSAGE_TYPE) {
            obj.broadcasts[varId] = v.value; // name and value is the same for broadcast msgs
            continue;
        }
        if (v.type === Variable.LIST_TYPE) {
            obj.lists[varId] = [v.name, v.value];
            continue;
        }

        // otherwise should be a scalar type
        obj.variables[varId] = [v.name, v.value];
        // only scalar vars have the potential to be cloud vars
        if (v.isCloud) obj.variables[varId].push(true);
    }
    return obj;
};

const serializeComments = function (comments: Flat['comments']) {
    const obj: Dict<SavedComment> = dictionary({});
    for (const commentId in comments) {
        if (!Object.prototype.hasOwnProperty.call(comments, commentId)) continue;
        const comment = comments[commentId];

        const serializedComment: SavedComment = dictionary({
            blockId: comment.blockId,
            x: comment.x,
            y: comment.y,
            width: comment.width,
            height: comment.height,
            minimized: comment.minimized,
            text: comment.text
        });
        if (comment.text.length > UPSTREAM_MAX_COMMENT_LENGTH) {
            // Upstream's scratch-parser will refuse to load projects if the text is too long, so to maximize
            // compatibility and minimize redundancy we'll store a truncated version in .text and the rest in
            // another field
            serializedComment.text = comment.text.substring(0, UPSTREAM_MAX_COMMENT_LENGTH);
            serializedComment.extraText = comment.text.substring(UPSTREAM_MAX_COMMENT_LENGTH);
        } else {
            serializedComment.text = comment.text;
        }

        obj[commentId] = serializedComment;
    }
    return obj;
};

const serializeFrames = function (frames: Flat['frames']) {
    const obj: Dict<SavedFrame> = dictionary({});
    for (const frameId in frames) {
        if (!Object.prototype.hasOwnProperty.call(frames, frameId)) continue;
        const frame = frames[frameId];

        const serializedFrame: SavedFrame = dictionary({
            title: frame.title,
            x: frame.x,
            y: frame.y,
            width: frame.width,
            height: frame.height,
            collapsed: frame.collapsed
        });
        if (frame.collapsed && frame.blocks.length) {
            serializedFrame.blocks = frame.blocks;
        }

        obj[frameId] = serializedFrame;
    }
    return obj;
};

/**
 * Serialize the given target. Only serialize properties that are necessary
 * for saving and loading this target.
 * @param {object} target The target to be serialized.
 * @param {Set} extensions A set of extensions to add extension IDs to
 * @return {object} A serialized representation of the given target.
 */
const serializeTarget = function (target: Flat, extensions: Set<string>, usedConstants: Set<Constant>) {
    const vars = serializeVariables(target.variables);
    const [blocks, targetExtensions] = serializeBlocks(expandOperators(target.blocks, usedConstants));
    const obj: SavedTarget = dictionary({
        isStage: target.isStage,
        name: target.isStage ? 'Stage' : target.name,
        ...vars,
        blocks,
        comments: serializeComments(target.comments),
        ...(target.frames && Object.keys(target.frames).length ? {frames: serializeFrames(target.frames)} : {}),
        currentCostume: target.currentCostume,
        costumes: [],
        sounds: []
    });
    // TODO remove this check/patch when (#1901) is fixed
    if (target.currentCostume < 0 || target.currentCostume >= target.costumes.length) {
        log.warn(`currentCostume property for target ${target.name} is out of range`);
        target.currentCostume = MathUtil.clamp(target.currentCostume, 0, target.costumes.length - 1);
    }

    obj.currentCostume = target.currentCostume;
    obj.costumes = target.costumes.map(serializeCostume);
    obj.sounds = target.sounds.map(serializeSound);
    if (Object.prototype.hasOwnProperty.call(target, 'volume')) obj.volume = target.volume;
    if (Object.prototype.hasOwnProperty.call(target, 'layerOrder')) obj.layerOrder = target.layerOrder;
    if (obj.isStage) { // Only the stage should have these properties
        if (Object.prototype.hasOwnProperty.call(target, 'tempo')) {
            obj.tempo = target.tempo;
        }
        if (Object.prototype.hasOwnProperty.call(target, 'videoTransparency')) {
            obj.videoTransparency = target.videoTransparency;
        }
        if (Object.prototype.hasOwnProperty.call(target, 'videoState')) {
            obj.videoState = target.videoState;
        }
        if (Object.prototype.hasOwnProperty.call(target, 'textToSpeechLanguage')) {
            obj.textToSpeechLanguage = target.textToSpeechLanguage;
        }
    } else { // The stage does not need the following properties, but sprites should
        obj.visible = target.visible;
        obj.x = target.x;
        obj.y = target.y;
        obj.size = target.size;
        obj.direction = target.direction;
        obj.draggable = target.draggable;
        obj.rotationStyle = target.rotationStyle;
    }

    // Add found extensions to the extensions object
    targetExtensions.forEach(extensionId => {
        extensions.add(extensionId);
    });
    return obj;
};

/**
 * @param {Record<string, unknown>} extensionStorage extensionStorage object
 * @param {Set<string>} extensions extension IDs
 * @returns {Record<string, unknown>|null}
 */
const serializeExtensionStorage = (extensionStorage: Dict<unknown>, extensions: Set<string>) => {
    const result: Dict<unknown> = {};
    let isEmpty = true;
    for (const [key, value] of Object.entries(extensionStorage)) {
        if (extensions.has(key) && value !== null && typeof value !== 'undefined') {
            isEmpty = false;
            result[key] = extensionStorage[key];
        }
    }
    if (isEmpty) {
        return null;
    }
    return result;
};

const getSimplifiedLayerOrdering = function (targets: RenderedTarget[]) {
    const layerOrders = targets.map(t => t.getLayerOrder() ?? 0);
    return MathUtil.reducedSortOrdering(layerOrders);
};

const serializeMonitors = function (monitors: MonitorState, runtime: Runtime, extensions: Set<string>) {
    // Monitors position is always stored as position from top-left corner in 480x360 stage.
    const xOffset = (runtime.stageWidth - 480) / 2;
    const yOffset = (runtime.stageHeight - 360) / 2;
    return monitors.valueSeq()
        // Don't include hidden monitors from extensions
        // https://github.com/LLK/scratch-vm/issues/2331
        .filter(monitorData => {
            const extensionID = getExtensionIdForOpcode(required(monitorData.opcode));
            if (!extensionID) {
                // Native block, always safe
                return true;
            }
            if (monitorData.visible) {
                extensions.add(extensionID);
                return true;
            }
            return false;
        })
        .map(monitorData => {
            const serializedMonitor: Monitor = {
                id: required(monitorData.id),
                mode: monitorData.mode,
                opcode: required(monitorData.opcode),
                params: monitorData.params,
                spriteName: monitorData.spriteName,
                value: Array.isArray(monitorData.value) ? [] : 0,
                width: monitorData.width,
                height: monitorData.height,
                x: Number(monitorData.x) - xOffset,
                y: Number(monitorData.y) - yOffset,
                visible: monitorData.visible
            };
            if (monitorData.mode !== 'list') {
                serializedMonitor.sliderMin = monitorData.sliderMin;
                serializedMonitor.sliderMax = monitorData.sliderMax;
                serializedMonitor.isDiscrete = monitorData.isDiscrete;
            }
            return serializedMonitor;
        });
};

/**
 * Serializes the specified VM runtime.
 * @param {!Runtime} runtime VM runtime instance to be serialized.
 * @param {string=} targetId Optional target id if serializing only a single target
 * @return {object} Serialized runtime instance.
 */
type Options = {allowOptimization?: boolean};
function serialize (runtime: Runtime, targetId?: null | undefined, options?: Options): Project;
function serialize (runtime: Runtime, targetId: string, options?: Options): SavedTarget;
function serialize (runtime: Runtime, targetId?: string | null, options?: Options): Project | SavedTarget;
function serialize (runtime: Runtime, targetId?: string | null, {allowOptimization = true}: Options = {}) {
    // Fetch targets

    // Create extension set to hold extension ids found while serializing targets
    const extensions = new Set<string>();

    const originalTargetsToSerialize: RenderedTarget[] = targetId ?
        [required(runtime.getTargetById(targetId))] :
        runtime.targets.filter(target => target.isOriginal);

    const layerOrdering = getSimplifiedLayerOrdering(originalTargetsToSerialize);

    const flattenedOriginalTargets: Flat[] = originalTargetsToSerialize.map(t => t.toJSON());

    // If the renderer is attached, and we're serializing a whole project (not a sprite)
    // add a temporary layerOrder property to each target.
    if (runtime.renderer && !targetId) {
        flattenedOriginalTargets.forEach((t, index) => {
            t.layerOrder = layerOrdering[index];
        });
    }

    const usedConstants = new Set<Constant>();

    const extensionManager = runtime.extensionManager;
    if (!targetId && extensionManager && typeof extensionManager.getBelongingExtensionIds === 'function') {
        const extensionURLs = extensionManager.getExtensionURLs();
        for (const extensionId of extensionManager.getBelongingExtensionIds()) {
            if (
                typeof extensionURLs[extensionId] === 'string' ||
                (extensionManager.isBuiltinExtension(extensionId) && extensionManager.isExtensionLoaded(extensionId))
            ) {
                extensions.add(extensionId);
            }
        }
    }

    const serializedTargets = flattenedOriginalTargets.map(t => serializeTarget(t, extensions, usedConstants))
        .map((serialized, index) => {
            // can't serialize extensionStorage until the list of used extensions is fully known
            const target = originalTargetsToSerialize[index];
            const targetExtensionStorage = serializeExtensionStorage(target.extensionStorage, extensions);
            if (targetExtensionStorage) {
                serialized.extensionStorage = targetExtensionStorage;
            }
            return serialized;
        });

    if (usedConstants.size) {
        // Sprites are exported without a stage, so their copy of the variable has to be local.
        const constantHost = targetId ?
            serializedTargets[0] :
            serializedTargets.find(t => t.isStage);
        if (constantHost) {
            for (const constant of usedConstants) {
                constantHost.variables[constant.name] = [constant.name, constant.value];
            }
        }
    }

    const fonts = runtime.fontManager.serializeJSON();
    const customAssets = runtime.assetManager.serializeJSON();

    if (targetId) {
        const target = serializedTargets[0];
        if (extensions.size) {
            // Vanilla Scratch doesn't include extensions in sprites, so don't add this if it's not needed
            target.extensions = getOrderedExtensionIDs(extensions, runtime);
        }
        const extensionURLs = getExtensionURLsToSave(extensions, runtime);
        if (extensionURLs) {
            target.extensionURLs = extensionURLs;
        }
        if (fonts) {
            target.customFonts = fonts;
        }
        return serializedTargets[0];
    }

    const globalExtensionStorage = serializeExtensionStorage(runtime.extensionStorage, extensions);
    const obj: Project = dictionary({
        ...(globalExtensionStorage ? {extensionStorage: globalExtensionStorage} : {}),
        targets: serializedTargets
    });

    obj.monitors = serializeMonitors(runtime.getMonitorState(), runtime, extensions);

    obj.extensions = getOrderedExtensionIDs(extensions, runtime);
    const extensionURLs = getExtensionURLsToSave(extensions, runtime);
    if (extensionURLs) {
        obj.extensionURLs = extensionURLs;
    }

    if (fonts) {
        obj.customFonts = fonts;
    }

    if (customAssets) {
        obj.customAssets = customAssets;
    }

    // Assemble metadata
    const meta: NonNullable<Shared['meta']> = dictionary({
        semver: '3.0.0',
        vm: '0.2.0',
        ...(runtime.origin ? {origin: runtime.origin} : {}),
        agent: '',
        platform: Object.assign({}, runtime.platform)
    });
    obj.meta = meta;

    if (allowOptimization) {
        compress(obj);
    }

    return obj;
}

/**
 * Deserialize a block input descriptors. This is either a
 * block id or a serialized primitive, e.g. an array
 * (see serializePrimitiveBlock function).
 * @param {string | array} inputDescOrId The block input descriptor to be serialized.
 * @param {string} parentId The id of the parent block for this input block.
 * @param {boolean} isShadow Whether or not this input block is a shadow.
 * @param {object} blocks The entire blocks object currently in the process of getting serialized.
 * @return {object} The deserialized input descriptor.
 */
const deserializeInputDesc = function (inputDescOrId: Reference, parentId: string | null, isShadow: boolean, blocks: Dict<PackedBlock | Primitive | Blocks.Data>, forcedId?: string | null) {
    if (!Array.isArray(inputDescOrId)) return inputDescOrId;

    const newId = typeof forcedId === 'string' && !hasOwnProperty.call(blocks, forcedId) ? forcedId : uid();
    const primitiveObj: Blocks.Data = dictionary({
        id: newId, next: null, parent: parentId, shadow: isShadow, inputs: dictionary({}), opcode: '', fields: {}
    });
    // need a reference to parent id
    switch (inputDescOrId[0]) {
    case MATH_NUM_PRIMITIVE: {
        primitiveObj.opcode = 'math_number';
        primitiveObj.fields = {
            NUM: {
                name: 'NUM',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case POSITIVE_NUM_PRIMITIVE: {
        primitiveObj.opcode = 'math_positive_number';
        primitiveObj.fields = {
            NUM: {
                name: 'NUM',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case WHOLE_NUM_PRIMITIVE: {
        primitiveObj.opcode = 'math_whole_number';
        primitiveObj.fields = {
            NUM: {
                name: 'NUM',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case INTEGER_NUM_PRIMITIVE: {
        primitiveObj.opcode = 'math_integer';
        primitiveObj.fields = {
            NUM: {
                name: 'NUM',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case ANGLE_NUM_PRIMITIVE: {
        primitiveObj.opcode = 'math_angle';
        primitiveObj.fields = {
            NUM: {
                name: 'NUM',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case COLOR_PICKER_PRIMITIVE: {
        primitiveObj.opcode = 'colour_picker';
        primitiveObj.fields = {
            COLOUR: {
                name: 'COLOUR',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case TEXT_PRIMITIVE: {
        primitiveObj.opcode = 'text';
        primitiveObj.fields = {
            TEXT: {
                name: 'TEXT',
                value: inputDescOrId[1]
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case BROADCAST_PRIMITIVE: {
        primitiveObj.opcode = 'event_broadcast_menu';
        primitiveObj.fields = {
            BROADCAST_OPTION: {
                name: 'BROADCAST_OPTION',
                value: inputDescOrId[1],
                id: inputDescOrId[2],
                variableType: Variable.BROADCAST_MESSAGE_TYPE
            }
        };
        primitiveObj.topLevel = false;
        break;
    }
    case VAR_PRIMITIVE: {
        primitiveObj.opcode = 'data_variable';
        primitiveObj.fields = {
            VARIABLE: {
                name: 'VARIABLE',
                value: inputDescOrId[1],
                id: inputDescOrId[2],
                variableType: Variable.SCALAR_TYPE
            }
        };
        if (inputDescOrId.length > 3) {
            primitiveObj.topLevel = true;
            primitiveObj.x = inputDescOrId[3];
            primitiveObj.y = inputDescOrId[4];
        }
        break;
    }
    case LIST_PRIMITIVE: {
        primitiveObj.opcode = 'data_listcontents';
        primitiveObj.fields = {
            LIST: {
                name: 'LIST',
                value: inputDescOrId[1],
                id: inputDescOrId[2],
                variableType: Variable.LIST_TYPE
            }
        };
        if (inputDescOrId.length > 3) {
            primitiveObj.topLevel = true;
            primitiveObj.x = inputDescOrId[3];
            primitiveObj.y = inputDescOrId[4];
        }
        break;
    }
    default: {
        log.error(`Found unknown primitive type during deserialization: ${JSON.stringify(inputDescOrId)}`);
        return null;
    }
    }
    blocks[newId] = primitiveObj;
    return newId;
};

/**
 * Deserialize the given block inputs.
 * @param {object} inputs The inputs to deserialize.
 * @param {string} parentId The block id of the parent block
 * @param {object} blocks The object representing the entire set of blocks currently
 * in the process of getting deserialized.
 * @return {object} The deserialized and uncompressed inputs.
 */
const deserializeInputs = function (inputs: Dict<PackedInput> | Blocks.Data['inputs'], parentId: string, blocks: Dict<PackedBlock | Primitive | Blocks.Data>, primitiveIds?: Ids) {
    // Explicitly not using Object.create(null) here
    // because we call prototype functions later in the vm
    const obj: Blocks.Data['inputs'] = {};
    const knownIds = primitiveIds && hasOwnProperty.call(primitiveIds, parentId) ? primitiveIds[parentId] : null;
    for (const inputName in inputs) {
        if (!hasOwnProperty.call(inputs, inputName)) continue;
        const inputDescArr = inputs[inputName];
        // If this block has already been deserialized (it's not an array) skip it
        if (!Array.isArray(inputDescArr)) continue;
        const ids = knownIds && hasOwnProperty.call(knownIds, inputName) ? knownIds[inputName] : {};
        let block: string | null = null;
        let shadow: string | null = null;
        const blockShadowInfo = inputDescArr[0];
        if (blockShadowInfo === INPUT_SAME_BLOCK_SHADOW) {
            // block and shadow are the same id, and only one is provided
            block = shadow = deserializeInputDesc(inputDescArr[1], parentId, true, blocks, ids.block || ids.shadow);
        } else if (blockShadowInfo === INPUT_BLOCK_NO_SHADOW) {
            block = deserializeInputDesc(inputDescArr[1], parentId, false, blocks, ids.block);
        } else { // assume INPUT_DIFF_BLOCK_SHADOW
            block = deserializeInputDesc(inputDescArr[1], parentId, false, blocks, ids.block);
            shadow = deserializeInputDesc(inputDescArr[2] ?? null, parentId, true, blocks, ids.shadow);
        }
        obj[inputName] = {
            name: inputName,
            block: block,
            shadow: shadow
        };
    }
    return obj;
};

/**
 * Deserialize the given block fields.
 * @param {object} fields The fields to be deserialized
 * @return {object} The deserialized and uncompressed block fields.
 */
const deserializeFields = function (fields: Dict<PackedField> | Blocks.Data['fields']) {
    // Explicitly not using Object.create(null) here
    // because we call prototype functions later in the vm
    const obj: Blocks.Data['fields'] = {};
    for (const fieldName in fields) {
        if (!hasOwnProperty.call(fields, fieldName)) continue;
        const fieldDescArr = fields[fieldName];
        // If this block has already been deserialized (it's not an array) skip it
        if (!Array.isArray(fieldDescArr)) continue;
        obj[fieldName] = {
            name: fieldName,
            value: fieldDescArr[0]
        };
        if (fieldDescArr.length > 1) {
            obj[fieldName].id = fieldDescArr[1];
        }
        if (fieldName === 'BROADCAST_OPTION') {
            obj[fieldName].variableType = Variable.BROADCAST_MESSAGE_TYPE;
        } else if (fieldName === 'VARIABLE') {
            obj[fieldName].variableType = Variable.SCALAR_TYPE;
        } else if (fieldName === 'LIST') {
            obj[fieldName].variableType = Variable.LIST_TYPE;
        }
    }
    return obj;
};

/**
 * Covnert serialized INPUT and FIELD primitives back to hydrated block templates.
 * Should be able to deserialize a format that has already been deserialized.  The only
 * "east" path to adding new targets/code requires going through deserialize, so it should
 * work with pre-parsed deserialized blocks.
 *
 * @param {object} blocks Serialized SB3 "blocks" property of a target. Will be mutated.
 * @return {object} input is modified and returned
 */
function deserializeBlocks (blocks: Packed, primitiveIds?: Ids): Live;
function deserializeBlocks (blocks: Dict<PackedBlock | Primitive | Blocks.Data>, primitiveIds?: Ids) {
    for (const blockId in blocks) {
        if (!Object.prototype.hasOwnProperty.call(blocks, blockId)) {
            continue;
        }
        const block = blocks[blockId];
        if (Array.isArray(block)) {
            // this is one of the primitives
            // delete the old entry in object.blocks and replace it w/the
            // deserialized object
            delete blocks[blockId];
            deserializeInputDesc(block, null, false, blocks, primitiveIds ? blockId : null);
            continue;
        }
        convertMistPatchingBlock(block);
        Object.assign(block, {id: blockId}); // add id back to block since it wasn't serialized
        block.inputs = deserializeInputs(block.inputs, blockId, blocks, primitiveIds);
        block.fields = deserializeFields(block.fields);
    }
    for (const blockId in blocks) {
        if (!Object.prototype.hasOwnProperty.call(blocks, blockId)) continue;
        const block = blocks[blockId];
        if (!Array.isArray(block) && 'id' in block && block.opcode === 'operator_not' && block.parent &&
            Object.values(block.inputs).every(input => !input.block && !input.shadow)) {
            block.booleanToggle = true;
        }
    }
    return blocks;
}


/**
 * Parse the assets of a single "Scratch object" and load them. This
 * preprocesses objects to support loading the data for those assets over a
 * network while the objects are further processed into Blocks, Sprites, and a
 * list of needed Extensions.
 * @param {!object} object From-JSON "Scratch object:" sprite, stage, watcher.
 * @param {!Runtime} runtime Runtime object to load all structures into.
 * @param {JSZip} zip Sb3 file describing this project (to load assets from)
 * @return {?{costumePromises:Array.<Promise>,soundPromises:Array.<Promise>,soundBank:SoundBank}}
 * Object of arrays of promises for asset objects used in Sprites. As well as a
 * SoundBank for the sound assets. null for unsupported objects.
 */
const parseScratchAssets = function (object: SavedTarget, runtime: Runtime, zip: Zip, assetLoad: Load,
    otherCostumesLater: boolean) {
    if (!owns(object, 'name')) {
        // Watcher/monitor - skip this object until those are implemented in VM.
        // @todo
        return Promise.resolve(null);
    }

    const assets: {costumePromises: Promise<Sprite.Costume>[]; soundPromises: Promise<Sprite.Sound>[];
        soundBank: Sprite.Bank | null} = {
        costumePromises: [],
        soundPromises: [],
        soundBank: runtime.audioEngine ? runtime.audioEngine.createBank() : null
    };

    const costumeInUse = MathUtil.clamp(object.currentCostume || 0, 0, (object.costumes || []).length - 1);

    // Costumes from JSON.
    assets.costumePromises = (object.costumes || []).map((costumeSource, referenceIndex) => {
        // @todo: Make sure all the relevant metadata is being pulled out.
        const costume: Sprite.Costume = {
            // costumeSource only has an asset if an image is being uploaded as
            // a sprite
            asset: costumeSource.asset,
            assetId: costumeSource.assetId,
            skinId: null,
            name: costumeSource.name,
            bitmapResolution: costumeSource.bitmapResolution,
            rotationCenterX: costumeSource.rotationCenterX,
            rotationCenterY: costumeSource.rotationCenterY
        };
        const dataFormat =
            costumeSource.dataFormat ||
            (costumeSource.assetType && costumeSource.assetType.runtimeFormat) || // older format
            'png'; // if all else fails, guess that it might be a PNG
        const costumeMd5Ext = Object.prototype.hasOwnProperty.call(costumeSource, 'md5ext') ?
            required(costumeSource.md5ext) : `${costumeSource.assetId}.${dataFormat}`;
        costume.md5 = costumeMd5Ext;
        costume.dataFormat = dataFormat;
        // deserializeCostume should be called on the costume object we're
        // creating above instead of the source costume object, because this way
        // we're always loading the 'sb3' representation of the costume
        // any translation that needs to happen will happen in the process
        // of building up the costume object into an sb3 format
        const storage = runtime.storage;
        const assetType = storage && dataFormat.toLowerCase() === 'svg' ?
            storage.AssetType.ImageVector : storage && storage.AssetType.ImageBitmap;
        const assetId = costumeSource.assetId || StringUtil.splitFirst(costumeMd5Ext, '.')[0] ||
            `embedded:${object.name}:${referenceIndex}`;
        const assetPromise = assetLoad.loadAsset(assetType || 'costume', assetId, dataFormat, () => {
            const descriptor = {...costume, md5: costumeMd5Ext, dataFormat};
            return deserializeCostume(descriptor, runtime, zip).then(() => {
                if (descriptor.asset || !storage) return descriptor.asset || null;
                return storage.load(required(assetType), assetId, dataFormat.toLowerCase());
            });
        });
        return assetLoad.prepareReference(assetPromise,
            () => loadCostume(costumeMd5Ext, costume, runtime, null, assetPromise, assetLoad,
                otherCostumesLater && referenceIndex !== costumeInUse));
        // Only attempt to load the costume after the deserialization
        // process has been completed
    });
    // Sounds from JSON
    assets.soundPromises = (object.sounds || []).map(soundSource => {
        const sound: Omit<Sprite.Sound, 'asset'> & {md5: string; data: null; dataFormat: string} = {
            assetId: soundSource.assetId,
            format: soundSource.format,
            rate: soundSource.rate,
            sampleCount: soundSource.sampleCount,
            name: soundSource.name,
            // TODO we eventually want this property to be called md5ext,
            // but there are many things relying on this particular name at the
            // moment, so this translation is very important
            md5: required(soundSource.md5ext),
            dataFormat: soundSource.dataFormat,
            data: null
        };
        // deserializeSound should be called on the sound object we're
        // creating above instead of the source sound object, because this way
        // we're always loading the 'sb3' representation of the costume
        // any translation that needs to happen will happen in the process
        // of building up the costume object into an sb3 format
        const storage = runtime.storage;
        const dataFormat = sound.dataFormat || StringUtil.splitFirst(sound.md5, '.')[1] || 'wav';
        const assetId = sound.assetId || StringUtil.splitFirst(sound.md5, '.')[0];
        const assetType = storage && storage.AssetType.Sound;
        const assetPromise = assetLoad.loadAsset(assetType || 'sound', assetId, dataFormat, () => {
            const descriptor: typeof sound & {asset?: Asset | null} = {...sound, dataFormat};
            return deserializeSound(descriptor, runtime, zip).then(() => {
                if (descriptor.asset || !storage) return descriptor.asset || null;
                return storage.load(required(assetType), assetId, dataFormat.toLowerCase());
            });
        });
        return assetLoad.prepareReference(assetPromise,
            () => loadSound(sound, runtime, assets.soundBank, assetPromise, assetLoad));
        // Only attempt to load the sound after the deserialization
        // process has been completed.
    });

    return assets;
};

/**
 * Fix various backwards-incompatible changes that Scratch made in the spork migration.
 * @param {object} blocks Blocks, mutated in-place.
 */
const fixSporkCompatibility = function (blocks: Live) {
    for (const blockId in blocks) {
        if (!Object.prototype.hasOwnProperty.call(blocks, blockId)) continue;

        const block = blocks[blockId];
        const opcode = block.opcode;

        switch (opcode) {
        // Custom block definition prototype blocks used to be marked as shadow: true, but spork marks as shadow: false.
        // Our scratch-blocks relies on it being shadow: true to prevent moving, so we'll force it to be that way.
        case 'procedures_prototype':
            block.shadow = true;
            break;

        // For completeness with the above, set the argument reporter generators to be shadow: true as well.
        case 'argument_reporter_string_number':
        case 'argument_reporter_boolean': {
            const parent = blocks[String(block.parent)];
            if (parent && parent.opcode === 'procedures_prototype') {
                block.shadow = true;
            }
            break;
        }

        // control_stop used to define a mutation for whether it has a connection below, which is what old
        // scratch-blocks relies on to determine if there is another conneciton below or not. Spork does not define
        // this mutation and relies only on the STOP_OPTION field. We will generate the mutation if it's missing so
        // that a "stop other scripts in sprite" block doesn't cause the workspace to fail to load.
        case 'control_stop': {
            if (!block.mutation) {
                const stopOption = block.fields?.STOP_OPTION?.value;
                const hasNext = stopOption === 'other scripts in sprite' || stopOption === 'other scripts in stage';
                block.mutation = {
                    tagName: 'mutation',
                    hasnext: hasNext ? 'true' : 'false',
                    children: []
                };
            }
            break;
        }
        }
    }
};

/**
 * Parse a single "Scratch object" and create all its in-memory VM objects.
 * @param {!object} object From-JSON "Scratch object:" sprite, stage, watcher.
 * @param {!Runtime} runtime Runtime object to load all structures into.
 * @param {ImportedExtensionsInfo} extensions - (in/out) parsed extension information will be stored here.
 * @param {JSZip} zip Sb3 file describing this project (to load assets from)
 * @param {object} assets - Promises for assets of this scratch object grouped
 *   into costumes and sounds
 * @return {!Promise.<Target>} Promise for the target created (stage or sprite), or null for unsupported objects.
 */
const parseScratchObject = function (object: SavedTarget, runtime: Runtime, extensions: Extensions, zip: Zip, assets: ReturnType<typeof parseScratchAssets>) {
    if (!owns(object, 'name')) {
        // Watcher/monitor - skip this object until those are implemented in VM.
        // @todo
        return Promise.resolve(null);
    }
    // Blocks container for this object.
    const blocks = new Blocks(runtime);

    // @todo: For now, load all Scratch objects (stage/sprites) as a Sprite.
    const sprite = new Sprite(blocks, runtime);

    // Sprite/stage name from JSON.
    if (owns(object, 'name')) {
        sprite.name = object.name;
    }
    if (owns(object, 'blocks')) {
        const live = deserializeBlocks(object.blocks);
        collapseConstants(live);
        if (runtime.extendableOperators) {
            collapseOperators(live);
        }
        for (const blockId of Object.keys(live)) {
            const block = live[blockId];
            if (!block || Array.isArray(block) || !block.inputs || !EXTENDABLE_OPERATORS[block.opcode]) continue;
            const repaired = repairOperatorInputs(live, blockId, block);
            if (repaired) block.inputs = repaired;
        }
        // Take a second pass to create objects and add extensions
        for (const blockId in live) {
            if (!Object.prototype.hasOwnProperty.call(live, blockId)) continue;
            const blockJSON = live[blockId];
            blocks.createBlock(blockJSON);

            // If the block is from an extension, record it.
            const extensionID = getExtensionIdForOpcode(blockJSON.opcode);
            if (extensionID) {
                extensions.extensionIDs.add(extensionID);
            }
        }
        // Take a third pass to fix various things that spork broke.
        fixSporkCompatibility(live);
    }
    // Costumes from JSON.
    if (!('costumePromises' in assets)) throw new TypeError('Missing target assets');
    const {costumePromises} = assets;
    // Sounds from JSON
    const {soundBank, soundPromises} = assets;
    // Create the first clone, and load its run-state from JSON.
    const target = sprite.createClone(object.isStage ? StageLayering.BACKGROUND_LAYER : StageLayering.SPRITE_LAYER);
    // Load target properties from JSON.
    if (owns(object, 'tempo')) {
        target.tempo = object.tempo;
    }
    if (owns(object, 'volume')) {
        target.volume = object.volume;
    }
    if (owns(object, 'videoTransparency')) {
        target.videoTransparency = object.videoTransparency;
    }
    if (owns(object, 'videoState')) {
        target.videoState = object.videoState;
    }
    if (owns(object, 'textToSpeechLanguage')) {
        target.textToSpeechLanguage = object.textToSpeechLanguage;
    }
    if (owns(object, 'variables')) {
        for (const varId in object.variables) {
            const variable = object.variables[varId];
            // Every reference to it just became a block again, so don't recreate the variable.
            if (CONSTANT_OPCODE_BY_NAME[variable[0]]) continue;
            // A variable is a cloud variable if:
            // - the project says it's a cloud variable, and
            // - it's a stage variable, and
            // - the runtime can support another cloud variable
            const isCloud = (variable.length === 3) && variable[2] &&
                object.isStage && runtime.canAddCloudVariable();
            const newVariable = Variable.create(
                varId, // var id is the index of the variable desc array in the variables obj
                variable[0], // name of the variable
                Variable.SCALAR_TYPE, // type of the variable
                isCloud
            );
            if (isCloud) runtime.addCloudVariable();
            newVariable.value = variable[1];
            target.variables[newVariable.id] = newVariable;
        }
    }
    if (owns(object, 'lists')) {
        for (const listId in object.lists) {
            const list = object.lists[listId];
            const newList = Variable.create(
                listId,
                list[0],
                Variable.LIST_TYPE,
                false
            );
            newList.value = list[1];
            target.variables[newList.id] = newList;
        }
    }
    if (owns(object, 'broadcasts')) {
        for (const broadcastId in object.broadcasts) {
            const broadcast = object.broadcasts[broadcastId];
            const newBroadcast = Variable.create(
                broadcastId,
                String(broadcast),
                Variable.BROADCAST_MESSAGE_TYPE,
                false
            );
            // no need to explicitly set the value, variable constructor
            // sets the value to the same as the name for broadcast msgs
            target.variables[newBroadcast.id] = newBroadcast;
        }
    }
    if (owns(object, 'comments')) {
        for (const commentId in object.comments) {
            const comment = object.comments[commentId];
            const newComment = new Comment(
                commentId,
                // text has a length limit, so anything extra got saved in extraText
                comment.text + (typeof comment.extraText === 'string' ? comment.extraText : ''),
                comment.x,
                comment.y,
                comment.width,
                comment.height,
                comment.minimized
            );
            if (comment.blockId) {
                newComment.blockId = comment.blockId;
            }
            target.comments[newComment.id] = newComment;
        }
    }
    if (owns(object, 'frames')) {
        for (const frameId in object.frames) {
            const frame = object.frames[frameId];
            target.frames[frameId] = new Frame(
                frameId,
                frame.title,
                frame.x,
                frame.y,
                frame.width,
                frame.height,
                frame.collapsed,
                frame.blocks
            );
        }
    }
    if (owns(object, 'x')) {
        target.x = object.x;
    }
    if (owns(object, 'y')) {
        target.y = object.y;
    }
    if (owns(object, 'direction')) {
        // Sometimes the direction can be outside of the range: LLK/scratch-gui#5806
        // wrapClamp it (like we do on RenderedTarget.setDirection)
        target.direction = MathUtil.wrapClamp(object.direction, -179, 180);
    }
    if (owns(object, 'size')) {
        target.size = object.size;
    }
    if (owns(object, 'visible')) {
        target.visible = object.visible;
    }
    if (owns(object, 'currentCostume')) {
        target.currentCostume = MathUtil.clamp(object.currentCostume, 0, object.costumes.length - 1);
    }
    if (owns(object, 'rotationStyle')) {
        target.rotationStyle = object.rotationStyle;
    }
    if (owns(object, 'isStage')) {
        target.isStage = object.isStage;
    }
    if (owns(object, 'draggable')) {
        target.draggable = object.draggable;
    }
    if (owns(object, 'extensionStorage')) {
        target.extensionStorage = object.extensionStorage;
    }
    Promise.all(costumePromises).then(costumes => {
        sprite.costumes = costumes;
        // Request targets update to refresh GUI when costumes are loaded
        runtime.requestTargetsUpdate(target);
    });
    Promise.all(soundPromises).then(sounds => {
        sprite.sounds = sounds;
        // Make sure if soundBank is undefined, sprite.soundBank is then null.
        sprite.soundBank = soundBank || null;
    });
    return Promise.all([...costumePromises, ...soundPromises]).then(() => target);
};

const deserializeMonitor = function (monitorData: Monitor, runtime: Runtime, targets: (RenderedTarget | null)[], extensions: Extensions) {
    // Monitors position is always stored as position from top-left corner in 480x360 stage.
    const xOffset = (runtime.stageWidth - 480) / 2;
    const yOffset = (runtime.stageHeight - 360) / 2;
    monitorData.x += xOffset;
    monitorData.y += yOffset;

    // If the serialized monitor has spriteName defined, look up the sprite
    // by name in the given list of targets and update the monitor's targetId
    // to match the sprite's id.
    if (monitorData.spriteName) {
        const filteredTargets = targets.filter(t => required(t).sprite.name === monitorData.spriteName);
        if (filteredTargets && filteredTargets.length > 0) {
            monitorData.targetId = required(filteredTargets[0]).id;
        } else {
            log.warn(`Tried to deserialize sprite specific monitor ${
                monitorData.opcode} but could not find sprite ${monitorData.spriteName}.`);
        }
    }

    // Get information about this monitor, if it exists, given the monitor's opcode.
    // This will be undefined for extension blocks
    const monitorBlockInfo = runtime.monitorBlockInfo[monitorData.opcode];

    // Due to a bug (see https://github.com/scratchfoundation/scratch-vm/pull/2322), renamed list monitors may have been serialized
    // with an outdated/incorrect LIST parameter. Fix it up to use the current name of the actual corresponding list.
    if (monitorData.opcode === 'data_listcontents') {
        const listTarget = monitorData.targetId ?
            targets.find(t => required(t).id === monitorData.targetId) :
            targets.find(t => required(t).isStage);
        if (
            listTarget &&
            Object.prototype.hasOwnProperty.call(listTarget.variables, monitorData.id)
        ) {
            required(monitorData.params).LIST = listTarget.variables[monitorData.id].name;
        }
    }

    // Convert the serialized monitorData params into the block fields structure
    const fields: Blocks.Data['fields'] = {};
    for (const paramKey in monitorData.params) {
        const field = {
            name: paramKey,
            value: monitorData.params[paramKey]
        };
        fields[paramKey] = field;
    }

    // Variables, lists, and non-sprite-specific monitors, including any extension
    // monitors should already have the correct monitor ID serialized in the monitorData,
    // find the correct id for all other monitors.
    if (monitorData.opcode !== 'data_variable' && monitorData.opcode !== 'data_listcontents' &&
        monitorBlockInfo && monitorBlockInfo.isSpriteSpecific) {
        monitorData.id = monitorBlockInfo.getId(
            monitorData.targetId, fields);
    } else {
        // Replace unsafe characters in monitor ID, if there are any.
        // These would have come from projects that were originally 2.0 projects
        // that had unsafe characters in the variable name (and then the name was
        // used as part of the variable ID when importing the project).
        monitorData.id = String(StringUtil.replaceUnsafeChars(monitorData.id));
    }

    // If the runtime already has a monitor block for this monitor's id,
    // update the existing block with the relevant monitor information.
    const existingMonitorBlock = hasOwnProperty.call(runtime.monitorBlocks._blocks, monitorData.id) ?
        runtime.monitorBlocks._blocks[monitorData.id] :
        null;
    if (existingMonitorBlock) {
        // A monitor block already exists if the toolbox has been loaded and
        // the monitor block is not target specific (because the block gets recycled).
        existingMonitorBlock.isMonitored = monitorData.visible;
        existingMonitorBlock.targetId = monitorData.targetId;
    } else {
        // If a monitor block doesn't already exist for this monitor,
        // construct a monitor block to add to the monitor blocks container
        const monitorBlock = {
            id: required(monitorData.id),
            opcode: required(monitorData.opcode),
            inputs: {}, // Assuming that monitor blocks don't have droppable fields
            fields: fields,
            topLevel: true,
            next: null,
            parent: null,
            shadow: false,
            x: 0,
            y: 0,
            isMonitored: monitorData.visible,
            targetId: monitorData.targetId
        };

        // Variables and lists have additional properties
        // stored in their fields, update this info in the
        // monitor block fields
        if (monitorData.opcode === 'data_variable') {
            const field = monitorBlock.fields.VARIABLE;
            field.id = monitorData.id;
            field.variableType = Variable.SCALAR_TYPE;
        } else if (monitorData.opcode === 'data_listcontents') {
            const field = monitorBlock.fields.LIST;
            field.id = monitorData.id;
            field.variableType = Variable.LIST_TYPE;
        }

        runtime.monitorBlocks.createBlock(monitorBlock);

        // If the block is from an extension, record it.
        const extensionID = getExtensionIdForOpcode(monitorBlock.opcode);
        if (extensionID) {
            extensions.extensionIDs.add(extensionID);
        }
    }

    runtime.requestAddMonitor(new MonitorRecord(monitorData));
};

// Replace variable IDs throughout the project with
// xml-safe versions.
// This is to fix up projects imported from 2.0 where xml-unsafe names
// were getting added to the variable ids.
const replaceUnsafeCharsInVariableIds = function (targets: (RenderedTarget | null)[]) {
    // Fast path: most projects already have safe IDs.
    // Avoid the expensive full-project reference scan unless we actually need it.
    let needsFix = false;
    for (let i = 0; i < targets.length; i++) {
        const target = targets[i];
        const variables = target && target.variables;
        if (!variables) continue;
        const ids = Object.keys(variables);
        for (let j = 0; j < ids.length; j++) {
            const id = ids[j];
            if (StringUtil.replaceUnsafeChars(id) !== id) {
                needsFix = true;
                break;
            }
        }
        if (needsFix) break;
    }
    if (!needsFix) return targets;

    const allVarRefs = VariableUtil.getAllVarRefsForTargets(targets.map(required), true);
    // Re-id the variables in the actual targets
    targets.forEach(target => {
        const t = required(target);
        Object.keys(t.variables).forEach(id => {
            const newId = String(StringUtil.replaceUnsafeChars(id));
            if (newId === id) return;
            t.variables[id].id = newId;
            t.variables[newId] = t.variables[id];
            delete t.variables[id];
        });
    });

    // Replace the IDs in the blocks refrencing variables or lists
    for (const id in allVarRefs) {
        const newId = String(StringUtil.replaceUnsafeChars(id));
        if (id === newId) continue; // ID was already safe, skip
        // We're calling this on the stage target because we need a
        // target to call on but this shouldn't matter because we're passing
        // in all the varRefs we want to operate on
        VariableUtil.updateVariableIdentifiers(allVarRefs[id], newId);
    }
    return targets;
};

/**
 * @param {object} json
 * @param {Runtime} runtime
 * @returns {void|Promise<void>} Resolves when the user has acknowledged any compatibilities, if any exist.
 */
const checkPlatformCompatibility = (json: Project | SavedTarget, runtime: Runtime) => {
    if (!json.meta || !json.meta.platform) {
        return;
    }

    const projectPlatform = json.meta.platform.name;
    if (projectPlatform === runtime.platform.name) {
        return;
    }

    let pending = runtime.listenerCount(RuntimeEvents.PLATFORM_MISMATCH);
    if (pending === 0) {
        return;
    }

    return new Promise<void>(resolve => {
        runtime.emit(RuntimeEvents.PLATFORM_MISMATCH, required(json.meta).platform, () => {
            pending--;
            if (pending === 0) {
                resolve();
            }
        });
    });
};

/**
 * Deserialize the specified representation of a VM runtime and loads it into the provided runtime instance.
 * @param  {object} json - JSON representation of a VM runtime.
 * @param  {Runtime} runtime - Runtime instance
 * @param {JSZip} zip - Sb3 file describing this project (to load assets from)
 * @param {boolean} isSingleSprite - If true treat as single sprite, else treat as whole project
 * @returns {Promise.<ImportedProject>} Promise that resolves to the list of targets after the project is deserialized
 */
const deserialize = async function (json: Project | SavedTarget, runtime: Runtime, zip?: Zip, isSingleSprite?: boolean) {
    await checkPlatformCompatibility(json, runtime);

    const extensions = {
        extensionIDs: new Set<string>(),
        extensionURLs: new Map<string, string>()
    };

    // Store the origin field (e.g. project originated at CSFirst) so that we can save it again.
    if (json.meta && json.meta.origin) {
        // eslint-disable-next-line require-atomic-updates
        runtime.origin = json.meta.origin;
    } else {
        // eslint-disable-next-line require-atomic-updates
        runtime.origin = null;
    }

    // Extract custom extension IDs, if they exist.
    if (json.extensionURLs) {
        for (const [id, url] of Object.entries(json.extensionURLs)) {
            extensions.extensionURLs.set(id, url);
        }
    }
    if (!isSingleSprite && Array.isArray(json.extensions)) {
        const extensionManager = runtime.extensionManager;
        for (const id of json.extensions) {
            if (typeof id !== 'string') continue;
            if (
                typeof extensions.extensionURLs.get(id) === 'string' &&
                !(extensionManager && extensionManager.isBuiltinExtension(id))
            ) {
                extensions.extensionIDs.add(id);
            }
        }
    }

    // Extract any custom fonts before loading costumes.
    let fontPromise: Promise<void>;
    if (json.customFonts) {
        fontPromise = runtime.fontManager.deserialize(json.customFonts, zip, isSingleSprite);
    } else {
        fontPromise = Promise.resolve();
    }

    if (json.customAssets) {
        fontPromise = fontPromise.then(() => runtime.assetManager.deserialize(
            json.customAssets, zip ?? null, isSingleSprite));
    }

    // First keep track of the current target order in the json,
    // then sort by the layer order property before parsing the targets
    // so that their corresponding render drawables can be created in
    // their layer order (e.g. back to front)
    const targetObjects = (isSingleSprite && typeof json === 'object' && 'name' in json ? [json] : (typeof json === 'object' && 'targets' in json && json.targets) || [])
        .map((t, i) => Object.assign(t, {targetPaneOrder: i}))
        .sort((a, b) => Number(a.layerOrder) - Number(b.layerOrder));

    const monitorObjects = (typeof json === 'object' && 'monitors' in json && json.monitors) || [];

    const assetLoad = new ProjectAssetLoad<Asset | null, AudioBuffer, ImageBitmap | HTMLImageElement>(runtime);
    let layerOrder: number[];

    return fontPromise.then(() => {
        const otherCostumesLater = !isSingleSprite && runtime.loadsOtherCostumesLater;
        const assets = targetObjects.map(target =>
            parseScratchAssets(target, runtime, zip, assetLoad, otherCostumesLater));
        assetLoad.finishDiscovery();
        return assets;
    })
        // Force this promise to wait for the next loop in the js tick. Let
        // storage have some time to send off asset requests.
        .then(assets => Promise.resolve(assets))
        .then(assets => Promise.all(targetObjects
            .map((target, index) =>
                parseScratchObject(target, runtime, extensions, zip, assets[index]))))
        .then(targets => {
            // Re-sort targets back into original sprite-pane ordering.
            const reordered = targets
                .map((target, index) => ({
                    target,
                    layerOrder: index,
                    targetPaneOrder: targetObjects[index].targetPaneOrder
                }))
                .sort((a, b) => a.targetPaneOrder - b.targetPaneOrder);
            layerOrder = reordered.map(i => i.layerOrder);
            return reordered.map(i => i.target);
        })
        .then(targets => replaceUnsafeCharsInVariableIds(targets))
        .then(targets => {
            monitorObjects.map(monitorDesc => deserializeMonitor(monitorDesc, runtime, targets, extensions));
            const extensionStorage = getExtensionStorage(json);
            if (extensionStorage) runtime.extensionStorage = extensionStorage;
            return targets;
        })
        .then(targets => ({
            targets,
            extensions,
            layerOrder
        }));
};

export = {
    serialize: serialize,
    serializeVariables: serializeVariables,
    serializeMonitors: serializeMonitors,
    EXTENDABLE_OPERATORS: EXTENDABLE_OPERATORS,
    deserialize: deserialize,
    deserializeBlocks: deserializeBlocks,
    serializeBlocks: serializeBlocks,
    deserializeStandaloneBlocks: deserializeStandaloneBlocks,
    serializeStandaloneBlocks: serializeStandaloneBlocks,
    getExtensionIdForOpcode: getExtensionIdForOpcode
};
