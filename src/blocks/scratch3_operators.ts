type Runtime = import('../engine/target').Runtime;
type Input = string | number | boolean;
type Count = {mutation?: {itemcount?: string | number}};
type Operands<Prefix extends string> = Count & Record<`${Prefix}${1 | 2}`, Input> &
    Record<`${Prefix}${number}`, Input>;

import Cast = require('../util/cast.js');
import MathUtil = require('../util/math-util.js');

const operandCount = (args: Count) => {
    const mutation = args.mutation;
    if (mutation && mutation.itemcount) {
        const count = parseInt(String(mutation.itemcount), 10);
        if (count >= 2) return count;
    }
    return 2;
};

class Scratch3OperatorsBlocks {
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
            operator_add: this.add,
            operator_subtract: this.subtract,
            operator_multiply: this.multiply,
            operator_divide: this.divide,
            operator_lt: this.lt,
            operator_equals: this.equals,
            operator_gt: this.gt,
            operator_and: this.and,
            operator_or: this.or,
            operator_not: this.not,
            operator_random: this.random,
            operator_join: this.join,
            operator_letter_of: this.letterOf,
            operator_length: this.length,
            operator_contains: this.contains,
            operator_letters_of: this.lettersOf,
            operator_index_of: this.indexOf,
            operator_replace: this.replace,
            operator_repeat: this.repeat,
            operator_change_case: this.changeCase,
            operator_trim: this.trim,
            operator_clamp: this.clamp,
            operator_min: this.min,
            operator_max: this.max,
            operator_mod: this.mod,
            operator_pi: this.pi,
            operator_newline: this.newline,
            operator_round: this.round,
            operator_mathop: this.mathop
        };
    }

    add (args: Operands<'NUM'>) {
        const count = operandCount(args);
        let result = Cast.toNumber(args.NUM1) + Cast.toNumber(args.NUM2);
        for (let i = 3; i <= count; i++) {
            result = Cast.toNumber(result) + Cast.toNumber(args[`NUM${i}`]);
        }
        return result;
    }

    subtract (args: Operands<'NUM'>) {
        const count = operandCount(args);
        let result = Cast.toNumber(args.NUM1) - Cast.toNumber(args.NUM2);
        for (let i = 3; i <= count; i++) {
            result = Cast.toNumber(result) - Cast.toNumber(args[`NUM${i}`]);
        }
        return result;
    }

    multiply (args: Operands<'NUM'>) {
        const count = operandCount(args);
        let result = Cast.toNumber(args.NUM1) * Cast.toNumber(args.NUM2);
        for (let i = 3; i <= count; i++) {
            result = Cast.toNumber(result) * Cast.toNumber(args[`NUM${i}`]);
        }
        return result;
    }

    divide (args: Operands<'NUM'>) {
        const count = operandCount(args);
        let result = Cast.toNumber(args.NUM1) / Cast.toNumber(args.NUM2);
        for (let i = 3; i <= count; i++) {
            result = Cast.toNumber(result) / Cast.toNumber(args[`NUM${i}`]);
        }
        return result;
    }

    clamp (args: {NUM: Input; MIN: Input; MAX: Input}) {
        return Math.min(Math.max(Cast.toNumber(args.NUM), Cast.toNumber(args.MIN)), Cast.toNumber(args.MAX));
    }

    min (args: Operands<'NUM'>) {
        const count = operandCount(args);
        let result = Infinity;
        for (let i = 1; i <= count; i++) result = Math.min(result, Cast.toNumber(args[`NUM${i}`]));
        return result;
    }

    max (args: Operands<'NUM'>) {
        const count = operandCount(args);
        let result = -Infinity;
        for (let i = 1; i <= count; i++) result = Math.max(result, Cast.toNumber(args[`NUM${i}`]));
        return result;
    }

    lt (args: {OPERAND1: Input; OPERAND2: Input}) {
        return Cast.compare(args.OPERAND1, args.OPERAND2) < 0;
    }

    equals (args: {OPERAND1: Input; OPERAND2: Input}) {
        return Cast.compare(args.OPERAND1, args.OPERAND2) === 0;
    }

    gt (args: {OPERAND1: Input; OPERAND2: Input}) {
        return Cast.compare(args.OPERAND1, args.OPERAND2) > 0;
    }

    and (args: Operands<'OPERAND'>) {
        const count = operandCount(args);
        if (count <= 2) return Cast.toBoolean(args.OPERAND1) && Cast.toBoolean(args.OPERAND2);
        for (let i = 1; i <= count; i++) {
            if (!Cast.toBoolean(args[`OPERAND${i}`])) return false;
        }
        return true;
    }

    or (args: Operands<'OPERAND'>) {
        const count = operandCount(args);
        if (count <= 2) return Cast.toBoolean(args.OPERAND1) || Cast.toBoolean(args.OPERAND2);
        for (let i = 1; i <= count; i++) {
            if (Cast.toBoolean(args[`OPERAND${i}`])) return true;
        }
        return false;
    }

    not (args: {OPERAND: Input}) {
        return !Cast.toBoolean(args.OPERAND);
    }

    random (args: {FROM: Input; TO: Input}) {
        return this._random(args.FROM, args.TO);
    }
    _random (from: Input, to: Input) { // used by compiler
        const nFrom = Cast.toNumber(from);
        const nTo = Cast.toNumber(to);
        const low = nFrom <= nTo ? nFrom : nTo;
        const high = nFrom <= nTo ? nTo : nFrom;
        if (low === high) return low;
        // If both arguments are ints, truncate the result to an int.
        if (Cast.isInt(from) && Cast.isInt(to)) {
            return low + Math.floor(Math.random() * ((high + 1) - low));
        }
        return (Math.random() * (high - low)) + low;
    }

    join (args: Operands<'STRING'>) {
        const count = operandCount(args);
        if (count <= 2) return Cast.toString(args.STRING1) + Cast.toString(args.STRING2);
        let result = '';
        for (let i = 1; i <= count; i++) {
            result += Cast.toString(args[`STRING${i}`]);
        }
        return result;
    }

    letterOf (args: {LETTER: Input; STRING: Input}) {
        const index = Cast.toNumber(args.LETTER) - 1;
        const str = Cast.toString(args.STRING);
        // Out of bounds?
        if (index < 0 || index >= str.length) {
            return '';
        }
        return str.charAt(index);
    }

    length (args: {STRING: Input}) {
        return Cast.toString(args.STRING).length;
    }

    contains (args: {STRING1: Input; STRING2: Input}) {
        const format = function (string: Input) {
            return Cast.toString(string).toLowerCase();
        };
        return format(args.STRING1).includes(format(args.STRING2));
    }

    lettersOf (args: {STRING: Input; LETTER1: Input; LETTER2: Input}) {
        return Cast.toString(args.STRING).substring(
            Cast.toNumber(args.LETTER1) - 1,
            Cast.toNumber(args.LETTER2)
        );
    }

    indexOf (args: {STRING: Input; SUBSTRING: Input}) {
        return Cast.toString(args.STRING)
            .toLowerCase()
            .indexOf(
                Cast.toString(args.SUBSTRING).toLowerCase()
            ) + 1;
    }

    replace (args: {SUBSTRING: Input; STRING: Input; REPLACE: Input}) {
        const substring = Cast.toString(args.SUBSTRING).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return Cast.toString(args.STRING).replace(
            new RegExp(substring, 'gi'),
            Cast.toString(args.REPLACE)
        );
    }

    repeat (args: {REPEAT: Input; STRING: Input}) {
        const count = Math.floor(Cast.toNumber(args.REPEAT));
        return count < 0 || !Number.isFinite(count) ? '' : Cast.toString(args.STRING).repeat(count);
    }

    changeCase (args: {STRING: Input; CASE: Input}) {
        const string = Cast.toString(args.STRING);
        return args.CASE === 'uppercase' ? string.toUpperCase() : string.toLowerCase();
    }

    trim (args: {STRING: Input}) {
        return Cast.toString(args.STRING).trim();
    }

    _mod (n: number, modulus: number) {
        let result = n % modulus;
        // Scratch mod uses floored division instead of truncated division.
        if (result / modulus < 0) result += modulus;
        return result;
    }

    mod (args: Operands<'NUM'>) {
        const count = operandCount(args);
        let result = this._mod(Cast.toNumber(args.NUM1), Cast.toNumber(args.NUM2));
        for (let i = 3; i <= count; i++) {
            result = this._mod(Cast.toNumber(result), Cast.toNumber(args[`NUM${i}`]));
        }
        return result;
    }

    pi () {
        return Math.PI;
    }

    newline () {
        return '\n';
    }

    round (args: {NUM: Input}) {
        return Math.round(Cast.toNumber(args.NUM));
    }

    mathop (args: {OPERATOR: Input; NUM: Input}) {
        const operator = Cast.toString(args.OPERATOR).toLowerCase();
        const n = Cast.toNumber(args.NUM);
        switch (operator) {
        case 'abs': return Math.abs(n);
        case 'floor': return Math.floor(n);
        case 'ceiling': return Math.ceil(n);
        case 'sqrt': return Math.sqrt(n);
        case 'sin': return MathUtil.roundTrig(Math.sin((Math.PI * n) / 180));
        case 'cos': return MathUtil.roundTrig(Math.cos((Math.PI * n) / 180));
        case 'tan': return MathUtil.tan(n);
        case 'asin': return (Math.asin(n) * 180) / Math.PI;
        case 'acos': return (Math.acos(n) * 180) / Math.PI;
        case 'atan': return (Math.atan(n) * 180) / Math.PI;
        case 'ln': return Math.log(n);
        case 'log': return Math.log(n) / Math.LN10;
        case 'e ^': return Math.exp(n);
        case '10 ^': return Math.pow(10, n);
        }
        return 0;
    }
}

export = Scratch3OperatorsBlocks;
