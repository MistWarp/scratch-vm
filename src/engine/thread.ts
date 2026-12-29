import log = require('../util/log');
import compiler = require('../compiler/parts');
import flow = require('../compiler/name-flow');
import type Timer = require('../util/timer');
import type BlockUtility = require('./block-utility');
const {refreshNameFlow} = flow;
type CompilerThread = Parameters<typeof import('../compiler/compile')>[0];
type Result = ReturnType<typeof import('../compiler/compile')>;
let awaitedCompiler: ReturnType<typeof compiler.compile> | null = null;
type Procedures = Parameters<Result['startingFunction']>[1];
type Cached = {success: true; value: Result} | {success: false};
import type execute = require('./execute');
import type Sequencer = require('./sequencer');
type Blocks = CompilerThread['blockContainer'] & execute.Blocks & {
    forceNoGlow?: boolean;
    _cache: {compiledScripts: Record<string, object>};
    getBranch (id: string | null, branch: number): string | null;
    getProcedureWarp (definition: string): boolean;
    getNextBlock (id: string | null): string | null;
    getCachedCompileResult (id: string): Cached | null;
    cacheCompileResult (id: string, result: Result): void;
    cacheCompileError (id: string, error: unknown): void;
};
type Target = CompilerThread['target'] & {
    blocks: Blocks;
    runtime: {
        sequencer: Sequencer;
        nameFlowStale: boolean;
        flyoutBlocks: Blocks;
        scriptHasBreakpoint (blocks: Blocks, id: string): boolean;
        scriptNeedsCompiler (blocks: Blocks, id: string): boolean;
        emitCompileError (target: Target, error: unknown): void;
    };
};
type Instance = ReturnType<typeof linkScript>;
const attached = (thread: Thread): thread is Thread & {target: Target; blockContainer: Blocks} =>
    Boolean(thread.blockContainer && thread.target);
const required = <T>(value: T | null | undefined): T => {
    if (value == null) throw new TypeError('Missing thread state');
    return value;
};

/**
 * Recycle bin for empty stackFrame objects
 * @type Array<_StackFrame>
 */
const _stackFrameFreeList: _StackFrame[] = [];

/** Shared by every compiled thread whose script calls no custom blocks. */
const NO_PROCEDURES: Procedures = Object.freeze({});

class ScriptState {
    thread: Thread | null;
    frame: _StackFrame | null = null;
    result: Result | null;
    instance: Instance | null;

    constructor () {
        this.thread = null;
        this.result = null;
        this.instance = null;
    }

    attach (next: Thread) {
        if (this.thread && !this.thread.target?.isOriginal) this.thread.scriptState = null;
        this.thread = next;
        next.scriptState = this;
    }

    toJSON () {
        return;
    }
}

const linkScript = (target: Target, result: Result) => {
    const checks: (() => boolean)[] = [];
    const procedureCodes = result.procedureCodes;
    let procedures = NO_PROCEDURES;
    if (procedureCodes.length !== 0) {
        procedures = {};
        for (let i = 0; i < procedureCodes.length; i++) {
            procedures[procedureCodes[i]] = result.procedures[procedureCodes[i]](target, procedures, checks);
        }
    }
    return {
        startingFunction: result.startingFunction(target, procedures, checks),
        procedures,
        checks,
        stage: target.runtime.getTargetForStage()
    };
};

const isScriptInstanceCurrent = (target: Target, instance: Instance) => {
    if (instance.stage !== target.runtime.getTargetForStage()) return false;
    const checks = instance.checks;
    for (let i = 0; i < checks.length; i++) {
        if (!checks[i]()) return false;
    }
    return true;
};

const pruneScriptStates = (target: import('../sprites/rendered-target'), states: Map<string, ScriptState>) => {
    const blocks = target.blocks;
    for (const [topBlock, state] of states) {
        state.result = null;
        state.instance = null;
        if (!blocks.getBlock(topBlock) && !(state.thread !== null && state.thread.inThreadList)) {
            states.delete(topBlock);
        }
    }
};

