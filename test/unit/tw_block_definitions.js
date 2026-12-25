const {test} = require('node:test');
const assert = require('node:assert');
const nanolog = require('@turbowarp/nanolog');
const VM = require('../../src/virtual-machine');
const JSGenerator = require('../../src/compiler/jsgen');
const {blockDefinitions, operations} = require('../../src/blocks/definitions');
const {IntermediateInput} = require('../../src/compiler/intermediate');
const {InputType} = require('../../src/compiler/enums');

nanolog.disable();

const LITERALS = [
    '', ' ', '\t', '0', '-0', '1', '3', '-2', '2.5', '1.0', '1e3', '1e-7', '0x10', 'Infinity', '-Infinity', 'NaN',
    'true', 'FALSE', 'apple', 'APPLE', 'p', '$&', '.*'
];
const RUNTIME_VALUES = [
    ...LITERALS, 0, -0, 1, 3, -2, 2.5, -0.5, 16, 90, 1e21, Infinity, -Infinity, NaN, true, false
];
const FEW_LITERALS = ['', '0', '3', '-2', '2.5', 'Infinity', 'apple', 'p', '$&'];
const FEW_RUNTIME_VALUES = [...FEW_LITERALS, -0, 3, NaN, true];

const variants = [];
for (const [opcode, definition] of Object.entries(blockDefinitions)) {
    if (opcode === 'operator_random' || definition.kind === 'constant') continue;
    const choices = definition.kind === 'choice' ?
        [...definition.choices].map(([name, choice]) => [name, choice, {[definition.field]: [name, null]}]) :
        [[null, definition, {}]];
    for (const [name, choice, fields] of choices) {
        const inputs = Object.values(choice.inputs);
        const fieldInput = inputs.find(input => input.kind === 'field');
        const names = inputs.filter(input => input.kind !== 'field').map(input => input.name);
        const base = {opcode, definition: choice, names, fields, mutation: null, title: name ? `${opcode} ${name}` : opcode};
        if (fieldInput) {
            for (const value of ['uppercase', 'lowercase']) {
                variants.push({...base, title: `${opcode} ${value}`, fields: {[fieldInput.name]: [value, null]}});
            }
        } else {
            variants.push(base);
        }
        if (choice.variadic) {
            variants.push({
                ...base,
                title: `${base.title} with three inputs`,
                names: [...names, `${choice.variadic}3`],
                mutation: {tagName: 'mutation', children: [], itemcount: '3'}
            });
        }
    }
}

const combinations = (values, length) => (length === 0 ?
    [[]] :
    combinations(values, length - 1).flatMap(rest => values.map(value => [...rest, value])));

const compiledResults = async (variant, sets, asInput) => {
    const vm = new VM();
    const errors = [];
    vm.on('COMPILE_ERROR', (target, error) => errors.push(error));
    const blocks = {
        hat: {opcode: 'event_whenflagclicked', topLevel: true, parent: null, next: null, inputs: {}, fields: {}}
    };
    let last = 'hat';
    sets.forEach((values, i) => {
        blocks[`operator${i}`] = {
            opcode: variant.opcode,
            parent: `add${i}`,
            next: null,
            inputs: Object.fromEntries(variant.names.map((name, j) => [name, asInput(values[j])])),
            fields: variant.fields,
            ...(variant.mutation ? {mutation: variant.mutation} : {})
        };
        blocks[`add${i}`] = {
            opcode: 'data_addtolist',
            parent: last,
            next: null,
            inputs: {ITEM: [3, `operator${i}`, [10, '']]},
            fields: {LIST: ['out', 'out']}
        };
        blocks[last].next = `add${i}`;
        last = `add${i}`;
    });
    await vm.loadProject({
        targets: [{
            isStage: true,
            name: 'Stage',
            variables: Object.fromEntries(RUNTIME_VALUES.map((value, i) => [`v${i}`, [`v${i}`, 0]])),
            lists: {out: ['out', []]},
            broadcasts: {},
            blocks,
            comments: {},
            costumes: [{
                name: 'dummy',
                dataFormat: 'svg',
                assetId: 'cd21514d0531fdffb22204e0ec5ed84a',
                md5ext: 'cd21514d0531fdffb22204e0ec5ed84a.svg'
            }],
            sounds: []
        }],
        meta: {semver: '3.0.0', vm: '0.2.0', agent: ''}
    });
    vm.runtime.runtimeOptions.miscLimits = false;
    const stage = vm.runtime.getTargetForStage();
    RUNTIME_VALUES.forEach((value, i) => {
        stage.variables[`v${i}`].value = value;
    });
    let source = '';
    JSGenerator.testingApparatus = {report: (generator, generated) => {
        source += generated;
    }};
    vm.greenFlag();
    vm.runtime._step();
    JSGenerator.testingApparatus = null;
    vm.quit();
    assert.deepStrictEqual(errors, []);
    return {results: stage.variables.out.value, source};
};

