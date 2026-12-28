import type VMRuntime = require('../engine/runtime');
type Input = string | number | boolean;
type Call = {mutation: {proccode: string; return?: boolean | string}} & Record<string, unknown>;
interface Runtime {
    getAddonBlock (code: string): {
        callback (params: Record<string, unknown> | null, util: Util): unknown;
    } | null;
}
interface Util {
    runtime: Runtime;
    stackFrame: {executed?: boolean; returnValue?: unknown};
    target: {runtime: {compilerOptions: {enabled: boolean}}};
    thread: {
        status: number;
        getAllparams (): Record<string, unknown> | null;
        peekStackFrame (): {params: Record<string, unknown> | null; waitingReporter: boolean} | null;
    };
    getProcedureParamNamesIdsAndDefaults (code: string): [string[], string[], unknown[]] | null;
    initParams (): void;
    pushParam (name: string, value: unknown): void;
    getParam (name: string): unknown;
    ioQuery (device: 'keyboard', method: 'getLastKeyPressed'): string;
    startProcedure (code: string): void;
    stopThisScript (): void;
}

class Scratch3ProcedureBlocks {
    runtime: VMRuntime;

    constructor (runtime: VMRuntime) {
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
            procedures_definition: this.definition,
            procedures_call: this.call,
            procedures_return: this.return,
            argument_reporter_string_number: this.argumentReporterStringNumber,
            argument_reporter_boolean: this.argumentReporterBoolean
        };
    }

    definition () {
        // No-op: execute the blocks.
    }

    call (args: Call, util: Util) {
        const stackFrame = util.stackFrame;
        const isReporter = !!args.mutation.return;

        if (stackFrame.executed) {
            if (isReporter) {
                const returnValue = stackFrame.returnValue;
                // This stackframe will be reused for other reporters in this block, so clean it up for them.
                // Can't use reset() because that will reset too much.
                const threadStackFrame = util.thread.peekStackFrame();
                if (!threadStackFrame) throw new Error('Missing procedure frame');
                threadStackFrame.params = null;
                delete stackFrame.returnValue;
                delete stackFrame.executed;
                return returnValue;
            }
            return;
        }

        const procedureCode = args.mutation.proccode;
        const paramNamesIdsAndDefaults = util.getProcedureParamNamesIdsAndDefaults(procedureCode);

        // If null, procedure could not be found, which can happen if custom
        // block is dragged between sprites without the definition.
        // Match Scratch 2.0 behavior and noop.
        if (paramNamesIdsAndDefaults === null) {
            if (isReporter) {
                return '';
            }
            return;
        }

        const [paramNames, paramIds, paramDefaults] = paramNamesIdsAndDefaults;

        // Initialize params for the current stackFrame to {}, even if the procedure does
        // not take any arguments. This is so that `getParam` down the line does not look
        // at earlier stack frames for the values of a given parameter (#1729)
        util.initParams();
        for (let i = 0; i < paramIds.length; i++) {
            if (Object.prototype.hasOwnProperty.call(args, paramIds[i])) {
                util.pushParam(paramNames[i], args[paramIds[i]]);
            } else {
                util.pushParam(paramNames[i], paramDefaults[i]);
            }
        }

        const addonBlock = util.runtime.getAddonBlock(procedureCode);
        if (addonBlock) {
            const result = addonBlock.callback(util.thread.getAllparams(), util);
            if (util.thread.status === 1 /* STATUS_PROMISE_WAIT */) {
                // If the addon block is using STATUS_PROMISE_WAIT to force us to sleep,
                // make sure to not re-run this block when we resume.
                stackFrame.executed = true;
            }
            return result;
        }

        stackFrame.executed = true;

        if (isReporter) {
            const frame = util.thread.peekStackFrame();
            if (!frame) throw new Error('Missing procedure frame');
            frame.waitingReporter = true;
            // Default return value
            stackFrame.returnValue = '';
        }

        util.startProcedure(procedureCode);
    }

    return (args: {VALUE: Input}, util: Util) {
        util.stopThisScript();
        // If used outside of a custom block, there may be no stackframe.
        if (util.thread.peekStackFrame()) {
            util.stackFrame.returnValue = args.VALUE;
        }
    }

    argumentReporterStringNumber (args: {VALUE: string}, util: Util) {
        const value = util.getParam(args.VALUE);
        if (value === null) {
            // tw: support legacy block
            if (String(args.VALUE).toLowerCase() === 'last key pressed') {
                return util.ioQuery('keyboard', 'getLastKeyPressed');
            }
            // When the parameter is not found in the most recent procedure
            // call, the default is always 0.
            return 0;
        }
        return value;
    }

    argumentReporterBoolean (args: {VALUE: string}, util: Util) {
        const value = util.getParam(args.VALUE);
        if (value === null) {
            // tw: implement is compiled? and is mistwarp?
            const normalizeValue = (input: string) => {
                const lowered = String(input)
                    .toLowerCase()
                    .trim()
                    .replace(/\s+/g, ' ');
                return lowered.endsWith('?') ? lowered.slice(0, -1).trim() : lowered;
            };

            const normalizedValue = normalizeValue(args.VALUE);
            if (util.target.runtime.compilerOptions.enabled && normalizedValue === 'is compiled') {
                return true;
            }
            if (normalizedValue === 'is mistwarp') {
                return true;
            }
            // When the parameter is not found in the most recent procedure
            // call, the default is always 0.
            return 0;
        }
        return value;
    }
}

export = Scratch3ProcedureBlocks;
