import reserved = require('./reserved-comments');

type IdMap = Record<string, string>;
interface Comment {
    blockId?: string | null;
    text: string;
    extraText?: string;
}
interface Block {
    parent?: string | null;
    next?: string | null;
    comment?: string;
    inputs: Record<string, (number | string | unknown[] | null)[]>;
}
interface Target {
    variables: object;
    lists: object;
    broadcasts: object;
    blocks: Record<string, Block | unknown[]>;
    comments: Record<string, Comment>;
    frames?: Record<string, {blocks?: string[]}>;
}
const isRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object';

const {FRACTCH_MAP_COMMENT_MAGIC, isMapComment, remapMapCommentText} = reserved;

// We don't generate new IDs using numbers at this time because their enumeration
// order can affect script execution order as they always come first.
// https://tc39.es/ecma262/#sec-ordinaryownpropertykeys
const SOUP = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!#%()*+,-./:;=?@[]^_`{|}~';
const generateId = (i: number) => {
    let str = '';
    while (i >= 0) {
        str = SOUP[i % SOUP.length] + str;
        i = Math.floor(i / SOUP.length) - 1;
    }
    return str;
};

class Pool {
    generatedIds: Map<string, string>;
    references: Map<string, number>;
    skippedIds: Set<string>;

    constructor () {
        this.generatedIds = new Map<string, string>();
        this.references = new Map<string, number>();
        this.skippedIds = new Set();
        // IDs in Object.keys(vm.runtime.monitorBlocks._blocks) already have meaning, so make sure to skip those
        // We don't bother listing many here because most would take more than ten million items to be used
        this.skippedIds.add('of');
    }
    skip (id: string) {
        this.skippedIds.add(id);
    }
    addReference (id: string) {
        const currentCount = this.references.get(id) || 0;
        this.references.set(id, currentCount + 1);
    }
    generateNewIds () {
        const entries = Array.from(this.references.entries());
        // The most used original IDs should get the shortest new IDs.
        entries.sort((a, b) => b[1] - a[1]);

        let i = 0;
        for (const entry of entries) {
            const oldId = entry[0];

            let newId = generateId(i);
            while (this.skippedIds.has(newId)) {
                i++;
                newId = generateId(i);
            }

            this.generatedIds.set(oldId, newId);
            i++;
        }
    }
    getNewId (originalId: string) {
        if (this.generatedIds.has(originalId)) {
            return this.generatedIds.get(originalId)!;
        }
        return originalId;
    }
}

const COMMENT_TEXT_LIMIT = 8000;

const fullCommentText = (comment: Comment) => comment.text + (typeof comment.extraText === 'string' ? comment.extraText : '');

const setCommentText = (comment: Comment, text: string) => {
    if (text.length > COMMENT_TEXT_LIMIT) {
        comment.text = text.substring(0, COMMENT_TEXT_LIMIT);
        comment.extraText = text.substring(COMMENT_TEXT_LIMIT);
    } else {
        comment.text = text;
        delete comment.extraText;
    }
};

const mapCommentIds = (comment: Comment) => {
    const ids: {blocks: string[]; comments: string[]} = {blocks: [], comments: []};
    if (!isMapComment(comment)) return ids;
    let data: unknown;
    try {
        const parsed: unknown = JSON.parse(fullCommentText(comment).slice(FRACTCH_MAP_COMMENT_MAGIC.length));
        data = parsed;
    } catch (e) {
        return ids;
    }
    if (!isRecord(data)) return ids;
    for (const key of ['scripts', 'modules']) {
        if (isRecord(data[key])) ids.blocks.push(...Object.keys(data[key]));
    }
    const comments = data.comments;
    if (isRecord(comments) && !Array.isArray(comments)) {
        for (const id of Object.keys(comments)) {
            ids.comments.push(id);
            const entry = comments[id];
            if (entry && typeof entry === 'object' && 'before' in entry && typeof entry.before === 'string') ids.blocks.push(entry.before);
        }
    }
    return ids;
};

