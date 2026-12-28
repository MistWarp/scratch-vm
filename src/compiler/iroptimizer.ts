import enums = require('./enums.js');
import folding = require('./irfold');
import ir = require('./intermediate');
const {StackOpcode, InputOpcode, InputType} = enums;
const {foldStack} = folding;
const {IntermediateStack, IntermediateInput} = ir;
type Input = InstanceType<typeof ir.IntermediateInput>;
type Stack = InstanceType<typeof ir.IntermediateStack>;
type Block = InstanceType<typeof ir.IntermediateStackBlock>;
type Script = InstanceType<typeof ir.IntermediateScript>;
type Representation = InstanceType<typeof ir.IntermediateRepresentation>;
type Variable = {id: string | null | undefined};
const required = <T>(operand: T | undefined): T => {
    if (operand === undefined) throw new TypeError('Missing compiler operand');
    return operand;
};
const variableTypes = () => {
    const variables: Record<string, number> = {};
    Reflect.setPrototypeOf(variables, null);
    return variables;
};

// Opcode prefixes of Scratch's own blocks; any other block belongs to an extension, whose code can read, write or call
// anything, so nothing is assumed across it.
const CORE_PREFIXES = new Set([
    'argument', 'assets', 'colour', 'control', 'data', 'event', 'looks', 'math', 'motion', 'operator', 'procedures',
    'sensing', 'sound'
]);
const isExtensionOpcode = (opcode: string) => !CORE_PREFIXES.has(opcode.substring(0, opcode.indexOf('_')));

class TypeState {
    variables: Record<string, number>;
    cleared: boolean;

    constructor () {
        /** @type {Object.<string, InputType | 0>}*/
        this.variables = variableTypes();

        this.cleared = false;
    }

    /**
     * @returns {boolean}
     */
    clear () {
        let modified = !this.cleared;
        this.cleared = true;
        for (const varId in this.variables) {
            if (this.variables[varId] !== InputType.ANY) {
                modified = true;
                break;
            }
        }
        this.variables = variableTypes();
        return modified;
    }


    /**
     * @returns {TypeState}
     */
    clone () {
        const clone = new TypeState();
        for (const varId in this.variables) {
            clone.variables[varId] = this.variables[varId];
        }
        clone.cleared = this.cleared;
        return clone;
    }

    /**
     * @param {TypeState} other
     * @param {(varId: string) => InputType | 0} stateMutator
     * @returns {boolean}
     * @private
     */
    mutate (other: TypeState, stateMutator: (id: string) => number) {
        const cleared = this.cleared || other.cleared;
        let modified = cleared !== this.cleared;
        this.cleared = cleared;
        for (const varId in other.variables) {
            const newValue = stateMutator(varId);
            if (newValue !== this.variables[varId]) {
                this.variables[varId] = newValue;
                modified = modified || true;
            }
        }

        for (const varId in this.variables) {
            if (!other.variables[varId]) {
                const newValue = stateMutator(varId);
                if (newValue !== this.variables[varId]) {
                    this.variables[varId] = newValue;
                    modified = modified || true;
                }
            }
        }
        return modified;
    }

    /**
     * @param {TypeState} other
     * @returns {boolean}
     */
    or (other: TypeState) {
        return this.mutate(other, varId => {
            const thisType = this.variables[varId] ?? InputType.ANY;
            const otherType = other.variables[varId] ?? InputType.ANY;
            return thisType | otherType;
        });
    }

    /**
     * @param {TypeState} other
     * @returns {boolean}
     */
    after (other: TypeState) {
        return this.mutate(other, varId => {
            const otherType = other.variables[varId];
            if (otherType) return otherType;
            if (other.cleared) return InputType.ANY;
            return this.variables[varId] ?? InputType.ANY;
        });
    }

    /**
     * @param {TypeState} other
     * @returns {boolean}
     */
    overwrite (other: TypeState) {
        return this.mutate(other, varId => other.variables[varId] ?? InputType.ANY);
    }

    /**
     * @param {*} variable A variable codegen object.
     * @param {InputType} type The type to set this variable to
     * @returns {boolean}
     */
    setVariableType (variable: Variable, type: number) {
        if (this.variables[String(variable.id)] === type) return false;
        this.variables[String(variable.id)] = type;
        return true;
    }

    /**
     *
     * @param {*} variable A variable codegen object.
     * @returns {InputType}
     */
    getVariableType (variable: Variable) {
        return this.variables[String(variable.id)] ?? InputType.ANY;
    }
}

class IROptimizer {
    ir: Representation;
    ignoreYields: boolean;
    exitState: TypeState | null;
    analyzedBreaks: number;
    analyzedOpaqueExits: number;


