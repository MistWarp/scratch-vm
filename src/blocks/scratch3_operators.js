const {createPrimitives} = require('./definitions');
const operators = require('./definitions/operators');

const primitives = createPrimitives(operators);

const methodName = opcode => opcode
    .slice('operator_'.length)
    .replace(/_(\w)/g, (match, letter) => letter.toUpperCase());

class Scratch3OperatorsBlocks {
    constructor (runtime) {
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
        const methods = {};
        for (const opcode in primitives) methods[opcode] = this[methodName(opcode)];
        return methods;
    }

    random (args) {
        return this._random(args.FROM, args.TO);
    }

    _random (from, to) { // used by compiler
        return operators.operator_random.run({from, to});
    }

    _mod (n, modulus) {
        return operators.operator_mod.run({left: n, right: modulus});
    }
}

for (const opcode in primitives) {
    const name = methodName(opcode);
    if (!(name in Scratch3OperatorsBlocks.prototype)) Scratch3OperatorsBlocks.prototype[name] = primitives[opcode];
}

module.exports = Scratch3OperatorsBlocks;
