import ThreadStatus = require('./thread-status');
import Timer = require('../util/timer');

import type Target = require('../sprites/rendered-target');

declare namespace BlockUtility {
    type Input = string | number | boolean;
    interface Context {
        timer?: Timer;
        duration?: number;
        [name: string]: unknown;
    }
    interface Thread {
        status: number;
        target: Target & {runtime: {sequencer: Sequencer}};
        stack: (string | null)[];
        compatibilityStackFrame?: Context | null;
        peekStackFrame (): {executionContext: Context | null} | null;
        stopThisScript (): void;
        initParams (): void;
        pushParam (name: string, value: unknown): void;
        getParam (name: string): unknown;
    }
    interface Sequencer {
        runtime: {
            currentMSecs: number;
            stopAll (): void;
            stopForTarget (target: Target, thread: Thread): void;
            startHats (opcode: string, match?: Record<string, string> | null, target?: Target | null): Thread[];
            ioDevices: Record<string, object>;
        };
        stepToBranch (thread: Thread, branch: number, loop: boolean): void;
        stepToProcedure (thread: Thread, procedure: string): void;
    }
}

const active = <T>(value: T | null): T => {
    if (value === null) throw new TypeError('Block utility is not attached to a running script');
    return value;
};

const hasMethod = (device: object, key: string): device is Record<string, unknown> =>
    key in device;
const callable = (value: unknown): value is (...args: unknown[]) => unknown => typeof value === 'function';

/**
 * @fileoverview
 * Interface provided to block primitive functions for interacting with the
 * runtime, thread, target, and convenient methods.
 */

class BlockUtility {
    sequencer: BlockUtility.Sequencer | null;
    thread: BlockUtility.Thread | null;
    _nowObj: {now (): number};

    constructor (sequencer: BlockUtility.Sequencer | null = null, thread: BlockUtility.Thread | null = null) {
        /**
         * A sequencer block primitives use to branch or start procedures with
         * @type {?Sequencer}
         */
        this.sequencer = sequencer;

        /**
         * The block primitives thread with the block's target, stackFrame and
         * modifiable status.
         * @type {?Thread}
         */
        this.thread = thread;

        this._nowObj = {
            now: () => active(this.sequencer).runtime.currentMSecs
        };
    }

    /**
     * The target the primitive is working on.
     * @type {Target}
     */
    get target () {
        return active(this.thread).target;
    }

    /**
     * The runtime the block primitive is running in.
     * @type {Runtime}
     */
    get runtime () {
        return active(this.sequencer).runtime;
    }

    /**
     * Use the runtime's currentMSecs value as a timestamp value for now
     * This is useful in some cases where we need compatibility with Scratch 2
     * @type {function}
     */
    get nowObj () {
        if (this.runtime) {
            return this._nowObj;
        }
        return null;
    }

    /**
     * The stack frame used by loop and other blocks to track internal state.
     * @type {object}
     */
    get stackFrame (): BlockUtility.Context | null {
        const frame = active(active(this.thread).peekStackFrame());
        if (frame.executionContext === null) {
            frame.executionContext = {};
        }
        return frame.executionContext;
    }

    /**
     * Check the stack timer and return a boolean based on whether it has finished or not.
     * @return {boolean} - true if the stack timer has finished.
     */
    stackTimerFinished () {
        const frame = active(this.stackFrame);
        if (!frame.timer) throw new TypeError('Missing stack timer');
        const timeElapsed = frame.timer.timeElapsed();
        if (typeof frame.duration !== 'undefined' && timeElapsed < frame.duration) {
            return false;
        }
        return true;
    }

    /**
     * Check if the stack timer needs initialization.
     * @return {boolean} - true if the stack timer needs to be initialized.
     */
    stackTimerNeedsInit () {
        return !active(this.stackFrame).timer;
    }

    /**
     * Create and start a stack timer
     * @param {number} duration - a duration in milliseconds to set the timer for.
     */
    startStackTimer (duration: number) {
        const frame = active(this.stackFrame);
        frame.timer = new Timer(this.nowObj ?? undefined);
        frame.timer.start();
        frame.duration = duration;
    }

    /**
     * Set the thread to yield.
     */
    yield () {
        active(this.thread).status = ThreadStatus.STATUS_YIELD;
    }

    /**
     * Set the thread to yield until the next tick of the runtime.
     */
    yieldTick () {
        active(this.thread).status = ThreadStatus.STATUS_YIELD_TICK;
    }

    /**
     * Start a branch in the current block.
     * @param {number} branchNum Which branch to step to (i.e., 1, 2).
     * @param {boolean} isLoop Whether this block is a loop.
     */
    startBranch (branchNum: number, isLoop: boolean) {
        active(this.sequencer).stepToBranch(active(this.thread), branchNum, isLoop);
    }

