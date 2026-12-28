interface BlockInfo {
    id: string;
    opcode: string;
    fields: Record<string, {id?: string | null; value: unknown}>;
    inputs: Record<string, {block: string | null; shadow?: string | null}>;
    mutation?: Record<string, unknown> | null;
}
interface Container<Block, Cached> {
    _cache: {_executeCached: Record<string, Cached | BlockInfo | undefined>};
    getBlock (id: string): Block | undefined;
    getOpcode (block: Block): string;
    getFields (block: Block): BlockInfo['fields'];
    getInputs (block: Block): BlockInfo['inputs'];
    getMutation (block: Block): BlockInfo['mutation'];
}

/**
 * A private method shared with execute to build an object containing the block
 * information execute needs and that is reset when other cached Blocks info is
 * reset.
 * @param {Blocks} blocks Blocks containing the expected blockId
 * @param {string} blockId blockId for the desired execute cache
 * @param {function} CacheType constructor for cached block information
 * @return {object} execute cache object
 */
const getCached = function <Block, Cached extends object> (blocks: Container<Block, Cached>, blockId: string,
    CacheType?: new (blocks: Container<Block, Cached>, info: BlockInfo) => Cached) {
    let cached = blocks._cache._executeCached[blockId];
    if (typeof cached !== 'undefined') {
        return cached;
    }

    const block = blocks.getBlock(blockId);
    if (typeof block === 'undefined') return null;

    if (typeof CacheType === 'undefined') {
        cached = {
            id: blockId,
            opcode: blocks.getOpcode(block),
            fields: blocks.getFields(block),
            inputs: blocks.getInputs(block),
            mutation: blocks.getMutation(block)
        };
    } else {
        cached = new CacheType(blocks, {
            id: blockId,
            opcode: blocks.getOpcode(block),
            fields: blocks.getFields(block),
            inputs: blocks.getInputs(block),
            mutation: blocks.getMutation(block)
        });
    }

    blocks._cache._executeCached[blockId] = cached;
    return cached;
};

export = {getCached};
