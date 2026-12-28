interface Definitions {
    definitions: {
        list?: {items?: {items?: unknown}[]};
        sound: {properties: {dataFormat: {enum: string[]}}};
    };
}
interface SchemaRegistry {
    getSchema (id: string): unknown;
    addSchema (schema: object): unknown;
}
declare function require (name: 'scratch-parser/lib/sb3_definitions.json'): Definitions;
declare function require (name: `scratch-parser/lib/${string}.json`): object;

// The project schemas, shared by validate-project.js and tools/generate-validators.js.

const SCHEMAS = {
    sb3: {schema: () => require('scratch-parser/lib/sb3_schema.json'), sb2: false},
    sprite3: {schema: () => require('scratch-parser/lib/sprite3_schema.json'), sb2: false},
    sb2: {schema: () => require('scratch-parser/lib/sb2_schema.json'), sb2: true},
    sprite2: {schema: () => require('scratch-parser/lib/sprite2_schema.json'), sb2: true}
};

const SOUND_FORMATS_BEYOND_SCRATCH = ['ogg'];

let sb3Definitions: Definitions | null = null;
const getSb3Definitions = () => {
    if (!sb3Definitions) {
        // Copy so that removing the list item type does not change scratch-parser's own copy.
        const parseCopy: (text: string) => Definitions = JSON.parse;
        sb3Definitions = parseCopy(JSON.stringify(require('scratch-parser/lib/sb3_definitions.json')));
        const list = sb3Definitions.definitions && sb3Definitions.definitions.list;
        if (list && Array.isArray(list.items) && list.items[1]) {
            delete list.items[1].items;
        }
        const soundFormats = sb3Definitions.definitions.sound.properties.dataFormat.enum;
        for (const format of SOUND_FORMATS_BEYOND_SCRATCH) {
            if (!soundFormats.includes(format)) soundFormats.push(format);
        }
    }
    return sb3Definitions;
};

/**
 * Add the definitions a schema refers to.
 * @param {object} ajv An Ajv instance.
 * @param {boolean} sb2 Whether to add the sb2 definitions too.
 * @returns {object} The same instance.
 */
const prepareAjv = <T extends SchemaRegistry> (ajv: T, sb2: boolean) => {
    if (!ajv.getSchema('https://scratch.mit.edu/sb3_definitions.json')) ajv.addSchema(getSb3Definitions());
    if (sb2 && !ajv.getSchema('https://scratch.mit.edu/sb2_definitions.json')) {
        ajv.addSchema(require('scratch-parser/lib/sb2_definitions.json'));
    }
    return ajv;
};

export = {SCHEMAS, prepareAjv};