    /**
     * @param {IntermediateRepresentation} ir
     */
    constructor (ir: Representation) {
        /** @type {IntermediateRepresentation} */
        this.ir = ir;
        /** @type {boolean} Used for testing */
        this.ignoreYields = false;

        /** @private @type {TypeState | null} The state the analyzed script could exit in */
        this.exitState = null;
        this.analyzedBreaks = 0;
        this.analyzedOpaqueExits = 0;
    }

    /**
     * @param {IntermediateInput} inputBlock
     * @param {TypeState} state
     * @returns {InputType}
     */
    getInputType (inputBlock: Input, state: TypeState) {
        const inputs = inputBlock.inputs;

        switch (inputBlock.opcode) {
        case InputOpcode.VAR_GET:
            return state.getVariableType(required(inputs.variable));

        case InputOpcode.ADDON_CALL:
            break;

        // Casts produce exactly the values their generated code can produce from the inner type.
        case InputOpcode.CAST_BOOLEAN:
            return InputType.BOOLEAN;

        case InputOpcode.CAST_NUMBER: {
            // toNotNaN(+x), or +toBoolean(x) for booleans and "true"/"false"
            const innerType = required(inputs.target).type;
            let resultType = innerType & InputType.NUMBER;
            if (innerType & (InputType.NUMBER_NAN | InputType.STRING_NAN | InputType.BOOLEAN_INTERPRETABLE)) {
                resultType |= InputType.NUMBER_ZERO;
            }
            if (innerType & InputType.BOOLEAN_INTERPRETABLE) resultType |= InputType.NUMBER_POS_INT;
            if (innerType & InputType.STRING_NUM) resultType |= InputType.NUMBER;
            return resultType || InputType.NUMBER;
        }

        case InputOpcode.CAST_NUMBER_INDEX:
            return InputType.NUMBER_INDEX;

        case InputOpcode.CAST_NUMBER_OR_NAN: {
            // +x
            const innerType = required(inputs.target).type;
            let resultType = innerType & InputType.NUMBER_OR_NAN;
            if (innerType & (InputType.STRING_NAN | InputType.STRING_BOOLEAN)) resultType |= InputType.NUMBER_NAN;
            if (innerType & InputType.BOOLEAN) resultType |= InputType.NUMBER_ZERO | InputType.NUMBER_POS_INT;
            if (innerType & InputType.STRING_NUM) resultType |= InputType.NUMBER;
            return resultType || InputType.NUMBER_OR_NAN;
        }

        case InputOpcode.CAST_STRING: {
            // "" + x
            const innerType = required(inputs.target).type;
            let resultType = innerType & InputType.STRING;
            if (innerType & InputType.NUMBER) resultType |= InputType.STRING_NUM;
            if (innerType & InputType.NUMBER_NAN) resultType |= InputType.STRING_NAN;
            if (innerType & InputType.BOOLEAN) resultType |= InputType.STRING_BOOLEAN;
            return resultType || InputType.STRING;
        }

        case InputOpcode.OP_ADD: {
            const leftType = required(inputs.left).type;
            const rightType = required(inputs.right).type;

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
        }

        case InputOpcode.OP_SUBTRACT: {
            const leftType = required(inputs.left).type;
            const rightType = required(inputs.right).type;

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
        }

        case InputOpcode.OP_MULTIPLY: {
            const leftType = required(inputs.left).type;
            const rightType = required(inputs.right).type;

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
        }

        case InputOpcode.OP_DIVIDE: {
            const leftType = required(inputs.left).type;
            const rightType = required(inputs.right).type;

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
        }
        }
        return inputBlock.type;
    }