const scriptStateFor = (target: import('../sprites/rendered-target'), topBlock: string) => {
    let states = target.scriptStates;
    const compiledScripts = target.blocks._cache.compiledScripts;
    if (target.scriptStatesFor !== compiledScripts) {
        if (states === null) {
            states = (target.isOriginal === false && target.sprite?.takeCloneScripts?.()) ||
                new Map<string, ScriptState>();
            target.scriptStates = states;
        } else {
            pruneScriptStates(target, states);
        }
        target.scriptStatesFor = compiledScripts;
    }
    if (!states) throw new TypeError('Missing script cache');
    let state = states.get(topBlock);
    if (typeof state === 'undefined') {
        state = new ScriptState();
        states.set(topBlock, state);
    }
    return state;
};

const scriptInstanceFor = (target: Target, state: ScriptState, result: Result) => {
    let instance = state.instance;
    if (state.result !== result || !instance || !isScriptInstanceCurrent(target, instance)) {
        instance = linkScript(target, result);
        state.result = result;
        state.instance = instance;
    }
    return instance;
};

/**
 * A frame used for each level of the stack. A general purpose
 * place to store a bunch of execution context and parameters
 * @param {boolean} warpMode Whether this level of the stack is warping
 * @constructor
 * @private
 */
class _StackFrame {
    isLoop: boolean;
    warpMode: boolean;
    justReported: unknown;
    reporting: string | null;
    reported: {opCached: string; inputValue: unknown}[] | null;
    waitingReporter: boolean | null;
    params: Record<string, unknown> | null;
    executionContext: BlockUtility.Context | null;
    op: {id: string} | null;

    constructor (warpMode: boolean) {
        /**
         * Whether this level of the stack is a loop.
         * @type {boolean}
         */
        this.isLoop = false;

        /**
         * Whether this level is in warp mode.  Is set by some legacy blocks and
         * "turbo mode"
         * @type {boolean}
         */
        this.warpMode = warpMode;

        /**
         * Reported value from just executed block.
         * @type {Any}
         */
        this.justReported = null;

        /**
         * The active block that is waiting on a promise.
         * @type {string}
         */
        this.reporting = '';

        /**
         * Persists reported inputs during async block.
         * @type {Object}
         */
        this.reported = null;

        /**
         * Name of waiting reporter.
         * @type {string}
         */
        this.waitingReporter = null;

        /**
         * Procedure parameters.
         * @type {Object}
         */
        this.params = null;

        /**
         * A context passed to block implementations.
         * @type {Object}
         */
        this.executionContext = null;

        /**
         * Internal block object being executed. This is *not* the same as the object found
         * in target.blocks.
         * @type {object}
         */
        this.op = null;
    }

    /**
     * Reset all properties of the frame to pristine null and false states.
     * Used to recycle.
     * @return {_StackFrame} this
     */
    reset () {

        this.isLoop = false;
        this.warpMode = false;
        this.justReported = null;
        this.reported = null;
        this.waitingReporter = null;
        this.params = null;
        this.executionContext = null;
        this.op = null;

        return this;
    }

    /**
     * Reuse an active stack frame in the stack.
     * @param {?boolean} warpMode defaults to current warpMode
     * @returns {_StackFrame} this
     */
    reuse (warpMode = this.warpMode) {
        this.reset();
        this.warpMode = Boolean(warpMode);
        return this;
    }

    /**
     * Create or recycle a stack frame object.
     * @param {boolean} warpMode Enable warpMode on this frame.
     * @returns {_StackFrame} The clean stack frame with correct warpMode setting.
     */
    static create (warpMode: boolean) {
        const stackFrame = _stackFrameFreeList.pop();
        if (typeof stackFrame !== 'undefined') {
            stackFrame.warpMode = Boolean(warpMode);
            return stackFrame;
        }
        return new _StackFrame(warpMode);
    }

