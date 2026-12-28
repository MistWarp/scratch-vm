type Link = string | null | undefined;
interface LinkedBlock {
    id: string;
    inputs: Record<string, {block: Link; shadow?: Link}>;
    parent?: Link;
    next: Link;
    obscuredHeadShadows?: Link[];
}

import uid = require('./uid');

/**
 * Mutate the given blocks to have new IDs and update all internal ID references.
 * @param {array} blocks - blocks to be mutated.
 * @returns {object} map from each old block ID to its new ID.
 */
export = (blocks: LinkedBlock[]) => {
    const oldToNew: Record<string, string> = {};

    // First update all top-level IDs and create old-to-new mapping
    for (let i = 0; i < blocks.length; i++) {
        const newId = uid();
        const oldId = blocks[i].id;
        blocks[i].id = oldToNew[oldId] = newId;
    }

    // Then go back through and update inputs (block/shadow)
    // and next/parent properties
    for (let i = 0; i < blocks.length; i++) {
        for (const key in blocks[i].inputs) {
            const input = blocks[i].inputs[key];
            input.block = oldToNew[input.block as string];
            input.shadow = oldToNew[input.shadow as string];
        }
        if (blocks[i].parent) {
            blocks[i].parent = oldToNew[blocks[i].parent!];
        }
        if (blocks[i].next) {
            blocks[i].next = oldToNew[blocks[i].next!];
        }
        if (blocks[i].obscuredHeadShadows) {
            blocks[i].obscuredHeadShadows = blocks[i].obscuredHeadShadows!.map(id => (id ? oldToNew[id] : id));
        }
    }
    return oldToNew;
};
