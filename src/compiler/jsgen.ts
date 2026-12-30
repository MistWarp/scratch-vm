import log = require('../util/log');
import BlockType = require('../extension-support/block-type');
import VariablePool = require('./variable-pool');
import jsexecute = require('./jsexecute');
import environment = require('./environment');
import enums = require('./enums.js');
const {StackOpcode, InputOpcode, InputType, COMPILER_INPUT_TYPES} = enums;
import extensions = require('./extension-compiler');
const {buildCompFuncHelpers} = extensions;
import oldCompilerCompatibility = require('./old-compiler-compatibility.js');
import Sampler = require('../engine/tw-sampler.js');

// These imports are used by jsdoc comments but eslint doesn't know that
/* eslint-disable no-unused-vars */
import ir = require('./intermediate');
const {
    IntermediateStackBlock,
    IntermediateInput,
    IntermediateStack,
    IntermediateScript,
    IntermediateRepresentation
} = ir;
/* eslint-enable no-unused-vars */

/**
 * @fileoverview Convert intermediate representations to JavaScript functions.
 */

/* eslint-disable max-len */
/* eslint-disable prefer-template */

import type Target = require('../sprites/rendered-target');
type Input = InstanceType<typeof ir.IntermediateInput>;
type Stack = InstanceType<typeof ir.IntermediateStack>;
type Block = InstanceType<typeof ir.IntermediateStackBlock>;
type Script = InstanceType<typeof ir.IntermediateScript>;
type Representation = InstanceType<typeof ir.IntermediateRepresentation>;
type Factory = NonNullable<Script['cachedCompileResult']>;
type Inputs = Input['inputs'];
type Operand = Inputs[string];
type Reuse = NonNullable<Input['reuse']>;
type Variable = NonNullable<Inputs['variable']>;
type Expression = {js: string; precedence: number};
type Match = {subject: string; labels: string[]};
type CompilerTarget = Target & {runtime: {debug: boolean; sampler: Sampler; compiledRawSource: boolean}};
const isArray: (value: unknown) => value is unknown[] = Array.isArray;
const numeric = <T>(value: T): number => +value;
const required = <T>(value: T | null | undefined): T => {
    if (value == null) throw new TypeError('Missing compiler operand');
    return value;
};
const reporter = (value: Operand): Input => {
    if (!(value instanceof IntermediateInput)) throw new TypeError('Expected compiler input');
    return value;
};
const isFactory = (value: unknown): value is Factory => typeof value === 'function';
const sanitize = (string: unknown) => {
    if (typeof string !== 'string') {
        log.warn(`sanitize got unexpected type: ${typeof string}`);
        string = '' + string;
    }
    return JSON.stringify(string).slice(1, -1);
};

// Pen-related constants
const PEN_EXT = 'runtime.ext_pen';
const PEN_STATE = `${PEN_EXT}._getPenState(target)`;

/**
 * Loops whose variables can be kept in JS locals (see JSGenerator#findPromotableVariables), and the blocks that may
 * appear inside one. None of these run other code, read a variable some other way, yield, or leave the loop early,
 * so nothing can tell that a variable's value is in a local until the loop ends.
 */
const PROMOTABLE_LOOPS = new Set<Block['opcode']>([StackOpcode.CONTROL_REPEAT, StackOpcode.CONTROL_WHILE, StackOpcode.CONTROL_FOR]);
const PROMOTION_SAFE_STACK = new Set<Block['opcode']>([
    StackOpcode.NOP,
    StackOpcode.CONTROL_IF_ELSE,
    StackOpcode.CONTROL_REPEAT,
    StackOpcode.CONTROL_WHILE,
    StackOpcode.CONTROL_FOR,
    StackOpcode.VAR_SET,
    StackOpcode.LIST_ADD,
    StackOpcode.LIST_INSERT,
    StackOpcode.LIST_REPLACE,
    StackOpcode.LIST_DELETE,
    StackOpcode.LIST_DELETE_ALL
]);
const PROMOTION_SAFE_INPUT = new Set<Input['opcode']>([
    InputOpcode.CONSTANT,
    InputOpcode.CAST_NUMBER,
    InputOpcode.CAST_NUMBER_INDEX,
    InputOpcode.CAST_NUMBER_OR_NAN,
    InputOpcode.CAST_STRING,
    InputOpcode.CAST_BOOLEAN,
    InputOpcode.CAST_COLOR,
    InputOpcode.VAR_GET,
    InputOpcode.LIST_GET,
    InputOpcode.LIST_LENGTH,
    InputOpcode.LIST_CONTAINS,
    InputOpcode.LIST_INDEX_OF,
    InputOpcode.LIST_CONTENTS,
    InputOpcode.PROCEDURE_ARGUMENT,
    InputOpcode.MOTION_X_GET,
    InputOpcode.MOTION_Y_GET,
    InputOpcode.MOTION_DIRECTION_GET,
    InputOpcode.LOOKS_SIZE_GET,
    InputOpcode.LOOKS_COSTUME_NUMBER,
    InputOpcode.LOOKS_BACKDROP_NUMBER,
    InputOpcode.SENSING_TIMER_GET,
    InputOpcode.SENSING_TIME_DAYS_SINCE_2000,
    InputOpcode.SENSING_MOUSE_X,
    InputOpcode.SENSING_MOUSE_Y,
    InputOpcode.SENSING_MOUSE_DOWN,
    InputOpcode.SENSING_KEY_DOWN,
    ...Object.values(InputOpcode).filter(opcode => opcode.startsWith('op.'))
]);

/**
 * Variable pool used for factory function names.
 */
const factoryNameVariablePool = new VariablePool('factory');

/**
 * Variable pool used for generated functions (non-generator)
 */
const functionNameVariablePool = new VariablePool('fun');

/**
 * Variable pool used for generated generator functions.
 */
const generatorNameVariablePool = new VariablePool('gen');

/**
 * JavaScript operator precedence of generated expressions. Higher binds tighter. An expression is
 * only parenthesized when it lands somewhere that needs it to bind tighter than it does.
 * @readonly
 * @enum {number}
 */
const Precedence = {
    LOWEST: 0,
    YIELD: 2,
    CONDITIONAL: 3,
    NULLISH: 3,
    OR: 4,
    AND: 5,
    BITWISE_OR: 6,
    EQUALITY: 9,
    RELATIONAL: 10,
    SHIFT: 11,
    ADDITIVE: 12,
    MULTIPLICATIVE: 13,
    EXPONENT: 14,
    UNARY: 15,
    CALL: 17
};

/**
 * @typedef Expression
 * @property {string} js Source of the expression.
 * @property {Precedence} precedence How tightly the outermost operator of the source binds.
 */

/**
 * @param {string} js
 * @param {Precedence} precedence
 * @returns {Expression}
 */
const expression = (js: string, precedence: number) => ({js, precedence});

/**
 * @param {string} js A literal, identifier, member chain or call: never needs parentheses.
 * @returns {Expression}
 */
const primary = (js: string) => expression(js, Precedence.CALL);

/**
 * @param {string} js A conditional expression without its outer parentheses.
 * @returns {Expression}
 */
const conditional = (js: string) => expression(js, Precedence.CONDITIONAL);

/**
 * @param {string} left Already parenthesized as the operator needs.
 * @param {string} operator
 * @param {string} right Already parenthesized as the operator needs.
 * @param {Precedence} precedence Precedence of the operator.
 * @returns {Expression}
 */
const binary = (left: string, operator: string, right: string, precedence: number) => expression(`${left} ${operator} ${right}`, precedence);

/**
 * @param {string} operand Already bound at least as tightly as a unary operator.
 * @returns {Expression}
 */
const unaryPlus = (operand: string) => expression(operand.startsWith('+') ? `+(${operand})` : `+${operand}`, Precedence.UNARY);

/**
 * @param {string} js A comparison to negate as a whole.
 * @returns {Expression}
 */
const unaryNot = (js: string) => expression(`!(${js})`, Precedence.UNARY);

/**
 * @param {number} value
 * @returns {Expression}
 */
const numberLiteral = (value: number) => {
    const js = Object.is(value, -0) ? '-0' : value.toString();
    return expression(js, js.startsWith('-') ? Precedence.UNARY : Precedence.CALL);
};

/**
 * Source written by something other than this generator, such as an extension's compiler, binds
 * however it happens to bind. Treat it as a primary only when nothing outside brackets or quotes
 * could be an operator.
 * @param {string} js
 * @returns {Expression}
 */
const SEARCHING_INPUTS = new Set<Input['opcode']>([
    InputOpcode.LIST_CONTAINS,
    InputOpcode.LIST_INDEX_OF,
    InputOpcode.PROCEDURE_CALL
]);

const mayRunListSearch = (value: unknown): boolean => {
    if (isArray(value)) return value.some(mayRunListSearch);
    if (!(value instanceof IntermediateInput)) return false;
    return SEARCHING_INPUTS.has(value.opcode) || Object.values(value.inputs).some(mayRunListSearch);
};

const foreign = (js: string) => {
    let depth = 0;
    let quote: string | null = null;
    for (let i = 0; i < js.length; i++) {
        const character = js[i];
        if (quote) {
            if (character === '\\') {
                i++;
            } else if (character === quote) {
                quote = null;
            }
        } else if (character === '"' || character === "'" || character === '`') {
            quote = character;
        } else if (character === '(' || character === '[' || character === '{') {
            depth++;
        } else if (character === ')' || character === ']' || character === '}') {
            depth--;
        } else if (depth === 0 && !/[\w$.]/.test(character)) {
            return expression(js, Precedence.LOWEST);
        }
    }
    return primary(js);
};

/**
 * @param {IntermediateInput} input
 * @returns {boolean} true if the input is a literal below zero (not -0).
 */
const isNegativeConstant = (input: Input): input is Input & {inputs: {value: number}} => input.opcode === InputOpcode.CONSTANT &&
    typeof input.inputs.value === 'number' && input.inputs.value < 0;

const isSafeInputForEqualsOptimization = (input: Input, other: Input) => {
    // Only optimize constants
    if (input.opcode !== InputOpcode.CONSTANT) return false;
    // Only optimize when the constant can always be thought of as a number
    if (input.isAlwaysType(InputType.NUMBER) || input.isAlwaysType(InputType.STRING_NUM)) {
        if (other.isSometimesType(InputType.NUMBER_NAN | InputType.STRING_NAN | InputType.BOOLEAN_INTERPRETABLE)) {
            // Never optimize 0 if the other input can be NaN, '' or a boolean.
            // eg. if '< 0 = "" >' was optimized it would turn into `0 === +""`,
            //  which would be true even though Scratch would return false.
            return (numeric(input.inputs.value)) !== 0;
        }
        return true;
    }
    return false;
};

/**
 * A frame contains some information about the current substack being compiled.
 */
class Frame {
    isLoop: boolean;
    isLastBlock: boolean;

    constructor (isLoop: boolean) {
        /**
         * Whether the current stack runs in a loop (while, for)
         * @type {boolean}
         * @readonly
         */
        this.isLoop = isLoop;

        /**
         * Whether the current block is the last block in the stack.
         * @type {boolean}
         */
        this.isLastBlock = false;
    }
}

const rethrowRetire = (error: string) => `if (${error} === ${jsexecute.RETIRE_MAGIC}) throw ${error};`;

class JSGenerator {
    static testingApparatus: {report (generator: JSGenerator, source: string): void} | null;
    static unstable_exports: typeof unstableExports;
    static PROMOTION_SAFE_INPUT: typeof PROMOTION_SAFE_INPUT;
    script: Script;
    ir: Representation;
    target: CompilerTarget;
    source: string;
    isWarp: boolean;
    isProcedure: boolean;
    warpTimer: boolean;
    frames: Frame[];
    currentFrame: Frame | null | undefined;
    localVariables: VariablePool;
    _setupVariablesPool: VariablePool;
    _setupVariables: Record<string, string>;
    descendedIntoModulo: boolean;
    expressionTempVariables: string[];
    promotedVariables: Map<string, string> | null;
    promotionLoop: Block | null;
    promotionStore: string;
    reuseLocals: Map<Reuse, string>;
    reuseLoaded: Map<string, string> | null;
    isInHat: boolean;
    debug: boolean;
    sampler: Sampler | null;
    currentSamplerLocation: number;
    oldCompilerStub: InstanceType<typeof oldCompilerCompatibility.JSGeneratorStub>;

