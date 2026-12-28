const {test} = require('node:test');
const assert = require('node:assert');
const Data = require('../../src/blocks/scratch3_data');

const blocks = new Data();

const lists = {};
const util = {
    target: {
        lookupOrCreateList (id, name) {
            if (!(name in lists)) {
                lists[name] = {value: []};
            }
            return lists[name];
        }
    }
};

test('getItemNumOfList returns the index of an item (basic)', () => {
    lists.list = {value: ['apple', 'taco', 'burrito', 'extravaganza']};
    const args = {ITEM: 'burrito', LIST: {name: 'list'}};
    const index = blocks.getItemNumOfList(args, util);
    assert.strictEqual(index, 3);
});

test('getItemNumOfList returns 0 when an item is not found', () => {
    lists.list = {value: ['aaaaapple', 'burrito']};
    const args = {ITEM: 'jump', LIST: {name: 'list'}};
    const index = blocks.getItemNumOfList(args, util);
    assert.strictEqual(index, 0);
});

test('getItemNumOfList uses Scratch comparison', () => {
    lists.list = {value: ['jump', 'Jump', '123', 123, 800]};
    const args = {LIST: {name: 'list'}};

    // Be case-insensitive:
    args.ITEM = 'Jump';
    assert.strictEqual(blocks.getItemNumOfList(args, util), 1);

    // Be type-insensitive:
    args.ITEM = 123;
    assert.strictEqual(blocks.getItemNumOfList(args, util), 3);
    args.ITEM = '800';
    assert.strictEqual(blocks.getItemNumOfList(args, util), 5);
});

test('case-sensitive list option uses exact matches', () => {
    const exactBlocks = new Data({runtimeOptions: {caseSensitiveLists: true}});
    lists.list = {value: ['jump', 'Jump']};
    const args = {ITEM: 'Jump', LIST: {name: 'list'}};

    assert.strictEqual(exactBlocks.getItemNumOfList(args, util), 2);
    assert.strictEqual(exactBlocks.listContainsItem(args, util), true);
    args.ITEM = 'JUMP';
    assert.strictEqual(exactBlocks.listContainsItem(args, util), false);
});

test('read and reset lists with non-array values', () => {
    const args = {LIST: {id: 'broken', name: 'broken'}, INDEX: 1, ITEM: 'e'};
    const list = util.target.lookupOrCreateList('broken', 'broken');
    list.value = 'hello';
    assert.strictEqual(blocks.lengthOfList(args, util), 5);
    assert.strictEqual(blocks.getItemOfList(args, util), 'h');
    assert.strictEqual(blocks.getItemNumOfList(args, util), 2);
    assert.strictEqual(blocks.listjson(args, util), '"hello"');
    blocks.deleteOfList({...args, INDEX: 'all'}, util);
    assert.deepStrictEqual(list.value, []);
    list.value = 0;
    assert.strictEqual(blocks.lengthOfList(args, util), undefined);
    assert.strictEqual(blocks.getItemNumOfList(args, util), 0);
    blocks.deleteAllOfList(args, util);
    assert.deepStrictEqual(list.value, []);
});
