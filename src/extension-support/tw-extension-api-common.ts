import ArgumentType = require('./argument-type');
import BlockType = require('./block-type');
import BlockShape = require('./tw-block-shape');
import TargetType = require('./target-type');
import enums = require('../compiler/enums.js');
const {ReturnType} = enums;
import Cast = require('../util/cast');
import external = require('./tw-external');

const Scratch: {
    ArgumentType: typeof ArgumentType;
    BlockType: typeof BlockType;
    BlockShape: typeof BlockShape;
    TargetType: typeof TargetType;
    ReturnType: typeof ReturnType;
    Cast: typeof Cast;
    external: typeof external;
} = {
    ArgumentType,
    BlockType,
    BlockShape,
    TargetType,
    // The type a compiled block reports, declared with `returnType`.
    ReturnType,
    Cast,
    external
};

export = Scratch;