    /**
     * @param {IntermediateScript} script
     * @param {IntermediateRepresentation} ir
     * @param {import("../sprites/rendered-target")} target
     */
    constructor (script: Script, ir: Representation, target: CompilerTarget) {
        this.script = script;
        this.ir = ir;
        this.target = target;
        this.source = '';

        this.isWarp = script.isWarp;
        this.isProcedure = script.isProcedure;
        this.warpTimer = script.warpTimer;

        /**
         * Stack of frames, most recent is last item.
         * @type {Frame[]}
         */
        this.frames = [];

        /**
         * The current Frame.
         * @type {Frame?}
         */
        this.currentFrame = null;

        this.localVariables = new VariablePool('a');
        this._setupVariablesPool = new VariablePool('b');
        this._setupVariables = {};

        this.descendedIntoModulo = false;
        this.expressionTempVariables = [];

        /**
         * While compiling a loop whose variables are kept in locals: the local for each variable reference.
         * @type {Map<string, string>|null}
         */
        this.promotedVariables = null;
        /**
         * The outermost loop whose variables are in locals, and the JS that stores the ones it sets back into them.
         * @type {IntermediateStackBlock|null}
         */
        this.promotionLoop = null;
        this.promotionStore = '';
        this.reuseLocals = new Map<Reuse, string>();
        this.reuseLoaded = null;
        this.isInHat = false;

        this.debug = this.target.runtime.debug;

        const sampler = this.target.runtime.sampler;
        this.sampler = sampler.enableCommands ? sampler : null;
        this.currentSamplerLocation = -1;

        this.oldCompilerStub = new oldCompilerCompatibility.JSGeneratorStub(this);
    }

    /**
     * Enter a new frame
     * @param {Frame} frame New frame.
     */
    pushFrame (frame: Frame) {
        this.frames.push(frame);
        this.currentFrame = frame;
    }

    /**
     * Exit the current frame
     */
    popFrame () {
        this.frames.pop();
        this.currentFrame = this.frames[this.frames.length - 1];
    }

    /**
     * @returns {boolean} true if the current block is the last command of a loop
     */
    isLastBlockInLoop () {
        for (let i = this.frames.length - 1; i >= 0; i--) {
            const frame = this.frames[i];
            if (!frame.isLastBlock) {
                return false;
            }
            if (frame.isLoop) {
                return true;
            }
        }
        return false;
    }

    /**
     * @param {IntermediateInput} block Input node to compile.
     * @returns {string} Compiled input. Safe to splice into any expression.
     */
    descendInput (block: Input): string {
        return this.descendInputAt(block, Precedence.UNARY);
    }

    /**
     * @param {IntermediateInput} block Input node to compile.
     * @param {number} minimumPrecedence How tightly the surrounding source needs the input to bind.
     * @returns {string} Compiled input, parenthesized only if it binds looser than required.
     */
    descendInputAt (block: Input, minimumPrecedence: number): string {
        const {js, precedence} = this.descendInputExpression(block);
        return precedence < minimumPrecedence ? `(${js})` : js;
    }

    /**
     * @param {IntermediateInput} block A boolean input.
     * @returns {string} Source for the opposite of the input.
     */
    descendNegated (block: Input) {
        if (block.opcode === InputOpcode.OP_NOT) {
            return this.descendInputAt(required(block.inputs.operand), Precedence.LOWEST);
        }
        return `!${this.descendInputAt(block, Precedence.UNARY)}`;
    }

    /**
     * @param {IntermediateInput} block An input to compare case-insensitively.
     * @returns {string} The input lowercased, done now if it is a literal.
     */
    descendLowercased (block: Input) {
        const input = block.toType(InputType.STRING);
        if (input.opcode === InputOpcode.CONSTANT) {
            return `"${sanitize(String(input.inputs.value).toLowerCase())}"`;
        }
        return `${this.descendInputAt(input, Precedence.CALL)}.toLowerCase()`;
    }

    descendListGet (node: Inputs, asNumber: boolean) {
        const list = this.referenceVariable(required(node.list));
        const index = reporter(node.index);
        if (environment.supportsNullishCoalescing) {
            let position: string | undefined;
            if (index.isAlwaysType(InputType.NUMBER_INTERPRETABLE | InputType.NUMBER_NAN)) {
                position = this.descendInputAt(index.toType(InputType.NUMBER_INDEX), Precedence.ADDITIVE);
            } else if (index.isConstant('last')) {
                position = `${list}.value.length`;
            }
            if (position) {
                const item = `${list}.value[${position} - 1]`;
                return asNumber ? primary(item) : expression(`${item} ?? ""`, Precedence.NULLISH);
            }
        }
        return primary(`listGet(${list}.value, ${this.descendInputAt(index, Precedence.LOWEST)})`);
    }

