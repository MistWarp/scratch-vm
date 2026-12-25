// @ts-check

const Cast = require('../../util/cast');
const MathUtil = require('../../util/math-util');
const {InputOpcode, InputType} = require('../../compiler/enums');
const {sumType, differenceType, productType, quotientType} = require('../../compiler/arithmetic-types');
const {
    constantOf,
    isBooleanConstant,
    isConstant,
    isNegativeConstant,
    isNegativeZero,
    isNumber,
    isPositiveZero,
    isPure,
    isSafeInputForEqualsOptimization,
    isStringConstant,
    stringConstant
} = require('../../compiler/ir-values');
const {
    any, block, boolean, chooseByField, constant, field, index, js, number, text
} = require('./define');

const {
    BOOLEAN,
    NUMBER,
    NUMBER_INF,
    NUMBER_INT,
    NUMBER_INTERPRETABLE,
    NUMBER_FRACT,
    NUMBER_NAN,
    NUMBER_NEG_ZERO,
    NUMBER_OR_NAN,
    NUMBER_POS,
    NUMBER_POS_INT,
    NUMBER_WHOLE,
    NUMBER_ZERO,
    STRING
} = InputType;

const MAX_FOLDED_REPEAT_LENGTH = 1024;

const twoNumbers = {left: number('NUM1'), right: number('NUM2')};
const twoBooleans = {left: boolean('OPERAND1'), right: boolean('OPERAND2')};
const twoValues = {left: any('OPERAND1'), right: any('OPERAND2')};
const oneNumber = {value: number('NUM')};

const lowercase = input => {
    const string = input.toType(STRING);
    return isConstant(string) ? string.inputs.value.toLowerCase() : js`${string}.toLowerCase()`;
};

const withoutStringCast = input => (
    input.opcode === InputOpcode.CAST_STRING && !input.reuse ? input.inputs.target : input
);

const isNumeric = input => input.isAlwaysType(NUMBER_INTERPRETABLE);
const isNumericOrNaN = input => input.isAlwaysType(NUMBER_INTERPRETABLE | NUMBER_NAN);
const isNeverNumeric = input => !input.isSometimesType(NUMBER_INTERPRETABLE);

const joinConstants = (left, right) => stringConstant(left.inputs.value + right.inputs.value);

const modulo = (n, modulus) => {
    const result = n % modulus;
    return result / modulus < 0 ? result + modulus : result;
};

const randomBetween = (from, to) => {
    const nFrom = Cast.toNumber(from);
    const nTo = Cast.toNumber(to);
    const low = nFrom <= nTo ? nFrom : nTo;
    const high = nFrom <= nTo ? nTo : nFrom;
    if (low === high) return low;
    if (Cast.isInt(from) && Cast.isInt(to)) {
        return low + Math.floor(Math.random() * ((high + 1) - low));
    }
    return (Math.random() * (high - low)) + low;
};

const powerOfTwo = value => {
    const exponent = Math.round(Math.log2(value));
    return exponent >= 0 && exponent <= 52 && 2 ** exponent === value ? exponent : null;
};

