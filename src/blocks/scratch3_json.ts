type Input = string | number | boolean;
type Field = {id: string; name: string};
type DictArgs = {JSON: Field | string; VARIABLE?: Field};
interface Dictionary {
    id: string;
    name: string;
    type: string | undefined;
    value: unknown;
    isCloudVariable?: boolean;
}
interface Util {
    target: {
        lookupVariableById (id: string): Dictionary | null | undefined;
        variables: Record<string, Dictionary>;
        lookupVariableByNameAndType (name: string | {name: string} | null | undefined, type: '', skipStage: true): {value: unknown[]} | null;
        isStage: boolean;
        sprite: {name: string};
    };
}
interface Runtime {
    requestAddMonitor (monitor: {
        id: string; mode: 'default'; opcode: 'data_jsoncontents'; params: {JSON: string}; spriteName: string | null;
    }): void;
    requestRemoveMonitor (id: string): void;
}
const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;
const isArray = (value: unknown): value is unknown[] => Array.isArray(value);
const parse = (text: string): unknown => {
    const value: unknown = JSON.parse(text);
    return value;
};

import Cast = require('../util/cast.js');
import Variable = require('../engine/variable.js');
const jsonType = 'JSON_TYPE' in Variable && typeof Variable.JSON_TYPE === 'string' ? Variable.JSON_TYPE : undefined;

/**
 * Block primitives for Dictionaries (formerly JSON).
 * Complete rewrite using native JavaScript methods for object/array handling.
 */
class Scratch3JsonBlocks {
    runtime: Runtime;

    constructor (runtime: Runtime) {
        /**
         * The runtime instantiating this block package.
         * @type {Runtime}
         */
        this.runtime = runtime;
    }

    /**
     * Retrieve the block primitives implemented by this package.
     * @return {object.<string, Function>} Mapping of opcode to Function.
     */
    getPrimitives () {
        return {
            // Dictionary operations
            json_get: this.dictGet,
            json_set: this.dictSet,
            json_delete: this.dictDelete,
            json_keys: this.dictKeys,
            json_values: this.dictValues,
            json_entries: this.dictEntries,
            json_length: this.dictLength,
            json_has_key: this.dictHasKey,
            json_stringify: this.dictStringify,
            json_create_object: this.createObject,
            // Monitor controls
            json_show_variable: this.showDictVariable,
            json_hide_variable: this.hideDictVariable,

            // List conversion
            data_get_list_as: this.getListAs,
            data_set_list_to_array: this.setListToArray,

            // Variable accessor
            data_jsoncontents: this.getDictVariable
        };
    }

    /**
     * Get or create a Dictionary variable
     * @param {object} args - Block arguments
     * @param {object} util - Utility object
     * @return {Variable} Dictionary variable
     */
    lookupOrCreateDictVariable (args: DictArgs, util: Util) {
        const field = typeof args.JSON === 'string' ? undefined : args.JSON;
        const variableId = field?.id || args.VARIABLE?.id || String(args.JSON);
        const variableName = field?.name || args.VARIABLE?.name || 'dict';

        let variable = util.target.lookupVariableById(variableId);

        if (!variable) {
            // Create new Dictionary variable
            const created: unknown = Reflect.construct(Variable, [variableId, variableName, jsonType, false]);
            if (!(created instanceof Variable)) throw new TypeError('Invalid dictionary variable');
            variable = created;
            variable.value = {};
            util.target.variables[variableId] = variable;
        }

        // Ensure the variable type is correct
        if (variable.type !== jsonType) {
            variable.type = jsonType;
        }

        // Ensure we have a valid object/array value
        if (typeof variable.value === 'string') {
            try {
                variable.value = parse(variable.value);
            } catch (e) {
                variable.value = {};
            }
        } else if (typeof variable.value !== 'object' || variable.value === null) {
            variable.value = {};
        }

        return variable;
    }

    /**
     * Get Dictionary variable value (for monitors)
     * @param {object} args - Block arguments
     * @param {object} util - Utility object
     * @return {object} Dictionary object formatted for display
     */
    getDictVariable (args: DictArgs, util: Util) {
        const variable = this.lookupOrCreateDictVariable(args, util);
        const value = variable.value;

        // Return raw value for compiled code, but format for display when possible
        if (isObject(value) && !isArray(value)) {
            // For objects, create a readable key-value display
            const keys = Object.keys(value);
            if (keys.length === 0) {
                return '{}';
            }

            // Create a formatted display string showing key-value pairs
            const pairs = keys.slice(0, 10).map(key => {
                let val = value[key];
                if (typeof val === 'string') {
                    val = `"${val}"`;
                } else if (typeof val === 'object' && val !== null) {
                    val = isArray(val) ? `[${val.length} items]` : '{object}';
                }
                return `${key}: ${val}`;
            });

            let result = `{${pairs.join(', ')}}`;
            if (keys.length > 10) {
                result += ` (${keys.length - 10} more...)`;
            }
            return result;
        }

        return value;
    }