    /**
     * Put a stack frame object into the recycle bin for reuse.
     * @param {_StackFrame} stackFrame The frame to reset and recycle.
     */
    static release (stackFrame: _StackFrame | undefined) {
        if (typeof stackFrame !== 'undefined') {
            _stackFrameFreeList.push(stackFrame.reset());
        }
    }
}

/**
 * A thread is a running stack context and all the metadata needed.
 * @param {?string} firstBlock First block to execute in the thread.
 * @constructor
 */
class Thread {
    static _StackFrame: typeof _StackFrame;
    static scriptStateFor: typeof scriptStateFor;
    topBlock: string;
    threadIndex: number;
    stack: (string | null)[];
    stackFrames: _StackFrame[];
    status: number;
    isKilled: boolean;
    inThreadList: boolean;
    scriptState: ScriptState | null;
    target: import('../sprites/rendered-target') | null;
    blockContainer: import('./blocks') | null;
    requestScriptGlowInFrame: boolean;
    blockGlowInFrame: string | null;
    warpTimer: Timer | null;
    justReported: unknown;
    triedToCompile: boolean;
    isCompiled: boolean;
    breakpointBlock: string | null;
    breakpointsRevision: number;
    hasBreakpoint: boolean;
    timer: Timer | null;
    generator: Iterator<unknown, unknown, unknown> | null;
    compiledFunction: Instance['startingFunction'] | null;
    procedures: Procedures | null;
    executableHat: boolean;
    compatibilityStackFrame: BlockUtility.Context | null;
    stackClick?: boolean;
    updateMonitor?: boolean;

    constructor (firstBlock: string, started?: boolean, slot: ScriptState | null = null) {
        /**
         * ID of top block of the thread
         * @type {!string}
         */
        this.topBlock = firstBlock;

        /**
         * Where this thread was last put in runtime.threads. Check runtime.threads[threadIndex] before trusting it.
         * @type {number}
         */
        this.threadIndex = -1;

        /**
         * Stack for the thread. When the sequencer enters a control structure,
         * the block is pushed onto the stack so we know where to exit.
         * @type {Array.<string>}
         */
        this.stack = started ? [firstBlock] : [];

        /**
         * Stack frames for the thread. Store metadata for the executing blocks.
         * @type {Array.<_StackFrame>}
         */
        if (started && slot && slot.frame) {
            this.stackFrames = [slot.frame];
            slot.frame = null;
        } else {
            this.stackFrames = started ? [_StackFrame.create(false)] : [];
        }

        /**
         * Status of the thread, one of three states (below)
         * @type {number}
         */
        this.status = 0; /* Thread.STATUS_RUNNING */

        /**
         * Whether the thread is killed in the middle of execution.
         * @type {boolean}
         */
        this.isKilled = false;

        this.inThreadList = false;

        this.scriptState = slot;

        /**
         * Target of this thread.
         * @type {?Target}
         */
        this.target = null;

        /**
         * The Blocks this thread will execute.
         * @type {Blocks}
         */
        this.blockContainer = null;

        /**
         * Whether the thread requests its script to glow during this frame.
         * @type {boolean}
         */
        this.requestScriptGlowInFrame = false;

        /**
         * Which block ID should glow during this frame, if any.
         * @type {?string}
         */
        this.blockGlowInFrame = null;

        /**
         * A timer for when the thread enters warp mode.
         * Substitutes the sequencer's count toward WORK_TIME on a per-thread basis.
         * @type {?Timer}
         */
        this.warpTimer = null;

        this.justReported = null;

        this.triedToCompile = false;

        this.isCompiled = false;

        this.breakpointBlock = null;

        this.breakpointsRevision = -1;

        this.hasBreakpoint = false;

        // compiler data
        // these values only make sense if isCompiled == true
        this.timer = null;
        /**
         * The thread's generator.
         * @type {Generator}
         */
        this.generator = null;
        this.compiledFunction = null;
        /**
         * @type {Object.<string, import('../compiler/compile').CompiledScript>}
         */
        this.procedures = null;
        this.executableHat = false;
        this.compatibilityStackFrame = null;
    }