module.exports = {
    operator_add: block({
        ir: InputOpcode.OP_ADD,
        inputs: twoNumbers,
        variadic: 'NUM',
        savedAsPairs: true,
        returns: NUMBER_OR_NAN,
        narrow: ({left, right}) => sumType(left.type, right.type),
        run: ({left, right}) => left + right,
        simplify: ({left, right}) => {
            if (isNegativeZero(right)) return left;
            if (isPositiveZero(right) && !left.isSometimesType(NUMBER_NEG_ZERO)) return left;
            if (isNegativeZero(left)) return right;
            if (isPositiveZero(left) && !right.isSometimesType(NUMBER_NEG_ZERO)) return right;
        },
        compile: ({left, right}) => (
            isNegativeConstant(right) ? js`${left} - ${-right.inputs.value}` : js`${left} + ${right}`
        )
    }),

    operator_subtract: block({
        ir: InputOpcode.OP_SUBTRACT,
        inputs: twoNumbers,
        variadic: 'NUM',
        savedAsPairs: true,
        returns: NUMBER_OR_NAN,
        narrow: ({left, right}) => differenceType(left.type, right.type),
        run: ({left, right}) => left - right,
        simplify: ({left, right}) => {
            if (isPositiveZero(right)) return left;
            if (isNegativeZero(right) && !left.isSometimesType(NUMBER_NEG_ZERO)) return left;
        },
        compile: ({left, right}) => (
            isNegativeConstant(right) ? js`${left} + ${-right.inputs.value}` : js`${left} - ${right}`
        )
    }),

    operator_multiply: block({
        ir: InputOpcode.OP_MULTIPLY,
        inputs: twoNumbers,
        variadic: 'NUM',
        savedAsPairs: true,
        returns: NUMBER_OR_NAN,
        narrow: ({left, right}) => productType(left.type, right.type),
        run: ({left, right}) => left * right,
        simplify: ({left, right}) => {
            if (isNumber(right, 1)) return left;
            if (isNumber(left, 1)) return right;
        },
        compile: ({left, right}) => js`${left} * ${right}`
    }),

    operator_divide: block({
        ir: InputOpcode.OP_DIVIDE,
        inputs: twoNumbers,
        variadic: 'NUM',
        savedAsPairs: true,
        returns: NUMBER_OR_NAN,
        narrow: ({left, right}) => quotientType(left.type, right.type),
        run: ({left, right}) => left / right,
        simplify: ({left, right}) => {
            if (isNumber(right, 1)) return left;
        },
        compile: ({left, right}) => js`${left} / ${right}`
    }),

    operator_mod: block({
        ir: InputOpcode.OP_MOD,
        inputs: twoNumbers,
        variadic: 'NUM',
        savedAsPairs: true,
        returns: NUMBER_OR_NAN,
        wrapsAround: true,
        run: ({left, right}) => modulo(left, right),
        compile: ({left, right}, {temp}) => {
            const modulus = isConstant(right) ? +right.inputs.value : NaN;
            const exponent = powerOfTwo(modulus);
            if (exponent !== null && exponent <= 31 && !left.isSometimesType(NUMBER_FRACT)) {
                const n = temp();
                return js`(${n} = ${left}) & ${modulus - 1} || ${n} - ${n}`;
            }
            if (exponent !== null) return js`modP2(${left}, ${modulus})`;
            if (Number.isFinite(modulus) && modulus !== 0) {
                const n = temp();
                return js`(${n} = ${left} % ${modulus}) / ${modulus} < 0 ? ${n} + ${modulus} : ${n}`;
            }
            return js`mod(${left}, ${right})`;
        }
    }),

    operator_clamp: block({
        inputs: {value: number('NUM'), low: number('MIN'), high: number('MAX')},
        returns: NUMBER,
        run: ({value, low, high}) => Math.min(Math.max(value, low), high),
        compile: ({value, low, high}) => js`Math.min(Math.max(${value}, ${low}), ${high})`
    }),

    operator_min: block({
        inputs: twoNumbers,
        variadic: 'NUM',
        returns: NUMBER,
        run: ({left, right}) => Math.min(left, right),
        compile: ({left, right}) => js`Math.min(${left}, ${right})`
    }),

    operator_max: block({
        inputs: twoNumbers,
        variadic: 'NUM',
        returns: NUMBER,
        run: ({left, right}) => Math.max(left, right),
        compile: ({left, right}) => js`Math.max(${left}, ${right})`
    }),

    operator_round: block({
        ir: InputOpcode.OP_ROUND,
        inputs: oneNumber,
        returns: NUMBER_INT | NUMBER_INF,
        run: ({value}) => Math.round(value),
        compile: ({value}) => js`Math.round(${value})`
    }),

    operator_mathop: chooseByField('OPERATOR', {
        'abs': block({
            ir: InputOpcode.OP_ABS,
            inputs: oneNumber,
            returns: NUMBER_POS | NUMBER_ZERO,
            run: ({value}) => Math.abs(value),
            compile: ({value}) => js`Math.abs(${value})`
        }),
        'floor': block({
            ir: InputOpcode.OP_FLOOR,
            inputs: oneNumber,
            returns: NUMBER_INT | NUMBER_INF,
            run: ({value}) => Math.floor(value),
            compile: ({value}) => js`Math.floor(${value})`
        }),
        'ceiling': block({
            ir: InputOpcode.OP_CEILING,
            inputs: oneNumber,
            returns: NUMBER_INT | NUMBER_INF,
            run: ({value}) => Math.ceil(value),
            compile: ({value}) => js`Math.ceil(${value})`
        }),
        'sqrt': block({
            ir: InputOpcode.OP_SQRT,
            inputs: oneNumber,
            returns: NUMBER_OR_NAN,
            run: ({value}) => Math.sqrt(value),
            compile: ({value}) => js`Math.sqrt(${value})`
        }),
        'sin': block({
            ir: InputOpcode.OP_SIN,
            inputs: oneNumber,
            returns: NUMBER_OR_NAN,
            run: ({value}) => MathUtil.roundTrig(Math.sin((Math.PI * value) / 180)),
            compile: ({value}) => js`trigSin(${value})`
        }),
        'cos': block({
            ir: InputOpcode.OP_COS,
            inputs: oneNumber,
            returns: NUMBER_OR_NAN,
            run: ({value}) => MathUtil.roundTrig(Math.cos((Math.PI * value) / 180)),
            compile: ({value}) => js`trigCos(${value})`
        }),
        'tan': block({
            ir: InputOpcode.OP_TAN,
            inputs: oneNumber,
            returns: NUMBER_OR_NAN,
            run: ({value}) => MathUtil.tan(value),
            compile: ({value}) => js`tan(${value})`
        }),
        'asin': block({
            ir: InputOpcode.OP_ASIN,
            inputs: oneNumber,
            returns: NUMBER_OR_NAN,
            run: ({value}) => (Math.asin(value) * 180) / Math.PI,
            compile: ({value}) => js`Math.asin(${value}) * 180 / Math.PI`
        }),
        'acos': block({
            ir: InputOpcode.OP_ACOS,
            inputs: oneNumber,
            returns: NUMBER_OR_NAN,
            run: ({value}) => (Math.acos(value) * 180) / Math.PI,
            compile: ({value}) => js`Math.acos(${value}) * 180 / Math.PI`
        }),
        'atan': block({
            ir: InputOpcode.OP_ATAN,
            inputs: oneNumber,
            returns: NUMBER,
            run: ({value}) => (Math.atan(value) * 180) / Math.PI,
            compile: ({value}) => js`Math.atan(${value}) * 180 / Math.PI`
        }),
        'ln': block({
            ir: InputOpcode.OP_LOG_E,
            inputs: oneNumber,
            returns: NUMBER_OR_NAN,
            run: ({value}) => Math.log(value),
            compile: ({value}) => js`Math.log(${value})`
        }),
        'log': block({
            ir: InputOpcode.OP_LOG_10,
            inputs: oneNumber,
            returns: NUMBER_OR_NAN,
            run: ({value}) => Math.log(value) / Math.LN10,
            compile: ({value}) => js`Math.log(${value}) / Math.LN10`
        }),
        'e ^': block({
            ir: InputOpcode.OP_POW_E,
            inputs: oneNumber,
            returns: NUMBER,
            run: ({value}) => Math.exp(value),
            compile: ({value}) => js`Math.exp(${value})`
        }),
        '10 ^': block({
            ir: InputOpcode.OP_POW_10,
            inputs: oneNumber,
            returns: NUMBER,
            run: ({value}) => 10 ** value,
            compile: ({value}) => js`10 ** ${value}`
        })
    }),

    operator_random: block({
        ir: InputOpcode.OP_RANDOM,
        inputs: {from: any('FROM'), to: any('TO')},
        returns: NUMBER_OR_NAN,
        foldable: false,
        run: ({from, to}) => randomBetween(from, to),
        lower: ({from, to}) => {
            if (!isConstant(from)) return {returns: NUMBER_OR_NAN, inputs: {low: from, high: to, roll: 'unknown'}};
            const a = from.inputs.value;
            const nFrom = Cast.toNumber(a);
            if (!isConstant(to)) {
                if (Cast.isInt(nFrom)) {
                    return {returns: NUMBER_OR_NAN, inputs: {low: from, high: to, roll: 'unknown'}};
                }
                return {
                    returns: NUMBER_OR_NAN,
                    inputs: {low: from.toType(NUMBER), high: to.toType(NUMBER), roll: 'decimal'}
                };
            }
            const b = to.inputs.value;
            const nTo = Cast.toNumber(b);
            if (nFrom === nTo) return constantOf(nFrom);
            const whole = Cast.isInt(a) && Cast.isInt(b);
            return {
                returns: whole ? NUMBER : NUMBER_OR_NAN,
                inputs: {
                    low: (nFrom <= nTo ? from : to).toType(NUMBER),
                    high: (nFrom <= nTo ? to : from).toType(NUMBER),
                    roll: whole ? 'whole' : 'decimal'
                }
            };
        },
        compile: ({low, high, roll}) => {
            if (roll === 'whole') return js`randomInt(${low}, ${high})`;
            if (roll === 'decimal') return js`randomFloat(${low}, ${high})`;
            return js`runtime.ext_scratch3_operators._random(${low}, ${high})`;
        }
    }),

    operator_pi: constant(Math.PI, {savedAs: 'mistwarp.pi'}),
    operator_newline: constant('\n', {savedAs: 'mistwarp.newline'}),

    operator_equals: block({
        ir: InputOpcode.OP_EQUALS,
        inputs: twoValues,
        returns: BOOLEAN,
        run: ({left, right}) => Cast.compare(left, right) === 0,
        compile: ({left, right}) => {
            if (isNeverNumeric(left) || isNeverNumeric(right)) return js`${lowercase(left)} === ${lowercase(right)}`;
            if (
                (isNumeric(left) && isNumeric(right)) ||
                isSafeInputForEqualsOptimization(left, right) ||
                isSafeInputForEqualsOptimization(right, left)
            ) return js`${left.toType(NUMBER)} === ${right.toType(NUMBER)}`;
            return js`compareEqual(${left}, ${right})`;
        }
    }),

    operator_lt: block({
        ir: InputOpcode.OP_LESS,
        inputs: twoValues,
        returns: BOOLEAN,
        run: ({left, right}) => Cast.compare(left, right) < 0,
        compile: ({left, right}) => {
            if (isNumericOrNaN(left) && isNumeric(right)) {
                return js`${left.toType(NUMBER_OR_NAN)} < ${right.toType(NUMBER)}`;
            }
            if (isNumeric(left) && isNumericOrNaN(right)) {
                return js`!(${left.toType(NUMBER)} >= ${right.toType(NUMBER_OR_NAN)})`;
            }
            if (isNeverNumeric(left) || isNeverNumeric(right)) return js`${lowercase(left)} < ${lowercase(right)}`;
            return js`compareLessThan(${left}, ${right})`;
        }
    }),

    operator_gt: block({
        ir: InputOpcode.OP_GREATER,
        inputs: twoValues,
        returns: BOOLEAN,
        run: ({left, right}) => Cast.compare(left, right) > 0,
        compile: ({left, right}) => {
            if (isNumeric(left) && isNumericOrNaN(right)) {
                return js`${left.toType(NUMBER)} > ${right.toType(NUMBER_OR_NAN)}`;
            }
            if (isNumericOrNaN(left) && isNumeric(right)) {
                return js`!(${left.toType(NUMBER_OR_NAN)} <= ${right.toType(NUMBER)})`;
            }
            if (isNeverNumeric(left) || isNeverNumeric(right)) return js`${lowercase(left)} > ${lowercase(right)}`;
            return js`compareGreaterThan(${left}, ${right})`;
        }
    }),

    operator_and: block({
        ir: InputOpcode.OP_AND,
        inputs: twoBooleans,
        variadic: 'OPERAND',
        savedAsPairs: true,
        returns: BOOLEAN,
        shortCircuits: true,
        run: ({left, right}) => left && right,
        simplify: ({left, right}) => {
            if (isBooleanConstant(left)) return left.inputs.value ? right : left;
            if (isBooleanConstant(right) && right.inputs.value) return left;
            if (isBooleanConstant(right) && isPure(left)) return right;
        },
        compile: ({left, right}) => js`${left} && ${right}`
    }),

    operator_or: block({
        ir: InputOpcode.OP_OR,
        inputs: twoBooleans,
        variadic: 'OPERAND',
        savedAsPairs: true,
        returns: BOOLEAN,
        shortCircuits: true,
        run: ({left, right}) => left || right,
        simplify: ({left, right}) => {
            if (isBooleanConstant(left)) return left.inputs.value ? left : right;
            if (isBooleanConstant(right) && !right.inputs.value) return left;
            if (isBooleanConstant(right) && isPure(left)) return right;
        },
        compile: ({left, right}) => js`${left} || ${right}`
    }),

    operator_not: block({
        ir: InputOpcode.OP_NOT,
        inputs: {operand: boolean('OPERAND')},
        returns: BOOLEAN,
        run: ({operand}) => !operand,
        simplify: ({operand}) => {
            if (operand.opcode === InputOpcode.OP_NOT) return operand.inputs.operand;
        },
        compile: ({operand}) => (
            operand.opcode === InputOpcode.OP_NOT ? operand.inputs.operand : js`!${operand}`
        )
    }),

    operator_join: block({
        ir: InputOpcode.OP_JOIN,
        inputs: {left: text('STRING1'), right: text('STRING2')},
        variadic: 'STRING',
        savedAsPairs: true,
        returns: STRING,
        run: ({left, right}) => left + right,
        simplify: node => {
            const {left, right} = node;
            if (isStringConstant(left)) {
                if (left.inputs.value === '') return right;
                if (right.opcode === InputOpcode.OP_JOIN && isStringConstant(right.inputs.left)) {
                    node.left = joinConstants(left, right.inputs.left);
                    node.right = right.inputs.right;
                }
            } else if (isStringConstant(right)) {
                if (right.inputs.value === '') return left;
                if (left.opcode === InputOpcode.OP_JOIN && isStringConstant(left.inputs.right)) {
                    node.left = left.inputs.left;
                    node.right = joinConstants(left.inputs.right, right);
                }
            }
        },
        compile: ({left, right}) => js`${left} + ${withoutStringCast(right)}`
    }),

    operator_letter_of: block({
        ir: InputOpcode.OP_LETTER_OF,
        inputs: {letter: index('LETTER'), string: text('STRING')},
        returns: STRING,
        run: ({letter, string}) => string[letter - 1] || '',
        compile: ({letter, string}) => js`${string}[${letter} - 1] || ""`
    }),

    operator_letters_of: block({
        ir: InputOpcode.OP_LETTERS_OF,
        inputs: {start: number('LETTER1'), end: number('LETTER2'), string: text('STRING')},
        returns: STRING,
        run: ({start, end, string}) => string.substring(start - 1, end),
        compile: ({start, end, string}) => js`${string}.substring(${start} - 1, ${end})`
    }),

    operator_length: block({
        ir: InputOpcode.OP_LENGTH,
        inputs: {string: text('STRING')},
        returns: NUMBER_POS_INT | NUMBER_ZERO,
        run: ({string}) => string.length,
        compile: ({string}) => js`${string}.length`
    }),

    operator_contains: block({
        ir: InputOpcode.OP_CONTAINS,
        inputs: {string: text('STRING1'), contains: text('STRING2')},
        returns: BOOLEAN,
        run: ({string, contains}) => string.toLowerCase().includes(contains.toLowerCase()),
        compile: ({string, contains}) => js`${lowercase(string)}.indexOf(${lowercase(contains)}) !== -1`
    }),

    operator_index_of: block({
        ir: InputOpcode.OP_INDEX_OF,
        inputs: {substring: text('SUBSTRING'), string: text('STRING')},
        returns: NUMBER_WHOLE,
        run: ({substring, string}) => string.toLowerCase().indexOf(substring.toLowerCase()) + 1,
        compile: ({substring, string}) => js`${lowercase(string)}.indexOf(${lowercase(substring)}) + 1`
    }),

    operator_replace: block({
        ir: InputOpcode.OP_REPLACE,
        inputs: {substring: text('SUBSTRING'), string: text('STRING'), replacement: text('REPLACE')},
        returns: STRING,
        run: ({substring, string, replacement}) => string.replace(
            new RegExp(substring.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
            replacement
        ),
        compile: ({substring, string, replacement}) => js`replaceString(${substring}, ${string}, ${replacement})`
    }),

    operator_repeat: block({
        ir: InputOpcode.OP_REPEAT,
        inputs: {string: text('STRING'), count: number('REPEAT')},
        returns: STRING,
        foldable: ({string, count}) => string.length * count <= MAX_FOLDED_REPEAT_LENGTH,
        run: ({string, count}) => {
            const times = Math.floor(count);
            return times < 0 || !Number.isFinite(times) ? '' : string.repeat(times);
        },
        compile: ({string, count}) => js`repeatString(${string}, ${count})`
    }),

    operator_change_case: block({
        ir: InputOpcode.OP_CHANGE_CASE,
        inputs: {string: text('STRING'), to: field('CASE')},
        returns: STRING,
        run: ({string, to}) => (to === 'uppercase' ? string.toUpperCase() : string.toLowerCase()),
        compile: ({string, to}) => (to === 'uppercase' ? js`${string}.toUpperCase()` : js`${string}.toLowerCase()`)
    }),

    operator_trim: block({
        ir: InputOpcode.OP_TRIM,
        inputs: {string: text('STRING')},
        returns: STRING,
        run: ({string}) => string.trim(),
        compile: ({string}) => js`${string}.trim()`
    })
};