    /**
     * @param {IntermediateInput} inputBlock
     * @param {TypeState} state
     * @returns {boolean}
     * @private
     */
    analyzeInputBlock (inputBlock: Input, state: TypeState): boolean {
        const inputs = inputBlock.inputs;

        let modified: boolean;
        if (inputBlock.opcode === InputOpcode.OP_AND || inputBlock.opcode === InputOpcode.OP_OR) {
            modified = this.analyzeInputBlock(required(inputs.left), state);
            const rightState = state.clone();
            modified = this.analyzeInputBlock(required(inputs.right), rightState) || modified;
            modified = state.or(rightState) || modified;
        } else {
            modified = this.analyzeInputs(inputs, state);
        }
        const newType = this.getInputType(inputBlock, state);

        modified = modified || newType !== inputBlock.type;
        inputBlock.type = newType;

        switch (inputBlock.opcode) {
        case InputOpcode.ADDON_CALL:
        case InputOpcode.OLD_COMPILER_COMPATIBILITY_LAYER:
            modified = state.clear() || modified;
            break;
        case InputOpcode.EXTENSION:
            modified = this.analyzeInputs(inputs.inputs, state) || modified;
            if (!required(inputs.compiler).pure) modified = state.clear() || modified;
            break;
        case InputOpcode.COMPATIBILITY_LAYER:
            modified = this.analyzeInputs(inputs.inputs, state) || modified;
            if (isExtensionOpcode(required(inputs.opcode))) modified = state.clear() || modified;
            break;
        case InputOpcode.RAW_SOURCE:
            modified = this.analyzeInputs(inputs.fragments, state) || modified;
            modified = state.clear() || modified;
            break;
        case InputOpcode.PROCEDURE_CALL: {
            const script = this.ir.procedures[required(inputs.variant)];
            if (script && script.stack === null) break;
            modified = this.analyzeInputs(inputs.arguments, state) || modified;

            if (!script || !script.cachedAnalysisEndState) {
                modified = state.clear() || modified;
            } else if (script.yields) {
                modified = state.overwrite(script.cachedAnalysisEndState) || modified;
            } else {
                modified = state.after(script.cachedAnalysisEndState) || modified;
            }
            break;
        }
        }

        return modified;
    }

    /**
     * @param {TypeState} state
     * @returns {boolean} modified
     */
    analyzeInputs<T extends Input['inputs'] | Input[] | Record<string, Input>> (inputs: T | undefined, state: TypeState) {
        if (!inputs) return false;
        let modified = false;
        for (const inputName in inputs) {
            const input = inputs[inputName];
            if (input instanceof IntermediateInput) {
                modified = this.analyzeInputBlock(input, state) || modified;
            }
        }
        return modified;
    }

    addPossibleBreakContinueOrReturn (state: TypeState) {
        this.analyzedBreaks++;
        this.analyzedOpaqueExits++;
        this.addPossibleExitState(state);
    }

    /**
     * @param {TypeState} state
     */
    addPossibleExitState (state: TypeState) {
        if (this.exitState === null) {
            this.exitState = state.clone();
            return;
        }

        this.exitState.or(state);
    }

