// @ts-check

const Cast = require('../../util/cast');
const {InputType} = require('../../compiler/enums');
const {js} = require('../../compiler/js-template');

const input = (kind, type, cast, valueType) => name => ({kind, name, type, cast, valueType});

const number = input('number', InputType.NUMBER, 'Cast.toNumber(#)', 'number');
const index = input('index', InputType.NUMBER_INDEX, 'Math.floor(Cast.toNumber(#))', 'number');
const text = input('text', InputType.STRING, 'Cast.toString(#)', 'string');
const boolean = input('boolean', InputType.BOOLEAN, 'Cast.toBoolean(#)', 'boolean');
const any = input('any', null, '#', null);
const field = input('field', null, '#', null);

const block = definition => ({kind: 'block', ...definition});

const constant = (value, options = {}) => ({kind: 'constant', value, ...options});

const chooseByField = (name, choices) => ({
    kind: 'choice',
    field: name,
    choices: new Map(Object.entries(choices))
});

const operandCount = mutation => {
    const count = parseInt(mutation?.itemcount, 10);
    return count >= 2 ? count : 2;
};

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

const compileRun = definition => {
    const names = Object.keys(definition.inputs);
    for (const name of names) {
        if (!IDENTIFIER.test(name)) throw new Error(`Block input name is not an identifier: ${name}`);
    }
    const read = sources => `run({${
        names.map((name, i) => `${name}: ${definition.inputs[name].cast.replace('#', () => sources[i])}`).join(', ')
    }})`;
    const first = read(names.map(name => `args[${JSON.stringify(definition.inputs[name].name)}]`));
    const body = definition.variadic ? `{
        const count = args.mutation ? operandCount(args.mutation) : 2;
        let result = ${first};
        for (let i = 3; i <= count; i++) {
            result = ${read(['result', `args[${JSON.stringify(definition.variadic)} + i]`])};
        }
        return result;
    }` : first;
    return new Function('run', 'Cast', 'operandCount', `return args => ${body}`)(definition.run, Cast, operandCount);
};

const createPrimitive = definition => {
    if (definition.kind === 'constant') return () => definition.value;
    if (definition.kind === 'block') return compileRun(definition);
    const choices = new Map();
    for (const [name, choice] of definition.choices) choices.set(name, compileRun(choice));
    return args => {
        const run = choices.get(Cast.toString(args[definition.field]).toLowerCase());
        return run ? run(args) : 0;
    };
};

module.exports = {
    number,
    index,
    text,
    boolean,
    any,
    field,
    block,
    constant,
    chooseByField,
    operandCount,
    createPrimitive,
    js
};
