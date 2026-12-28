const isUnknownArray: (value: unknown) => value is unknown[] = Array.isArray;
import type Comment = require('../engine/comment');
import type MonitorRecord = require('../engine/monitor-record');
import reserved = require('./reserved-comments');

interface Input {
    block: string | null;
    shadow?: string | null;
}
interface Block {
    next?: string | null;
    inputs: Record<string, Input>;
    fields: Record<string, {id?: string | null}>;
    obscuredHeadShadows?: (string | null)[];
}
type Blocks = Record<string, Block>;
type Variables = Record<string, Variable>;
interface Target {
    id: string;
    isOriginal: boolean;
    isStage: boolean;
    declRevision: number;
    variables: Variables;
    comments: Record<string, Comment>;
    blocks: {_blocks: Blocks; revision: number};
    getName (): string;
    getCostumes (): {name: string}[];
    getSounds (): {name: string}[];
}
interface Argument {
    type: string;
    menu?: string;
}
interface BlockInfo {
    opcode: string;
    blockType: string;
    text?: unknown;
    branchCount?: number;
    isTerminal?: boolean;
    arguments?: Record<string, Argument>;
}
type MenuItem = {id: string; default: string; value?: never} | string | number | boolean | null | {value: unknown};
interface Menu {
    items: MenuItem[] | string | (() => [string, unknown][]);
    acceptReporters?: boolean;
}
interface Category {
    id: string;
    blocks: ({info?: BlockInfo; json?: object} | {info: object | '---'; json?: undefined})[];
    menuInfo: Record<string, Menu | string | MenuItem[]>;
}
interface Signature {
    blocks: {
        opcode: string;
        blockType: string;
        text: string;
        branchCount: number;
        isTerminal: boolean;
        arguments: {name: string; type: string; menu: string | null}[];
    }[];
    menus: Record<string, {acceptReporters: boolean; items: string[] | null}>;
}
interface Runtime {
    _blockInfo: Category[];
    targets: Target[];
    getTargetForStage (): Target | null | undefined;
    getTargetById (id: string): Target | null | undefined;
    getMonitorState (): {values (): MonitorRecord[]};
}
interface Declarations {
    variables: Record<string, [string, unknown, boolean?]>;
    lists: Record<string, [string, unknown[] | null]>;
    broadcasts: Record<string, string>;
}
declare function require (name: './sb3'): {
    serializeVariables (variables: Variables): Declarations;
    serializeBlocks (blocks: Blocks): [Record<string, object>, Set<string>];
    serializeMonitors (state: {valueSeq (): MonitorRecord[]}, runtime: Runtime, extensions: Set<string>): object[];
};

import Variable = require('../engine/variable');
const sb3 = require('./sb3');
const {
    FRACTCH_MAP_COMMENT_MAGIC,
    RESERVED_COMMENT_MARKERS,
    isMapComment,
    isReservedComment,
    remapMapCommentText
} = reserved;

const KEEP_LIST_MAX_ITEMS = 100;
const KEEP_LIST_MAX_TEXT = 4096;

const hasOwn = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);

const hashStrings = (strings: string[]) => {
    let a = 0x811c9dc5;
    let b = 0x9747b28c;
    for (const string of strings) {
        for (let i = 0; i < string.length; i++) {
            const code = string.charCodeAt(i);
            a = Math.imul(a ^ code, 0x01000193);
            b = Math.imul(b ^ code, 0x5bd1e995);
            b ^= b >>> 13;
        }
        a = Math.imul(a ^ 0xff, 0x01000193);
    }
    return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
};

const hashString = (string: string) => hashStrings([string]);

const stableStringify = (value: unknown): string => {
    if (value === null || typeof value !== 'object') {
        const json = JSON.stringify(value);
        return typeof json === 'undefined' ? 'null' : json;
    }
    if (isUnknownArray(value)) return `[${value.map(stableStringify).join(',')}]`;
    const record = value as Record<string, unknown>;
    const keys = Object.keys(value).filter(key => typeof record[key] !== 'undefined' &&
        typeof record[key] !== 'function')
        .sort();
    return `{${keys.map(key => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`;
};

const argumentOrder = (text: string, args: Record<string, Argument>) => {
    const order: string[] = [];
    text.replace(/\[([^\]]+)\]/g, (match, name: string) => {
        if (hasOwn(args, name) && !order.includes(name)) order.push(name);
        return match;
    });
    for (const name of Object.keys(args)) {
        if (!order.includes(name)) order.push(name);
    }
    return order;
};

