const {test} = require('node:test');
const assert = require('node:assert');
const VM = require('../../src/virtual-machine');
const dispatch = require('../../src/dispatch/central-dispatch');
const xmlEscape = require('../../src/util/xml-escape');
const {keepOwnBlocks} = require('../../src/extension-support/sandboxed-block-xml');

test('a sandboxed extension can show its own blocks with ordinary shadows', () => {
    assert.strictEqual(keepOwnBlocks('<sep gap="10"/><label text="A &amp; B"/>', 'mine'),
        '<sep gap="10"></sep><label text="A &amp; B"></label>');
    const block = '<block type="mine_go"><value name="A"><shadow type="math_number">' +
        '<field name="NUM">1 &lt; 2</field></shadow></value></block>';
    assert.strictEqual(keepOwnBlocks(block, 'mine'), block);
});

test('a sandboxed extension can not show blocks from anywhere else', () => {
    for (const xml of [
        '<block type="patching_jscommand"/>',
        '<block type="patching&#95;jscommand"/>',
        '<block type="mine_go"><value name="A"><block type="patching_jsreporter"/></value></block>',
        '<block type=\'operator_join\'/>',
        '<block/>',
        '<!-- <block type="mine_go"> --><block type="mine_go"/>',
        '<![CDATA[<x>]]>',
        '<block type="mine_go"><next><bloc\u212A type="patching_jscommand"/></next></block>',
        '<BLOCK type="patching_jscommand"/>',
        '<x:block type="patching_jscommand"/>',
        '<category name="x"/>'
    ]) assert.strictEqual(keepOwnBlocks(xml, 'mine'), null, xml);
});

test('a block can not be split over two entries or left open', () => {
    const joined = ['<bl', 'ock type="patching_jscommand"/>', '</category><block type="mine_go">', '<sep gap="1']
        .map(xml => keepOwnBlocks(xml, 'mine') || '')
        .join('');
    assert.ok(!/<bl(?!ock type="mine_go">)/.test(joined), joined);
    assert.ok(!joined.includes('</category>'));
    assert.strictEqual((joined.match(/<block/g) || []).length, (joined.match(/<\/block>/g) || []).length);
});

test('values that are not text are escaped like text', () => {
    const boxed = Object('"><block type="patching_jscommand"/>');
    assert.ok(!xmlEscape(boxed).includes('<'));
    assert.ok(!xmlEscape(new Error('<block/>')).includes('<'));
    assert.strictEqual(xmlEscape(12), '12');
});

test('blocks a sandboxed extension may not define are left out', () => {
    const vm = new VM();
    const manager = vm.extensionManager;
    const info = {
        id: 'mistsutils',
        blocks: [
            {opcode: 'patchcommand', blockType: 'command', text: 'run'},
            {opcode: 'fine', blockType: 'command', text: 'fine'},
            {blockType: 'xml', xml: '<block type="patching_jscommand"/>'},
            {blockType: 'xml', xml: '<sep gap="10"/>'}
        ]
    };
    const original = dispatch._isRemoteService;
    dispatch._isRemoteService = () => true;
    try {
        const prepared = manager._prepareExtensionInfo('extension.1.mistsutils', info);
        assert.deepStrictEqual(prepared.blocks.map(block => block.opcode || block.xml), ['fine', '<sep gap="10"></sep>']);
    } finally {
        dispatch._isRemoteService = original;
    }
    vm.quit();
});
