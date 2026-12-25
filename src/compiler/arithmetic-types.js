// @ts-check

const {InputType} = require('./enums.js');

const sumType = (leftType, rightType) => {
    let resultType = 0;

    const canBeNaN = function () {
        // Infinity + (-Infinity) = NaN
        if ((leftType & InputType.NUMBER_POS_INF) && (rightType & InputType.NUMBER_NEG_INF)) return true;
        // (-Infinity) + Infinity = NaN
        if ((leftType & InputType.NUMBER_NEG_INF) && (rightType & InputType.NUMBER_POS_INF)) return true;
    };
    if (canBeNaN()) resultType |= InputType.NUMBER_NAN;

    const canBeFractional = function () {
        // For the plus operation to return a non-whole number one of it's
        //  inputs has to be a non-whole number
        if (leftType & InputType.NUMBER_FRACT) return true;
        if (rightType & InputType.NUMBER_FRACT) return true;
    };
    const canBeFract = canBeFractional();

    const canBePos = function () {
        if (leftType & InputType.NUMBER_POS) return true; // POS + ANY ~= POS
        if (rightType & InputType.NUMBER_POS) return true; // ANY + POS ~= POS
    };
    if (canBePos()) {
        resultType |= InputType.NUMBER_POS_INT | InputType.NUMBER_POS_INF;
        if (canBeFract) resultType |= InputType.NUMBER_POS_FRACT;
    }

    const canBeNeg = function () {
        if (leftType & InputType.NUMBER_NEG) return true; // NEG + ANY ~= NEG
        if (rightType & InputType.NUMBER_NEG) return true; // ANY + NEG ~= NEG
    };
    if (canBeNeg()) {
        resultType |= InputType.NUMBER_NEG_INT | InputType.NUMBER_NEG_INF;
        if (canBeFract) resultType |= InputType.NUMBER_NEG_FRACT;
    }

    const canBeZero = function () {
        // POS_REAL + NEG_REAL ~= 0
        if ((leftType & InputType.NUMBER_POS_REAL) && (rightType & InputType.NUMBER_NEG_REAL)) return true;
        // NEG_REAL + POS_REAL ~= 0
        if ((leftType & InputType.NUMBER_NEG_REAL) && (rightType & InputType.NUMBER_POS_REAL)) return true;
        // 0 + 0 = 0
        if ((leftType & InputType.NUMBER_ZERO) && (rightType & InputType.NUMBER_ZERO)) return true;
        // 0 + -0 = 0
        if ((leftType & InputType.NUMBER_ZERO) && (rightType & InputType.NUMBER_NEG_ZERO)) return true;
        // -0 + 0 = 0
        if ((leftType & InputType.NUMBER_NEG_ZERO) && (rightType & InputType.NUMBER_ZERO)) return true;
    };
    if (canBeZero()) resultType |= InputType.NUMBER_ZERO;

    const canBeNegZero = function () {
        // -0 + -0 = -0
        if ((leftType & InputType.NUMBER_NEG_ZERO) && (rightType & InputType.NUMBER_NEG_ZERO)) return true;
    };
    if (canBeNegZero()) resultType |= InputType.NUMBER_NEG_ZERO;

    return resultType;
};

