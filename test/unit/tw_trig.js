const {test} = require('node:test');
const assert = require('node:assert');
const trig = require('../../src/util/tw-trig');
const MathUtil = require('../../src/util/math-util');

const reference = {
    sin: angle => MathUtil.roundTrig(Math.sin((Math.PI * angle) / 180)),
    cos: angle => MathUtil.roundTrig(Math.cos((Math.PI * angle) / 180)),
    tan: angle => MathUtil.tan(angle)
};

const firstDifference = angles => {
    for (const angle of angles) {
        for (const name of Object.keys(reference)) {
            if (!Object.is(trig[name](angle), reference[name](angle))) return `${name}(${angle})`;
        }
    }
    return null;
};

test('table trig matches the block rounding on special angles', () => {
    assert.strictEqual(firstDifference([
        0, -0, NaN, Infinity, -Infinity, 90, -90, 180, -180, 270, -270, 360, -360, 3600, -3600,
        1e-12, -1e-12, 1e-300, -1e-300, 1e21, -1e21, 1143.878, 2006.122, -3458.578, 89.943
    ]), null);
});

test('table trig matches the block rounding across angles', () => {
    const angles = [];
    for (let i = -72000; i <= 72000; i++) angles.push(i / 100);
    for (let i = -4000; i <= 4000; i++) {
        for (const offset of [0, 1e-12, -1e-12, 1e-7, -1e-7]) {
            angles.push((i * 90) + offset, (i * 360 / 1024) + offset);
        }
    }
    let seed = 1;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 200000; i++) {
        angles.push((random() - 0.5) * 7300, (random() - 0.5) * (10 ** ((random() * 14) - 9)));
    }
    assert.strictEqual(firstDifference(angles), null);
});
