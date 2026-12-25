const {test} = require('node:test');
const assert = require('node:assert');
const VirtualMachine = require('../../src/virtual-machine');
const JSGenerator = require('../../src/compiler/jsgen');

const CASES = [
    {name: 'pow2', modulus: '4', variable: 'byPow2'},
    {name: 'nonPow2', modulus: '3', variable: 'byNonPow2'},
    {name: 'negative', modulus: '-3', variable: 'byNegative'},
    {name: 'fractional', modulus: '0.5', variable: 'byFractional'}
];

const makeProject = () => {
    const blocks = {
        hat: {opcode: 'event_whenflagclicked', next: null, parent: null, inputs: {}, fields: {}, topLevel: true, x: 0, y: 0},
        xpos: {opcode: 'motion_xposition', next: null, parent: null, inputs: {}, fields: {}, topLevel: false}
    };
    let previous = 'hat';
    for (const testCase of CASES) {
        const setId = `set_${testCase.name}`;
        const modId = `mod_${testCase.name}`;
        blocks[setId] = {
            opcode: 'data_setvariableto',
            next: null,
            parent: previous,
            inputs: {VALUE: [3, modId, [10, '']]},
            fields: {VARIABLE: [testCase.variable, testCase.variable]},
            topLevel: false
        };
        blocks[modId] = {
            opcode: 'operator_mod',
            next: null,
            parent: setId,
            inputs: {NUM1: [3, 'xpos', [4, '0']], NUM2: [1, [4, testCase.modulus]]},
            fields: {},
            topLevel: false
        };
        blocks[previous].next = setId;
        previous = setId;
    }

    const variables = {};
    for (const testCase of CASES) variables[testCase.variable] = [testCase.variable, 0];

    return {
        targets: [
            {
                isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, blocks: {}, comments: {},
                currentCostume: 0, costumes: [], sounds: [], volume: 100, layerOrder: 0
            },
            {
                isStage: false, name: 'Sprite', variables, lists: {}, broadcasts: {}, blocks, comments: {},
                currentCostume: 0, costumes: [], sounds: [], volume: 100, layerOrder: 1,
                visible: true, x: 0, y: 0, size: 100, direction: 90, draggable: false, rotationStyle: 'all around'
            }
        ],
        monitors: [],
        extensions: [],
        meta: {semver: '3.0.0', vm: '0.2.0', agent: ''}
    };
};

const scratchMod = (n, modulus) => {
    let result = n % modulus;
    if (result / modulus < 0) result += modulus;
    return result;
};

