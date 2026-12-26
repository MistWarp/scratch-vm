const {test} = require('node:test');
const assert = require('node:assert');
const VM = require('../../src/virtual-machine');
const dispatch = require('../../src/dispatch/central-dispatch');
const {usesOnlyOwnBlocks} = require('../../src/extension-support/sandboxed-block-xml');

test('a sandboxed extension can show its own blocks with ordinary shadows', () => {
    assert.ok(usesOnlyOwnBlocks('<sep gap="10"/><label text="Hi"/>', 'mine'));
    assert.ok(usesOnlyOwnBlocks(
        '<block type="mine_go"><value name="A"><shadow type="math_number"><field name="NUM">1</field></shadow></value></block>',
        'mine'
    ));
});

test('a sandboxed extension can not show blocks from anywhere else', () => {
    for (const xml of [
        '<block type="patching_jscommand"/>',
        '<block type="patching&#95;jscommand"/>',
        '<block type="mine_go"><value name="A"><block type="patching_jsreporter"/></value></block>',
        '<block type=\'operator_join\'/>',
        '<block/>',
        '<!-- <block type="mine_go"> --><block type="mine_go"/>',
        '<![CDATA[<x>]]>'
    ]) assert.ok(!usesOnlyOwnBlocks(xml, 'mine'), xml);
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
        assert.deepStrictEqual(prepared.blocks.map(block => block.opcode || block.xml), ['fine', '<sep gap="10"/>']);
    } finally {
        dispatch._isRemoteService = original;
    }
    vm.quit();
});