const getExtensionSignatures = (runtime: Runtime) => {
    const signatures: Record<string, Signature> = {};
    for (const category of runtime._blockInfo || []) {
        const blocks: Signature['blocks'] = [];
        for (const block of category.blocks || []) {
            if (!block || !block.json) continue;
            const info = block.info;
            if (!info || !info.opcode) continue;
            const text = isUnknownArray(info.text) ? info.text.join('\n') : String(info.text || '');
            const args = info.arguments || {};
            blocks.push({
                opcode: info.opcode,
                blockType: info.blockType,
                text,
                branchCount: info.branchCount || 0,
                isTerminal: Boolean(info.isTerminal),
                arguments: argumentOrder(text, args).map(name => ({
                    name,
                    type: args[name] && args[name].type,
                    menu: (args[name] && args[name].menu) || null
                }))
            });
        }
        const menus: Signature['menus'] = {};
        for (const name of Object.keys(category.menuInfo || {})) {
            const menu = category.menuInfo[name];
            const items = menu && typeof menu === 'object' && !Array.isArray(menu) ? menu.items : menu;
            menus[name] = {
                acceptReporters: Boolean(menu && (menu as Menu).acceptReporters),
                items: Array.isArray(items) ?
                    items.map(item => String(item && typeof item === 'object' ? item.value : item)) :
                    null
            };
        }
        signatures[category.id] = {blocks, menus};
    }
    return signatures;
};

const getExtensionSignatureHash = (runtime: Runtime) => hashString(stableStringify(getExtensionSignatures(runtime)));

const getChangeKey = (runtime: Runtime, target: Target, signatureHash = getExtensionSignatureHash(runtime)) => {
    const stage = runtime.getTargetForStage();
    const parts: (string | number)[] = [target.blocks.revision, target.declRevision];
    if (!target.isStage && stage) parts.push(stage.declRevision);
    parts.push(signatureHash);
    return parts.join(':');
};

const collectSubtree = (blocks: Blocks, rootId: string, into: Blocks) => {
    const pending: (string | null | undefined)[] = [rootId];
    while (pending.length) {
        const id = pending.pop();
        if (!id || hasOwn(into, id) || !hasOwn(blocks, id)) continue;
        const block = blocks[id];
        into[id] = block;
        if (block.next) pending.push(block.next);
        for (const name in block.inputs) {
            pending.push(block.inputs[name].block, block.inputs[name].shadow);
        }
        if (Array.isArray(block.obscuredHeadShadows)) pending.push(...block.obscuredHeadShadows);
    }
    return into;
};

const copyBlock = (block: Block): Block => {
    const copy: unknown = JSON.parse(JSON.stringify(block));
    return copy as Block;
};

const serializeComment = (comment: Comment) => ({
    blockId: comment.blockId || null,
    x: comment.x,
    y: comment.y,
    width: comment.width,
    height: comment.height,
    minimized: comment.minimized,
    text: comment.text
});

const listText = (items: unknown[]) => {
    let size = 0;
    for (const item of items) {
        size += String(item).length + 1;
        if (size > KEEP_LIST_MAX_TEXT) return false;
    }
    return true;
};

const serializeDeclarations = (target: Target) => {
    const declarations = sb3.serializeVariables(target.variables);
    const keptLists: Record<string, {length: number}> = {};
    for (const id of Object.keys(declarations.lists)) {
        const items = declarations.lists[id][1];
        if (!Array.isArray(items) || items.length > KEEP_LIST_MAX_ITEMS || !listText(items)) {
            keptLists[id] = {length: Array.isArray(items) ? items.length : 0};
            declarations.lists[id] = [declarations.lists[id][0], null];
        } else {
            declarations.lists[id] = [declarations.lists[id][0], items.slice()];
        }
    }
    return {declarations, keptLists};
};

