const {test} = require('node:test');
const assert = require('node:assert');

const Runtime = require('../../src/engine/runtime');
const Scratch3PenBlocks = require('../../src/extensions/scratch3_pen/index');

if (typeof document === 'undefined') {
    global.document = {
        createElement: tagName => {
            if (tagName !== 'canvas') throw new Error(`Unsupported element: ${tagName}`);
            return {
                width: 0,
                height: 0,
                getContext: () => null
            };
        }
    };
}

test('_clampPenSize', () => {
    const rt = new Runtime();
    const pen = new Scratch3PenBlocks(rt);

    assert.strictEqual(pen._clampPenSize(-1), 1);
    assert.strictEqual(pen._clampPenSize(0), 1);
    assert.strictEqual(pen._clampPenSize(0.25), 1);
    assert.strictEqual(pen._clampPenSize(1), 1);
    assert.strictEqual(pen._clampPenSize(10), 10);
    assert.strictEqual(pen._clampPenSize(1000), 1000);
    assert.strictEqual(pen._clampPenSize(1200), 1200);
    assert.strictEqual(pen._clampPenSize(1201), 1200);

    rt.setRuntimeOptions({
        miscLimits: false
    });
    assert.strictEqual(pen._clampPenSize(-1), 0);
    assert.strictEqual(pen._clampPenSize(0), 0);
    assert.strictEqual(pen._clampPenSize(0.25), 0.25);
    assert.strictEqual(pen._clampPenSize(1), 1);
    assert.strictEqual(pen._clampPenSize(10), 10);
    assert.strictEqual(pen._clampPenSize(1000), 1000);
    assert.strictEqual(pen._clampPenSize(1200), 1200);
    assert.strictEqual(pen._clampPenSize(1201), 1201);
});

test('pen state and movement handlers are independent after cloning', () => {
    const runtime = new Runtime();
    const pen = new Scratch3PenBlocks(runtime);
    const createTarget = () => ({
        _customState: {},
        getCustomState (key) {
            return this._customState[key];
        },
        setCustomState (key, state) {
            this._customState[key] = state;
        }
    });
    const original = createTarget();
    const clone = createTarget();
    pen._penDown(original);
    pen._setPenColorToColor('#ff0000', original);
    pen._onTargetCreated(clone, original);
    assert.strictEqual(clone.onTargetMoved, original.onTargetMoved);
    assert.deepStrictEqual(pen._getPenState(clone), pen._getPenState(original));
    pen._penUp(clone);
    pen._setPenColorToColor('#00ff00', clone);
    pen.setPrintFont({FONT: 'Serif'}, {target: clone});
    assert.strictEqual(clone.onTargetMoved, null);
    assert.strictEqual(original.onTargetMoved, pen._onTargetMoved);
    assert.deepStrictEqual(pen._getPenState(original).penAttributes.color4f, [1, 0, 0, 1]);
    assert.strictEqual(pen._getPenState(original).printTextAttribute.font, 'Arial');
    assert.deepStrictEqual(pen._getPenState(createTarget()).penAttributes.color4f, [0, 0, 1, 1]);
});
