const html = require('htmlparser2');
const xmlEscape = require('../util/xml-escape');

const TAGS = new Set([
    'arg', 'block', 'button', 'comment', 'data', 'field', 'label', 'mutation', 'next', 'sep', 'shadow', 'statement',
    'value'
]);

const SHADOWS = new Set([
    'argument_reporter_boolean', 'argument_reporter_string_number', 'colour_picker', 'looks_costume', 'math_angle',
    'math_integer', 'math_number', 'math_positive_number', 'math_whole_number', 'matrix', 'note', 'sound_sounds_menu',
    'text'
]);

const ATTRIBUTE = /^[A-Za-z_][\w-]*$/;

const keepOwnBlocks = (xml, extensionId) => {
    const written = [];
    let allowed = !/<[!?]/.test(xml);
    const parser = new html.Parser({
        onopentag: (name, attributes) => {
            const names = Object.keys(attributes);
            if (!TAGS.has(name) || !names.every(attribute => ATTRIBUTE.test(attribute))) allowed = false;
            if (name === 'block' || name === 'shadow') {
                const type = String(attributes.type);
                if (!type.startsWith(`${extensionId}_`) && !SHADOWS.has(type)) allowed = false;
            }
            written.push(`<${name}${names.map(key => ` ${key}="${xmlEscape(attributes[key])}"`).join('')}>`);
        },
        ontext: text => written.push(xmlEscape(text)),
        onclosetag: name => written.push(`</${name}>`)
    }, {xmlMode: true, decodeEntities: true});
    parser.write(xml);
    parser.end();
    return allowed ? written.join('') : null;
};

module.exports = {keepOwnBlocks};
