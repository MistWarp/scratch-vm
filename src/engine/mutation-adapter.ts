interface Tag {
    name: string;
    attribs: Record<string, string>;
    children?: Tag[];
}
interface Mutation {
    tagName: string;
    children: Mutation[];
    blockInfo?: unknown;
    blockinfo?: string;
    [key: string]: unknown;
}
declare function require (name: 'htmlparser2'): {parseDOM (xml: string): Tag[]};
declare function require (name: 'decode-html'): (value: string) => string;

const html = require('htmlparser2');
const decodeHtml = require('decode-html');

/**
 * Convert a part of a mutation DOM to a mutation VM object, recursively.
 * @param {object} dom DOM object for mutation tag.
 * @return {object} Object representing useful parts of this mutation.
 */
const mutatorTagToObject = function (dom: Tag): Mutation {
    const obj: Mutation = {__proto__: null, tagName: dom.name, children: []};
    for (const prop in dom.attribs) {
        if (prop === 'xmlns') continue;
        obj[prop] = decodeHtml(dom.attribs[prop]);
        // Note: the capitalization of block info in the following lines is important.
        // The lowercase is read in from xml which normalizes case. The VM uses camel case everywhere else.
        if (prop === 'blockinfo') {
            const blockInfo: unknown = JSON.parse(obj.blockinfo!);
            obj.blockInfo = blockInfo;
            delete obj.blockinfo;
        }
    }
    // Check if children exists before accessing it
    if (dom.children && dom.children.length > 0) {
        for (let i = 0; i < dom.children.length; i++) {
            obj.children.push(
                mutatorTagToObject(dom.children[i])
            );
        }
    }
    return obj;
};

/**
 * Adapter between mutator XML or DOM and block representation which can be
 * used by the Scratch runtime.
 * @param {(object|string)} mutation Mutation XML string or DOM.
 * @return {object} Object representing the mutation.
 */
const mutationAdpater = function (mutation: string | Tag) {
    let mutationParsed: Tag;
    // Check if the mutation is already parsed; if not, parse it.
    if (typeof mutation === 'object') {
        mutationParsed = mutation;
    } else {
        mutationParsed = html.parseDOM(mutation)[0];
    }
    return mutatorTagToObject(mutationParsed);
};

export = mutationAdpater;