    /**
     * Thread status for initialized or running thread.
     * This is the default state for a thread - execution should run normally,
     * stepping from block to block.
     * @const
     */
    static get STATUS_RUNNING () {
        return 0; // used by compiler
    }

    /**
     * Threads are in this state when a primitive is waiting on a promise;
     * execution is paused until the promise changes thread status.
     * @const
     */
    static get STATUS_PROMISE_WAIT () {
        return 1; // used by compiler
    }

    /**
     * Thread status for yield.
     * @const
     */
    static get STATUS_YIELD () {
        return 2; // used by compiler
    }

    /**
     * Thread status for a single-tick yield. This will be cleared when the
     * thread is resumed.
     * @const
     */
    static get STATUS_YIELD_TICK () {
        return 3; // used by compiler
    }

    /**
     * Thread status for a finished/done thread.
     * Thread is in this state when there are no more blocks to execute.
     * @const
     */
    static get STATUS_DONE () {
        return 4; // used by compiler
    }

    /**
     * @param {Target} target The target running the thread.
     * @param {string} topBlock ID of the thread's top block.
     * @returns {string} A unique ID for this target and thread.
     */
    static getIdFromTargetAndBlock (target: Pick<Target, 'threadIds' | 'threadIdsFor' | 'id'>, topBlock: string) {
        // A broadcast looks up an ID for every receiving script, so reuse the strings instead of building and hashing
        // new ones each time. Target IDs can change, which starts a new set.
        if (!target.threadIds || target.threadIdsFor !== target.id) {
            target.threadIds = new Map<string, string>();
            target.threadIdsFor = target.id;
        }
        let id = target.threadIds.get(topBlock);
        if (typeof id === 'undefined') {
            // & should never appear in any IDs, so we can use it as a separator
            id = `${target.id}&${topBlock}`;
            target.threadIds.set(topBlock, id);
        }
        return id;
    }

    getId () {
        return Thread.getIdFromTargetAndBlock(required(this.target), this.topBlock);
    }

    /**
     * Push stack and update stack frames appropriately.
     * @param {string} blockId Block ID to push to stack.
     */
    pushStack (blockId: string | null) {
        this.stack.push(blockId);
        // Push an empty stack frame, if we need one.
        // Might not, if we just popped the stack.
        if (this.stack.length > this.stackFrames.length) {
            const parent = this.stackFrames[this.stackFrames.length - 1];
            this.stackFrames.push(_StackFrame.create(typeof parent !== 'undefined' && parent.warpMode));
        }
    }

    /**
     * Push the first block of a new thread: pushStack() on an empty stack, without growing two empty arrays.
     * @param {string} blockId Block ID to push to stack.
     */
    startStack (blockId: string | null) {
        this.stack = [blockId];
        this.stackFrames = [_StackFrame.create(false)];
    }

    /**
     * Reset the stack frame for use by the next block.
     * (avoids popping and re-pushing a new stack frame - keeps the warpmode the same
     * @param {string} blockId Block ID to push to stack.
     */
    reuseStackForNextBlock (blockId: string | null) {
        this.stack[this.stack.length - 1] = blockId;
        this.stackFrames[this.stackFrames.length - 1].reuse();
    }

    /**
     * Pop last block on the stack and its stack frame.
     * @return {string} Block ID popped from the stack.
     */
    popStack () {
        _StackFrame.release(this.stackFrames.pop());
        return this.stack.pop();
    }

