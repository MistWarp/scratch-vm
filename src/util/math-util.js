class MathUtil {
    static degToRad (deg) {
        return deg * Math.PI / 180;
    }
    static radToDeg (rad) {
        return rad * 180 / Math.PI;
    }
    static clamp (n, min, max) {
        return Math.min(Math.max(n, min), max);
    }
    static wrapClamp (n, min, max) {
        const range = (max - min) + 1;
        return n - (Math.floor((n - min) / range) * range);
    }
    static roundTrig (value) {
        const scaled = (value + 0) * 1e10;
        const rounded = Math.round(scaled);
        if (Math.abs(rounded - scaled) < 0.4999 && Math.abs(scaled) < 8e11) {
            return rounded / 1e10;
        }
        return parseFloat(value.toFixed(10));
    }
    static tan (angle) {
        angle = angle % 360;
        switch (angle) {
        case -270:
        case 90:
            return Infinity;
        case -90:
        case 270:
            return -Infinity;
        default:
            return MathUtil.roundTrig(Math.tan((Math.PI * angle) / 180));
        }
    }
    static reducedSortOrdering (elts) {
        const sorted = elts.slice(0).sort((a, b) => a - b);
        return elts.map(e => sorted.indexOf(e));
    }
    static inclusiveRandIntWithout (lower, upper, excluded) {
        const possibleOptions = upper - lower;
        const randInt = lower + Math.floor(Math.random() * possibleOptions);
        if (randInt >= excluded) {
            return randInt + 1;
        }
        return randInt;
    }
    static scale (i, iMin, iMax, oMin, oMax) {
        const p = (i - iMin) / (iMax - iMin);
        return (p * (oMax - oMin)) + oMin;
    }
}
module.exports = MathUtil;
