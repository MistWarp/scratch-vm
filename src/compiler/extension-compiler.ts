import BlockType = require('../extension-support/block-type');
import enums = require('./enums.js');
const {COMPILER_TYPES, isCompilerType} = enums;
type CastMethod = keyof typeof CAST_METHODS;
type Coercion = typeof CAST_METHODS[CastMethod];
type Source = (name: string) => string;
type Input = Source & Record<NonNullable<Coercion>, Source>;
type Reference = {name: string; kind: 'input' | 'field'};
type Token = Reference & {toString (): string; value?: unknown};
type Cast = (token: Token | string) => string;


/**
 * The type of value a compiled block produces. A descriptor may declare one
 * explicitly with `returnType` (or `type`); otherwise it comes from the block
 * type. Reporters default to ANY because a Scratch reporter can return any
 * value. Returns null when the block cannot be compiled at all.
 * @param {string|undefined} blockType A BlockType value from getInfo.
 * @param {string|undefined} declared A COMPILER_TYPES value from the descriptor.
 * @returns {string|null} A COMPILER_TYPES value, or null if unsupported.
 */
const resolveCompilerType = (blockType?: string, declared?: string) => {
    if (declared) {
        if (!isCompilerType(declared)) {
            throw new TypeError(`Unknown compiler returnType: ${declared}`);
        }
        if ((blockType === BlockType.LOOP || blockType === BlockType.CONDITIONAL) &&
            declared !== COMPILER_TYPES.COMMAND) {
            throw new TypeError('Loop and conditional blocks cannot produce a value');
        }
        return declared;
    }
    switch (blockType) {
    case BlockType.BOOLEAN:
        return COMPILER_TYPES.BOOLEAN;
    case BlockType.REPORTER:
        return COMPILER_TYPES.ANY;
    case BlockType.COMMAND:
        return COMPILER_TYPES.COMMAND;
    case BlockType.LOOP:
    case BlockType.CONDITIONAL:
        return COMPILER_TYPES.COMMAND;
    default:
        // A missing block type is a command (Scratch's default); anything else
        // (hats, buttons, labels, XML) cannot be compiled.
        return blockType ? null : COMPILER_TYPES.COMMAND;
    }
};

/**
 * Names of the `cast` helpers handed to a `compFunc`, mapped to the name of the
 * `input` helper each one delegates to. `null` is the untyped input, and `raw`
 * is the input with no coercion.
 * @readonly
 */
const CAST_METHODS = Object.freeze({
    toAny: null,
    toNumber: 'number',
    toNumberOrNaN: 'numberOrNaN',
    toString: 'string',
    toBoolean: 'boolean',
    toRaw: 'raw'
} as const);

/**
 * @param {*} token A token from `args`, or a bare argument name.
 * @returns {string} The argument or field name.
 */
const getTokenName = (token: Reference | string) => {
    if (typeof token === 'string') return token;
    if (token && typeof token.name === 'string') return token.name;
    throw new TypeError('cast helpers expect a block argument');
};

/**
 * A block argument or field handed to a `compFunc` in `args`. Interpolating it
 * (`${args.NAME}`) yields the value coerced to "any"; pass it to a `cast` helper
 * to get a specific type instead.
 * @typedef {Object} CompFuncToken
 * @property {string} name
 * @property {'input'|'field'} kind
 * @property {*} [value] The raw field value, for field tokens.
 * @property {() => string} toString
 */

/**
 * Build the `args` and `cast` values handed to a `compFunc`. Both come from one
 * resolver, so a token's default `toString` and `cast.toAny(token)` always agree.
 * @param {Array<string>} inputNames Names of the block's inputs.
 * @param {Object.<string, *>} fields Values of the block's fields, keyed by name.
 * @param {*} input Compiles a named input to source; also carries the named
 * coercion helpers (`number`, `string`, ...) and `raw`.
 * @param {(name: string) => string} field Returns a field value as a JSON literal.
 * @returns {{args: Object.<string, CompFuncToken>, cast: Object.<string, (token: *) => string>}}
 */
const buildCompFuncHelpers = (
    inputNames: string[], fields: Record<string, unknown>, input: Input, field: Source
) => {
    /**
     * @param {*} token A token or a bare argument name.
     * @param {string|null} type An `input` helper name, or null for "any".
     * @returns {string} JavaScript source for the value.
     */
    const sourceOf = (token: Reference | string, type: Coercion) => {
        const name = getTokenName(token);
        if (typeof token === 'object' && token.kind === 'field') {
            return field(name);
        }
        return type === null ? input(name) : input[type](name);
    };

    /**
     * @param {string} name Argument or field name.
     * @param {'input'|'field'} kind What the token refers to.
     * @returns {CompFuncToken}
     */
    const makeToken = (name: string, kind: Reference['kind']) => {
        /** @type {CompFuncToken} */
        const token: Token = {name, kind, toString: () => sourceOf({name, kind}, null)};
        if (kind === 'field') token.value = fields[name];
        return token;
    };

    /** @type {Object.<string, CompFuncToken>} */
    const args: Record<string, Token> = {};
    for (const name of inputNames) {
        args[name] = makeToken(name, 'input');
    }
    for (const name of Object.keys(fields)) {
        args[name] = makeToken(name, 'field');
    }

    const cast: Record<CastMethod, Cast> = {
        toAny: token => sourceOf(token, CAST_METHODS.toAny),
        toNumber: token => sourceOf(token, CAST_METHODS.toNumber),
        toNumberOrNaN: token => sourceOf(token, CAST_METHODS.toNumberOrNaN),
        toString: token => sourceOf(token, CAST_METHODS.toString),
        toBoolean: token => sourceOf(token, CAST_METHODS.toBoolean),
        toRaw: token => sourceOf(token, CAST_METHODS.toRaw)
    };

    return {args, cast};
};

export = {
    resolveCompilerType,
    buildCompFuncHelpers
};