    /**
     * Pop back down the stack frame until we hit a procedure call or the stack frame is emptied
     */
    stopThisScript () {
        let blockID = this.peekStack();
        while (blockID !== null) {
            const block = required(this.target).blocks.getBlock(blockID);

            // Reporter form of procedures_call
            if (required(this.peekStackFrame()).waitingReporter) {
                break;
            }

            // Command form of procedures_call
            if (typeof block !== 'undefined' && block.opcode === 'procedures_call') {
                // By definition, if we get here, the procedure is done, so skip ahead so
                // the arguments won't be re-evaluated and then discarded as frozen state
                // about which arguments have been evaluated is lost.
                // This fixes https://github.com/TurboWarp/scratch-vm/issues/201
                this.goToNextBlock();
                break;
            }

            this.popStack();
            blockID = this.peekStack();
        }

        if (this.stack.length === 0) {
            // Clean up!
            this.requestScriptGlowInFrame = false;
            this.status = Thread.STATUS_DONE;
        }
    }

    /**
     * Get top stack item.
     * @return {?string} Block ID on top of stack.
     */
    peekStack () {
        return this.stack.length > 0 ? this.stack[this.stack.length - 1] : null;
    }


    /**
     * Get top stack frame.
     * @return {?object} Last stack frame stored on this thread.
     */
    peekStackFrame () {
        return this.stackFrames.length > 0 ? this.stackFrames[this.stackFrames.length - 1] : null;
    }

    /**
     * Get stack frame above the current top.
     * @return {?object} Second to last stack frame stored on this thread.
     */
    peekParentStackFrame () {
        return this.stackFrames.length > 1 ? this.stackFrames[this.stackFrames.length - 2] : null;
    }

    /**
     * Push a reported value to the parent of the current stack frame.
     * @param {*} value Reported value to push.
     */
    pushReportedValue (value: unknown) {
        this.justReported = typeof value === 'undefined' ? null : value;
    }

    /**
     * Initialize procedure parameters on this stack frame.
     */
    initParams () {
        const stackFrame = required(this.peekStackFrame());
        if (stackFrame.params === null) {
            stackFrame.params = {};
        }
    }

    /**
     * Add a parameter to the stack frame.
     * Use when calling a procedure with parameter values.
     * @param {!string} paramName Name of parameter.
     * @param {*} value Value to set for parameter.
     */
    pushParam (paramName: string, value: unknown) {
        const stackFrame = required(this.peekStackFrame());
        required(stackFrame.params)[paramName] = value;
    }

    /**
     * Get a parameter at the lowest possible level of the stack.
     * @param {!string} paramName Name of parameter.
     * @return {*} value Value for parameter.
     */
    getParam (paramName: string) {
        for (let i = this.stackFrames.length - 1; i >= 0; i--) {
            const frame = this.stackFrames[i];
            if (frame.params === null) {
                continue;
            }
            if (Object.prototype.hasOwnProperty.call(frame.params, paramName)) {
                return frame.params[paramName];
            }
            return null;
        }
        return null;
    }

    getAllparams () {
        const stackFrame = required(this.peekStackFrame());
        return stackFrame.params;
    }

    /**
     * Whether the current execution of a thread is at the top of the stack.
     * @return {boolean} True if execution is at top of the stack.
     */
    atStackTop () {
        return this.peekStack() === this.topBlock;
    }


    /**
     * Switch the thread to the next block at the current level of the stack.
     * For example, this is used in a standard sequence of blocks,
     * where execution proceeds from one block to the next.
     */
    goToNextBlock () {
        const nextBlockId = required(this.target).blocks.getNextBlock(this.peekStack());
        this.reuseStackForNextBlock(nextBlockId);
    }

