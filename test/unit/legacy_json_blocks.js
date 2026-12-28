const {test} = require('node:test');
const assert = require('node:assert/strict');
const JsonBlocks = require('../../src/blocks/scratch3_json');

test('legacy dictionary blocks round trip values and leave missing variables uninstalled', () => {
    const blocks = new JsonBlocks({});
    const variables = {existing: {id: 'existing', name: 'dict', type: '', value: '{"a":1}'}};
    const util = {target: {variables, lookupVariableById: id => variables[id]}};
    const args = {JSON: {id: 'existing', name: 'dict'}, KEY: 'a'};
    assert.equal(blocks.dictGet(args, util), 1);
    blocks.dictSet({...args, VALUE: '[2,3]'}, util);
    assert.deepEqual(blocks.dictGet(args, util), [2, 3]);
    blocks.dictDelete(args, util);
    assert.equal(blocks.dictStringify(args, util), '{}');
    assert.throws(() => blocks.dictGet({JSON: 'missing', KEY: 'a'}, util), /Invalid variable type: undefined/);
    assert.equal(variables.missing, undefined);
});

test('legacy list blocks tolerate missing menu selections', () => {
    const blocks = new JsonBlocks({});
    const util = {target: {lookupVariableByNameAndType: () => null}};
    assert.equal(blocks.getListAs({}, util), '');
    assert.equal(blocks.setListToArray({}, util), undefined);
    assert.equal(blocks.getListAs({LIST: null}, util), '');
    assert.equal(blocks.setListToArray({LIST: null}, util), undefined);
});
