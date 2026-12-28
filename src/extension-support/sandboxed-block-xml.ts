declare function require (name: 'htmlparser2'): {
    Parser: new (handlers: {
        onopentag (name: string, attributes: Record<string, string>): void;
        ontext (text: string): void;
        onclosetag (name: string): void;
    }, options: {xmlMode: boolean; decodeEntities: boolean}) => {write (xml: string): void; end (): void};
};

const html = require('htmlparser2');
import xmlEscape = require('../util/xml-escape');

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

const keepOwnBlocks = (xml: string, extensionId: string) => {
    const written: string[] = [];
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

export = {keepOwnBlocks};
