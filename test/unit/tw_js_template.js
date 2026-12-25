const {test} = require('node:test');
const assert = require('node:assert');
const {js, shapeOf, Precedence} = require('../../src/compiler/js-template');
const JSGenerator = require('../../src/compiler/jsgen');

const x = null;
const render = template => JSGenerator.prototype.descendTemplate(template).js;
const bindings = template => shapeOf(template).bindings;

test('inputs inside calls, brackets and lists need no parentheses', () => {
    assert.deepStrictEqual(bindings(js`f(${x}, [${x}], (${x}))`), [0, 0, 0]);
    assert.strictEqual(shapeOf(js`f(${x})`).precedence, Precedence.CALL);
});

test('inputs that are called or indexed bind tightest', () => {
    assert.deepStrictEqual(bindings(js`${x}.length`), [Precedence.CALL]);
    assert.deepStrictEqual(bindings(js`${x}[${x} - 1] || ""`), [Precedence.CALL, Precedence.ADDITIVE]);
    assert.strictEqual(shapeOf(js`${x}[${x} - 1] || ""`).precedence, Precedence.OR);
});

test('operators group to the left', () => {
    assert.deepStrictEqual(bindings(js`${x} - ${x}`), [Precedence.ADDITIVE, Precedence.MULTIPLICATIVE]);
    assert.deepStrictEqual(
        bindings(js`${x} + ${x} * ${x}`),
        [Precedence.ADDITIVE, Precedence.MULTIPLICATIVE, Precedence.EXPONENT]
    );
    assert.deepStrictEqual(bindings(js`${x} && ${x}`), [Precedence.AND, Precedence.BITWISE_OR]);
});

test('** groups to the right and refuses a signed left side', () => {
    assert.deepStrictEqual(bindings(js`${x} ** ${x}`), [Precedence.CALL, Precedence.EXPONENT]);
});

test('!, ?: and = bind their inputs', () => {
    assert.deepStrictEqual(bindings(js`!${x}`), [Precedence.UNARY]);
    assert.deepStrictEqual(
        bindings(js`${x} ? ${x} : ${x}`),
        [Precedence.OR, Precedence.CONDITIONAL, Precedence.CONDITIONAL]
    );
    assert.deepStrictEqual(bindings(js`(${x} = ${x}) < -1`), [Precedence.CALL, Precedence.LOWEST]);
    assert.strictEqual(shapeOf(js`(${x} = ${x}) < -1`).precedence, Precedence.RELATIONAL);
});

test('a lone input keeps its own precedence', () => {
    assert.strictEqual(shapeOf(js`${x}`).hole, 0);
});

test('unreadable templates fail loudly', () => {
    for (const template of [
        js`${x} ${x}`, js`f(${x}`, js`${x} +`, js`${x} ?? 1`, js`-${x}`, js`${x}; f()`, js``, js`yield* f(${x})`, js`typeof (${x})`, js`await ${x}`
    ]) {
        assert.throws(() => shapeOf(template), /Cannot read JS template/);
    }
});

test('values in holes become safe source', () => {
    assert.strictEqual(render(js`f(${'a"b\n'}, ${-1})`), 'f("a\\"b\\n", -1)');
    assert.strictEqual(render(js`a-${-1}`), 'a-(-1)');
    assert.strictEqual(render(js`a - ${-1}`), 'a - -1');
    assert.strictEqual(render(js`${3}.x`), '(3).x');
    assert.strictEqual(render(js`${js`a + b`} * ${js`c * d`}`), '(a + b) * (c * d)');
    assert.strictEqual(render(js`a + "\n"`), 'a + "\\n"');
});