    /**
     * @param {IntermediateInput} block Input node to compile.
     * @returns {Expression} Compiled input and how tightly it binds.
     */
    descendInputExpression (block: Input): Expression {
        if (block.reuse) {
            const local = this.reuseLocal(block.reuse);
            if (local) return primary(local);
        }
        const node = block.inputs;
        const at = (input: Operand, precedence: number) => this.descendInputAt(reporter(input), precedence);
        const argument = (input: Operand) => this.descendInputAt(reporter(input), Precedence.LOWEST);

        switch (block.opcode) {
        case InputOpcode.NOP:
            return primary(`""`);

        case InputOpcode.PROCEDURE_ARGUMENT:
            return primary(`p${node.index}`);

        case InputOpcode.ADDON_CALL:
            return node.yields ?
                expression(this.descendAddonCall(node), Precedence.YIELD) :
                primary(this.descendAddonCall(node));

        case InputOpcode.CAST_BOOLEAN:
            return primary(`toBoolean(${argument(node.target)})`);
        case InputOpcode.CAST_NUMBER: {
            const target = required(node.target);
            if (target.isAlwaysType(InputType.BOOLEAN)) {
                return unaryPlus(at(target, Precedence.UNARY));
            }
            const temp = this.localVariables.next();
            this.expressionTempVariables.push(temp);
            if (target.isAlwaysType(InputType.NUMBER_OR_NAN)) {
                const value = at(target, Precedence.LOWEST);
                return expression(`(${temp} = ${value}) === ${temp} ? ${temp} : 0`, Precedence.CONDITIONAL);
            }
            const input = target.opcode === InputOpcode.LIST_GET ?
                this.descendListGet(target.inputs, true).js : at(target, Precedence.UNARY);
            const value = unaryPlus(input).js;
            return expression(`(${temp} = ${value}) === ${temp} ? ${temp} : 0`, Precedence.CONDITIONAL);
        }
        case InputOpcode.CAST_NUMBER_OR_NAN:
            return unaryPlus(at(node.target, Precedence.UNARY));
        case InputOpcode.CAST_NUMBER_INDEX:
            return primary(`Math.floor(${argument(required(node.target).toType(InputType.NUMBER_OR_NAN))})`);
        case InputOpcode.CAST_STRING:
            return expression(`"" + ${at(node.target, Precedence.MULTIPLICATIVE)}`, Precedence.ADDITIVE);
        case InputOpcode.CAST_COLOR:
            return primary(`colorToList(${argument(node.target)})`);

        case InputOpcode.COMPATIBILITY_LAYER:
            // Compatibility layer inputs never use flags.
            return expression(this.generateCompatibilityLayerCall(node, false), Precedence.YIELD);

        case InputOpcode.OLD_COMPILER_COMPATIBILITY_LAYER:
            return foreign(`(globalState.listsMayHaveChanged(), ${
                this.oldCompilerStub.descendInputFromNewCompiler(block)})`);

        case InputOpcode.EXTENSION:
            return foreign(`(globalState.listsMayHaveChanged(), ${this.generateExtensionCompilerSource(node)})`);

        case InputOpcode.RAW_SOURCE: {
            // Parenthesized so casts and operators cannot rebind the spliced expression.
            // ("" + a + 1) would concatenate; ("" + (a + 1)) adds first, like the old compiler.
            const source = this.generateRawSource(required(node.fragments));
            return primary(source === '' ? source : `(${source})`);
        }

        case InputOpcode.CONSTANT:
            if (block.isAlwaysType(InputType.NUMBER_OR_NAN)) {
                if (typeof node.value !== 'number') throw new Error(`JS: '${block.type}' type constant had ${typeof node.value} type value. Expected number.`);
                return numberLiteral(node.value);
            } else if (block.isAlwaysType(InputType.BOOLEAN)) {
                if (typeof node.value !== 'boolean') throw new Error(`JS: '${block.type}' type constant had ${typeof node.value} type value. Expected boolean.`);
                return primary(required(node.value).toString());
            } else if (block.isAlwaysType(InputType.COLOR)) {
                if (!Array.isArray(node.value)) throw new Error(`JS: '${block.type}' type constant was not an array.`);
                if (node.value.length !== 3) throw new Error(`JS: '${block.type}' type constant had an array of length '${node.value.length}'. Expected 3.`);
                for (let i = 0; i < 3; i++) {
                    if (typeof node.value[i] !== 'number') {
                        throw new Error(`JS: '${block.type}' type constant element ${i} had a value of type '${node.value[i]}'. Expected number.`);
                    }
                }
                return primary(`[${node.value[0]},${node.value[1]},${node.value[2]}]`);
            } else if (block.isSometimesType(InputType.STRING)) {
                return primary(`"${sanitize(required(node.value).toString())}"`);
            } throw new Error(`JS: Unknown constant input type '${block.type}'.`);

        case InputOpcode.SENSING_KEY_DOWN:
            return primary(`runtime.ioDevices.keyboard.getKeyIsDown(${argument(node.key)})`);

        case InputOpcode.LIST_CONTAINS:
            return primary(`listContains(${this.referenceVariable(required(node.list))}, ${argument(node.item)})`);
        case InputOpcode.LIST_CONTENTS:
            return primary(`listContents(${this.referenceVariable(required(node.list))})`);
        case InputOpcode.LIST_GET:
            return this.descendListGet(node, false);
        case InputOpcode.LIST_INDEX_OF:
            return primary(`listIndexOf(${this.referenceVariable(required(node.list))}, ${argument(node.item)})`);
        case InputOpcode.LIST_LENGTH:
            return primary(`${this.referenceVariable(required(node.list))}.value.length`);
        case InputOpcode.LIST_AS:
            return primary(required(node.format).toUpperCase() === 'JSON' ?
                `JSON.stringify(${this.referenceVariable(required(node.list))}.value)` :
                `${this.referenceVariable(required(node.list))}.value.join(", ")`);

        case InputOpcode.LOOKS_SIZE_GET:
            return primary('Math.round(target.size)');
        case InputOpcode.LOOKS_BACKDROP_NAME:
            return primary('stage.getCostumes()[stage.currentCostume].name');
        case InputOpcode.LOOKS_BACKDROP_NUMBER:
            return expression('stage.currentCostume + 1', Precedence.ADDITIVE);
        case InputOpcode.LOOKS_COSTUME_NAME:
            return primary('target.getCostumes()[target.currentCostume].name');
        case InputOpcode.LOOKS_COSTUME_NUMBER:
            return expression('target.currentCostume + 1', Precedence.ADDITIVE);
        case InputOpcode.LOOKS_COSTUMES:
            return primary('JSON.stringify(target.getCostumes().map(costume => costume.name))');

        case InputOpcode.MOTION_DIRECTION_GET:
            return primary('target.direction');
        case InputOpcode.MOTION_X_GET:
            return primary('limitPrecision(target.x)');
        case InputOpcode.MOTION_Y_GET:
            return primary('limitPrecision(target.y)');

        case InputOpcode.SENSING_MOUSE_DOWN:
            return primary('runtime.ioDevices.mouse.getIsDown()');
        case InputOpcode.SENSING_MOUSE_X:
            return primary('runtime.ioDevices.mouse.getScratchX()');
        case InputOpcode.SENSING_MOUSE_Y:
            return primary('runtime.ioDevices.mouse.getScratchY()');

        case InputOpcode.OP_ABS:
            return primary(`Math.abs(${argument(node.value)})`);
        case InputOpcode.OP_ACOS:
            return expression(`Math.acos(${argument(node.value)}) * 180 / Math.PI`, Precedence.MULTIPLICATIVE);
        case InputOpcode.OP_ADD: {
            const right = required(node.right);
            if (isNegativeConstant(right)) {
                // x + -1 reads as x - 1, and IEEE addition of a negated value is subtraction.
                return binary(at(node.left, Precedence.ADDITIVE), '-', numberLiteral(-right.inputs.value).js, Precedence.ADDITIVE);
            }
            return binary(at(node.left, Precedence.ADDITIVE), '+', at(node.right, Precedence.MULTIPLICATIVE), Precedence.ADDITIVE);
        }
        case InputOpcode.OP_AND:
            return binary(at(node.left, Precedence.AND), '&&', at(node.right, Precedence.BITWISE_OR), Precedence.AND);
        case InputOpcode.OP_ASIN:
            return expression(`Math.asin(${argument(node.value)}) * 180 / Math.PI`, Precedence.MULTIPLICATIVE);
        case InputOpcode.OP_ATAN:
            return expression(`Math.atan(${argument(node.value)}) * 180 / Math.PI`, Precedence.MULTIPLICATIVE);
        case InputOpcode.OP_CEILING:
            return primary(`Math.ceil(${argument(node.value)})`);
        case InputOpcode.OP_CONTAINS:
            return expression(
                `${this.descendLowercased(reporter(node.string))}.indexOf(${this.descendLowercased(reporter(node.contains))}) !== -1`,
                Precedence.EQUALITY
            );
        case InputOpcode.OP_COS:
            return primary(`trigCos(${argument(node.value)})`);
        case InputOpcode.OP_DIVIDE:
            return binary(at(node.left, Precedence.MULTIPLICATIVE), '/', at(node.right, Precedence.EXPONENT), Precedence.MULTIPLICATIVE);
        case InputOpcode.OP_EQUALS: {
            const left = required(node.left);
            const right = required(node.right);

            // When either operand is known to never be a number, only use string comparison to avoid all number parsing.
            if (!left.isSometimesType(InputType.NUMBER_INTERPRETABLE) || !right.isSometimesType(InputType.NUMBER_INTERPRETABLE)) {
                return binary(this.descendLowercased(left), '===', this.descendLowercased(right), Precedence.EQUALITY);
            }
            // When both operands are known to be numbers, we can use ===
            if (left.isAlwaysType(InputType.NUMBER_INTERPRETABLE) && right.isAlwaysType(InputType.NUMBER_INTERPRETABLE)) {
                return binary(at(left.toType(InputType.NUMBER), Precedence.EQUALITY), '===', at(right.toType(InputType.NUMBER), Precedence.RELATIONAL), Precedence.EQUALITY);
            }
            // In certain conditions, we can use === when one of the operands is known to be a safe number.
            if (isSafeInputForEqualsOptimization(left, right) || isSafeInputForEqualsOptimization(right, left)) {
                return binary(at(left.toType(InputType.NUMBER), Precedence.EQUALITY), '===', at(right.toType(InputType.NUMBER), Precedence.RELATIONAL), Precedence.EQUALITY);
            }
            // No compile-time optimizations possible - use fallback method.
            return primary(`compareEqual(${argument(left)}, ${argument(right)})`);
        }
        case InputOpcode.OP_POW_E:
            return primary(`Math.exp(${argument(node.value)})`);
        case InputOpcode.OP_FLOOR:
            return primary(`Math.floor(${argument(node.value)})`);
        case InputOpcode.OP_GREATER: {
            const left = required(node.left);
            const right = required(node.right);
            // When the left operand is a number and the right operand is a number or NaN, we can use >
            if (left.isAlwaysType(InputType.NUMBER_INTERPRETABLE) && right.isAlwaysType(InputType.NUMBER_INTERPRETABLE | InputType.NUMBER_NAN)) {
                return binary(at(left.toType(InputType.NUMBER), Precedence.RELATIONAL), '>', at(right.toType(InputType.NUMBER_OR_NAN), Precedence.SHIFT), Precedence.RELATIONAL);
            }
            // When the left operand is a number or NaN and the right operand is a number, we can negate <=
            if (left.isAlwaysType(InputType.NUMBER_INTERPRETABLE | InputType.NUMBER_NAN) && right.isAlwaysType(InputType.NUMBER_INTERPRETABLE)) {
                return unaryNot(`${at(left.toType(InputType.NUMBER_OR_NAN), Precedence.RELATIONAL)} <= ${at(right.toType(InputType.NUMBER), Precedence.SHIFT)}`);
            }
            // When either operand is known to never be a number, avoid all number parsing.
            if (!left.isSometimesType(InputType.NUMBER_INTERPRETABLE) || !right.isSometimesType(InputType.NUMBER_INTERPRETABLE)) {
                return binary(this.descendLowercased(left), '>', this.descendLowercased(right), Precedence.RELATIONAL);
            }
            // No compile-time optimizations possible - use fallback method.
            return primary(`compareGreaterThan(${argument(left)}, ${argument(right)})`);
        }
        case InputOpcode.OP_JOIN: {
            // The left side is already a string, so + stringifies the right side exactly like "" + x would.
            const operand = required(node.right);
            const right = operand.opcode === InputOpcode.CAST_STRING && !operand.reuse ? operand.inputs.target : operand;
            return binary(at(node.left, Precedence.ADDITIVE), '+', at(right, Precedence.MULTIPLICATIVE), Precedence.ADDITIVE);
        }
        case InputOpcode.OP_LENGTH:
            return primary(`${at(node.string, Precedence.CALL)}.length`);
        case InputOpcode.OP_LESS: {
            const left = required(node.left);
            const right = required(node.right);
            // When the left operand is a number or NaN and the right operand is a number, we can use <
            if (left.isAlwaysType(InputType.NUMBER_INTERPRETABLE | InputType.NUMBER_NAN) && right.isAlwaysType(InputType.NUMBER_INTERPRETABLE)) {
                return binary(at(left.toType(InputType.NUMBER_OR_NAN), Precedence.RELATIONAL), '<', at(right.toType(InputType.NUMBER), Precedence.SHIFT), Precedence.RELATIONAL);
            }
            // When the left operand is a number and the right operand is a number or NaN, we can negate >=
            if (left.isAlwaysType(InputType.NUMBER_INTERPRETABLE) && right.isAlwaysType(InputType.NUMBER_INTERPRETABLE | InputType.NUMBER_NAN)) {
                return unaryNot(`${at(left.toType(InputType.NUMBER), Precedence.RELATIONAL)} >= ${at(right.toType(InputType.NUMBER_OR_NAN), Precedence.SHIFT)}`);
            }
            // When either operand is known to never be a number, avoid all number parsing.
            if (!left.isSometimesType(InputType.NUMBER_INTERPRETABLE) || !right.isSometimesType(InputType.NUMBER_INTERPRETABLE)) {
                return binary(this.descendLowercased(left), '<', this.descendLowercased(right), Precedence.RELATIONAL);
            }
            // No compile-time optimizations possible - use fallback method.
            return primary(`compareLessThan(${argument(left)}, ${argument(right)})`);
        }
        case InputOpcode.OP_LETTER_OF:
            return expression(
                `${at(node.string, Precedence.CALL)}[${at(node.letter, Precedence.ADDITIVE)} - 1] || ""`,
                Precedence.OR
            );
        case InputOpcode.OP_LETTERS_OF:
            return primary(`${at(node.string, Precedence.CALL)}.substring(${at(node.start, Precedence.ADDITIVE)} - 1, ${argument(node.end)})`);
        case InputOpcode.OP_INDEX_OF:
            return expression(
                `${this.descendLowercased(reporter(node.string))}.indexOf(${this.descendLowercased(reporter(node.substring))}) + 1`,
                Precedence.ADDITIVE
            );
        case InputOpcode.OP_CHANGE_CASE:
            return primary(`${at(node.string, Precedence.CALL)}.${node.upper ? 'toUpperCase' : 'toLowerCase'}()`);
        case InputOpcode.OP_REPEAT:
            return primary(`repeatString(${argument(node.string)}, ${argument(node.count)})`);
        case InputOpcode.OP_REPLACE:
            return primary(`replaceString(${argument(node.substring)}, ${argument(node.string)}, ${argument(node.replacement)})`);
        case InputOpcode.OP_TRIM:
            return primary(`${at(node.string, Precedence.CALL)}.trim()`);
        case InputOpcode.OP_LOG_E:
            return primary(`Math.log(${argument(node.value)})`);
        case InputOpcode.OP_LOG_10:
            return expression(`Math.log(${argument(node.value)}) / Math.LN10`, Precedence.MULTIPLICATIVE);
        case InputOpcode.OP_MOD: {
            this.descendedIntoModulo = true;
            if (required(node.right).opcode === InputOpcode.CONSTANT) {
                const modulus = numeric(required(node.right).inputs.value);
                const exponent = Math.round(Math.log2(modulus));
                if (exponent >= 0 && exponent <= 52 && 2 ** exponent === modulus) {
                    if (exponent <= 31 && !required(node.left).isSometimesType(InputType.NUMBER_FRACT)) {
                        const temp = this.localVariables.next();
                        this.expressionTempVariables.push(temp);
                        const masked = `(${temp} = ${argument(node.left)}) & ${modulus - 1}`;
                        return expression(`${masked} || ${temp} - ${temp}`, Precedence.OR);
                    }
                    return primary(`modP2(${argument(node.left)}, ${modulus})`);
                }
                if (Number.isFinite(modulus) && modulus !== 0) {
                    const temp = this.localVariables.next();
                    this.expressionTempVariables.push(temp);
                    const modulusSource = modulus < 0 ? `(${modulus})` : `${modulus}`;
                    const remainder = `(${temp} = ${at(node.left, Precedence.MULTIPLICATIVE)} % ${modulusSource})`;
                    return expression(`${remainder} / ${modulusSource} < 0 ? ${temp} + ${modulusSource} : ${temp}`, Precedence.CONDITIONAL);
                }
            }
            return primary(`mod(${argument(node.left)}, ${argument(node.right)})`);
        }
        case InputOpcode.OP_MULTIPLY:
            return binary(at(node.left, Precedence.MULTIPLICATIVE), '*', at(node.right, Precedence.EXPONENT), Precedence.MULTIPLICATIVE);
        case InputOpcode.OP_NOT:
            if (required(node.operand).opcode === InputOpcode.OP_NOT) {
                return this.descendInputExpression(required(required(node.operand).inputs.operand));
            }
            return expression(`!${at(node.operand, Precedence.UNARY)}`, Precedence.UNARY);
        case InputOpcode.OP_OR:
            return binary(at(node.left, Precedence.OR), '||', at(node.right, Precedence.AND), Precedence.OR);
        case InputOpcode.OP_RANDOM:
            if (node.useInts) {
                return primary(`randomInt(${argument(node.low)}, ${argument(node.high)})`);
            }
            if (node.useFloats) {
                return primary(`randomFloat(${argument(node.low)}, ${argument(node.high)})`);
            }
            return primary(`runtime.ext_scratch3_operators._random(${argument(node.low)}, ${argument(node.high)})`);
        case InputOpcode.OP_ROUND:
            return primary(`Math.round(${argument(node.value)})`);
        case InputOpcode.OP_SIN:
            return primary(`trigSin(${argument(node.value)})`);
        case InputOpcode.OP_SQRT:
            return primary(`Math.sqrt(${argument(node.value)})`);
        case InputOpcode.OP_SUBTRACT: {
            const right = required(node.right);
            if (isNegativeConstant(right)) {
                return binary(at(node.left, Precedence.ADDITIVE), '+', numberLiteral(-right.inputs.value).js, Precedence.ADDITIVE);
            }
            return binary(at(node.left, Precedence.ADDITIVE), '-', at(node.right, Precedence.MULTIPLICATIVE), Precedence.ADDITIVE);
        }
        case InputOpcode.OP_TAN:
            return primary(`tan(${argument(node.value)})`);
        case InputOpcode.OP_POW_10:
            return expression(`10 ** ${at(node.value, Precedence.EXPONENT)}`, Precedence.EXPONENT);

        case InputOpcode.PROCEDURE_CALL: {
            const procedureCode = node.code;
            const procedureVariant = required(node.variant);
            const procedureData = this.ir.procedures[procedureVariant];
            if (procedureData.stack === null) {
                // TODO still need to evaluate arguments for side effects
                return primary('""');
            }

            // Recursion makes this complicated because:
            //  - We need to yield *between* each call in the same command block
            //  - We need to evaluate arguments *before* that yield happens

            const procedureReference = `procedures["${sanitize(procedureVariant)}"]`;
            const args: string[] = [];
            if (!isArray(node.arguments)) throw new TypeError('Expected procedure arguments');
            for (const input of node.arguments) {
                args.push(argument(input));
            }
            const joinedArgs = args.join(', ');

            const yieldForRecursion = !this.isWarp && procedureCode === this.script.procedureCode;
            const yieldForHat = this.isInHat;
            if (yieldForRecursion || yieldForHat) {
                const runtimeFunction = procedureData.yields ? 'yieldThenCallGenerator' : 'yieldThenCall';
                return expression(`yield* ${runtimeFunction}(${procedureReference}, ${joinedArgs})`, Precedence.YIELD);
            }
            if (procedureData.yields) {
                return expression(`yield* ${procedureReference}(${joinedArgs})`, Precedence.YIELD);
            }
            return primary(`${procedureReference}(${joinedArgs})`);
        }
        case InputOpcode.SENSING_ANSWER:
            return primary(`runtime.ext_scratch3_sensing._answer`);
        case InputOpcode.SENSING_COLOR_TOUCHING_COLOR:
            return primary(`target.colorIsTouchingColor(${argument(node.target)}, ${argument(node.mask)})`);
        case InputOpcode.SENSING_TIME_DATE:
            return primary(`new Date().getDate()`);
        case InputOpcode.SENSING_TIME_WEEKDAY:
            return expression(`new Date().getDay() + 1`, Precedence.ADDITIVE);
        case InputOpcode.SENSING_TIME_DAYS_SINCE_2000:
            return primary('daysSince2000()');
        case InputOpcode.SENSING_DISTANCE:
            // TODO: on stages, this can be computed at compile time
            return primary(`distance(${argument(node.target)})`);
        case InputOpcode.SENSING_TIME_HOUR:
            return primary(`new Date().getHours()`);
        case InputOpcode.SENSING_TIME_MINUTE:
            return primary(`new Date().getMinutes()`);
        case InputOpcode.SENSING_TIME_MONTH:
            return expression(`new Date().getMonth() + 1`, Precedence.ADDITIVE);
        case InputOpcode.SENSING_OF:
            return primary(`runtime.ext_scratch3_sensing.getAttributeOf({OBJECT: ${argument(node.object)}, PROPERTY: "${sanitize(node.property)}" })`);
        case InputOpcode.SENSING_OF_VOLUME: {
            const targetRef = this.descendTargetReference(reporter(node.object));
            return conditional(`${targetRef} ? ${targetRef}.volume : 0`);
        } case InputOpcode.SENSING_OF_BACKDROP_NUMBER:
            return expression(`stage.currentCostume + 1`, Precedence.ADDITIVE);
        case InputOpcode.SENSING_OF_BACKDROP_NAME:
            return primary(`stage.getCostumes()[stage.currentCostume].name`);
        case InputOpcode.SENSING_OF_POS_X: {
            const targetRef = this.descendTargetReference(reporter(node.object));
            return conditional(`${targetRef} ? ${targetRef}.x : 0`);
        } case InputOpcode.SENSING_OF_POS_Y: {
            const targetRef = this.descendTargetReference(reporter(node.object));
            return conditional(`${targetRef} ? ${targetRef}.y : 0`);
        } case InputOpcode.SENSING_OF_DIRECTION: {
            const targetRef = this.descendTargetReference(reporter(node.object));
            return conditional(`${targetRef} ? ${targetRef}.direction : 0`);
        } case InputOpcode.SENSING_OF_COSTUME_NUMBER: {
            const targetRef = this.descendTargetReference(reporter(node.object));
            return conditional(`${targetRef} ? ${targetRef}.currentCostume + 1 : 0`);
        } case InputOpcode.SENSING_OF_COSTUME_NAME: {
            const targetRef = this.descendTargetReference(reporter(node.object));
            return conditional(`${targetRef} ? ${targetRef}.getCostumes()[${targetRef}.currentCostume].name : 0`);
        } case InputOpcode.SENSING_OF_SIZE: {
            const targetRef = this.descendTargetReference(reporter(node.object));
            return conditional(`${targetRef} ? ${targetRef}.size : 0`);
        } case InputOpcode.SENSING_OF_VAR: {
            const targetRef = this.descendTargetReference(reporter(node.object));
            const varRef = this.evaluateOnce(`${targetRef} && ${targetRef}.lookupVariableByNameAndType("${sanitize(node.property)}", "", true)`);
            return conditional(`${varRef} ? ${varRef}.value : 0`);
        } case InputOpcode.SENSING_TIME_SECOND:
            return primary(`new Date().getSeconds()`);
        case InputOpcode.SENSING_TOUCHING_OBJECT:
            return primary(`target.isTouchingObject(${argument(node.object)})`);
        case InputOpcode.SENSING_TOUCHING_COLOR:
            return primary(`target.isTouchingColor(${argument(node.color)})`);
        case InputOpcode.SENSING_USERNAME:
            return primary('runtime.ioDevices.userData.getUsername()');
        case InputOpcode.SENSING_TIME_YEAR:
            return primary(`new Date().getFullYear()`);

        case InputOpcode.SENSING_TIMER_GET:
            return primary('runtime.ioDevices.clock.projectTimer()');

        case InputOpcode.CONTROL_COUNTER:
            return primary('runtime.ext_scratch3_control._counter');

        case InputOpcode.TW_KEY_LAST_PRESSED:
            return primary('runtime.ioDevices.keyboard.getLastKeyPressed()');

        case InputOpcode.VAR_GET:
            return primary(this.variableValue(required(node.variable)));

        default:
            log.warn(`JS: Unknown input: ${block.opcode}`, node);
            throw new Error(`JS: Unknown input: ${block.opcode}`);
        }
    }