    /**
     * Get a value from Dictionary by key
     * @param {object} args - Block arguments
     * @param {object} util - Utility object
     */
    dictGet (args: DictArgs & {KEY: Input}, util: Util) {
        const variable = this.lookupOrCreateDictVariable(args, util);
        const dictObj = variable.value;
        const key = Cast.toString(args.KEY);

        if (isObject(dictObj)) {
            return typeof dictObj[key] === 'undefined' ? '' : dictObj[key];
        }

        return '';
    }

    /**
     * Set a value in Dictionary by key
     * @param {object} args - Block arguments
     * @param {object} util - Utility object
     */
    dictSet (args: DictArgs & {KEY: Input; VALUE: Input}, util: Util) {
        const variable = this.lookupOrCreateDictVariable(args, util);
        const dictObj = variable.value;
        const key = Cast.toString(args.KEY);
        let value: unknown = args.VALUE;

        // Ensure we have an object to work with
        if (typeof dictObj !== 'object' || dictObj === null) {
            variable.value = {};
        }

        // Try to parse value as JSON if it's a string
        if (typeof value === 'string') {
            try {
                value = parse(value);
            } catch (e) {
                // Keep as string if parsing fails
            }
        }

        if (isObject(variable.value)) variable.value[key] = value;
    }

    /**
     * Delete a key from Dictionary
     * @param {object} args - Block arguments
     * @param {object} util - Utility object
     */
    dictDelete (args: DictArgs & {KEY: Input}, util: Util) {
        const variable = this.lookupOrCreateDictVariable(args, util);
        const dictObj = variable.value;
        const key = Cast.toString(args.KEY);

        if (isObject(dictObj)) {
            delete dictObj[key];
        }
    }

    /**
     * Get all keys from Dictionary as an array
     * @param {object} args - Block arguments
     * @param {object} util - Utility object
     * @return {Array} Array of keys
     */
    dictKeys (args: DictArgs, util: Util) {
        const variable = this.lookupOrCreateDictVariable(args, util);
        const dictObj = variable.value;

        if (isObject(dictObj)) {
            return Object.keys(dictObj);
        }

        return [];
    }

    /**
     * Get all values from Dictionary as an array
     * @param {object} args - Block arguments
     * @param {object} util - Utility object
     * @return {Array} Array of values
     */
    dictValues (args: DictArgs, util: Util) {
        const variable = this.lookupOrCreateDictVariable(args, util);
        const dictObj = variable.value;

        if (isObject(dictObj)) {
            return Object.values(dictObj);
        }

        return [];
    }

    /**
     * Get all entries from Dictionary as an array of [key, value] pairs
     * @param {object} args - Block arguments
     * @param {object} util - Utility object
     * @return {Array} Array of [key, value] pairs
     */
    dictEntries (args: DictArgs, util: Util) {
        const variable = this.lookupOrCreateDictVariable(args, util);
        const dictObj = variable.value;

        if (isObject(dictObj)) {
            return Object.entries(dictObj);
        }

        return [];
    }

    /**
     * Get the number of keys in Dictionary
     * @param {object} args - Block arguments
     * @param {object} util - Utility object
     * @return {number} Number of keys
     */
    dictLength (args: DictArgs, util: Util) {
        const variable = this.lookupOrCreateDictVariable(args, util);
        const dictObj = variable.value;

        if (isObject(dictObj)) {
            if (isArray(dictObj)) {
                return dictObj.length;
            }
            return Object.keys(dictObj).length;
        }

        return 0;
    }

    /**
     * Check if Dictionary has a specific key
     * @param {object} args - Block arguments
     * @param {object} util - Utility object
     * @return {boolean} True if key exists
     */
    dictHasKey (args: DictArgs & {KEY: Input}, util: Util) {
        const variable = this.lookupOrCreateDictVariable(args, util);
        const dictObj = variable.value;
        const key = Cast.toString(args.KEY);

        if (isObject(dictObj)) {
            return Object.prototype.hasOwnProperty.call(dictObj, key);
        }

        return false;
    }

