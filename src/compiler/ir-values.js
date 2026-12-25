// @ts-check

const {InputOpcode, InputType} = require('./enums.js');
const {IntermediateInput, IntermediateStack} = require('./intermediate');

/**
 * Inputs whose evaluation can be observed, so they may never be dropped.
 */
const IMPURE_INPUTS = new Set([
    InputOpcode.ADDON_CALL,
    InputOpcode.COMPATIBILITY_LAYER,
    InputOpcode.OLD_COMPILER_COMPATIBILITY_LAYER,
    InputOpcode.EXTENSION,
    InputOpcode.RAW_SOURCE,
    InputOpcode.PROCEDURE_CALL
]);

const isPlainContainer = value => {
    if (Array.isArray(value)) return true;
    if (value === null || typeof value !== 'object') return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
};

/**
 * Visit every intermediate input and stack reachable from a node's inputs, replacing each with
 * what the callbacks return.
 * @param {*} container The inputs object (or a nested plain object or array inside it).
 * @param {(input: IntermediateInput) => IntermediateInput} onInput
 * @param {(stack: IntermediateStack) => IntermediateStack} onStack
 */
const mapChildren = (container, onInput, onStack) => {
    for (const key of Object.keys(container)) {
        const value = container[key];
        if (value instanceof IntermediateInput) {
            container[key] = onInput(value);
        } else if (value instanceof IntermediateStack) {
            container[key] = onStack(value);
        } else if (isPlainContainer(value) && !Object.isFrozen(value)) {
            mapChildren(value, onInput, onStack);
        }
    }
};

/**
 * @param {IntermediateInput} input
 * @returns {boolean} true if evaluating the input has no observable effect.
 */
const isPure = input => {
    if (IMPURE_INPUTS.has(input.opcode)) return false;
    let pure = true;
    mapChildren(input.inputs, child => {
        if (!isPure(child)) pure = false;
        return child;
    }, stack => stack);
    return pure;
};

const isConstant = input => input.opcode === InputOpcode.CONSTANT;
const isNumberConstant = input => isConstant(input) && typeof input.inputs.value === 'number';
const isStringConstant = input => isConstant(input) && typeof input.inputs.value === 'string';
const isBooleanConstant = input => isConstant(input) && typeof input.inputs.value === 'boolean';
const isPositiveZero = input => isNumberConstant(input) && Object.is(input.inputs.value, 0);
const isNegativeZero = input => isNumberConstant(input) && Object.is(input.inputs.value, -0);
const isNumber = (input, value) => isNumberConstant(input) && input.inputs.value === value;

const numberConstant = value => new IntermediateInput(
    InputOpcode.CONSTANT, IntermediateInput.getNumberInputType(value), {value}
);

const booleanConstant = value => new IntermediateInput(InputOpcode.CONSTANT, InputType.BOOLEAN, {value});

/**
 * Same classification the IR generator gives string literals, without ever turning the
 * string into a number: a folded string must stay a string at runtime.
 * @param {string} value
 * @returns {IntermediateInput}
 */
const stringConstant = value => {
    let type = InputType.STRING_NAN;
    if (!Number.isNaN(+value) && (value.trim() !== '' || value.includes('\t'))) {
        type = InputType.STRING_NUM;
    } else if (value === 'true' || value === 'false') {
        type = InputType.STRING_BOOLEAN;
    }
    return new IntermediateInput(InputOpcode.CONSTANT, type, {value});
};

/**
 * @param {IntermediateInput} input
 * @returns {boolean} true if the input is a literal below zero (not -0).
 */
const isNegativeConstant = input => input.opcode === InputOpcode.CONSTANT &&
    typeof input.inputs.value === 'number' && input.inputs.value < 0;

const isSafeInputForEqualsOptimization = (input, other) => {
    // Only optimize constants
    if (input.opcode !== InputOpcode.CONSTANT) return false;
    // Only optimize when the constant can always be thought of as a number
    if (input.isAlwaysType(InputType.NUMBER) || input.isAlwaysType(InputType.STRING_NUM)) {
        if (other.isSometimesType(InputType.NUMBER_NAN | InputType.STRING_NAN | InputType.BOOLEAN_INTERPRETABLE)) {
            // Never optimize 0 if the other input can be NaN, '' or a boolean.
            // eg. if '< 0 = "" >' was optimized it would turn into `0 === +""`,
            //  which would be true even though Scratch would return false.
            return (+input.inputs.value) !== 0;
        }
        return true;
    }
    return false;
};

const constantOf = value => {
    if (typeof value === 'number') return numberConstant(value);
    if (typeof value === 'boolean') return booleanConstant(value);
    return stringConstant(value);
};

module.exports = {
    mapChildren,
    isPure,
    isConstant,
    isNumberConstant,
    isStringConstant,
    isBooleanConstant,
    isPositiveZero,
    isNegativeZero,
    isNegativeConstant,
    isNumber,
    isSafeInputForEqualsOptimization,
    stringConstant,
    constantOf
};