    /**
     * @param {IntermediateStackBlock} stackBlock
     * @param {TypeState} state
     * @returns {boolean}
     * @private
     */
    analyzeStackBlock (stackBlock: Block, state: TypeState): boolean {
        const inputs = stackBlock.inputs;
        let modified = false;

        if (stackBlock.ignoreState) {
            state = state.clone();
        }

        switch (stackBlock.opcode) {
        case StackOpcode.VAR_SET:
            modified = this.analyzeInputs(inputs, state) || modified;
            if (!(inputs.value instanceof IntermediateInput)) throw new TypeError('Expected variable value');
            modified = state.setVariableType(required(inputs.variable), inputs.value.type) || modified;
            break;
        case StackOpcode.CONTROL_WHILE:
        case StackOpcode.CONTROL_FOR: {
            const breaks = this.analyzedBreaks;
            modified = this.analyzeLoopedStack(required(inputs.do), state, stackBlock, true) || modified;
            if (breaks !== this.analyzedBreaks) modified = state.clear() || modified;
            break;
        }
        case StackOpcode.CONTROL_REPEAT: {
            modified = this.analyzeInputs(inputs, state) || modified;
            const breaks = this.analyzedBreaks;
            modified = this.analyzeLoopedStack(required(inputs.do), state, stackBlock, false) || modified;
            if (breaks !== this.analyzedBreaks) modified = state.clear() || modified;
            break;
        }
        case StackOpcode.CONTROL_BREAK:
            this.analyzedBreaks++;
            break;
        case StackOpcode.CONTROL_SWITCH:
        case StackOpcode.CONTROL_CASE:
        case StackOpcode.CONTROL_DEFAULT:
            modified = this.analyzeInputs(inputs, state) || modified;
            modified = state.clear() || modified;
            modified = this.analyzeStack(required(inputs.do), state.clone()) || modified;
            break;
        case StackOpcode.CONTROL_IF_ELSE: {
            modified = this.analyzeInputs(inputs, state) || modified;
            const trueState = state.clone();
            modified = this.analyzeStack(required(inputs.whenTrue), trueState) || modified;
            modified = this.analyzeStack(required(inputs.whenFalse), state) || modified;
            modified = state.or(trueState) || modified;
            break;
        }
        case StackOpcode.CONTROL_STOP_SCRIPT:
        case StackOpcode.PROCEDURE_RETURN: {
            modified = this.analyzeInputs(inputs, state) || modified;
            this.addPossibleExitState(state);
            break;
        }
        case StackOpcode.CONTROL_WAIT_UNTIL: {
            modified = state.clear() || modified;
            modified = this.analyzeInputs(inputs, state) || modified;
            break;
        }
        case StackOpcode.PROCEDURE_CALL: {
            const script = this.ir.procedures[required(inputs.variant)];
            if (script && script.stack === null) break;
            modified = this.analyzeInputs(inputs.arguments, state) || modified;

            if (!script || !script.cachedAnalysisEndState) {
                modified = state.clear() || modified;
            } else if (script.yields) {
                modified = state.overwrite(script.cachedAnalysisEndState) || modified;
            } else {
                modified = state.after(script.cachedAnalysisEndState) || modified;
            }
            break;
        }
        case StackOpcode.COMPATIBILITY_LAYER: {
            modified = this.analyzeInputs(inputs, state) || modified;
            this.analyzeInputs(inputs.inputs, state);
            const extension = isExtensionOpcode(required(inputs.opcode)) && !stackBlock.ignoreState;
            // An extension can change anything before running a branch, and run it any number of times.
            if (extension) modified = state.clear() || modified;
            for (const substackName in inputs.substacks) {
                const newState = state.clone();
                modified = this.analyzeStack(inputs.substacks[substackName], newState) || modified;
                modified = state.or(newState) || modified;
            }
            if (extension) modified = state.clear() || modified;
            break;
        }
        case StackOpcode.EXTENSION_CONTROL: {
            // The compiler's own template can read and write anything, and run a branch any number of times, so
            // assume nothing entering a branch or leaving the block.
            modified = this.analyzeInputs(inputs, state) || modified;
            modified = this.analyzeInputs(inputs.inputs, state) || modified;
            modified = state.clear() || modified;
            for (const branchNumber in inputs.substacks) {
                const newState = state.clone();
                modified = this.analyzeStack(inputs.substacks[branchNumber], newState) || modified;
                modified = state.or(newState) || modified;
            }
            modified = state.clear() || modified;
            this.addPossibleBreakContinueOrReturn(state);
            break;
        }
        case StackOpcode.RAW_SOURCE:
            modified = this.analyzeInputs(inputs.fragments, state) || modified;
            modified = state.clear() || modified;
            this.addPossibleBreakContinueOrReturn(state);
            break;
        case StackOpcode.EXTENSION:
            modified = this.analyzeInputs(inputs.inputs, state) || modified;
            if (!required(inputs.compiler).pure) {
                modified = state.clear() || modified;
                this.addPossibleBreakContinueOrReturn(state);
            }
            break;
        case StackOpcode.ADDON_CALL:
            modified = this.analyzeInputs(inputs, state) || modified;
            modified = state.clear() || modified;
            break;
        case StackOpcode.OLD_COMPILER_COMPATIBILITY_LAYER:
            modified = this.analyzeInputs(inputs, state) || modified;
            modified = state.clear() || modified;
            this.addPossibleBreakContinueOrReturn(state);
            break;
        default:
            modified = this.analyzeInputs(inputs, state) || modified;
            break;
        }

        return modified;
    }

    /**
     * @param {IntermediateStack?} stack
     * @param {TypeState} state
     * @returns {boolean}
     * @private
     */
    analyzeStack (stack: Stack | null, state: TypeState): boolean {
        if (!stack) return false;
        let modified = false;
        for (const stackBlock of stack.blocks) {
            let stateChanged = this.analyzeStackBlock(stackBlock, state);

            if (!stackBlock.ignoreState) {
                if (stackBlock.yields && !this.ignoreYields) stateChanged = state.clear() || stateChanged;

                if (stateChanged) {
                    if (stackBlock.exitState) stackBlock.exitState.or(state);
                    else stackBlock.exitState = state.clone();
                    modified = true;
                }
            }
        }
        return modified;
    }