    /**
     * @param {IntermediateStackBlock} block Stacked block to compile.
     */
    descendStackedBlock (block: Block): void {
        if (this.promotedVariables === null && PROMOTABLE_LOOPS.has(block.opcode)) {
            const variables = this.findPromotableVariables(block);
            if (variables) {
                this.descendWithPromotedVariables(block, variables);
                return;
            }
        }
        const node = block.inputs;
        switch (block.opcode) {
        case StackOpcode.ADDON_CALL: {
            this.source += `${this.descendAddonCall(node, true)};\n`;
            break;
        }

        case StackOpcode.EXTENSION:
            this.source += `globalState.listsMayHaveChanged();\n{\n${this.generateExtensionCompilerSource(node)};\n}\n`;
            break;

        case StackOpcode.EXTENSION_CONTROL:
            this.source += `globalState.listsMayHaveChanged();\n{\n${this.generateExtensionControlSource(node)}\n}\n`;
            break;

        case StackOpcode.RAW_SOURCE:
            this.source += `${this.generateRawSource(required(node.fragments))}\n`;
            break;

        case StackOpcode.COMPATIBILITY_LAYER: {
            // If the last command in a loop returns a promise, immediately continue to the next iteration.
            // If you don't do this, the loop effectively yields twice per iteration and will run at half-speed.
            const isLastInLoop = this.isLastBlockInLoop();

            const blockType = node.blockType;
            if (blockType === BlockType.COMMAND || blockType === BlockType.HAT) {
                this.source += `${this.generateCompatibilityLayerCall(node, isLastInLoop, null, true)};\n`;
            } else if (blockType === BlockType.CONDITIONAL || blockType === BlockType.LOOP) {
                const branchVariable = this.localVariables.next();
                this.source += `const ${branchVariable} = createBranchInfo(${blockType === BlockType.LOOP});\n`;
                this.source += `while (${branchVariable}.branch = +(${this.generateCompatibilityLayerCall(node, false, branchVariable)})) {\n`;
                this.source += `switch (${branchVariable}.branch) {\n`;
                for (const index in node.substacks) {
                    this.source += `case ${+index}: {\n`;
                    this.descendStack(required(node.substacks)[index], new Frame(false));
                    this.source += `break;\n`;
                    this.source += `}\n`; // close case
                }
                this.source += '}\n'; // close switch
                this.source += `if (!${branchVariable}.isLoop) break;\n`;
                this.yieldLoop();
                this.source += '}\n'; // close while
            } else {
                throw new Error(`Unknown block type: ${blockType}`);
            }

            if (isLastInLoop) {
                this.source += 'if (hasResumedFromPromise) {hasResumedFromPromise = false;continue;}\n';
            }
            break;
        }

        case InputOpcode.OLD_COMPILER_COMPATIBILITY_LAYER:
            this.source += 'globalState.listsMayHaveChanged();\n';
            return this.oldCompilerStub.descendStackedBlockFromNewCompiler(block);

        case StackOpcode.HAT_EDGE:
            this.isInHat = true;
            this.source += '{\n';
            // For exact Scratch parity, evaluate the input before checking old edge state.
            // Can matter if the input is not instantly evaluated.
            this.source += `const resolvedValue = ${this.descendInputAt(required(node.condition), Precedence.LOWEST)};\n`;
            this.source += `const id = "${sanitize(node.id)}";\n`;
            this.source += 'const hasOldEdgeValue = target.hasEdgeActivatedValue(id);\n';
            this.source += `const oldEdgeValue = target.updateEdgeActivatedValue(id, resolvedValue);\n`;
            this.source += `const edgeWasActivated = hasOldEdgeValue ? (!oldEdgeValue && resolvedValue) : resolvedValue;\n`;
            this.source += `if (!edgeWasActivated) {\n`;
            this.retire();
            this.source += '}\n';
            this.source += 'yield;\n';
            this.source += '}\n';
            this.isInHat = false;
            break;

        case StackOpcode.HAT_PREDICATE:
            this.isInHat = true;
            this.source += `if (${this.descendNegated(required(node.condition))}) {\n`;
            this.retire();
            this.source += '}\n';
            this.source += 'yield;\n';
            this.isInHat = false;
            break;

        case StackOpcode.CONTROL_CLONE_CREATE:
            this.source += `runtime.ext_scratch3_control._createClone(${this.descendInputAt(required(node.target), Precedence.LOWEST)}, target);\n`;
            break;
        case StackOpcode.CONTROL_CLONE_DELETE:
            this.source += 'if (!target.isOriginal) {\n';
            this.source += '  runtime.disposeTarget(target);\n';
            this.source += '  runtime.stopForTarget(target);\n';
            this.retire();
            this.source += '}\n';
            break;
        case StackOpcode.CONTROL_FOR: {
            const index = this.localVariables.next();
            this.source += `var ${index} = 0; `;
            this.source += `while (${index} < ${this.descendInputAt(required(node.count), Precedence.SHIFT)}) { `;
            this.source += `${index}++; `;
            this.source += `${this.variableValue(required(node.variable))} = ${index};\n`;
            this.descendStack(required(node.do), new Frame(true));
            this.storePromotedVariables(block);
            this.yieldLoop();
            this.source += '}\n';
            break;
        }
        case StackOpcode.CONTROL_IF_ELSE:
            if (required(node.whenTrue).blocks.length === 0 && required(node.whenFalse).blocks.length !== 0) {
                // An empty "then" reads better as a negated condition than as an empty block.
                this.source += `if (${this.descendNegated(required(node.condition))}) {\n`;
                this.descendStack(required(node.whenFalse), new Frame(false));
                this.source += `}\n`;
                break;
            }
            this.source += `if (${this.descendInputAt(required(node.condition), Precedence.LOWEST)}) {\n`;
            this.descendStack(required(node.whenTrue), new Frame(false));
            // only add the else branch if it won't be empty
            // this makes scripts have a bit less useless noise in them
            if (required(node.whenFalse).blocks.length) {
                this.source += `} else {\n`;
                this.descendStack(required(node.whenFalse), new Frame(false));
            }
            this.source += `}\n`;
            break;
        case StackOpcode.CONTROL_SWITCH:
            this.source += `switch (${this.descendInputAt(reporter(node.value), Precedence.LOWEST)}) {\n`;
            this.descendStack(required(node.do), new Frame(false));
            this.source += `}\n`;
            break;
        case StackOpcode.CONTROL_CASE:
            this.source += `case ${this.descendInputAt(reporter(node.value), Precedence.LOWEST)}: {\n`;
            this.descendStack(required(node.do), new Frame(false));
            this.source += 'break; }\n';
            break;
        case StackOpcode.CONTROL_DEFAULT:
            this.source += 'default:\n';
            this.descendStack(required(node.do), new Frame(false));
            break;
        case StackOpcode.CONTROL_BREAK:
            this.source += 'break;\n';
            break;
        case StackOpcode.CONTROL_CASE_FALLTHROUGH:
            this.source += `case ${this.descendInputAt(reporter(node.value), Precedence.LOWEST)}:\n`;
            break;
        case StackOpcode.CONTROL_REPEAT: {
            const i = this.localVariables.next();
            if (required(node.times).isAlwaysType(InputType.NUMBER_INT | InputType.NUMBER_INF)) {
                this.source += `for (var ${i} = ${this.descendInputAt(required(node.times), Precedence.LOWEST)}; ${i} > 0; ${i}--) {\n`;
            } else {
                this.source += `for (var ${i} = ${this.descendInputAt(required(node.times), Precedence.LOWEST)}; ${i} >= 0.5; ${i}--) {\n`;
            }
            this.descendStack(required(node.do), new Frame(true));
            this.storePromotedVariables(block);
            this.yieldLoop();
            this.source += `}\n`;
            break;
        }
        case StackOpcode.CONTROL_STOP_ALL:
            this.source += 'runtime.stopAll();\n';
            this.retire();
            break;
        case StackOpcode.CONTROL_STOP_OTHERS:
            this.source += 'runtime.stopForTarget(target, thread);\n';
            break;
        case StackOpcode.CONTROL_STOP_SCRIPT:
            this.stopScript();
            break;
        case StackOpcode.CONTROL_WAIT: {
            const duration = this.localVariables.next();
            this.source += `thread.timer = timer();\n`;
            this.source += `var ${duration} = Math.max(0, 1000 * ${this.descendInputAt(reporter(node.seconds), Precedence.EXPONENT)});\n`;
            this.requestRedraw();
            // always yield at least once, even on 0 second durations
            this.yieldNotWarp();
            this.source += `while (thread.timer.timeElapsed() < ${duration}) {\n`;
            this.yieldStuckOrNotWarp();
            this.source += '}\n';
            this.source += 'thread.timer = null;\n';
            break;
        }
        case StackOpcode.CONTROL_WAIT_UNTIL: {
            this.source += `while (${this.descendNegated(required(node.condition))}) {\n`;
            this.yieldStuckOrNotWarp();
            this.source += `}\n`;
            break;
        }
        case StackOpcode.CONTROL_WHILE:
            this.source += `while (${this.descendInputAt(required(node.condition), Precedence.LOWEST)}) {\n`;
            this.descendStack(required(node.do), new Frame(true));
            this.storePromotedVariables(block);
            if (node.warpTimer) {
                this.yieldStuckOrNotWarp();
            } else {
                this.yieldLoop();
            }
            this.source += `}\n`;
            break;
        case StackOpcode.CONTROL_CLEAR_COUNTER:
            this.source += 'runtime.ext_scratch3_control._counter = 0;\n';
            break;
        case StackOpcode.CONTORL_INCR_COUNTER:
            this.source += 'runtime.ext_scratch3_control._counter++;\n';
            break;

        case StackOpcode.EVENT_BROADCAST:
            this.source += `startHats("event_whenbroadcastreceived", { BROADCAST_OPTION: ${this.descendInputAt(reporter(node.broadcast), Precedence.LOWEST)} });\n`;
            break;
        case StackOpcode.EVENT_BROADCAST_AND_WAIT: {
            const started = this.localVariables.next();
            this.source += `var ${started} = startHats("event_whenbroadcastreceived", { BROADCAST_OPTION: ${this.descendInputAt(reporter(node.broadcast), Precedence.LOWEST)} });\n`;
            this.source += `while (threadsRunning(${started})) {\nyield;\n}\n`;
            this.yielded();
            break;
        }

        case StackOpcode.LIST_ADD: {
            const list = this.referenceVariable(required(node.list));
            this.source += `${list}.value.push(${this.descendInputAt(reporter(node.item), Precedence.LOWEST)});\n`;
            this.source += `${list}._monitorUpToDate = ${list}._monitorUpToDate > 1 ? 2 : false;\n`;
            break;
        }
        case StackOpcode.LIST_DELETE: {
            const list = this.referenceVariable(required(node.list));
            if (reporter(node.index).isConstant('last')) {
                this.source += `${list}.value.pop();\n`;
                this.source += `${list}._monitorUpToDate = false;\n`;
                break;
            }
            if (reporter(node.index).isConstant(1)) {
                this.source += `${list}.value.shift();\n`;
                this.source += `${list}._monitorUpToDate = false;\n`;
                break;
            }
            // do not need a special case for all as that is handled in IR generation (list.deleteAll)
            this.source += `listDelete(${list}, ${this.descendInputAt(reporter(node.index), Precedence.LOWEST)});\n`;
            break;
        }
        case StackOpcode.LIST_DELETE_ALL:
            this.source += `${this.referenceVariable(required(node.list))}.value = [];\n`;
            this.source += `${this.referenceVariable(required(node.list))}._searchIndex = null;\n`;
            break;
        case StackOpcode.LIST_HIDE:
            this.source += `runtime.monitorBlocks.changeBlock({ id: "${sanitize(required(node.list).id)}", element: "checkbox", value: false }, runtime);\n`;
            break;
        case StackOpcode.LIST_INSERT: {
            const list = this.referenceVariable(required(node.list));
            const item = this.descendInputAt(reporter(node.item), Precedence.LOWEST);
            if (reporter(node.index).isConstant(1)) {
                this.source += `${list}.value.unshift(${item});\n`;
                this.source += `${list}._monitorUpToDate = false;\n`;
                break;
            }
            this.source += `listInsert(${list}, ${this.descendInputAt(reporter(node.index), Precedence.LOWEST)}, ${item});\n`;
            break;
        }
        case StackOpcode.LIST_REPLACE: {
            const index = reporter(node.index);
            const replace = index.isAlwaysType(InputType.NUMBER_OR_NAN) ? 'replaceNumericItem' : 'listReplace';
            this.source += `${replace}(${this.referenceVariable(required(node.list))}, ${this.descendInputAt(index, Precedence.LOWEST)}, ${this.descendInputAt(reporter(node.item), Precedence.LOWEST)});\n`;
            break;
        }
        case StackOpcode.LIST_SHOW:
            this.source += `runtime.monitorBlocks.changeBlock({ id: "${sanitize(required(node.list).id)}", element: "checkbox", value: true }, runtime);\n`;
            break;
        case StackOpcode.LIST_SET_ARRAY:
            this.source += `try { ${this.referenceVariable(required(node.list))}.value = JSON.parse(${this.descendInputAt(reporter(node.array), Precedence.LOWEST)}); } catch (e) { ${rethrowRetire('e')} }\n`;
            break;

        case StackOpcode.LOOKS_LAYER_BACKWARD:
            if (!this.target.isStage) {
                this.source += `target.goBackwardLayers(${this.descendInputAt(reporter(node.layers), Precedence.LOWEST)});\n`;
            }
            break;
        case StackOpcode.LOOKS_EFFECT_CLEAR:
            this.source += 'target.clearEffects();\n';
            break;
        case StackOpcode.LOOKS_EFFECT_CHANGE:
            if (Object.prototype.hasOwnProperty.call(this.target.effects, required(node.effect))) {
                this.source += `target.setEffect("${sanitize(required(node.effect))}", runtime.ext_scratch3_looks.clampEffect("${sanitize(required(node.effect))}", ${this.descendInputAt(reporter(node.value), Precedence.ADDITIVE)} + target.effects["${sanitize(required(node.effect))}"]));\n`;
            }
            break;
        case StackOpcode.LOOKS_SIZE_CHANGE:
            this.source += `target.setSize(target.size + ${this.descendInputAt(reporter(node.size), Precedence.MULTIPLICATIVE)});\n`;
            break;
        case StackOpcode.LOOKS_LAYER_FORWARD:
            if (!this.target.isStage) {
                this.source += `target.goForwardLayers(${this.descendInputAt(reporter(node.layers), Precedence.LOWEST)});\n`;
            }
            break;
        case StackOpcode.LOOKS_LAYER_BACK:
            if (!this.target.isStage) {
                this.source += 'target.goToBack();\n';
            }
            break;
        case StackOpcode.LOOKS_LAYER_FRONT:
            if (!this.target.isStage) {
                this.source += 'target.goToFront();\n';
            }
            break;
        case StackOpcode.LOOKS_HIDE:
            this.source += 'target.setVisible(false);\n';
            this.source += 'runtime.ext_scratch3_looks._renderBubble(target);\n';
            break;
        case StackOpcode.LOOKS_BACKDROP_NEXT:
            this.source += 'runtime.ext_scratch3_looks._setBackdrop(stage, stage.currentCostume + 1, true);\n';
            break;
        case StackOpcode.LOOKS_COSTUME_NEXT:
            this.source += 'target.setCostume(target.currentCostume + 1);\n';
            break;
        case StackOpcode.LOOKS_EFFECT_SET:
            if (Object.prototype.hasOwnProperty.call(this.target.effects, required(node.effect))) {
                this.source += `target.setEffect("${sanitize(required(node.effect))}", runtime.ext_scratch3_looks.clampEffect("${sanitize(required(node.effect))}", ${this.descendInputAt(reporter(node.value), Precedence.LOWEST)}));\n`;
            }
            break;
        case StackOpcode.LOOKS_SIZE_SET:
            this.source += `target.setSize(${this.descendInputAt(reporter(node.size), Precedence.LOWEST)});\n`;
            break;
        case StackOpcode.LOOKS_SHOW:
            this.source += 'target.setVisible(true);\n';
            this.source += 'runtime.ext_scratch3_looks._renderBubble(target);\n';
            break;
        case StackOpcode.LOOKS_BACKDROP_SET:
            this.source += `runtime.ext_scratch3_looks._setBackdrop(stage, ${this.descendInputAt(reporter(node.backdrop), Precedence.LOWEST)});\n`;
            break;
        case StackOpcode.LOOKS_COSTUME_SET:
            this.source += `runtime.ext_scratch3_looks._setCostume(target, ${this.descendInputAt(reporter(node.costume), Precedence.LOWEST)});\n`;
            break;
        case StackOpcode.LOOKS_SAY:
            this.source += `runtime.ext_scratch3_looks._say(${this.descendInputAt(reporter(node.message), Precedence.LOWEST)}, target);\n`;
            break;
        case StackOpcode.LOOKS_THINK:
            this.source += `runtime.ext_scratch3_looks._think(${this.descendInputAt(reporter(node.message), Precedence.LOWEST)}, target);\n`;
            break;

        case StackOpcode.MOTION_X_CHANGE:
            this.source += `target.setXY(target.x + ${this.descendInputAt(reporter(node.dx), Precedence.MULTIPLICATIVE)}, target.y);\n`;
            break;
        case StackOpcode.MOTION_Y_CHANGE:
            this.source += `target.setXY(target.x, target.y + ${this.descendInputAt(reporter(node.dy), Precedence.MULTIPLICATIVE)});\n`;
            break;
        case StackOpcode.MOTION_IF_ON_EDGE_BOUNCE:
            this.source += `runtime.ext_scratch3_motion._ifOnEdgeBounce(target);\n`;
            break;
        case StackOpcode.MOTION_DIRECTION_SET:
            this.source += `target.setDirection(${this.descendInputAt(reporter(node.direction), Precedence.LOWEST)});\n`;
            break;
        case StackOpcode.MOTION_POINT_TOWARDS_XY:
            this.source += `target.setDirection(90 - (Math.atan2(${this.descendInputAt(reporter(node.y), Precedence.ADDITIVE)} - target.y, ${this.descendInputAt(reporter(node.x), Precedence.ADDITIVE)} - target.x) * 180 / Math.PI));\n`;
            break;
        case StackOpcode.MOTION_POINT_TOWARDS_XY_FROM:
            this.source += `target.setDirection(90 - (Math.atan2(${this.descendInputAt(reporter(node.y), Precedence.ADDITIVE)} - ${this.descendInputAt(reporter(node.fromY), Precedence.MULTIPLICATIVE)}, ${this.descendInputAt(reporter(node.x), Precedence.ADDITIVE)} - ${this.descendInputAt(reporter(node.fromX), Precedence.MULTIPLICATIVE)}) * 180 / Math.PI));\n`;
            break;
        case StackOpcode.MOTION_ROTATION_STYLE_SET:
            this.source += `target.setRotationStyle("${sanitize(node.style)}");\n`;
            break;
        case StackOpcode.MOTION_X_SET: // fallthrough
        case StackOpcode.MOTION_Y_SET: // fallthrough
        case StackOpcode.MOTION_XY_SET: {
            this.descendedIntoModulo = false;
            const x = 'x' in node ? this.descendInputAt(reporter(node.x), Precedence.LOWEST) : 'target.x';
            const y = 'y' in node ? this.descendInputAt(reporter(node.y), Precedence.LOWEST) : 'target.y';
            this.source += `target.setXY(${x}, ${y});\n`;
            if (this.descendedIntoModulo) {
                this.source += `if (target.interpolationData) target.interpolationData = null;\n`;
            }
            break;
        }
        case StackOpcode.MOTION_STEP:
            this.source += `runtime.ext_scratch3_motion._moveSteps(${this.descendInputAt(reporter(node.steps), Precedence.LOWEST)}, target);\n`;
            break;

        case StackOpcode.NOP:
            break;

        case StackOpcode.PEN_CLEAR:
            this.source += `${PEN_EXT}.clear();\n`;
            break;
        case StackOpcode.PEN_DOWN:
            this.source += `${PEN_EXT}._penDown(target);\n`;
            break;
        case StackOpcode.PEN_COLOR_PARAM_CHANGE:
            this.source += `${PEN_EXT}._setOrChangeColorParam(${this.descendInputAt(reporter(node.param), Precedence.LOWEST)}, ${this.descendInputAt(reporter(node.value), Precedence.LOWEST)}, ${PEN_STATE}, true);\n`;
            break;
        case StackOpcode.PEN_SIZE_CHANGE:
            this.source += `${PEN_EXT}._changePenSizeBy(${this.descendInputAt(reporter(node.size), Precedence.LOWEST)}, target);\n`;
            break;
        case StackOpcode.PEN_COLOR_HUE_CHANGE_LEGACY:
            this.source += `${PEN_EXT}._changePenHueBy(${this.descendInputAt(reporter(node.hue), Precedence.LOWEST)}, target);\n`;
            break;
        case StackOpcode.PEN_COLOR_SHADE_CHANGE_LEGACY:
            this.source += `${PEN_EXT}._changePenShadeBy(${this.descendInputAt(reporter(node.shade), Precedence.LOWEST)}, target);\n`;
            break;
        case StackOpcode.PEN_COLOR_HUE_SET_LEGACY:
            this.source += `${PEN_EXT}._setPenHueToNumber(${this.descendInputAt(reporter(node.hue), Precedence.LOWEST)}, target);\n`;
            break;
        case StackOpcode.PEN_COLOR_SHADE_SET_LEGACY:
            this.source += `${PEN_EXT}._setPenShadeToNumber(${this.descendInputAt(reporter(node.shade), Precedence.LOWEST)}, target);\n`;
            break;
        case StackOpcode.PEN_COLOR_SET:
            this.source += `${PEN_EXT}._setPenColorToColor(${this.descendInputAt(reporter(node.color), Precedence.LOWEST)}, target);\n`;
            break;
        case StackOpcode.PEN_COLOR_PARAM_SET:
            this.source += `${PEN_EXT}._setOrChangeColorParam(${this.descendInputAt(reporter(node.param), Precedence.LOWEST)}, ${this.descendInputAt(reporter(node.value), Precedence.LOWEST)}, ${PEN_STATE}, false);\n`;
            break;
        case StackOpcode.PEN_SIZE_SET:
            this.source += `${PEN_EXT}._setPenSizeTo(${this.descendInputAt(reporter(node.size), Precedence.LOWEST)}, target);\n`;
            break;
        case StackOpcode.PEN_STAMP:
            this.source += `${PEN_EXT}._stamp(target);\n`;
            break;
        case StackOpcode.PEN_PRINT_TEXT:
            this.source += `${PEN_EXT}._printText(${this.descendInputAt(reporter(node.text), Precedence.LOWEST)}, ${this.descendInputAt(reporter(node.x), Precedence.LOWEST)}, ${this.descendInputAt(reporter(node.y), Precedence.LOWEST)}, target);\n`;
            break;
        case StackOpcode.PEN_DRAW_TRIANGLE:
            this.source += `${PEN_EXT}._triangle(${this.descendInputAt(reporter(node.x0), Precedence.LOWEST)}, ${this.descendInputAt(reporter(node.y0), Precedence.LOWEST)}, ${this.descendInputAt(reporter(node.x1), Precedence.LOWEST)}, ${this.descendInputAt(reporter(node.y1), Precedence.LOWEST)}, ${this.descendInputAt(reporter(node.x2), Precedence.LOWEST)}, ${this.descendInputAt(reporter(node.y2), Precedence.LOWEST)}, target);\n`;
            break;
        case StackOpcode.PEN_UP:
            this.source += `${PEN_EXT}._penUp(target);\n`;
            break;

        case StackOpcode.PROCEDURE_CALL: {
            const procedureCode = node.code;
            const procedureVariant = required(node.variant);
            const procedureData = this.ir.procedures[procedureVariant];
            if (procedureData.stack === null) {
                // TODO still need to evaluate arguments
                break;
            }
            const yieldForRecursion = !this.isWarp && procedureCode === this.script.procedureCode;
            if (yieldForRecursion) {
                // Direct yields.
                this.yieldNotWarp();
            }
            if (procedureData.yields) {
                this.source += 'yield* ';
                if (!this.script.yields) {
                    throw new Error('Script uses yielding procedure but is not marked as yielding.');
                }
            }
            this.source += `procedures["${sanitize(procedureVariant)}"](`;
            const args: string[] = [];
            if (!isArray(node.arguments)) throw new TypeError('Expected procedure arguments');
            for (const input of node.arguments) {
                args.push(this.descendInputAt(input, Precedence.LOWEST));
            }
            this.source += args.join(', ');
            this.source += `);\n`;
            break;
        }
        case StackOpcode.PROCEDURE_RETURN:
            this.stopScriptAndReturn(this.descendInputAt(reporter(node.value), Precedence.LOWEST));
            break;

        case StackOpcode.SENSING_TIMER_RESET:
            this.source += 'runtime.ioDevices.clock.resetProjectTimer();\n';
            break;

        case StackOpcode.DEBUGGER:
            this.source += 'debugger;\n';
            break;

        case StackOpcode.VAR_HIDE:
            this.source += `runtime.monitorBlocks.changeBlock({ id: "${sanitize(required(node.variable).id)}", element: "checkbox", value: false }, runtime);\n`;
            break;
        case StackOpcode.VAR_SET: {
            const varReference = this.referenceVariable(required(node.variable));
            const forwarded = block.reuseStore ? this.reuseLocal(block.reuseStore) : null;
            this.source += `${this.variableValue(required(node.variable))} = ${forwarded ? `${forwarded} = ` : ''}${this.descendInputAt(reporter(node.value), Precedence.LOWEST)};\n`;
            if (required(node.variable).isCloud) {
                this.source += `runtime.ioDevices.cloud.requestUpdateVariable("${sanitize(required(node.variable).name)}", ${varReference}.value);\n`;
            }
            break;
        }
        case StackOpcode.VAR_SHOW:
            this.source += `runtime.monitorBlocks.changeBlock({ id: "${sanitize(required(node.variable).id)}", element: "checkbox", value: true }, runtime);\n`;
            break;

        case StackOpcode.VISUAL_REPORT: {
            const value = this.localVariables.next();
            this.source += `const ${value} = ${this.descendInputAt(reporter(node.input), Precedence.LOWEST)};`;
            // blocks like legacy no-ops can return a literal `undefined`
            this.source += `if (${value} !== undefined) runtime.visualReport(target, "${sanitize(this.script.topBlockId)}", ${value});\n`;
            break;
        }

        default:
            log.warn(`JS: Unknown stacked block: ${block.opcode}`, node);
            throw new Error(`JS: Unknown stacked block: ${block.opcode}`);
        }
    }

