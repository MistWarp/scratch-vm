const isUnknownArray: (value: unknown) => value is unknown[] = Array.isArray;
import log = require('./log');

const UNSAFE_RE = /[<>&'"]/;

/**
 * Escape a string to be safe to use in XML content.
 * CC-BY-SA: hgoebl
 * https://stackoverflow.com/questions/7918868/
 * how-to-escape-xml-entities-in-javascript
 * @param {!string | !Array.<string>} unsafe Unsafe string.
 * @return {string} XML-escaped string, for use within an XML tag.
 */
const xmlEscape = function (value: unknown) {
    let unsafe: string;
    if (typeof value === 'string') {
        unsafe = value;
    } else {
        // This happens when we have hacked blocks from 2.0
        // See #1030
        if (!isUnknownArray(value)) log.error('Unexpected input received in xmlEscape');
        unsafe = String(value);
    }
    // Most strings (block ids, opcodes, field names) contain nothing to escape.
    if (!UNSAFE_RE.test(unsafe)) {
        return unsafe;
    }
    return unsafe.replace(/[<>&'"]/g, c => {
        switch (c) {
        case '<': return '&lt;';
        case '>': return '&gt;';
        case '&': return '&amp;';
        case '\'': return '&apos;';
        case '"': return '&quot;';
        default: return c;
        }
    });
};

export = xmlEscape;