test('modulo by a constant keeps floored-division semantics', async () => {
    let generated = '';
    JSGenerator.testingApparatus = {
        report (jsgen, factorySource) {
            generated += factorySource;
        }
    };

    const vm = new VirtualMachine();
    vm.setCompilerOptions({enabled: true});
    vm.runtime.start = () => {};
    await vm.loadProject(makeProject());

    const sprite = vm.runtime.targets.find(target => target.getName() === 'Sprite');
    const readVariable = name => Object.values(sprite.variables).find(variable => variable.name === name).value;

    for (const dividend of [7, -7, 0, 6, -6, 5.5, -5.5, 1, -1]) {
        sprite.setXY(dividend, 0);
        vm.greenFlag();
        for (let i = 0; i < 3; i++) vm.runtime._step();
        for (const testCase of CASES) {
            const expected = scratchMod(dividend, Number(testCase.modulus));
            assert.strictEqual(readVariable(testCase.variable), expected,
                `${dividend} mod ${testCase.modulus} === ${expected}`);
        }
    }

    assert.ok(generated.includes('modP2('), 'power-of-two modulus uses the multiply-free helper');
    assert.ok(!/mod\(toNotNaN/.test(generated), 'constant moduli avoid the generic runtime helper');

    JSGenerator.testingApparatus = null;
});

const block = (opcode, parent, next, inputs = {}, fields = {}) => ({
    opcode, parent, next, inputs, fields, topLevel: false
});

const variableField = name => ({VARIABLE: [name, name]});
const numberInput = value => [1, [4, String(value)]];
const warpMutation = {
    tagName: 'mutation', children: [], proccode: 'run', argumentids: '[]', argumentnames: '[]',
    argumentdefaults: '[]', warp: 'true'
};
const variableInput = name => [3, [12, name, name], [4, '']];

const makeIntegerProject = (dividend, between) => {
    const blocks = {
        hat: {...block('event_whenflagclicked', null, 'call'), topLevel: true, x: 0, y: 0},
        call: {...block('procedures_call', 'hat', null), mutation: warpMutation},
        define: {...block('procedures_definition', null, 'floor', {custom_block: [1, 'prototype']}),
            topLevel: true, x: 0, y: 500},
        prototype: {...block('procedures_prototype', 'define', null), shadow: true, mutation: warpMutation},
        floor: block('data_setvariableto', 'define', between ? 'change' : 'result',
            {VALUE: [3, 'floorOf', [10, '']]}, variableField('v')),
        floorOf: block('operator_mathop', 'floor', null, {NUM: [3, 'source', [4, '0']]},
            {OPERATOR: ['floor', null]}),
        source: block('motion_xposition', 'floorOf', null),
        result: block('data_setvariableto', between ? 'change' : 'floor', null,
            {VALUE: [3, 'mod', [10, '']]}, variableField('out')),
        mod: block('operator_mod', 'result', null, {NUM1: variableInput('v'), NUM2: numberInput(4)})
    };
    if (between) {
        Object.assign(blocks, between);
        blocks.change.parent = 'floor';
        blocks.change.next = 'result';
    }
    const project = makeProject();
    project.targets[1].blocks = blocks;
    project.targets[1].variables = {v: ['v', dividend], out: ['out', 'unset']};
    return project;
};

const addHalf = parent => block('data_changevariableby', parent, null, {VALUE: numberInput(0.5)}, variableField('v'));

const procedureMutation = (proccode, returns, argument) => ({
    ...warpMutation,
    proccode,
    argumentids: argument ? '["x"]' : '[]',
    argumentnames: argument ? '["x"]' : '[]',
    argumentdefaults: argument ? '[""]' : '[]',
    ...(returns ? {return: returns} : {})
});

const reporterDefinition = (proccode, value) => ({
    [`${proccode}Define`]: {
        ...block('procedures_definition', null, `${proccode}Set`, {custom_block: [1, `${proccode}Prototype`]}),
        topLevel: true, x: 500, y: 0
    },
    [`${proccode}Prototype`]: {
        ...block('procedures_prototype', `${proccode}Define`, null),
        shadow: true, mutation: procedureMutation(proccode)
    },
    [`${proccode}Set`]: block('data_setvariableto', `${proccode}Define`, `${proccode}Return`,
        {VALUE: numberInput(value)}, variableField('v')),
    [`${proccode}Return`]: block('procedures_return', `${proccode}Set`, null, {VALUE: numberInput(1)})
});

const FRACTION_MAKERS = {
    'a switch case': {
        change: block('control_switch', 'floor', 'result', {VALUE: numberInput(1), SUBSTACK: [2, 'case']}),
        case: block('control_case', 'change', null, {VALUE: numberInput(1), SUBSTACK: [2, 'add']}),
        add: addHalf('case')
    },
    'a loop left early': {
        change: block('control_repeat', 'floor', 'result', {TIMES: numberInput(1), SUBSTACK: [2, 'add']}),
        add: {...addHalf('change'), next: 'leave'},
        leave: block('control_break', 'add', 'restore'),
        restore: block('data_setvariableto', 'leave', null, {VALUE: numberInput(8)}, variableField('v'))
    },
    'a for each counter': {
        change: block('control_for_each', 'floor', 'result', {VALUE: numberInput(1), SUBSTACK: [2, 'add']},
            variableField('v')),
        add: addHalf('change')
    },
    'a skipped custom reporter': {
        change: {...addHalf('floor'), next: 'check'},
        check: block('control_if', 'change', 'result', {CONDITION: [2, 'both']}),
        both: block('operator_and', 'check', null, {OPERAND1: [2, 'never'], OPERAND2: [2, 'called']}),
        never: block('operator_equals', 'both', null, {OPERAND1: variableInput('v'), OPERAND2: [1, [10, '100']]}),
        called: block('operator_equals', 'both', null, {OPERAND1: [3, 'reporter', [10, '']], OPERAND2: [1, [10, '1']]}),
        reporter: {...block('procedures_call', 'called', null), mutation: procedureMutation('reporter', '1')},
        ...reporterDefinition('reporter', 8)
    }
};

const run = async project => {
    const vm = new VirtualMachine();
    vm.setCompilerOptions({enabled: true});
    vm.runtime.start = () => {};
    await vm.loadProject(project);
    const sprite = vm.runtime.targets.find(target => target.getName() === 'Sprite');
    return dividend => {
        sprite.setXY(dividend, 0);
        vm.greenFlag();
        for (let i = 0; i < 3; i++) vm.runtime._step();
        return Object.values(sprite.variables).find(variable => variable.name === 'out').value;
    };
};

test('integer dividends are masked without changing the result', async () => {
    let generated = '';
    JSGenerator.testingApparatus = {
        report (jsgen, factorySource) {
            generated += factorySource;
        }
    };
    const result = await run(makeIntegerProject(0, null));
    for (const dividend of [0, -0, 1, -1, 4, -4, 7, -7, 2147483647, -2147483649, 4294967301, 1099511627781]) {
        const expected = scratchMod(Math.floor(dividend), 4) || 0;
        assert.strictEqual(result(dividend), expected, `floor(${dividend}) mod 4`);
    }
    assert.ok(/& 3 \|\|/.test(generated), 'a known integer is masked');
    assert.ok(!generated.includes('modP2('), 'no helper is needed for a known integer');
    JSGenerator.testingApparatus = null;
});

for (const [name, between] of Object.entries(FRACTION_MAKERS)) {
    test(`a fraction made by ${name} is not masked away`, async () => {
        let generated = '';
        JSGenerator.testingApparatus = {
            report (jsgen, factorySource) {
                generated += factorySource;
            }
        };
        const result = await run(makeIntegerProject(0, structuredClone(between)));
        assert.strictEqual(result(5), 1.5);
        assert.ok(generated.includes('modP2('), generated);
        JSGenerator.testingApparatus = null;
    });
}

test('a custom reporter used as an argument changes variable types', async () => {
    const project = makeIntegerProject(0, {
        change: {...block('procedures_call', 'floor', 'result', {x: [3, 'inner', [10, '']]}),
            mutation: procedureMutation('outer %s', null, true)},
        inner: {...block('procedures_call', 'change', null), mutation: procedureMutation('inner', '1')},
        ...reporterDefinition('inner', 5.5),
        outerDefine: {...block('procedures_definition', null, 'outerBody', {custom_block: [1, 'outerPrototype']}),
            topLevel: true, x: 900, y: 0},
        outerBody: block('looks_hide', 'outerDefine', null),
        outerPrototype: {...block('procedures_prototype', 'outerDefine', null),
            shadow: true, mutation: procedureMutation('outer %s', null, true)}
    });
    const result = await run(project);
    assert.strictEqual(result(5), 1.5);
});

const optimizerParts = () => ({
    ...require('../../src/compiler/iroptimizer'),
    ...require('../../src/compiler/intermediate'),
    ...require('../../src/compiler/enums')
});

const opaqueBlocks = {
    'raw source': ({IntermediateStackBlock, StackOpcode}) =>
        new IntermediateStackBlock(StackOpcode.RAW_SOURCE, {fragments: []}),
    'an extension command': ({IntermediateStackBlock, StackOpcode}) =>
        new IntermediateStackBlock(StackOpcode.EXTENSION, {inputs: {}, compiler: {pure: false}}),
    'an extension control block': ({IntermediateStackBlock, IntermediateStack, StackOpcode}) =>
        new IntermediateStackBlock(StackOpcode.EXTENSION_CONTROL, {
            inputs: {}, substacks: {1: new IntermediateStack([])}, compiler: {pure: false}
        })
};

for (const [name, makeBlock] of Object.entries(opaqueBlocks)) {
    test(`${name} may break, continue or return`, () => {
        const parts = optimizerParts();
        const {IROptimizer, TypeState, IntermediateStackBlock, IntermediateStack, IntermediateInput} = parts;
        const {StackOpcode, InputOpcode, InputType} = parts;
        const variable = {scope: 'target', id: 'v', name: 'v'};
        const constant = value => new IntermediateInput(InputOpcode.CONSTANT, InputType.NUMBER_POS_INT, {value});
        const setVariable = () => new IntermediateStackBlock(StackOpcode.VAR_SET, {variable, value: constant(8)});
        const read = new IntermediateInput(InputOpcode.VAR_GET, InputType.ANY, {variable});
        const show = new IntermediateStackBlock(StackOpcode.LOOKS_SAY, {message: read});
        const loop = new IntermediateStackBlock(StackOpcode.CONTROL_REPEAT, {
            times: constant(2), do: new IntermediateStack([show, makeBlock(parts), setVariable()])
        });
        const optimizer = new IROptimizer({procedures: {}});
        const state = new TypeState();
        optimizer.analyzeStack(new IntermediateStack([setVariable(), loop]), state);
        assert.strictEqual(read.type, InputType.ANY, 'the next iteration can start at the block');
        assert.strictEqual(state.getVariableType(variable), InputType.ANY, 'the loop can end at the block');
        assert.strictEqual(optimizer.exitState.getVariableType(variable), InputType.ANY, 'so can the procedure');
    });
}