    /**
     * Compiles a reference to a target.
     * @param {IntermediateInput} input The target reference. Must be a string.
     * @returns {string} The compiled target reference
     */
    descendTargetReference (input: Input) {
        if (!input.isAlwaysType(InputType.STRING)) {
            throw new Error(`JS: Object references must be strings!`);
        }
        if (input.isConstant('_stage_')) return 'stage';
        return this.evaluateOnce(`runtime.getSpriteTargetByName(${this.descendInputAt(input, Precedence.LOWEST)})`);
    }

    /**
     * Compile a Record of input objects into a safe JS string.
     * @param {Record<string, IntermediateInput>} inputs
     * @returns {string}
     */
    descendInputRecord (inputs: Record<string, Input>) {
        let result = '{';
        for (const name of Object.keys(inputs)) {
            const node = inputs[name];
            result += `"${sanitize(name)}":${this.descendInputAt(node, Precedence.LOWEST)},`;
        }
        result += '}';
        return result;
    }

    /**
     * @param {IntermediateStack} stack
     * @param {Frame} frame
     */
    descendStack (stack: Stack, frame: Frame): void {
        // Entering a stack -- all bets are off.
        // TODO: allow if/else to inherit values
        this.pushFrame(frame);

        const parentSamplerLocation = this.currentSamplerLocation;

        for (let i = 0; i < stack.blocks.length; i++) {
            frame.isLastBlock = i === stack.blocks.length - 1;
            const block = stack.blocks[i];

            if (this.sampler && block.blockId) {
                const originalTargetId = this.target.sprite.clones[0].id;
                this.currentSamplerLocation = this.sampler.blockToLocation(originalTargetId, block.blockId);
                this.source += `pc[0] = ${this.currentSamplerLocation};\n`;
            }

            this.descendReuseBindings(block);
            const consumed = this.descendEqualsChainAsSwitch(stack.blocks, i);
            if (consumed > 0) {
                i += consumed - 1;
                continue;
            }
            this.descendStackedBlock(block);
        }

        if (this.sampler && frame.isLoop) {
            this.source += `pc[0] = ${parentSamplerLocation};\n`;
        }
        this.currentSamplerLocation = parentSamplerLocation;

        // Leaving a stack -- any assumptions made in the current stack do not apply outside of it
        // TODO: in if/else this might create an extra unused object
        this.popFrame();
    }