    /**
     * @param {IntermediateStack} stack
     * @param {TypeState} state
     * @param {IntermediateStackBlock} block
     * @param {boolean} willReevaluateInputs
     * @returns {boolean}
     * @private
     */
    analyzeLoopedStack (stack: Stack | null, state: TypeState, block: Block, willReevaluateInputs: boolean): boolean {
        let modified = false;

        if (block.yields && !this.ignoreYields) {
            modified = state.clear();
            if (willReevaluateInputs) {
                modified = this.analyzeInputs(block.inputs, state) || modified;
            }
            if (block.opcode === StackOpcode.CONTROL_FOR) {
                state.setVariableType(required(block.inputs.variable), InputType.NUMBER_POS_INT);
            }
            block.entryState = state.clone();
            block.exitState = state.clone();
            return this.analyzeStack(stack, state) || modified;
        }

        const conditionState = state.clone();
        let keepLooping: boolean;
        do {
            state.overwrite(conditionState);
            if (willReevaluateInputs) {
                modified = this.analyzeInputs(block.inputs, state) || modified;
            }

            const bodyState = state.clone();
            if (block.opcode === StackOpcode.CONTROL_FOR) {
                bodyState.setVariableType(required(block.inputs.variable), InputType.NUMBER_POS_INT);
            }
            const opaqueExits = this.analyzedOpaqueExits;
            modified = this.analyzeStack(stack, bodyState) || modified;
            if (opaqueExits !== this.analyzedOpaqueExits) bodyState.clear();
            keepLooping = conditionState.or(bodyState);
            modified = keepLooping || modified;
        } while (keepLooping);
        block.entryState = state.clone();
        return modified;
    }

    /**
     * @param {IntermediateInput} input
     * @param {TypeState} state
     * @returns {IntermediateInput}
     * @private
     */
    optimizeInput (input: Input, state: TypeState): Input {
        for (const inputKey in input.inputs) {
            const inputInput = input.inputs[inputKey];
            if (inputInput instanceof IntermediateInput) {
                input.inputs[inputKey] = this.optimizeInput(inputInput, state);
            }
        }

        switch (input.opcode) {
        case InputOpcode.CAST_BOOLEAN: {
            const targetType = required(input.inputs.target).type;
            if ((targetType & InputType.BOOLEAN) === targetType) {
                return required(input.inputs.target);
            }
            return input;
        }

        case InputOpcode.CAST_NUMBER: {
            const targetType = required(input.inputs.target).type;
            if ((targetType & InputType.NUMBER) === targetType) {
                return required(input.inputs.target);
            }
            return input;
        }

        case InputOpcode.CAST_NUMBER_INDEX: {
            const targetType = required(input.inputs.target).type;
            if ((targetType & InputType.NUMBER_INDEX) === targetType) {
                return required(input.inputs.target);
            }
            return input;
        }

        case InputOpcode.CAST_NUMBER_OR_NAN: {
            const targetType = required(input.inputs.target).type;
            if ((targetType & InputType.NUMBER_OR_NAN) === targetType) {
                return required(input.inputs.target);
            }
            return input;
        }

        case InputOpcode.CAST_STRING: {
            const targetType = required(input.inputs.target).type;
            if ((targetType & InputType.STRING) === targetType) {
                return required(input.inputs.target);
            }
            return input;
        }
        }

        return input;
    }

    /**
     * @param {IntermediateStack?} stack
     * @param {TypeState} state The state of the project before this stack is run.
     * @private
     */
    optimizeStack (stack: Stack | null, state: TypeState): void {
        if (!stack) return;
        for (const stackBlock of stack.blocks) {
            if (stackBlock.entryState) state = stackBlock.entryState;
            for (const inputKey in stackBlock.inputs) {
                const input = stackBlock.inputs[inputKey];
                if (input instanceof IntermediateInput) {
                    stackBlock.inputs[inputKey] = this.optimizeInput(input, state);
                } else if (input instanceof IntermediateStack) {
                    this.optimizeStack(input, state);
                }
            }
            if (stackBlock.exitState) {
                state = stackBlock.exitState;
            }
        }
    }

    /**
     * @param {IntermediateScript} script
     * @param {Set<string>} alreadyOptimized
     * @private
     */
    optimizeScript (script: Script, alreadyOptimized: Set<string>): void {
        if (script.isProcedure) {
            if (alreadyOptimized.has(script.procedureVariant)) {
                return;
            }
            alreadyOptimized.add(script.procedureVariant);
        }

        for (const procVariant of script.dependedProcedures) {
            this.optimizeScript(this.ir.procedures[procVariant], alreadyOptimized);
        }

        // Fold before analysis so the analysis sees exact constants and no dead branches.
        if (script.stack) foldStack(script.stack);

        this.exitState = null;
        const exitState = new TypeState();
        this.analyzeStack(script.stack, exitState);

        this.addPossibleExitState(exitState);
        script.cachedAnalysisEndState = this.exitState;

        this.optimizeStack(script.stack, new TypeState());

        // Removing casts exposes identities such as x + 0 for inputs now known to be numbers.
        if (script.stack) foldStack(script.stack);
    }

    optimize () {
        this.optimizeScript(this.ir.entry, new Set<string>());
    }
}


export = {
    IROptimizer,
    TypeState
};
