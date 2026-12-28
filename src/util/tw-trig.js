const TABLE_SIZE = 1024;
const TABLE_MASK = TABLE_SIZE - 1;
const QUARTER_TURN = TABLE_SIZE / 4;
const STEPS_PER_DEGREE = TABLE_SIZE / 360;
const DEGREES_PER_STEP = 360 / TABLE_SIZE;
const RADIANS = Math.PI / 180;
const SIN_1 = RADIANS;
const SIN_3 = (RADIANS ** 3) / 6;
const COS_2 = (RADIANS ** 2) / 2;
const COS_4 = (RADIANS ** 4) / 24;
const ROUND = 6755399441055744;
const sinTable = new Float64Array(TABLE_SIZE + QUARTER_TURN);
for (let i = 0; i < sinTable.length; i++) {
    sinTable[i] = Math.sin((i * Math.PI * 2) / TABLE_SIZE) * 1e10;
}
const cosTable = sinTable.subarray(QUARTER_TURN);
const roundTo10Decimals = n => {
    if (Math.abs(n) < 1000) {
        const scaled = n * 1e10;
        const rounded = (scaled + ROUND) - ROUND;
        if (Math.abs(scaled - rounded) < 0.499) {
            return rounded / 1e10 || (n < 0 ? -0 : 0);
        }
    }
    return parseFloat(n.toFixed(10));
};
const sinSlow = angle => roundTo10Decimals(Math.sin((Math.PI * angle) / 180));
const cosSlow = angle => roundTo10Decimals(Math.cos((Math.PI * angle) / 180));
const tanSlow = angle => {
    angle = angle % 360;
    switch (angle) {
    case -270:
    case 90:
        return Infinity;
    case -90:
    case 270:
        return -Infinity;
    }
    return roundTo10Decimals(Math.tan((Math.PI * angle) / 180));
};
const sin = angle => {
    if (Math.abs(angle) < 3600) {
        const step = ((angle * STEPS_PER_DEGREE) + ROUND) - ROUND;
        const index = step & TABLE_MASK;
        const x = angle - (step * DEGREES_PER_STEP);
        const x2 = x * x;
        const scaled = (sinTable[index] * (1 - (x2 * (COS_2 - (x2 * COS_4))))) +
            (cosTable[index] * x * (SIN_1 - (x2 * SIN_3)));
        const rounded = (scaled + ROUND) - ROUND;
        if (Math.abs(scaled - rounded) < 0.4995 && rounded !== 0) {
            return rounded / 1e10;
        }
    }
    if (angle === 0) {
        return 0;
    }
    return sinSlow(angle);
};
const cos = angle => {
    if (Math.abs(angle) < 3600) {
        const step = ((angle * STEPS_PER_DEGREE) + ROUND) - ROUND;
        const index = step & TABLE_MASK;
        const x = angle - (step * DEGREES_PER_STEP);
        const x2 = x * x;
        const scaled = (cosTable[index] * (1 - (x2 * (COS_2 - (x2 * COS_4))))) -
            (sinTable[index] * x * (SIN_1 - (x2 * SIN_3)));
        const rounded = (scaled + ROUND) - ROUND;
        if (Math.abs(scaled - rounded) < 0.4995 && rounded !== 0) {
            return rounded / 1e10;
        }
    }
    return cosSlow(angle);
};
const tan = angle => {
    if (Math.abs(angle) < 360) {
        const step = ((angle * STEPS_PER_DEGREE) + ROUND) - ROUND;
        const index = step & TABLE_MASK;
        const x = angle - (step * DEGREES_PER_STEP);
        const x2 = x * x;
        const sinX = x * (SIN_1 - (x2 * SIN_3));
        const cosX = 1 - (x2 * (COS_2 - (x2 * COS_4)));
        const scaledCos = (cosTable[index] * cosX) - (sinTable[index] * sinX);
        if (Math.abs(scaledCos) > 1e9) {
            const scaledSin = (sinTable[index] * cosX) + (cosTable[index] * sinX);
            const scaled = (scaledSin / scaledCos) * 1e10;
            const rounded = (scaled + ROUND) - ROUND;
            if (Math.abs(scaled - rounded) < 0.48 && rounded !== 0) {
                return rounded / 1e10;
            }
        }
    }
    if (angle === 0) {
        return 0;
    }
    return tanSlow(angle);
};
module.exports = {
    sin,
    cos,
    tan
};