    reuseLocal (value: Reuse) {
        if (value.kind === 'raw' && this.promotedVariables &&
            this.promotedVariables.has(this.referenceVariable(required(value.variable)))) return null;
        let local = this.reuseLocals.get(value);
        if (!local) {
            local = this.localVariables.next();
            this.expressionTempVariables.push(local);
            this.reuseLocals.set(value, local);
        }
        return local;
    }

    descendReuseBindings (block: Block) {
        this.reuseLoaded = null;
        if (!block.reuseBindings) return;
        for (const {value, node} of block.reuseBindings) {
            const local = this.reuseLocal(value);
            if (!local) continue;
            const reuse = node.reuse;
            node.reuse = null;
            this.source += `${local} = ${this.descendInputAt(node, Precedence.LOWEST)};\n`;
            node.reuse = reuse;
            if (value.kind === 'raw') {
                if (!this.reuseLoaded) this.reuseLoaded = new Map<string, string>();
                this.reuseLoaded.set(this.referenceVariable(required(value.variable)), local);
            }
        }
    }

    matchEqualsCaseCondition (condition: Input): Match | null {
        if (condition.opcode === InputOpcode.OP_OR) {
            const left = this.matchEqualsCaseCondition(required(condition.inputs.left));
            if (!left) return null;
            const right = this.matchEqualsCaseCondition(required(condition.inputs.right));
            if (!right || right.subject !== left.subject) return null;
            return {subject: left.subject, labels: [...left.labels, ...right.labels]};
        }
        if (condition.opcode !== InputOpcode.OP_EQUALS) return null;
        let constant = required(condition.inputs.left);
        let subject = required(condition.inputs.right);
        if (constant.opcode !== InputOpcode.CONSTANT) {
            constant = required(condition.inputs.right);
            subject = required(condition.inputs.left);
        }
        if (constant.opcode !== InputOpcode.CONSTANT) return null;
        if (subject.opcode !== InputOpcode.VAR_GET && subject.opcode !== InputOpcode.PROCEDURE_ARGUMENT) return null;
        if (!subject.isSometimesType(InputType.NUMBER_INTERPRETABLE) ||
            !constant.isSometimesType(InputType.NUMBER_INTERPRETABLE)) return null;
        const bothNumbers = subject.isAlwaysType(InputType.NUMBER_INTERPRETABLE) &&
            constant.isAlwaysType(InputType.NUMBER_INTERPRETABLE);
        if (!bothNumbers && !isSafeInputForEqualsOptimization(constant, subject)) return null;
        return {
            subject: this.descendInput(subject.toType(InputType.NUMBER)),
            labels: [this.descendInput(constant.toType(InputType.NUMBER))]
        };
    }

