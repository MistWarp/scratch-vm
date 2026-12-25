// @ts-check

const {createPrimitive} = require('./define');
const operators = require('./operators');

const blockDefinitions = Object.assign(Object.create(null), operators);

const operations = new Map();
const addOperation = (name, definition) => {
    if (!definition.ir) definition.ir = name;
    if (operations.has(definition.ir)) throw new Error(`Two blocks compile to ${definition.ir}`);
    if (definition.lower && (definition.foldable !== false || definition.variadic)) {
        throw new Error(`${name} has "lower", so it needs "foldable: false" and cannot be variadic`);
    }
    operations.set(definition.ir, definition);
};

for (const opcode in blockDefinitions) {
    const definition = blockDefinitions[opcode];
    if (definition.kind === 'block') addOperation(opcode, definition);
    if (definition.kind === 'choice') {
        for (const [name, choice] of definition.choices) addOperation(`${opcode}.${name}`, choice);
    }
}

const createPrimitives = definitions => {
    const primitives = {};
    for (const opcode in definitions) primitives[opcode] = createPrimitive(definitions[opcode]);
    return primitives;
};

module.exports = {blockDefinitions, operations, createPrimitives};
