// @ts-check

const {StackOpcode, InputOpcode, InputType} = require('./enums.js');
const {constantOf, isBooleanConstant, isConstant, isNumberConstant, isPure, mapChildren} = require('./ir-values');
const {operations} = require('../blocks/definitions');

/* eslint-disable no-unused-vars */
const {IntermediateInput, IntermediateStack} = require('./intermediate');
/* eslint-enable no-unused-vars */

/**
 * @fileoverview Constant folding and dead branch removal on the intermediate representation.
 *
 * Every fold here computes exactly what the JavaScript generated for the unfolded node would
 * compute at runtime, so folding never changes what a project does. Folds that would drop an
 * input only do so when the generated code would not have evaluated it either, or when the
 * input has no side effects.
 */

/**
 * Inputs that expect their direct inputs to stay in the shape the project author wrote them,
 * because a constant is spliced into their source as-is instead of as a literal.
 */
const RAW_INPUT_CONSUMERS = new Set([
    InputOpcode.EXTENSION,
    InputOpcode.RAW_SOURCE,
    StackOpcode.EXTENSION,
    StackOpcode.RAW_SOURCE
]);

const foldOperator = (input, operation) => {
    const node = input.inputs;
    if (operation.foldable !== false) {
        const values = {};
        let known = true;
        for (const name in operation.inputs) {
            const {kind, valueType} = operation.inputs[name];
            const operand = node[name];
            if (kind === 'field') {
                values[name] = operand;
            } else if (isConstant(operand) && (!valueType || typeof operand.inputs.value === valueType)) {
                values[name] = operand.inputs.value;
            } else {
                known = false;
                break;
            }
        }
        if (known && (!operation.foldable || operation.foldable(values))) return constantOf(operation.run(values));
    }
    return (operation.simplify && operation.simplify(node)) || input;
};

/**
 * Fold a single node whose children have already been folded.
 * @param {IntermediateInput} input
 * @returns {IntermediateInput} The replacement node, or the same node if nothing applies.
 */
const foldOperation = input => {
    const node = input.inputs;

    switch (input.opcode) {
    case InputOpcode.CAST_BOOLEAN:
        return isConstant(node.target) ? node.target.toType(InputType.BOOLEAN) : input;
    case InputOpcode.CAST_NUMBER:
        return isConstant(node.target) ? node.target.toType(InputType.NUMBER) : input;
    case InputOpcode.CAST_NUMBER_INDEX:
        return isConstant(node.target) ? node.target.toType(InputType.NUMBER_INDEX) : input;
    case InputOpcode.CAST_NUMBER_OR_NAN:
        return isConstant(node.target) ? node.target.toType(InputType.NUMBER_OR_NAN) : input;
    case InputOpcode.CAST_STRING:
        return isConstant(node.target) ? node.target.toType(InputType.STRING) : input;
    case InputOpcode.CAST_COLOR:
        return isConstant(node.target) ? node.target.toType(InputType.COLOR) : input;
    }

    const operation = operations.get(input.opcode);
    return operation ? foldOperator(input, operation) : input;
};

/**
 * Fold an input and everything inside it.
 * @param {IntermediateInput} input
 * @param {boolean} [allowConstant] Whether this input may be replaced by a constant.
 * @returns {IntermediateInput}
 */
const foldInput = (input, allowConstant = true) => {
    const childrenMayBecomeConstants = !RAW_INPUT_CONSUMERS.has(input.opcode);
    // eslint-disable-next-line no-use-before-define
    mapChildren(input.inputs, child => foldInput(child, childrenMayBecomeConstants), foldStack);

    if (isConstant(input)) return input;
    const folded = foldOperation(input);
    if (!allowConstant && folded !== input && isConstant(folded)) return input;
    return folded;
};

/**
 * @param {import('./intermediate').IntermediateStackBlock} block A block whose inputs are folded.
 * @returns {import('./intermediate').IntermediateStackBlock[]} What the block reduces to.
 */
const foldStackBlock = block => {
    const node = block.inputs;

    switch (block.opcode) {
    case StackOpcode.NOP:
        return [];
    case StackOpcode.CONTROL_IF_ELSE:
        if (isBooleanConstant(node.condition)) {
            return (node.condition.inputs.value ? node.whenTrue : node.whenFalse).blocks;
        }
        if (node.whenTrue.blocks.length === 0 && node.whenFalse.blocks.length === 0 && isPure(node.condition)) {
            return [];
        }
        return [block];
    case StackOpcode.CONTROL_WHILE:
        if (isBooleanConstant(node.condition) && !node.condition.inputs.value) return [];
        return [block];
    case StackOpcode.CONTROL_REPEAT:
        if (isNumberConstant(node.times) && !(node.times.inputs.value >= 0.5)) return [];
        return [block];
    case StackOpcode.CONTROL_FOR:
        if (isNumberConstant(node.count) && !(node.count.inputs.value > 0)) return [];
        return [block];
    case StackOpcode.CONTROL_WAIT_UNTIL:
        if (isBooleanConstant(node.condition) && node.condition.inputs.value) return [];
        return [block];
    }

    return [block];
};

/**
 * Fold a stack of blocks in place.
 * @param {IntermediateStack} stack
 * @returns {IntermediateStack} The same stack.
 */
const foldStack = stack => {
    const blocks = [];
    for (const block of stack.blocks) {
        const childrenMayBecomeConstants = !RAW_INPUT_CONSUMERS.has(block.opcode);
        mapChildren(block.inputs, child => foldInput(child, childrenMayBecomeConstants), foldStack);
        blocks.push(...foldStackBlock(block));
    }
    stack.blocks = blocks;
    return stack;
};

module.exports = {
    foldInput,
    foldStack,
    isPure
};