const serializeTargetForFractch = (runtime: Runtime, target: Target, signatureHash: string) => {
    const live = target.blocks._blocks;
    const obscuredShadows: Record<string, ({id: string; blocks: Blocks} | null)[]> = {};
    const obscuredIds = new Set<string>();
    for (const id in live) {
        const heads = live[id].obscuredHeadShadows;
        if (!heads || heads.length === 0) continue;
        obscuredShadows[id] = heads.map(shadowId => {
            if (!shadowId || !hasOwn(live, shadowId)) return null;
            const subtree = collectSubtree(live, shadowId, {});
            const blocks: Blocks = {};
            for (const subId of Object.keys(subtree)) {
                obscuredIds.add(subId);
                blocks[subId] = copyBlock(subtree[subId]);
            }
            return {id: shadowId, blocks};
        });
    }
    let visible = live;
    if (obscuredIds.size) {
        visible = {};
        for (const id in live) {
            if (!obscuredIds.has(id)) visible[id] = live[id];
        }
    }
    const [blocks] = sb3.serializeBlocks(visible);
    const primitiveIds: Record<string, Record<string, Input>> = {};
    for (const id in visible) {
        const inputs = visible[id].inputs;
        for (const name in inputs) {
            const input = inputs[name];
            const compressed = (input.block && !hasOwn(blocks, input.block)) ||
                (input.shadow && !hasOwn(blocks, input.shadow));
            if (!compressed) continue;
            if (!hasOwn(primitiveIds, id)) primitiveIds[id] = {};
            primitiveIds[id][name] = {block: input.block, shadow: input.shadow};
        }
    }
    const comments: Record<string, ReturnType<typeof serializeComment>> = {};
    for (const id of Object.keys(target.comments)) comments[id] = serializeComment(target.comments[id]);
    const {declarations, keptLists} = serializeDeclarations(target);
    const ownMonitors = runtime.getMonitorState().values()
        .filter(monitor => (target.isStage ? !monitor.targetId : monitor.targetId === target.id));
    const monitors = sb3.serializeMonitors({valueSeq: () => ownMonitors}, runtime, new Set());
    return {
        id: target.id,
        name: target.isStage ? 'Stage' : target.getName(),
        isStage: target.isStage,
        changeKey: getChangeKey(runtime, target, signatureHash),
        blocksRevision: target.blocks.revision,
        declRevision: target.declRevision,
        variables: declarations.variables,
        lists: declarations.lists,
        broadcasts: declarations.broadcasts,
        keptLists,
        blocks,
        comments,
        primitiveIds,
        obscuredShadows,
        monitors,
        costumes: target.getCostumes().map(costume => ({name: costume.name})),
        sounds: target.getSounds().map(sound => ({name: sound.name}))
    };
};

const getFractchContext = (vm: {runtime: Runtime; _projectLoadGeneration?: number}, targetId?: string) => {
    const runtime = vm.runtime;
    const extensionSignatures = getExtensionSignatures(runtime);
    const extensionSignatureHash = hashString(stableStringify(extensionSignatures));
    let targets: Target[];
    if (typeof targetId === 'string') {
        const target = runtime.getTargetById(targetId);
        if (!target || !target.isOriginal) throw new Error(`No target with id ${targetId}`);
        targets = [target];
    } else {
        targets = runtime.targets.filter(target => target.isOriginal);
    }
    return {
        generation: vm._projectLoadGeneration || 0,
        extensionSignatureHash,
        extensionSignatures,
        targets: targets.map(target => serializeTargetForFractch(runtime, target, extensionSignatureHash))
    };
};

const referencedDeclarationIds = (blocks: Blocks) => {
    const ids = new Set<string>();
    for (const id in blocks) {
        const fields = blocks[id].fields;
        for (const name of ['VARIABLE', 'LIST', 'BROADCAST_OPTION']) {
            if (fields && fields[name] && typeof fields[name].id === 'string') ids.add(fields[name].id);
        }
    }
    return ids;
};

const declarationSummary = (variable: Variable) => ({
    id: variable.id,
    name: variable.name,
    type: variable.type,
    isCloud: Boolean(variable.isCloud)
});

const getCodeStateHash = (runtime: Runtime, target: Target) => {
    const live = target.blocks._blocks;
    const blocks = Object.keys(live).sort()
        .map(id => JSON.stringify(live[id]));
    const comments = Object.keys(target.comments).sort()
        .filter(id => !isReservedComment(target, target.comments[id]) && !isMapComment(target.comments[id]))
        .map(id => [id, serializeComment(target.comments[id])]);
    const variables = Object.keys(target.variables).sort()
        .map(id => declarationSummary(target.variables[id]));
    const stageReferences: ReturnType<typeof declarationSummary>[] = [];
    const stage = runtime.getTargetForStage();
    if (!target.isStage && stage) {
        for (const id of Array.from(referencedDeclarationIds(live)).sort()) {
            const variable = stage.variables[id];
            if (variable && variable.type !== Variable.BROADCAST_MESSAGE_TYPE) {
                stageReferences.push(declarationSummary(variable));
            }
        }
    }
    blocks.push(stableStringify({comments, variables, stageReferences}));
    return hashStrings(blocks);
};

export = {
    FRACTCH_MAP_COMMENT_MAGIC,
    RESERVED_COMMENT_MARKERS,
    isMapComment,
    isReservedComment,
    remapMapCommentText,
    hashString,
    stableStringify,
    collectSubtree,
    getExtensionSignatures,
    getExtensionSignatureHash,
    getChangeKey,
    getFractchContext,
    getCodeStateHash,
    referencedDeclarationIds
};