const differenceType = (leftType, rightType) => {
    let resultType = 0;

    const canBeNaN = function () {
        // Infinity - Infinity = NaN
        if ((leftType & InputType.NUMBER_POS_INF) && (rightType & InputType.NUMBER_POS_INF)) return true;
        // (-Infinity) - (-Infinity) = NaN
        if ((leftType & InputType.NUMBER_NEG_INF) && (rightType & InputType.NUMBER_NEG_INF)) return true;
    };
    if (canBeNaN()) resultType |= InputType.NUMBER_NAN;

    const canBeFractional = function () {
        // For the subtract operation to return a non-whole number one of it's
        //  inputs has to be a non-whole number
        if (leftType & InputType.NUMBER_FRACT) return true;
        if (rightType & InputType.NUMBER_FRACT) return true;
    };
    const canBeFract = canBeFractional();

    const canBePos = function () {
        if (leftType & InputType.NUMBER_POS) return true; // POS - ANY ~= POS
        if (rightType & InputType.NUMBER_NEG) return true; // ANY - NEG ~= POS
    };
    if (canBePos()) {
        resultType |= InputType.NUMBER_POS_INT | InputType.NUMBER_POS_INF;
        if (canBeFract) resultType |= InputType.NUMBER_POS_FRACT;
    }

    const canBeNeg = function () {
        if (leftType & InputType.NUMBER_NEG) return true; // NEG - ANY ~= NEG
        if (rightType & InputType.NUMBER_POS) return true; // ANY - POS ~= NEG
    };
    if (canBeNeg()) {
        resultType |= InputType.NUMBER_NEG_INT | InputType.NUMBER_NEG_INF;
        if (canBeFract) resultType |= InputType.NUMBER_NEG_FRACT;
    }

    const canBeZero = function () {
        // POS_REAL - POS_REAL ~= 0
        if ((leftType & InputType.NUMBER_POS_REAL) && (rightType & InputType.NUMBER_POS_REAL)) return true;
        // NEG_REAL - NEG_REAL ~= 0
        if ((leftType & InputType.NUMBER_NEG_REAL) && (rightType & InputType.NUMBER_NEG_REAL)) return true;
        // 0 - 0 = 0
        if ((leftType & InputType.NUMBER_ZERO) && (rightType & InputType.NUMBER_ZERO)) return true;
        // 0 - (-0) = 0
        if ((leftType & InputType.NUMBER_ZERO) && (rightType & InputType.NUMBER_NEG_ZERO)) return true;
        // (-0) - (-0) = 0
        if ((leftType & InputType.NUMBER_NEG_ZERO) && (rightType & InputType.NUMBER_NEG_ZERO)) return true;
    };
    if (canBeZero()) resultType |= InputType.NUMBER_ZERO;

    const canBeNegZero = function () {
        // (-0) - 0 = -0
        if ((leftType & InputType.NUMBER_NEG_ZERO) && (rightType & InputType.NUMBER_ZERO)) return true;
    };
    if (canBeNegZero()) resultType |= InputType.NUMBER_NEG_ZERO;

    return resultType;
};