    /**
     * Stop all threads.
     */
    stopAll () {
        active(this.sequencer).runtime.stopAll();
    }

    /**
     * Stop threads other on this target other than the thread holding the
     * executed block.
     */
    stopOtherTargetThreads () {
        active(this.sequencer).runtime.stopForTarget(active(this.thread).target, active(this.thread));
    }

    /**
     * Stop this thread.
     */
    stopThisScript () {
        active(this.thread).stopThisScript();
    }

    /**
     * Start a specified procedure on this thread.
     * @param {string} procedureCode Procedure code for procedure to start.
     */
    startProcedure (procedureCode: string) {
        active(this.sequencer).stepToProcedure(active(this.thread), procedureCode);
    }

    /**
     * Get names and ids of parameters for the given procedure.
     * @param {string} procedureCode Procedure code for procedure to query.
     * @return {Array.<string>} List of param names for a procedure.
     */
    getProcedureParamNamesAndIds (procedureCode: string) {
        return active(this.thread).target.blocks.getProcedureParamNamesAndIds(procedureCode);
    }

    /**
     * Get names, ids, and defaults of parameters for the given procedure.
     * @param {string} procedureCode Procedure code for procedure to query.
     * @return {Array.<string>} List of param names for a procedure.
     */
    getProcedureParamNamesIdsAndDefaults (procedureCode: string) {
        return active(this.thread).target.blocks.getProcedureParamNamesIdsAndDefaults(procedureCode);
    }

    /**
     * Initialize procedure parameters in the thread before pushing parameters.
     */
    initParams () {
        active(this.thread).initParams();
    }

    /**
     * Store a procedure parameter value by its name.
     * @param {string} paramName The procedure's parameter name.
     * @param {*} paramValue The procedure's parameter value.
     */
    pushParam (paramName: string, paramValue: unknown) {
        active(this.thread).pushParam(paramName, paramValue);
    }

    /**
     * Retrieve the stored parameter value for a given parameter name.
     * @param {string} paramName The procedure's parameter name.
     * @return {*} The parameter's current stored value.
     */
    getParam (paramName: string) {
        return active(this.thread).getParam(paramName);
    }

    /**
     * Start all relevant hats.
     * @param {!string} requestedHat Opcode of hats to start.
     * @param {object=} optMatchFields Optionally, fields to match on the hat.
     * @param {Target=} optTarget Optionally, a target to restrict to.
     * @return {Array.<Thread>} List of threads started by this function.
     */
    startHats (requestedHat: string, optMatchFields?: Record<string, string> | null, optTarget?: Target | null) {
        // Store thread and sequencer to ensure we can return to the calling block's context.
        // startHats may execute further blocks and dirty the BlockUtility's execution context
        // and confuse the calling block when we return to it.
        const callerThread = this.thread;
        const callerSequencer = this.sequencer;
        const result = active(this.sequencer).runtime.startHats(requestedHat, optMatchFields, optTarget);

        // Restore thread and sequencer to prior values before we return to the calling block.
        this.thread = callerThread;
        this.sequencer = callerSequencer;

        return result;
    }

    /**
     * Query a named IO device.
     * @param {string} device The name of like the device, like keyboard.
     * @param {string} func The name of the device's function to query.
     * @param {Array.<*>} args Arguments to pass to the device's function.
     * @return {*} The expected output for the device's function.
     */
    ioQuery (device: 'mouse', func: 'getScratchX' | 'getScratchY'): number;
    ioQuery (device: 'mouse', func: 'getIsDown'): boolean;
    ioQuery (device: 'mouse', func: 'getButtonIsDown', args: [number]): boolean;
    ioQuery (device: 'keyboard', func: 'getKeyIsDown', args: [BlockUtility.Input]): boolean;
    ioQuery (device: 'keyboard', func: 'getLastKeyPressed'): string;
    ioQuery (device: 'clock', func: 'projectTimer'): number;
    ioQuery (device: 'clock', func: 'resetProjectTimer'): void;
    ioQuery (device: 'userData', func: 'getUsername'): string;
    ioQuery (device: 'cloud', func: 'requestUpdateVariable', args: [string, BlockUtility.Input]): void;
    ioQuery (device: string, func: string, args?: unknown[]): unknown;
    ioQuery (device: string, func: string, args?: unknown[]): unknown {
        // Find the I/O device and execute the query/function call.
        const devObject = active(this.sequencer).runtime.ioDevices[device];
        if (!devObject || !hasMethod(devObject, func)) return;
        const method = devObject[func];
        if (callable(method)) return args ? method.apply(devObject, args) : method.call(devObject);
    }
}

export = BlockUtility;
