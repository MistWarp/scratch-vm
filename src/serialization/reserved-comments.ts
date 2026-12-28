type IdMap = Record<string, string>;
type CommentData = {text?: unknown; blockId?: string | null} | undefined | null;
const isRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object';

const FRACTCH_MAP_COMMENT_MAGIC = '_fractch_map_';
const RESERVED_COMMENT_MARKERS = Object.freeze({
    projectOptions: ' // _twconfig_',
    workspaceBookmarks: 'WORKSPACE_BOOKMARKS:',
    gamepad: ' // _gamepad_'
});

const hasOwn = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);

const isMapComment = (comment: CommentData) => Boolean(comment) && !comment!.blockId &&
    typeof comment!.text === 'string' && comment!.text.startsWith(FRACTCH_MAP_COMMENT_MAGIC);

const isReservedComment = (target: {isStage: boolean} | null | undefined, comment: CommentData) => {
    if (!target || !target.isStage || !comment || comment.blockId || typeof comment.text !== 'string') return false;
    const text = comment.text;
    return text.includes(RESERVED_COMMENT_MARKERS.projectOptions) ||
        text.startsWith(RESERVED_COMMENT_MARKERS.workspaceBookmarks) ||
        text.includes(RESERVED_COMMENT_MARKERS.gamepad);
};

const remapMapCommentText = (text: string, blockIds: IdMap, commentIds: IdMap = {}) => {
    let data: unknown;
    try {
        const parsed: unknown = JSON.parse(text.slice(FRACTCH_MAP_COMMENT_MAGIC.length));
        data = parsed;
    } catch (e) {
        return text;
    }
    if (!isRecord(data)) return text;
    for (const key of ['scripts', 'modules'] as const) {
        const entries = data[key];
        if (!isRecord(entries)) continue;
        const remapped: Record<string, unknown> = {};
        for (const id of Object.keys(entries)) remapped[hasOwn(blockIds, id) ? blockIds[id] : id] = entries[id];
        data[key] = remapped;
    }
    const comments = data.comments;
    if (isRecord(comments) && !Array.isArray(comments)) {
        const remapped: Record<string, unknown> = {};
        for (const id of Object.keys(comments)) {
            let entry = comments[id];
            if (entry && typeof entry === 'object' && 'before' in entry && typeof entry.before === 'string' &&
                hasOwn(blockIds, entry.before)) {
                entry = {...entry, before: blockIds[entry.before]};
            }
            remapped[hasOwn(commentIds, id) ? commentIds[id] : id] = entry;
        }
        data.comments = remapped;
    }
    return FRACTCH_MAP_COMMENT_MAGIC + JSON.stringify(data);
};

export = {
    FRACTCH_MAP_COMMENT_MAGIC,
    RESERVED_COMMENT_MARKERS,
    isMapComment,
    isReservedComment,
    remapMapCommentText
};