const interpret = (vm, variant, values) => {
    const args = {mutation: variant.mutation || undefined};
    variant.names.forEach((name, i) => {
        args[name] = values[i];
    });
    for (const [name, [value]] of Object.entries(variant.fields)) args[name] = value;
    return vm.runtime._primitives[variant.opcode](args);
};

const isTooLong = (variant, values) => variant.opcode === 'operator_repeat' &&
    Number(values[1]) > 1000 && Number.isFinite(Number(values[1]));

const describe = values => values.map(value => (Object.is(value, -0) ? '-0' : JSON.stringify(value) || `${value}`));

const typeOf = value => {
    if (typeof value === 'number') return IntermediateInput.getNumberInputType(value);
    return typeof value === 'boolean' ? InputType.BOOLEAN : InputType.STRING;
};

for (const variant of variants) {
    test(`${variant.title} gives the same result interpreted, folded and compiled`, async () => {
        const vm = new VM();
        const isSmall = variant.names.length < 3;
        const setsOf = values => combinations(values, variant.names.length).filter(set => !isTooLong(variant, set));
        const runtimeSets = setsOf(isSmall ? RUNTIME_VALUES : FEW_RUNTIME_VALUES);
        const literalSets = setsOf(isSmall ? LITERALS : FEW_LITERALS);
        const compiled = await compiledResults(variant, runtimeSets, value => {
            const id = `v${RUNTIME_VALUES.findIndex(other => Object.is(other, value))}`;
            return [3, [12, id, id], [10, '']];
        });
        const folded = await compiledResults(variant, literalSets, value => [1, [10, value]]);
        assert.strictEqual(compiled.results.length, runtimeSets.length);
        assert.strictEqual(folded.results.length, literalSets.length);

        const check = (name, sets, results) => sets.forEach((values, i) => {
            const expected = interpret(vm, variant, values);
            assert.ok(
                Object.is(results[i], expected),
                `${name}(${describe(values)}) gave ${describe([results[i]])}, interpreted ${describe([expected])}`
            );
            const type = typeOf(expected);
            assert.strictEqual(type & variant.definition.returns, type, `${describe([expected])} is not in "returns"`);
        });
        check('compiled', runtimeSets, compiled.results);
        check('folded', literalSets, folded.results);
        vm.quit();
    });
}

test('every operation has its own compiler name', () => {
    assert.strictEqual(operations.get('op.add'), blockDefinitions.operator_add);
    assert.strictEqual(operations.get('op.sqrt'), blockDefinitions.operator_mathop.choices.get('sqrt'));
    assert.strictEqual(operations.get('operator_clamp'), blockDefinitions.operator_clamp);
});

test('clamp, min and max compile to plain Math calls', async () => {
    const variable = value => [3, [12, value, value], [10, '']];
    const source = async (opcode, names, mutation) => (await compiledResults(
        {opcode, names, fields: {}, mutation}, [names.map((name, i) => `v${i}`)], variable
    )).source;
    const mutation = {tagName: 'mutation', children: [], itemcount: '3'};
    assert.match(await source('operator_min', ['NUM1', 'NUM2', 'NUM3'], mutation), /Math\.min\(Math\.min\(/);
    assert.match(await source('operator_max', ['NUM1', 'NUM2'], null), /Math\.max\(/);
    const clamp = await source('operator_clamp', ['NUM', 'MIN', 'MAX'], null);
    assert.match(clamp, /Math\.min\(Math\.max\(/);
    assert.doesNotMatch(clamp, /listsMayHaveChanged/);
});

test('pick random keeps decimals when a bound is written with a decimal point', async () => {
    const variant = {opcode: 'operator_random', names: ['FROM', 'TO'], fields: {}, mutation: null};
    const source = async (from, to) => (await compiledResults(variant, [[from, to]], value => [1, [10, value]])).source;
    assert.match(await source('1.0', '2.0'), /randomFloat\(1, 2\)/);
    assert.match(await source('2', '1.0'), /randomFloat\(1, 2\)/);
    assert.match(await source('2', '1'), /randomInt\(1, 2\)/);
    assert.match(await source('4', '4'), /push\(4\)|= 4/);
});

test('replacing _random still changes pick random', () => {
    const vm = new VM();
    vm.runtime.ext_scratch3_operators._random = () => 42;
    assert.strictEqual(vm.runtime._primitives.operator_random({FROM: 1, TO: 10}), 42);
    vm.quit();
});