    descendEqualsChainAsSwitch (blocks: Block[], start: number) {
        const cases: {labels: string[], body: Stack}[] = [];
        let subject: string | null = null;
        let i = start;
        while (i < blocks.length) {
            const block = blocks[i];
            if (block.opcode !== StackOpcode.CONTROL_IF_ELSE) break;
            if (i > start && block.reuseBindings) break;
            const node = block.inputs;
            if (required(node.whenFalse).blocks.length !== 0) break;
            const body = required(node.whenTrue);
            const lastInBody = body.blocks[body.blocks.length - 1];
            if (!lastInBody) break;
            if (lastInBody.opcode !== StackOpcode.CONTROL_STOP_SCRIPT &&
                lastInBody.opcode !== StackOpcode.PROCEDURE_RETURN) break;
            const match = this.matchEqualsCaseCondition(required(node.condition));
            if (!match) break;
            if (subject === null) {
                subject = match.subject;
            } else if (subject !== match.subject) {
                break;
            }
            cases.push({labels: match.labels, body});
            i++;
        }
        if (cases.length < 3) return 0;
        this.source += `switch (${subject}) {\n`;
        for (const switchCase of cases) {
            for (const label of switchCase.labels) {
                this.source += `case ${label}:\n`;
            }
            this.source += '{\n';
            this.descendStack(switchCase.body, new Frame(false));
            this.source += 'break;\n}\n';
        }
        this.source += '}\n';
        return cases.length;
    }

    /**
     * @param {*} node
     * @returns {string}
     */
    descendAddonCall (node: Inputs, isStatement: boolean = false) {
        if (!node.arguments || isArray(node.arguments)) throw new TypeError('Expected addon arguments');
        const inputs = this.descendInputRecord(node.arguments);
        const blockFunction = `runtime.getAddonBlock("${sanitize(node.code)}").callback`;
        const blockId = `"${sanitize(node.blockId)}"`;
        if (!node.yields) {
            return `executeAddonBlock(${inputs}, ${blockFunction}, ${blockId})`;
        }
        return this.compatibilityLayerCall(inputs, blockFunction, false, blockId, isStatement);
    }

    /**
     * The JS for a scalar variable's value: its local while the loop being compiled keeps it in one, else its property.
     * @param {*} variable
     * @returns {string}
     */
    variableValue (variable: Variable) {
        const reference = this.referenceVariable(variable);
        return (this.promotedVariables && this.promotedVariables.get(reference)) || `${reference}.value`;
    }

    /**
     * Find the variables a loop can keep in JS locals: V8 cannot keep a value held in an object property in a register,
     * so a counter in a tight loop costs a memory round trip on every use. That is only safe when nothing else can see
     * the variable until the loop ends, so the loop must not yield (warp mode, no warp timer) and may only contain the
     * blocks listed in PROMOTION_SAFE_STACK and PROMOTION_SAFE_INPUT.
     * A variable stored into a list item as a number that might be NaN stays a property: its reads are NaN-guarded, so
     * V8 keeps a local for it as an unboxed float, and storing that turns the list's integer array into a double array
     * and deoptimizes the code using it (a matrix multiply's accumulator ran about 40% slower than in the object).
     * @param {IntermediateStackBlock} loop The loop.
     * @returns {Map<string, boolean>|null} By variable reference, whether the loop sets it; null if the loop does not
     * qualify.
     */
    findPromotableVariables (loop: Block) {
        if (!this.isWarp || this.warpTimer || loop.inputs.warpTimer) return null;
        const variables = new Map<string, boolean>();
        const storedNaN = new Set<string>();
        const visit = (value: unknown): boolean => {
            if (value instanceof IntermediateStack) return value.blocks.every(visit);
            if (isArray(value)) return value.every(visit);
            if (value instanceof IntermediateStackBlock || value instanceof IntermediateInput) {
                const safe = value instanceof IntermediateStackBlock ?
                    PROMOTION_SAFE_STACK.has(value.opcode) :
                    PROMOTION_SAFE_INPUT.has(value.opcode);
                if (!safe || value.yields) return false;
                const variable = value.inputs.variable;
                if (variable && variable.type !== 'list' &&
                    (value.opcode === StackOpcode.VAR_SET || value.opcode === InputOpcode.VAR_GET ||
                        value.opcode === StackOpcode.CONTROL_FOR)) {
                    if (variable.isCloud) return false;
                    const reference = this.referenceVariable(variable);
                    variables.set(reference, variables.get(reference) || value.opcode !== InputOpcode.VAR_GET);
                }
                const item = value.inputs.item;
                if ((value.opcode === StackOpcode.LIST_ADD || value.opcode === StackOpcode.LIST_INSERT ||
                    value.opcode === StackOpcode.LIST_REPLACE) &&
                    item instanceof IntermediateInput && item.opcode === InputOpcode.VAR_GET &&
                    item.isSometimesType(InputType.NUMBER_NAN)) {
                    storedNaN.add(this.referenceVariable(required(item.inputs.variable)));
                }
                return Object.values(value.inputs).every(visit);
            }
            return true;
        };
        if (!visit(loop)) return null;
        for (const reference of storedNaN) variables.delete(reference);
        return variables.size > 0 ? variables : null;
    }

    /**
     * Compile a loop with its variables in JS locals, loaded before it. The ones it sets are stored back at the end of
     * every iteration rather than once after the loop: a long loop is optimized by V8 while it runs, and stores after it
     * that have never run have no type feedback, so leaving the loop would deoptimize the function on every call.
     * @param {IntermediateStackBlock} loop The loop.
     * @param {Map<string, boolean>} variables From findPromotableVariables().
     */
    descendWithPromotedVariables (loop: Block, variables: Map<string, boolean>) {
        const loaded = this.reuseLoaded;
        this.reuseLoaded = null;
        this.promotedVariables = new Map<string, string>();
        this.promotionLoop = loop;
        this.promotionStore = '';
        this.source += '{\n';
        for (const [reference, written] of variables) {
            const local = this.localVariables.next();
            this.promotedVariables.set(reference, local);
            this.source += `let ${local} = ${(loaded && loaded.get(reference)) || `${reference}.value`};\n`;
            if (written) this.promotionStore += `${reference}.value = ${local};\n`;
        }
        this.descendStackedBlock(loop);
        this.source += '}\n';
        this.promotedVariables = null;
        this.promotionLoop = null;
        this.promotionStore = '';
    }

    /**
     * At the end of an iteration of the outermost promoted loop, store its variables back.
     * @param {IntermediateStackBlock} loop The loop whose body just ended.
     */
    storePromotedVariables (loop: Block) {
        if (loop === this.promotionLoop) this.source += this.promotionStore;
    }

    /**
     * @param {*} variable
     * @returns {string}
     */
    referenceVariable (variable: Variable) {
        const owner = variable.scope === 'target' ? 'target' : 'stage';
        const lookup = variable.type === 'list' ? 'lookupOrCreateList' : 'lookupOrCreateVariable';
        const id = sanitize(variable.id);
        const name = sanitize(variable.name);
        return this.evaluateOnce(`${owner}.variables["${id}"] || ${owner}.${lookup}("${id}", "${name}")`);
    }

    /**
     * @param {string} source
     * @returns {string}
     */
    evaluateOnce (source: string) {
        if (Object.prototype.hasOwnProperty.call(this._setupVariables, source)) {
            return this._setupVariables[source];
        }
        const variable = this._setupVariablesPool.next();
        this._setupVariables[source] = variable;
        return variable;
    }

    retire () {
        // After running retire() (sets thread status and cleans up some unused data), we need to return to the event loop.
        if (this.isProcedure) {
            this.source += `retire(); throw ${jsexecute.RETIRE_MAGIC};\n`;
        } else {
            this.source += 'retire(); return;\n';
        }
    }

    yieldLoop () {
        if (this.warpTimer) {
            this.yieldStuckOrNotWarp();
        } else {
            this.yieldNotWarp();
        }
    }

    /**
     * Write JS to yield the current thread if warp mode is disabled.
     */
    yieldNotWarp () {
        if (!this.isWarp) {
            this.source += 'yield;\n';
            this.yielded();
            if (this.sampler) {
                this.source += `pc[0] = ${this.currentSamplerLocation};\n`;
            }
        }
    }

    /**
     * Write JS to yield the current thread if warp mode is disabled or if the script seems to be stuck.
     */
    yieldStuckOrNotWarp () {
        if (this.isWarp) {
            if (this.sampler) {
                this.source += `pc[0] = ${Sampler.WARP_TIMER};\n`;
            }
            this.source += 'if (isStuck()) yield;\n';
        } else {
            this.source += 'yield;\n';
        }
        this.yielded();
        if (this.sampler) {
            this.source += `pc[0] = ${this.currentSamplerLocation};\n`;
        }
    }

    yielded () {
        if (!this.script.yields) {
            throw new Error('Script yielded but is not marked as yielding.');
        }
        // Control may have been yielded to another script -- all bets are off.
    }

    /**
     * Write JS to request a redraw.
     */
    requestRedraw () {
        this.source += 'runtime.requestRedraw();\n';
    }

