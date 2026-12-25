// @ts-check

/**
 * JavaScript operator precedence of generated expressions. Higher binds tighter. An expression is
 * only parenthesized when it lands somewhere that needs it to bind tighter than it does.
 * @readonly
 * @enum {number}
 */
const Precedence = {
    LOWEST: 0,
    YIELD: 2,
    CONDITIONAL: 3,
    NULLISH: 3,
    OR: 4,
    AND: 5,
    BITWISE_OR: 6,
    BITWISE_AND: 8,
    EQUALITY: 9,
    RELATIONAL: 10,
    SHIFT: 11,
    ADDITIVE: 12,
    MULTIPLICATIVE: 13,
    EXPONENT: 14,
    UNARY: 15,
    CALL: 17
};

const INFIX = new Map([
    ['||', Precedence.OR],
    ['&&', Precedence.AND],
    ['|', Precedence.BITWISE_OR],
    ['&', Precedence.BITWISE_AND],
    ['===', Precedence.EQUALITY],
    ['!==', Precedence.EQUALITY],
    ['<', Precedence.RELATIONAL],
    ['<=', Precedence.RELATIONAL],
    ['>', Precedence.RELATIONAL],
    ['>=', Precedence.RELATIONAL],
    ['<<', Precedence.SHIFT],
    ['>>', Precedence.SHIFT],
    ['>>>', Precedence.SHIFT],
    ['+', Precedence.ADDITIVE],
    ['-', Precedence.ADDITIVE],
    ['*', Precedence.MULTIPLICATIVE],
    ['/', Precedence.MULTIPLICATIVE],
    ['%', Precedence.MULTIPLICATIVE],
    ['**', Precedence.EXPONENT]
]);

const TOKEN = new RegExp([
    /\s+/,
    /"(?:[^"\\]|\\.)*"/,
    /\d+(?:\.\d+)?/,
    /[A-Za-z_$][\w$]*/,
    /[!=]==|>>>|<<|>>|\*\*|&&|\|\||<=|>=/,
    /[-!+*/%&|<>=?:.,()[\]]/
].map(part => part.source).join('|'), 'y');
const WORD = /^["\w$]/;
const NUMBER = /^\d/;
const KEYWORDS = new Set([
    'async', 'await', 'class', 'delete', 'function', 'in', 'instanceof', 'new', 'return', 'throw', 'typeof', 'void',
    'yield'
]);
const END = {text: '', hole: -1};

class Template {
    constructor (strings, holes) {
        this.strings = strings;
        this.holes = holes;
    }
}

const js = ({raw}, ...holes) => new Template(raw, holes);

const tokenize = strings => {
    const tokens = [];
    strings.forEach((string, index) => {
        if (index > 0) tokens.push({text: '', hole: index - 1});
        TOKEN.lastIndex = 0;
        while (TOKEN.lastIndex < string.length) {
            const at = TOKEN.lastIndex;
            const match = TOKEN.exec(string);
            if (!match) throw new Error(`Cannot read JS template at: ${string.slice(at)}`);
            if (match[0].trim() !== '') tokens.push({text: match[0], hole: -1});
        }
    });
    tokens.push(END);
    return tokens;
};

const analyze = strings => {
    const tokens = tokenize(strings);
    const bindings = new Array(strings.length - 1).fill(Precedence.LOWEST);
    let position = 0;

    const fail = () => {
        throw new Error(`Cannot read JS template: ${strings.join('${}')}`);
    };
    const take = text => {
        if (tokens[position].text !== text) fail();
        position++;
    };
    const bind = (node, precedence) => {
        if (node.hole >= 0) bindings[node.hole] = precedence;
        return {hole: -1, precedence};
    };

    let expression = null;

    const listUntil = close => {
        while (tokens[position].text !== close) {
            bind(expression(Precedence.LOWEST), Precedence.LOWEST);
            if (tokens[position].text !== ',') break;
            position++;
        }
        take(close);
    };

    const operand = () => {
        const token = tokens[position++];
        if (token === END) fail();
        if (token.text === '!') {
            return bind(operand(), Precedence.UNARY);
        }
        if (token.text === '-') {
            if (!NUMBER.test(tokens[position++].text)) fail();
            return {hole: -1, precedence: Precedence.UNARY};
        }
        let node = {hole: token.hole, precedence: Precedence.CALL};
        if (token.text === '(') {
            listUntil(')');
        } else if (token.text === '[') {
            listUntil(']');
        } else if (token.hole < 0 && (!WORD.test(token.text) || KEYWORDS.has(token.text))) {
            fail();
        }
        for (;;) {
            const next = tokens[position].text;
            if (next === '.') {
                position++;
                if (!WORD.test(tokens[position++].text)) fail();
            } else if (next === '[') {
                position++;
                listUntil(']');
            } else if (next === '(') {
                position++;
                listUntil(')');
            } else {
                return node;
            }
            node = bind(node, Precedence.CALL);
        }
    };

    expression = minimum => {
        let left = operand();
        for (;;) {
            const operator = tokens[position].text;
            if (operator === '=' && minimum === Precedence.LOWEST) {
                position++;
                bind(left, Precedence.CALL);
                left = bind(expression(Precedence.LOWEST), Precedence.LOWEST);
                continue;
            }
            if (operator === '?' && minimum <= Precedence.CONDITIONAL) {
                position++;
                bind(left, Precedence.OR);
                bind(expression(Precedence.CONDITIONAL), Precedence.CONDITIONAL);
                take(':');
                left = bind(expression(Precedence.CONDITIONAL), Precedence.CONDITIONAL);
                continue;
            }
            const precedence = INFIX.get(operator);
            if (typeof precedence === 'undefined' || precedence < minimum) return left;
            position++;
            if (operator === '**') {
                bind(left, Precedence.CALL);
                bind(expression(Precedence.EXPONENT), Precedence.EXPONENT);
            } else {
                bind(left, precedence);
                bind(expression(precedence + 1), precedence + 1);
            }
            left = {hole: -1, precedence};
        }
    };

    const root = expression(Precedence.LOWEST);
    if (tokens[position] !== END) fail();
    return {bindings, precedence: root.precedence, hole: root.hole};
};

const shapes = new WeakMap();

const shapeOf = template => {
    let shape = shapes.get(template.strings);
    if (!shape) {
        shape = analyze(template.strings);
        shapes.set(template.strings, shape);
    }
    return shape;
};

module.exports = {Precedence, Template, js, shapeOf};
