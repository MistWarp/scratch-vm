// ScratchX API Documentation: https://github.com/LLK/scratchx/wiki/

import ArgumentType = require('./argument-type');
import BlockType = require('./block-type');

import utilities = require('./tw-scratchx-utilities');
const {
    argumentIndexToId,
    generateExtensionId
} = utilities;

type Scalar = string | number | boolean;
type BlockDescriptor = [string, string, string, ...unknown[]];
const isSeparator = (block: [string] | BlockDescriptor): block is [string] => block.length === 1;
type Descriptor = {
    displayName?: string;
    url?: string;
    blocks: ([string] | BlockDescriptor)[];
    menus?: Record<string, Scalar[]>;
};
interface Argument {
    defaultValue?: Scalar;
    type?: string;
    menu?: string;
}
type Status = {status: number; msg: string};
type Functions = Record<string, unknown> & {_getStatus?: () => Status};
type Menu = {items: Scalar[]};
interface Info {
    id: string;
    name: string;
    blocks: ('---' | {opcode: string; blockType: string; text: string; arguments: Argument[]})[];
    color1: string;
    color2: string;
    color3: string;
    docsURI?: string;
    menus?: Record<string, Menu>;
}
interface Extension {
    getInfo (): Info;
    _getStatus?: () => Status;
    [name: string]: unknown;
}
type ScratchAPI = {extensions?: {register (extension: Extension): unknown}};
const callable = (fn: unknown): fn is (...args: unknown[]) => unknown => typeof fn === 'function';

/**
 * @typedef ScratchXDescriptor
 * @property {unknown[][]} blocks
 * @property {Record<string, unknown[]>} [menus]
 * @property {string} [url]
 * @property {string} [displayName]
 */

/**
 * @typedef ScratchXStatus
 * @property {0|1|2} status 0 is red/error, 1 is yellow/not ready, 2 is green/ready
 * @property {string} msg
 */

const parseScratchXBlockType = (type: string) => {
    if (type === '' || type === ' ' || type === 'w') {
        return {
            type: BlockType.COMMAND,
            async: type === 'w'
        };
    }
    if (type === 'r' || type === 'R') {
        return {
            type: BlockType.REPORTER,
            async: type === 'R'
        };
    }
    if (type === 'b') {
        return {
            type: BlockType.BOOLEAN,
            // ScratchX docs don't seem to mention boolean reporters that wait
            async: false
        };
    }
    if (type === 'h') {
        return {
            type: BlockType.HAT,
            async: false
        };
    }
    throw new Error(`Unknown ScratchX block type: ${type}`);
};

const isScratchCompatibleValue = (v: unknown): v is Scalar => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

/**
 * @param {string} argument ScratchX argument with leading % removed.
 * @param {unknown} defaultValue Default value, if any
 */
const parseScratchXArgument = (argument: string, defaultValue?: unknown) => {
    const result: Argument = {};
    const hasDefaultValue = isScratchCompatibleValue(defaultValue);

    // defaultValue is ignored for booleans in Scratch 3
    if (hasDefaultValue && argument !== 'b') {
        result.defaultValue = defaultValue;
    }

    if (argument === 's') {
        result.type = ArgumentType.STRING;
        if (!hasDefaultValue) {
            result.defaultValue = '';
        }
    } else if (argument === 'n') {
        result.type = ArgumentType.NUMBER;
        if (!hasDefaultValue) {
            result.defaultValue = 0;
        }
    } else if (argument[0] === 'm') {
        result.type = ArgumentType.STRING;
        const split = argument.split(/\.|:/);
        const menuName = split[1];
        result.menu = menuName;
    } else if (argument === 'b') {
        result.type = ArgumentType.BOOLEAN;
    } else {
        throw new Error(`Unknown ScratchX argument type: ${argument}`);
    }
    return result;
};