const compress = (projectData: {targets: Target[]}) => {
    // projectData is modified in-place

    // The optimization here is not optimal. This is intentional.
    // We only compress block and comment IDs because we want to maintain 100% (not 99.99%; 100%) compatibility and be
    // truly lossless. Optimizing things like variable IDs will cause things such as the editor's backpack feature
    // to misbehave.

    // We use the same variable pool for all objects to avoid any possible issues if IDs are ever treated as unique
    // within a given project.
    const pool = new Pool();

    for (const target of projectData.targets) {
        // While we don't compress these IDs, we need to make sure that our compressed IDs
        // do not intersect, which could happen if the project was compressed with a
        // different tool.
        for (const variableId of Object.keys(target.variables)) {
            pool.skip(variableId);
        }
        for (const listId of Object.keys(target.lists)) {
            pool.skip(listId);
        }
        for (const broadcastId of Object.keys(target.broadcasts)) {
            pool.skip(broadcastId);
        }
        for (const blockId of Object.keys(target.blocks)) {
            const block = target.blocks[blockId];
            pool.addReference(blockId);
            if (Array.isArray(block)) {
                // Compressed native
                continue;
            }
            if (block.parent) {
                pool.addReference(block.parent);
            }
            if (block.next) {
                pool.addReference(block.next);
            }
            if (block.comment) {
                pool.addReference(block.comment);
            }
            for (const inputName in block.inputs) {
                const input = block.inputs[inputName];
                for (let i = 1; i < input.length; i++) {
                    const inputValue = input[i];
                    if (typeof inputValue === 'string') {
                        pool.addReference(inputValue);
                    }
                }
            }
        }

        for (const commentId of Object.keys(target.comments)) {
            const comment = target.comments[commentId];
            pool.addReference(commentId);
            if (comment.blockId) {
                pool.addReference(comment.blockId);
            }
            const mapIds = mapCommentIds(comment);
            for (const blockId of mapIds.blocks) {
                if (!Object.prototype.hasOwnProperty.call(target.blocks, blockId)) {
                    pool.skip(blockId);
                }
            }
            for (const id of mapIds.comments) {
                if (!Object.prototype.hasOwnProperty.call(target.comments, id)) {
                    pool.skip(id);
                }
            }
        }

        for (const frame of Object.values(target.frames || {})) {
            for (const blockId of frame.blocks || []) {
                if (Object.prototype.hasOwnProperty.call(target.blocks, blockId)) {
                    pool.addReference(blockId);
                } else {
                    pool.skip(blockId);
                }
            }
        }
    }

    pool.generateNewIds();
    for (const target of projectData.targets) {
        const newBlocks: Target['blocks'] = {};
        const newComments: Target['comments'] = {};
        for (const blockId of Object.keys(target.blocks)) {
            const block = target.blocks[blockId];
            newBlocks[pool.getNewId(blockId)] = block;
            if (Array.isArray(block)) {
                // Compressed native
                continue;
            }
            if (block.parent) {
                block.parent = pool.getNewId(block.parent);
            }
            if (block.next) {
                block.next = pool.getNewId(block.next);
            }
            if (block.comment) {
                block.comment = pool.getNewId(block.comment);
            }
            for (const inputName in block.inputs) {
                const input = block.inputs[inputName];
                for (let i = 1; i < input.length; i++) {
                    const inputValue = input[i];
                    if (typeof inputValue === 'string') {
                        input[i] = pool.getNewId(inputValue);
                    }
                }
            }
        }

        let mapIdTables: [IdMap, IdMap] | null = null;
        const getMapIdTables = () => {
            if (!mapIdTables) {
                const blockIds: IdMap = {};
                for (const blockId of Object.keys(target.blocks)) {
                    blockIds[blockId] = pool.getNewId(blockId);
                }
                const commentIds: IdMap = {};
                for (const commentId of Object.keys(target.comments)) {
                    commentIds[commentId] = pool.getNewId(commentId);
                }
                mapIdTables = [blockIds, commentIds];
            }
            return mapIdTables;
        };

        for (const commentId of Object.keys(target.comments)) {
            const comment = target.comments[commentId];
            newComments[pool.getNewId(commentId)] = comment;
            if (comment.blockId) {
                comment.blockId = pool.getNewId(comment.blockId);
            }
            if (isMapComment(comment)) {
                setCommentText(comment, remapMapCommentText(fullCommentText(comment), ...getMapIdTables()));
            }
        }

        for (const frame of Object.values(target.frames || {})) {
            if (Array.isArray(frame.blocks)) {
                frame.blocks = frame.blocks.map(blockId => pool.getNewId(blockId));
            }
        }

        target.blocks = newBlocks;
        target.comments = newComments;
    }
};

export = compress;