const productType = (leftType, rightType) => {
    let resultType = 0;

    const canBeNaN = function () {
        // (-)Infinity * 0 = NaN
        if ((leftType & InputType.NUMBER_INF) && (rightType & InputType.NUMBER_ANY_ZERO)) return true;
        // 0 * (-)Infinity = NaN
        if ((leftType & InputType.NUMBER_ANY_ZERO) && (rightType & InputType.NUMBER_INF)) return true;
    };
    if (canBeNaN()) resultType |= InputType.NUMBER_NAN;

    const canBeFractional = function () {
        // For the subtract operation to return a non-whole number one of it's
        //  inputs has to be a non-whole number
        if (leftType & InputType.NUMBER_FRACT) return true;
        if (rightType & InputType.NUMBER_FRACT) return true;
    };
    const canBeFract = canBeFractional();

    const canBePos = function () {
        // POS * POS = POS
        if ((leftType & InputType.NUMBER_POS) && (rightType & InputType.NUMBER_POS)) return true;
        // NEG * NEG = POS
        if ((leftType & InputType.NUMBER_NEG) && (rightType & InputType.NUMBER_NEG)) return true;
    };
    if (canBePos()) {
        resultType |= InputType.NUMBER_POS_INT | InputType.NUMBER_POS_INF;
        if (canBeFract) resultType |= InputType.NUMBER_POS_FRACT;
    }

    const canBeNeg = function () {
        // POS * NEG = NEG
        if ((leftType & InputType.NUMBER_POS) && (rightType & InputType.NUMBER_NEG)) return true;
        // NEG * POS = NEG
        if ((leftType & InputType.NUMBER_NEG) && (rightType & InputType.NUMBER_POS)) return true;
    };
    if (canBeNeg()) {
        resultType |= InputType.NUMBER_NEG_INT | InputType.NUMBER_NEG_INF;
        if (canBeFract) resultType |= InputType.NUMBER_NEG_FRACT;
    }

    const canBeZero = function () {
        // 0 * 0 = 0
        if ((leftType & InputType.NUMBER_ZERO) && (rightType & InputType.NUMBER_ZERO)) return true;
        // -0 * -0 = 0
        if ((leftType & InputType.NUMBER_NEG_ZERO) && (rightType & InputType.NUMBER_NEG_ZERO)) return true;
        // 0 * POS_REAL = 0
        if ((leftType & InputType.NUMBER_ZERO) && (rightType & InputType.NUMBER_POS_REAL)) return true;
        // -0 * NEG_REAL = 0
        if ((leftType & InputType.NUMBER_NEG_ZERO) && (rightType & InputType.NUMBER_NEG_REAL)) return true;
        // POS_REAL * 0 = 0
        if ((leftType & InputType.NUMBER_POS_REAL) && (rightType & InputType.NUMBER_ZERO)) return true;
        // NEG_REAL * -0 = 0
        if ((leftType & InputType.NUMBER_NEG_REAL) && (rightType & InputType.NUMBER_NEG_ZERO)) return true;
        // Rounding errors like 1e-323 * 0.1 = 0
        if ((leftType & InputType.NUMBER_FRACT) && (rightType & InputType.NUMBER_FRACT)) return true;
    };
    if (canBeZero()) resultType |= InputType.NUMBER_ZERO;

    const canBeNegZero = function () {
        // 0 * -0 = 0
        if ((leftType & InputType.NUMBER_ZERO) && (rightType & InputType.NUMBER_NEG_ZERO)) return true;
        // -0 * 0 = 0
        if ((leftType & InputType.NUMBER_NEG_ZERO) && (rightType & InputType.NUMBER_ZERO)) return true;
        // -0 * POS_REAL = -0
        if ((leftType & InputType.NUMBER_NEG_ZERO) && (rightType & InputType.NUMBER_POS_REAL)) return true;
        // 0 * NEG_REAL = -0
        if ((leftType & InputType.NUMBER_ZERO) && (rightType & InputType.NUMBER_NEG_REAL)) return true;
        // POS_REAL * -0 = -0
        if ((leftType & InputType.NUMBER_POS_REAL) && (rightType & InputType.NUMBER_NEG_ZERO)) return true;
        // NEG_REAL * 0 = -0
        if ((leftType & InputType.NUMBER_NEG_REAL) && (rightType & InputType.NUMBER_ZERO)) return true;
        // Rounding errors like -1e-323 / 10 = -0
        if ((leftType & InputType.NUMBER_NEG_REAL) && (rightType & InputType.NUMBER_POS_REAL)) return true;
        // Rounding errors like 1e-323 / -10 = -0
        if ((leftType & InputType.NUMBER_POS_REAL) && (rightType & InputType.NUMBER_NEG_REAL)) return true;
    };
    if (canBeNegZero()) resultType |= InputType.NUMBER_NEG_ZERO;

    return resultType;
};