const wrapScratchXFunction = (originalFunction: unknown, argumentCount: number, async: boolean) =>
    (args: Record<string, unknown>) => {
        // Convert Scratch 3's argument object to an argument list expected by ScratchX
        const argumentList: unknown[] = [];
        for (let i = 0; i < argumentCount; i++) {
            argumentList.push(args[argumentIndexToId(i)]);
        }
        if (async) {
            return new Promise<unknown>(resolve => {
                if (!callable(originalFunction)) throw new TypeError('Missing ScratchX callback');
                originalFunction(...argumentList, resolve);
            });
        }
        if (!callable(originalFunction)) throw new TypeError('Missing ScratchX callback');
        return originalFunction(...argumentList);
    };

/**
 * @param {string} name
 * @param {ScratchXDescriptor} descriptor
 * @param {Record<string, () => unknown>} functions
 */
const convert = (name: string, descriptor: Descriptor, functions: Functions) => {
    const extensionId = generateExtensionId(name);
    const info: Info = {
        id: extensionId,
        name: descriptor.displayName || name,
        blocks: [],
        color1: '#4a4a5e',
        color2: '#31323f',
        color3: '#191a21'
    };
    const scratch3Extension: Extension = {
        getInfo: () => info,
        _getStatus: functions._getStatus
    };

    if (descriptor.url) {
        info.docsURI = descriptor.url;
    }

    for (const blockDescriptor of descriptor.blocks) {
        if (isSeparator(blockDescriptor)) {
            // Separator
            info.blocks.push('---');
            continue;
        }
        const scratchXBlockType = blockDescriptor[0];
        const blockText = blockDescriptor[1];
        const functionName = blockDescriptor[2];
        const defaultArgumentValues = blockDescriptor.slice(3);

        let scratchText = '';
        const argumentInfo: Argument[] = [];
        const blockTextParts = blockText.split(/%([\w.:]+)/g);
        for (let i = 0; i < blockTextParts.length; i++) {
            const part = blockTextParts[i];
            const isArgument = i % 2 === 1;
            if (isArgument) {
                parseScratchXArgument(part);
                const argumentIndex = Math.floor(i / 2);
                const argumentDefaultValue = defaultArgumentValues[argumentIndex];
                const argumentId = argumentIndexToId(argumentIndex);
                argumentInfo[argumentIndex] = parseScratchXArgument(part, argumentDefaultValue);
                scratchText += `[${argumentId}]`;
            } else {
                scratchText += part;
            }
        }

        const scratch3BlockType = parseScratchXBlockType(scratchXBlockType);
        const blockInfo = {
            opcode: functionName,
            blockType: scratch3BlockType.type,
            text: scratchText,
            arguments: argumentInfo
        };
        info.blocks.push(blockInfo);

        const originalFunction = functions[functionName];
        const argumentCount = argumentInfo.length;
        scratch3Extension[functionName] = wrapScratchXFunction(
            originalFunction,
            argumentCount,
            scratch3BlockType.async
        );
    }

    const menus = descriptor.menus;
    if (menus) {
        const scratch3Menus: Record<string, Menu> = {};
        for (const menuName of Object.keys(menus) || {}) {
            const menuItems = menus[menuName];
            const menuInfo = {
                items: menuItems
            };
            scratch3Menus[menuName] = menuInfo;
        }
        info.menus = scratch3Menus;
    }

    return scratch3Extension;
};

const extensionNameToExtension = new Map<string, Extension>();

/**
 * @param {*} Scratch Scratch 3.0 extension API object
 * @returns {*} ScratchX-compatible API object
 */
const createScratchX = (Scratch: ScratchAPI) => {
    const register = (name: string, descriptor: Descriptor, functions: Functions) => {
        const scratch3Extension = convert(name, descriptor, functions);
        extensionNameToExtension.set(name, scratch3Extension);
        if (!Scratch.extensions) throw new TypeError('Scratch extensions unavailable');
        Scratch.extensions.register(scratch3Extension);
    };

    /**
     * @param {string} extensionName
     * @returns {ScratchXStatus}
     */
    const getStatus = (extensionName: string) => {
        const extension = extensionNameToExtension.get(extensionName);
        if (extension) {
            if (!extension._getStatus) throw new TypeError('Missing ScratchX status callback');
            return extension._getStatus();
        }
        return {
            status: 0,
            msg: 'does not exist'
        };
    };

    return {
        register,
        getStatus
    };
};

export = createScratchX;
