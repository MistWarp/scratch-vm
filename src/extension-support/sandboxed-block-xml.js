const html = require('htmlparser2');

const SHADOWS = new Set([
    'argument_reporter_boolean', 'argument_reporter_string_number', 'colour_picker', 'math_angle', 'math_integer',
    'math_number', 'math_positive_number', 'math_whole_number', 'matrix', 'note', 'text'
]);

const usesOnlyOwnBlocks = (xml, extensionId) => {
    if (/<[!?]/.test(xml)) return false;
    let allowed = true;
    const parser = new html.Parser({
        onopentag: (name, attributes) => {
            if (!/^(?:block|shadow)$/i.test(name)) return;
            const type = String(attributes.type);
            if (!type.startsWith(`${extensionId}_`) && !SHADOWS.has(type)) allowed = false;
        }
    }, {xmlMode: true, decodeEntities: true});
    parser.write(xml);
    parser.end();
    return allowed;
};

module.exports = {usesOnlyOwnBlocks};