    /**
     * Stringify Dictionary/JSON
     * @param {object} args - Block arguments
     * @return {string} Stringified JSON
     */
    dictStringify (args: DictArgs, util: Util) {
        const variable = this.lookupOrCreateDictVariable(args, util);
        const dictObj = variable.value;

        try {
            return JSON.stringify(dictObj);
        } catch (e) {
            return '{}';
        }
    }

    /**
     * Parse text as Dictionary/JSON
     * @param {object} args - Block arguments
     * @return {object} Parsed JSON object
     */
    dictFromText (args: {TEXT: Input}) {
        const text = Cast.toString(args.TEXT);

        try {
            return parse(text);
        } catch (e) {
            return {};
        }
    }

    /**
     * Convert Dictionary to text string
     * @param {object} args - Block arguments
     * @param {object} util - Utility object
     * @return {string} Dictionary as text
     */
    dictToText (args: DictArgs, util: Util) {
        const variable = this.lookupOrCreateDictVariable(args, util);
        const dictObj = variable.value;

        try {
            return JSON.stringify(dictObj);
        } catch (e) {
            return '{}';
        }
    }

    /**
     * Create an empty Dictionary object
     * @return {object} Empty object
     */
    dictCreateObject (): Record<string, unknown> {
        return {};
    }

    /**
     * Create an empty Dictionary array
     * @return {Array} Empty array
     */
    dictCreateArray (): unknown[] {
        return [];
    }

    // === NEW LIST OPERATIONS ===

    // === MONITOR CONTROLS ===

    /**
     * Show Dictionary variable monitor
     * @param {object} args - Block arguments
     * @param {object} util - Utility object
     */
    showDictVariable (args: DictArgs, util: Util) {
        const variable = this.lookupOrCreateDictVariable(args, util);
        variable.isCloudVariable = false;
        this.runtime.requestAddMonitor({
            id: variable.id,
            mode: 'default',
            opcode: 'data_jsoncontents',
            params: {JSON: variable.name},
            spriteName: util.target.isStage ? null : util.target.sprite.name
        });
    }

    /**
     * Hide Dictionary variable monitor
     * @param {object} args - Block arguments
     * @param {object} util - Utility object
     */
    hideDictVariable (args: DictArgs, util: Util) {
        const variable = this.lookupOrCreateDictVariable(args, util);
        this.runtime.requestRemoveMonitor(variable.id);
    }

    /**
     * Create/Set Dictionary object from string or object
     * @param {object} args - Block arguments
     * @param {object} util - Utility object
     */
    createObject (args: DictArgs & {VALUE: Input}, util: Util) {
        const variable = this.lookupOrCreateDictVariable(args, util);
        const value = Cast.toString(args.VALUE || '{}');

        try {
            // Try to parse as JSON first
            variable.value = parse(value);
        } catch {
            // If parsing fails, create empty object
            variable.value = {};
        }

        // Ensure it's an object (not array or primitive)
        if (typeof variable.value !== 'object' || variable.value === null || isArray(variable.value)) {
            variable.value = {};
        }
    }

    /**
     * Get list as specific type
     * @param {object} args - Block arguments
     * @param {object} util - Utility object
     */
    getListAs (args: {LIST?: string | {name: string} | null; TYPE?: string; FORMAT?: string}, util: Util) {
        const list = util.target.lookupVariableByNameAndType(typeof args.LIST === 'string' ? args.LIST : args.LIST?.name || args.LIST, '', true);
        if (!list) return '';

        const type = String(args.TYPE || args.FORMAT || 'array').toLowerCase();
        if (type === 'json') {
            return JSON.stringify(list.value);
        }
        if (type === 'string') return list.value.join(', ');
        return list.value;
    }

    /**
     * Set list to array from various inputs
     * @param {object} args - Block arguments
     * @param {object} util - Utility object
     */
    setListToArray (args: {LIST?: string | {name: string} | null; ARRAY?: unknown; VALUE?: unknown}, util: Util) {
        const list = util.target.lookupVariableByNameAndType(typeof args.LIST === 'string' ? args.LIST : args.LIST?.name || args.LIST, '', true);
        if (!list) return;

        const value = typeof args.ARRAY === 'undefined' ? args.VALUE : args.ARRAY;

        if (typeof value === 'string') {
            try {
                // Try to parse as JSON array
                const parsed = parse(value);
                if (isArray(parsed)) {
                    list.value = parsed;
                } else {
                    // If not an array, make it a single-item array
                    list.value = [value];
                }
            } catch {
                // If parsing fails, treat as single string value
                list.value = [value];
            }
        } else if (isArray(value)) {
            list.value = value;
        } else {
            // Convert single value to array
            list.value = [value];
        }
    }
}

export = Scratch3JsonBlocks;