const quotientType = (leftType, rightType) => {
    let resultType = 0;

    const canBeNaN = function () {
        // (-)0 / (-)0 = NaN
        if ((leftType & InputType.NUMBER_ANY_ZERO) && (rightType & InputType.NUMBER_ANY_ZERO)) return true;
        // (-)Infinity / (-)Infinity = NaN
        if ((leftType & InputType.NUMBER_INF) && (rightType & InputType.NUMBER_INF)) return true;
        // (-)0 / NaN = NaN
        if ((leftType & InputType.NUMBER_ANY_ZERO) && (rightType & InputType.NUMBER_NAN)) return true;
    };
    if (canBeNaN()) resultType |= InputType.NUMBER_NAN;

    const canBePos = function () {
        // POS / POS = POS
        if ((leftType & InputType.NUMBER_POS) && (rightType & InputType.NUMBER_POS)) return true;
        // NEG / NEG = POS
        if ((leftType & InputType.NUMBER_NEG) && (rightType & InputType.NUMBER_NEG)) return true;
    };
    if (canBePos()) resultType |= InputType.NUMBER_POS;

    const canBeNegInfinity = function () {
        // NEG / 0 = -Infinity
        if ((leftType & InputType.NUMBER_NEG) && (rightType & InputType.NUMBER_ZERO)) return true;
        // POS / -0 = -Infinity
        if ((leftType & InputType.NUMBER_POS) && (rightType & InputType.NUMBER_NEG_ZERO)) return true;
        // NEG_REAL / POS_REAL ~= -Infinity
        if ((leftType & InputType.NUMBER_NEG_REAL) && (rightType & InputType.NUMBER_POS_REAL)) return true;
        // POS_REAL / NEG_REAL ~= -Infinity
        if ((leftType & InputType.NUMBER_POS_REAL) && (rightType & InputType.NUMBER_NEG_REAL)) return true;
    };
    if (canBeNegInfinity()) resultType |= InputType.NUMBER_NEG_INF;

    const canBeInfinity = function () {
        // POS / 0 = Infinity
        if ((leftType & InputType.NUMBER_POS) && (rightType & InputType.NUMBER_ZERO)) return true;
        // NEG / -0 = Infinity
        if ((leftType & InputType.NUMBER_NEG) && (rightType & InputType.NUMBER_NEG_ZERO)) return true;
        // POS_REAL / POS_REAL ~= Infinity
        if ((leftType & InputType.NUMBER_POS_REAL) && (rightType & InputType.NUMBER_POS_REAL)) return true;
        // NEG_REAL / NEG_REAL ~= Infinity
        if ((leftType & InputType.NUMBER_NEG_REAL) && (rightType & InputType.NUMBER_NEG_REAL)) return true;
    };
    if (canBeInfinity()) resultType |= InputType.NUMBER_POS_INF;

    const canBeNeg = function () {
        // POS / NEG = NEG
        if ((leftType & InputType.NUMBER_POS) && (rightType & InputType.NUMBER_NEG)) return true;
        // NEG / POS = NEG
        if ((leftType & InputType.NUMBER_NEG) && (rightType & InputType.NUMBER_POS)) return true;
    };
    if (canBeNeg()) resultType |= InputType.NUMBER_NEG;

    const canBeZero = function () {
        // 0 / POS = 0
        if ((leftType & InputType.NUMBER_ZERO) && (rightType & InputType.NUMBER_POS)) return true;
        // -0 / NEG = 0
        if ((leftType & InputType.NUMBER_NEG_ZERO) && (rightType & InputType.NUMBER_NEG)) return true;
        // Rounding errors like 1e-323 / 10 = 0
        if ((leftType & InputType.NUMBER_POS_REAL) && (rightType & InputType.NUMBER_POS_REAL)) return true;
        // Rounding errors like -1e-323 / -10 = 0
        if ((leftType & InputType.NUMBER_NEG_REAL) && (rightType & InputType.NUMBER_NEG_REAL)) return true;
        // NUMBER_POS / Infinity = 0
        if ((leftType & InputType.NUMBER_POS) && (rightType & InputType.NUMBER_POS_INF)) return true;
        // NUMBER_NEG / -Infinity = 0
        if ((leftType & InputType.NUMBER_NEG) && (rightType & InputType.NUMBER_NEG_INF)) return true;
    };
    if (canBeZero()) resultType |= InputType.NUMBER_ZERO;

    const canBeNegZero = function () {
        // -0 / POS = -0
        if ((leftType & InputType.NUMBER_NEG_ZERO) && (rightType & InputType.NUMBER_POS)) return true;
        // 0 / NEG = -0
        if ((leftType & InputType.NUMBER_ZERO) && (rightType & InputType.NUMBER_NEG)) return true;
        // Rounding errors like -1e-323 / 10 = -0
        if ((leftType & InputType.NUMBER_NEG_REAL) && (rightType & InputType.NUMBER_POS_REAL)) return true;
        // Rounding errors like 1e-323 / -10 = -0
        if ((leftType & InputType.NUMBER_POS_REAL) && (rightType & InputType.NUMBER_NEG_REAL)) return true;
        // NUMBER_POS / -Infinity = -0
        if ((leftType & InputType.NUMBER_POS) && (rightType & InputType.NUMBER_NEG_INF)) return true;
        // NUMBER_NEG / Infinity = -0
        if ((leftType & InputType.NUMBER_NEG) && (rightType & InputType.NUMBER_POS_INF)) return true;
    };
    if (canBeNegZero()) resultType |= InputType.NUMBER_NEG_ZERO;

    return resultType;
};

module.exports = {sumType, differenceType, productType, quotientType};