    /**
     * Generate a call into the compatibility layer.
     * @param {*} node The node of the block to generate from.
     * @param {boolean} setFlags Whether flags should be set describing how this function was processed.
     * @param {string|null} [frameName] Name of the stack frame variable, if any
     * @returns {string} The JS of the call.
     */
    generateCompatibilityLayerCall (node: Inputs, setFlags: boolean, frameName: string | null = null, isStatement: boolean = false) {
        const inputs = required(node.inputs);
        const fields = required(node.fields);
        const opcode = node.opcode;

        let result = '{';

        for (const inputName of Object.keys(inputs)) {
            const input = inputs[inputName];
            const compiledInput = this.descendInputAt(input, Precedence.LOWEST);
            result += `"${sanitize(inputName)}":${compiledInput},`;
        }
        for (const fieldName of Object.keys(fields)) {
            const field = fields[fieldName];
            result += `"${sanitize(fieldName)}":"${sanitize(field)}",`;
        }
        if (node.mutation) {
            result += `"mutation":${JSON.stringify(node.mutation)},`;
        }
        result += '}';
        const opcodeFunction = this.evaluateOnce(`runtime.getOpcodeFunction("${sanitize(opcode)}")`);
        const blockId = `"${sanitize(node.id)}"`;

        this.yielded();

        if (frameName !== null) {
            return `yield* executeInCompatibilityLayer(${result}, ${opcodeFunction}, ${this.isWarp}, ${setFlags}, ${blockId}, ${frameName})`;
        }
        return this.compatibilityLayerCall(result, opcodeFunction, setFlags, blockId, isStatement);
    }

    compatibilityLayerCall (inputs: string, blockFunction: string, setFlags: boolean, blockId: string, isStatement: boolean) {
        if (isStatement) {
            return `if (executeInCompatibilityLayerNow(${inputs}, ${blockFunction}, ${blockId}) === COMPATIBILITY_WAITING) ` +
                `yield* executeInCompatibilityLayerLater(${blockFunction}, ${this.isWarp}, ${setFlags}, ${blockId})`;
        }
        const value = this.localVariables.next();
        this.expressionTempVariables.push(value);
        return `(${value} = executeInCompatibilityLayerNow(${inputs}, ${blockFunction}, ${blockId})) === COMPATIBILITY_WAITING ? ` +
            `yield* executeInCompatibilityLayerLater(${blockFunction}, ${this.isWarp}, ${setFlags}, ${blockId}) : ${value}`;
    }

    /**
     * Build the input and field helpers shared by extension compiler forms.
     * @param {*} node The extension node's inputs record.
     * @returns {{input: Function, field: Function}}
     */
    descendForeignInput (input: Input) {
        const source = this.descendInput(input);
        return mayRunListSearch(input) ? `(globalState.listsMayHaveChanged(), ${source})` : source;
    }

    descendForeignStack (stack: Stack, frame: Frame) {
        this.source += 'globalState.listsMayHaveChanged();\n';
        this.descendStack(stack, frame);
    }

    createExtensionInputHelpers (node: Inputs) {
        const inputs = required(node.inputs);
        const fields = required(node.fields);
        const getInput = (name: string, type?: keyof typeof COMPILER_INPUT_TYPES | 'raw') => {
            const value = inputs[name];
            if (!value) return '""';
            if (type === 'raw' && value.opcode === InputOpcode.CONSTANT) return `${value.inputs.value}`;
            const inputType = type && type !== 'raw' ? COMPILER_INPUT_TYPES[type] : undefined;
            return this.descendForeignInput(inputType ? value.toType(inputType) : value);
        };
        const input = (name: string) => getInput(name);
        input.raw = (name: string) => getInput(name, 'raw');
        input.number = (name: string) => getInput(name, 'number');
        input.numberOrNaN = (name: string) => getInput(name, 'numberOrNaN');
        input.string = (name: string) => getInput(name, 'string');
        input.boolean = (name: string) => getInput(name, 'boolean');
        const field = (name: string) => JSON.stringify(fields[name] ?? '');
        return {input, field};
    }

    /**
     * The per-iteration yield a compiled loop must emit.
     * @returns {string} JavaScript source, or an empty string in warp mode.
     */
    extensionYieldLoop () {
        const resume = this.sampler ? ` pc[0] = ${this.currentSamplerLocation};` : '';
        if (this.warpTimer) {
            this.yielded();
            const warpTimer = this.sampler ? `pc[0] = ${Sampler.WARP_TIMER}; ` : '';
            return `${warpTimer}if (isStuck()) yield;${resume}`;
        }
        if (this.isWarp) return '';
        this.yielded();
        return `yield;${resume}`;
    }

    generateExtensionCompilerSource (node: Inputs) {
        const inputs = required(node.inputs);
        const fields = required(node.fields);
        const {input, field} = this.createExtensionInputHelpers(node);
        const compiler = required(node.compiler);
        if (typeof compiler.compFunc === 'function') {
            const {args, cast} = buildCompFuncHelpers(Object.keys(inputs), fields, input, field);
            const source = compiler.compFunc(args, {
                input,
                field,
                cast,
                rethrowRetire,
                mutation: required(node.mutation),
                runtime: 'runtime',
                target: 'target',
                stage: 'stage'
            });
            if (typeof source !== 'string') {
                throw new TypeError('Extension compFunc must return JavaScript source');
            }
            return source;
        }

        const source = compiler.compile({
            input,
            field,
            rethrowRetire,
            mutation: required(node.mutation),
            runtime: 'runtime',
            target: 'target',
            stage: 'stage'
        });
        if (typeof source !== 'string') throw new TypeError('Extension compiler must return JavaScript source');
        return source;
    }

    /**
     * Generate the source for a C-shaped extension block. The compiler owns the
     * control flow and splices its branches in with `branch(n)`.
     * @param {*} node The EXTENSION_CONTROL node's inputs record.
     * @returns {string} JavaScript source.
     */
    generateExtensionControlSource (node: Inputs) {
        const inputs = required(node.inputs);
        const fields = required(node.fields);
        const {input, field} = this.createExtensionInputHelpers(node);
        const usedBranches = new Set<number>();

        const branch = (branchNumber: number, options?: {isLoop?: boolean}) => {
            const index = Number(branchNumber);
            if (!Number.isInteger(index) || index < 1 || index > required(node.branchCount)) {
                throw new TypeError(`${node.opcode} has no branch ${branchNumber}`);
            }
            if (options && options.isLoop && node.blockType !== BlockType.LOOP) {
                throw new TypeError('The isLoop branch option is only available for loop blocks');
            }
            const stack = required(node.substacks)[index];
            if (!stack) return '';
            usedBranches.add(index);

            // Generate into a temporary buffer so nested extension blocks can
            // use branch() from inside this one.
            const savedSource = this.source;
            try {
                this.source = '';
                this.descendForeignStack(stack, new Frame(Boolean(options && options.isLoop)));
                return this.source;
            } finally {
                this.source = savedSource;
            }
        };

        const yieldLoop = () => {
            if (node.blockType !== BlockType.LOOP) {
                throw new TypeError('yieldLoop() is only available for loop blocks');
            }
            return this.extensionYieldLoop();
        };

        const util = {
            input,
            field,
            mutation: required(node.mutation),
            runtime: 'runtime',
            target: 'target',
            stage: 'stage',
            branch,
            yieldLoop,
            rethrowRetire,
            blockType: node.blockType,
            branchCount: required(node.branchCount)
        };

        const compiler = required(node.compiler);
        let source: string;
        if (typeof compiler.compFunc === 'function') {
            const {args, cast} = buildCompFuncHelpers(Object.keys(inputs), fields, input, field);
            source = compiler.compFunc(args, Object.assign({cast}, util));
        } else {
            source = compiler.compile(util);
        }

        if (typeof source !== 'string') {
            throw new TypeError('Extension compiler must return JavaScript source');
        }

        // Silently dropping a branch would lose the user's code.
        for (const index of Object.keys(required(node.substacks))) {
            if (required(node.substacks)[index].blocks.length && !usedBranches.has(Number(index))) {
                throw new TypeError(`Compiler for ${node.opcode} did not include branch ${index}`);
            }
        }

        return source;
    }

    /**
     * Join raw JavaScript source fragments without quoting literal text.
     * Non-literal inputs remain ordinary compiled JavaScript expressions.
     * Nested patch blocks splice verbatim: their source may be a partial
     * fragment such as `}${`, which parentheses would turn into a syntax error.
     * @param {IntermediateInput[]} fragments Source fragments.
     * @returns {string} JavaScript source.
     */
    generateRawSource (fragments: Input[]): string {
        this.target.runtime.compiledRawSource = true;
        return fragments.map(fragment => {
            if (fragment.opcode === InputOpcode.CONSTANT) return `${fragment.inputs.value}`;
            if (fragment.opcode === InputOpcode.RAW_SOURCE) return this.generateRawSource(required(fragment.inputs.fragments));
            return this.descendInput(fragment);
        }).join('');
    }

    getScriptFactoryName () {
        return factoryNameVariablePool.next();
    }

    getScriptName (yields: boolean) {
        let name = yields ? generatorNameVariablePool.next() : functionNameVariablePool.next();
        if (this.isProcedure) {
            const simplifiedProcedureCode = this.script.procedureCode
                .replace(/%[\w]/g, '') // remove arguments
                .replace(/[^a-zA-Z0-9]/g, '_') // remove unsafe
                .substring(0, 20); // keep length reasonable
            name += `_${simplifiedProcedureCode}`;
        }
        return name;
    }

    stopScript () {
        if (this.isProcedure) {
            this.source += 'return "";\n';
        } else {
            this.retire();
        }
    }

    /**
     * @param {string} valueJS JS code of value to return.
     */
    stopScriptAndReturn (valueJS: string) {
        if (this.isProcedure) {
            this.source += `return ${valueJS};\n`;
        } else {
            this.retire();
        }
    }

    /**
     * Generate the JS to pass into eval() based on the current state of the compiler.
     * @returns {string} JS to pass into eval()
     */
    createScriptFactory () {
        let script = '';

        // Setup the factory
        script += `(function ${this.getScriptFactoryName()}(target, procedures, checks) { `;
        script += 'const runtime = target.runtime; ';
        script += 'const stage = runtime.getTargetForStage();\n';
        if (this.sampler) {
            script += 'const pc = runtime.sampler.pc;\n';
        }
        const setupValues = Object.keys(this._setupVariables);
        for (const varValue of setupValues) {
            const varName = this._setupVariables[varValue];
            script += `const ${varName} = ${varValue};\n`;
        }
        if (setupValues.length) {
            const unchanged = setupValues.map(varValue => `${this._setupVariables[varValue]} === (${varValue})`);
            script += `checks.push(() => ${unchanged.join(' && ')});\n`;
        }

        // Generated script
        script += 'return ';
        if (this.script.yields) {
            script += `function* `;
        } else {
            script += `function `;
        }
        script += this.getScriptName(this.script.yields);
        script += ' (';
        if (this.script.arguments.length) {
            const args: string[] = [];
            for (let i = 0; i < this.script.arguments.length; i++) {
                args.push(`p${i}`);
            }
            script += args.join(',');
        }
        script += ') {\n';

        if (/\bthread\b/.test(this.source)) {
            script += 'const thread = globalState.thread;\n';
        }

        if (this.expressionTempVariables.length) {
            script += `var ${this.expressionTempVariables.join(', ')};\n`;
        }

        script += this.source;

        script += '}; })';

        return script;
    }

    /**
     * Compile this script.
     * @returns {Function} The factory function for the script.
     */
    compile (): Factory {
        if (this.script.stack) {
            this.descendStack(this.script.stack, new Frame(false));
        }
        this.stopScript();

        const factory = this.createScriptFactory();
        const fn = jsexecute.scopedEval(factory);
        if (!isFactory(fn)) throw new TypeError('Invalid compiled script factory');

        if (this.debug) {
            log.info(`JS: ${this.target.getName()}: compiled ${this.script.procedureCode || 'script'}`, factory);
        }

        if (JSGenerator.testingApparatus) {
            JSGenerator.testingApparatus.report(this, factory);
        }

        return fn;
    }
}

// For extensions.
const unstableExports = {
    factoryNameVariablePool,
    functionNameVariablePool,
    generatorNameVariablePool,
    VariablePool,
    PEN_EXT,
    PEN_STATE,
    Frame,
    Precedence,
    sanitize
};

JSGenerator.unstable_exports = unstableExports;

// Test hook used by automated snapshot testing.
JSGenerator.testingApparatus = null;
JSGenerator.PROMOTION_SAFE_INPUT = PROMOTION_SAFE_INPUT;

export = JSGenerator;