    /**
     * Attempt to determine whether a procedure call is recursive,
     * by examining the stack.
     * @param {!string} procedureCode Procedure code of procedure being called.
     * @return {boolean} True if the call appears recursive.
     */
    isRecursiveCall (procedureCode: string) {
        let callCount = 5; // Max number of enclosing procedure calls to examine.
        const sp = this.stackFrames.length - 1;
        for (let i = sp - 1; i >= 0; i--) {
            const target = required(this.target);
            const id = required(this.stackFrames[i].op).id;
            const block = required(target.blocks.getBlock(id) || target.runtime.flyoutBlocks.getBlock(id));
            if (block.opcode === 'procedures_call' &&
                required(block.mutation).proccode === procedureCode) {
                return true;
            }
            if (--callCount < 0) return false;
        }
        return false;
    }

    /**
     * Attempt to compile this thread.
     */
    tryCompile () {
        if (!attached(this)) {
            return;
        }

        this.triedToCompile = true;

        // stackClick === true disables hat block generation
        // It would be great to cache these separately, but for now it's easiest to just disable them to avoid
        // cached versions of scripts breaking projects.
        const slot = this.scriptState;
        if (slot && slot.instance && slot.result && this.blockContainer === this.target.blocks &&
            !this.target.runtime.nameFlowStale &&
            !this.target.runtime.scriptHasBreakpoint(this.blockContainer, this.topBlock) &&
            this.target.blocks._cache.compiledScripts[this.topBlock]?.value === slot.result &&
            isScriptInstanceCurrent(this.target, slot.instance)) {
            this.useCompiledScript(slot.result, slot.instance);
            return;
        }
        const canCache = !this.stackClick;

        const topBlock = this.topBlock;
        // Flyout blocks are stored in a special block container.
        const blocks = this.blockContainer.getBlock(topBlock) ? this.blockContainer : this.target.runtime.flyoutBlocks;
        if (this.target.runtime.scriptHasBreakpoint(blocks, topBlock) &&
            !this.target.runtime.scriptNeedsCompiler(blocks, topBlock)) {
            return;
        }
        if (this.target.runtime.nameFlowStale) refreshNameFlow(this.target.runtime);
        const cachedResult = canCache && blocks.getCachedCompileResult(topBlock);
        // If there is a cached error, do not attempt to recompile.
        if (cachedResult && !cachedResult.success) {
            return;
        }

        let result: Result;
        if (cachedResult) {
            result = cachedResult.value;
        } else {
            const compile = compiler.compile();
            if (compile instanceof Promise) {
                if (awaitedCompiler !== compile) {
                    awaitedCompiler = compile;
                    compile.catch((error: unknown) => log.warn('The compiler is not ready', error));
                }
                return;
            }
            try {
                result = compile(this);
                if (canCache) {
                    blocks.cacheCompileResult(topBlock, result);
                }
            } catch (error) {
                log.error('cannot compile script', this.target.getName(), error);
                if (canCache) {
                    blocks.cacheCompileError(topBlock, error);
                }
                this.target.runtime.emitCompileError(this.target, error);
                return;
            }
        }

        const instance = this.scriptState !== null && canCache && blocks === this.target.blocks ?
            scriptInstanceFor(this.target, this.scriptState, result) :
            linkScript(this.target, result);
        this.useCompiledScript(result, instance);
    }

    private useCompiledScript (result: Result, instance: Instance) {
        this.procedures = instance.procedures;
        if (result.yields) {
            const generator = instance.startingFunction();
            if (!generator || typeof generator !== 'object') throw new TypeError('Expected a generator');
            this.generator = generator;
            this.compiledFunction = null;
        } else {
            this.generator = null;
            this.compiledFunction = instance.startingFunction;
        }

        this.executableHat = result.executableHat;

        if (!required(this.blockContainer).forceNoGlow) {
            this.blockGlowInFrame = this.topBlock;
            this.requestScriptGlowInFrame = true;
        }

        this.isCompiled = true;
    }
}

// for extensions
Thread._StackFrame = _StackFrame;

Thread.scriptStateFor = scriptStateFor;

export = Thread;
