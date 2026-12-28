import enums = require('./enums.js');
const {InputType} = enums;

const RAW_SOURCE_COMMANDS = new Set([
    'mistsutils_patchcommand',
    'mistsutils_patchcommand2',
    'mistsutils_patchcommand3',
    'patching_jscommand',
    'patching_jscommand2',
    'patching_jscommand3'
]);

const RAW_SOURCE_REPORTERS = new Map([
    ['mistsutils_patchreporter', InputType.ANY],
    ['mistsutils_patchreporter2', InputType.ANY],
    ['mistsutils_patchreporter3', InputType.ANY],
    ['mistsutils_patchboolean', InputType.BOOLEAN],
    ['patching_jsreporter', InputType.ANY],
    ['patching_jsreporter2', InputType.ANY],
    ['patching_jsreporter3', InputType.ANY],
    ['patching_jsboolean', InputType.BOOLEAN]
]);

const isRawSourceOpcode = (opcode: string) => RAW_SOURCE_COMMANDS.has(opcode) || RAW_SOURCE_REPORTERS.has(opcode);

export = {RAW_SOURCE_COMMANDS, RAW_SOURCE_REPORTERS, isRawSourceOpcode};
