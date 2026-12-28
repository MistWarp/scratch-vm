interface Options {
    [key: string]: Options | number | boolean | string | null;
}
declare function require (name: '@turbowarp/json'): {
    parse (text: string): unknown;
    stringify (options: object): string;
};

const ExtendedJSON = require('@turbowarp/json');
import comments = require('./reserved-comments');
const {RESERVED_COMMENT_MARKERS} = comments;

const PROJECT_OPTIONS_MARKER = RESERVED_COMMENT_MARKERS.projectOptions;

const NO_OPTIONS_LINE = 'NO_OPTIONS_LINE';
const INVALID_OPTIONS_JSON = 'INVALID_OPTIONS_JSON';

const isProjectOptionsText = (text: string) => text.includes(PROJECT_OPTIONS_MARKER);

const parseProjectOptionsText = (text: string) => {
    const lineWithMagic = text.split('\n').find(i => i.endsWith(PROJECT_OPTIONS_MARKER));
    if (!lineWithMagic) {
        return {error: NO_OPTIONS_LINE};
    }
    const jsonText = lineWithMagic.substr(0, lineWithMagic.length - PROJECT_OPTIONS_MARKER.length);
    try {
        const parsed = ExtendedJSON.parse(jsonText);
        if (!parsed || typeof parsed !== 'object') {
            throw new Error('Invalid object');
        }
        return {options: parsed};
    } catch (e) {
        return {error: INVALID_OPTIONS_JSON, cause: e};
    }
};

const serializeProjectOptionsText = (options: object) => `Configuration for https://turbowarp.org/\nYou can move, resize, and minimize this comment, but don't edit it by hand. This comment can be deleted to remove the stored settings.\n${ExtendedJSON.stringify(options)}${PROJECT_OPTIONS_MARKER}`;

const differingProjectOptions = (oldObject: Options, newObject: Options): Options => {
    const result: Options = {};
    for (const key of Object.keys(newObject)) {
        const newValue = newObject[key];
        const oldValue = oldObject[key];
        if (typeof newValue === 'object' && newValue) {
            const valueDiffering = differingProjectOptions(oldValue as Options, newValue);
            if (Object.keys(valueDiffering).length > 0) {
                result[key] = valueDiffering;
            }
        } else if (newValue !== oldValue) {
            result[key] = newValue;
        }
    }
    return result;
};

export = {
    PROJECT_OPTIONS_MARKER,
    NO_OPTIONS_LINE,
    INVALID_OPTIONS_JSON,
    isProjectOptionsText,
    parseProjectOptionsText,
    serializeProjectOptionsText,
    differingProjectOptions
};
