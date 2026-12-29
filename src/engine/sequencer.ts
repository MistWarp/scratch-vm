import Timer = require('../util/timer');
import Thread = require('./thread');
import type Profiler = require('./profiler');
import execute = require('./execute.js');
import compilerExecute = require('../compiler/jsexecute');
import listSearch = require('../compiler/list-search');
import Sampler = require('./tw-sampler');
import RuntimeEvents = require('./runtime-events');

/**
 * Profiler frame name for stepping a single thread.
 * @const {string}
 */
const stepThreadProfilerFrame = 'Sequencer.stepThread';

/**
 * Profiler frame name for the inner loop of stepThreads.
 * @const {string}
 */
const stepThreadsInnerProfilerFrame = 'Sequencer.stepThreads#inner';

/**
 * Profiler frame name for execute.
 * @const {string}
 */
const executeProfilerFrame = 'execute';

/**
 * Profiler frame ID for stepThreadProfilerFrame.
 * @type {number}
 */
let stepThreadProfilerId = -1;

/**
 * Profiler frame ID for stepThreadsInnerProfilerFrame.
 * @type {number}
 */
let stepThreadsInnerProfilerId = -1;

/**
 * Profiler frame ID for executeProfilerFrame.
 * @type {number}
 */
let executeProfilerId = -1;

const MAX_DONE_THREADS_KEPT = 128;

import type Target = require('../sprites/rendered-target');
interface Runtime extends execute.Runtime {
    currentMSecs: number;
    stopAll (): void;
    stopForTarget (target: Target, thread: Thread): void;
    startHats (opcode: string, match?: Record<string, string> | null, target?: Target | null): Thread[] | undefined;
    ioDevices: Record<string, object>;
    currentStepTime: number;
    threads: Thread[];
    _pausedThreads: ReadonlyMap<Thread, {status: number; time: number}> | null;
    _threadMapStale: boolean;
    turboMode: boolean;
    redrawRequested: boolean;
    profiler: Profiler | null;
    sampler: Sampler;
    breakpoints: ReadonlySet<string> | null;
    compiledThreadHasBreakpoint (thread: Thread): boolean;
    updateCurrentMSecs (): void;
    reportScriptError (thread: Thread, error: unknown): void;
    emit (event: typeof RuntimeEvents.BREAKPOINT_HIT, thread: Thread, id: string): void;
}
const active = <T>(value: T | null): T => {
    if (value === null) throw new TypeError('Missing active thread state');
    return value;
};
const executable = (thread: Thread): thread is Thread & Parameters<typeof compilerExecute>[0] =>
    thread.target !== null && (thread.compiledFunction !== null || thread.generator !== null);

class Sequencer {
    timer: Timer;
    runtime: Runtime;
    activeThread: Thread | null;
    doneThreadsNotKept: number;

    constructor (runtime: Runtime) {
        /**
         * A utility timer for timing thread sequencing.
         * @type {!Timer}
         */
        this.timer = new Timer();

        /**
         * Reference to the runtime owning this sequencer.
         * @type {!Runtime}
         */
        this.runtime = runtime;

        this.activeThread = null;

        this.doneThreadsNotKept = 0;
    }

    /**
     * Time to run a warp-mode thread, in ms.
     * @type {number}
     */
    static get WARP_TIME () {
        return 500;
    }

    static get MAX_ITERATIONS_PER_TIME_CHECK () {
        return 64;
    }

    /**
     * Step through all threads in `this.runtime.threads`, running them in order.
     * @return {Array.<!Thread>} List of inactive threads after stepping.
     */
    stepThreads () {
        // Work time is 75% of the thread stepping interval.
        const WORK_TIME = 0.75 * this.runtime.currentStepTime;
        listSearch.listsMayHaveChanged();
        // For compatibility with Scatch 2, update the millisecond clock
        // on the Runtime once per step (see Interpreter.as in Scratch 2
        // for original use of `currentMSecs`)
        this.runtime.updateCurrentMSecs();
        // Start counting toward WORK_TIME.
        this.timer.start();
        // Count of active threads.
        let numActiveThreads = Infinity;
        // Whether `stepThreads` has run through a full single tick.
        let ranFirstTick = false;
        const doneThreads: Thread[] = [];
        const pausedThreads = this.runtime._pausedThreads;
        this.doneThreadsNotKept = 0;
        let iterationsUntilTimeCheck = 1;
        let iterationsSinceTimeCheck = 0;
        let elapsedAtLastTimeCheck = 0;

        // tw: If this happens, the runtime is in initialization, do not execute any thread.
        if (this.runtime.currentStepTime === 0) return [];
        // Conditions for continuing to stepping threads:
        // 1. We must have threads in the list, and some must be active.
        // 2. Time elapsed must be less than WORK_TIME.
        // 3. Either turbo mode, or no redraw has been requested by a primitive.
        while (this.runtime.threads.length > 0 &&
               numActiveThreads > 0 &&
               (this.runtime.turboMode || !this.runtime.redrawRequested)) {
            if (this.runtime.profiler !== null) {
                if (stepThreadsInnerProfilerId === -1) {
                    stepThreadsInnerProfilerId = this.runtime.profiler.idByName(stepThreadsInnerProfilerFrame);
                }
                this.runtime.profiler.start(stepThreadsInnerProfilerId);
            }

            numActiveThreads = 0;
            let stoppedThread = false;
            // Attempt to run each thread one time.
            const threads = this.runtime.threads;
            for (let i = 0; i < threads.length; i++) {
                const activeThread = this.activeThread = threads[i];
                // Check if the thread is done so it is not executed.
                if (activeThread.stack.length === 0 ||
                    activeThread.status === Thread.STATUS_DONE) {
                    // Finished with this thread.
                    stoppedThread = true;
                    continue;
                }
                if (activeThread.status === Thread.STATUS_YIELD_TICK &&
                    !ranFirstTick) {
                    // Clear single-tick yield from the last call of `stepThreads`.
                    activeThread.status = Thread.STATUS_RUNNING;
                }
                if (activeThread.status === Thread.STATUS_RUNNING ||
                    activeThread.status === Thread.STATUS_YIELD) {
                    // Normal-mode thread: step.
                    if (this.runtime.profiler !== null) {
                        if (stepThreadProfilerId === -1) {
                            stepThreadProfilerId = this.runtime.profiler.idByName(stepThreadProfilerFrame);
                        }

                        // Increment the number of times stepThread is called.
                        this.runtime.profiler.increment(stepThreadProfilerId);
                    }
                    try {
                        this.stepThread(activeThread);
                    } catch (error) {
                        this.handleThreadError(activeThread, error);
                    }
                    activeThread.warpTimer = null;
                }
                if (activeThread.status === Thread.STATUS_RUNNING) {
                    numActiveThreads++;
                }
                // Check if the thread completed while it just stepped to make
                // sure we remove it before the next iteration of all threads.
                if (activeThread.stack.length === 0 ||
                    activeThread.status === Thread.STATUS_DONE) {
                    // Finished with this thread.
                    stoppedThread = true;
                }
            }
            // We successfully ticked once. Prevents running STATUS_YIELD_TICK
            // threads on the next tick.
            ranFirstTick = true;

            if (this.runtime.profiler !== null) {
                this.runtime.profiler.stop();
            }

            // Filter inactive threads from `this.runtime.threads`.
            if (stoppedThread) {
                let nextActiveThread = 0;
                for (let i = 0; i < this.runtime.threads.length; i++) {
                    const thread = this.runtime.threads[i];
                    if (thread.stack.length !== 0 &&
                        thread.status !== Thread.STATUS_DONE) {
                        this.runtime.threads[nextActiveThread] = thread;
                        thread.threadIndex = nextActiveThread;
                        nextActiveThread++;
                    } else {
                        thread.inThreadList = false;
                        this.runtime._threadMapStale = true;
                        if (
                            doneThreads.length < MAX_DONE_THREADS_KEPT ||
                            thread.updateMonitor ||
                            thread.stackClick ||
                            thread.requestScriptGlowInFrame ||
                            (pausedThreads !== null && pausedThreads.has(thread))
                        ) {
                            doneThreads.push(thread);
                        } else {
                            this.doneThreadsNotKept++;
                        }
                    }
                }
                this.runtime.threads.length = nextActiveThread;
            }

            // tw: Detect timer here so the sequencer won't break when FPS is greater than 1000
            // and performance.now() is not available.
            iterationsSinceTimeCheck++;
            if (--iterationsUntilTimeCheck > 0) continue;
            const elapsed = this.timer.timeElapsed();
            if (elapsed >= WORK_TIME) break;
            const elapsedSinceLastTimeCheck = elapsed - elapsedAtLastTimeCheck;
            if (elapsedSinceLastTimeCheck > 0) {
                const perIteration = elapsedSinceLastTimeCheck / iterationsSinceTimeCheck;
                const affordable = Math.floor((WORK_TIME - elapsed) / (perIteration * 4));
                iterationsUntilTimeCheck = Math.min(Sequencer.MAX_ITERATIONS_PER_TIME_CHECK, Math.max(1, affordable));
            } else {
                iterationsUntilTimeCheck = Math.min(
                    Sequencer.MAX_ITERATIONS_PER_TIME_CHECK,
                    iterationsSinceTimeCheck * 2
                );
            }
            elapsedAtLastTimeCheck = elapsed;
            iterationsSinceTimeCheck = 0;
        }

        this.activeThread = null;

        return doneThreads;
    }

    /**
     * Step the requested thread for as long as necessary.
     * @param {!Thread} thread Thread object to step.
     */
    stepThread (thread: Thread) {
        if (thread.isCompiled) {
            if (this.runtime.breakpoints !== null && this.runtime.compiledThreadHasBreakpoint(thread) &&
                this.hitBreakpoint(thread, thread.topBlock)) {
                return;
            }
            if (!executable(thread)) throw new TypeError('Missing compiled script');
            compilerExecute(thread);
            if (this.runtime.sampler.enableBasic) active(this.runtime.sampler.pc)[0] = Sampler.RUNTIME;
            return;
        }
        listSearch.listsMayHaveChanged();

        let currentBlockId = thread.peekStack();
        if (!currentBlockId) {
            // A "null block" - empty branch.
            thread.popStack();

            // Did the null follow a hat block?
            if (thread.stack.length === 0) {
                thread.status = Thread.STATUS_DONE;
                return;
            }
        }
        // Save the current block ID to notice if we did control flow.
        while ((currentBlockId = thread.peekStack())) {
            const initialStackSize = thread.stack.length;
            let isWarpMode = active(thread.peekStackFrame()).warpMode;
            if (isWarpMode && !thread.warpTimer) {
                // Initialize warp-mode timer if it hasn't been already.
                // This will start counting the thread toward `Sequencer.WARP_TIME`.
                thread.warpTimer = new Timer();
                thread.warpTimer.start();
            }
            // Execute the current block.
            if (this.runtime.profiler !== null) {
                if (executeProfilerId === -1) {
                    executeProfilerId = this.runtime.profiler.idByName(executeProfilerFrame);
                }

                // Increment the number of times execute is called.
                this.runtime.profiler.increment(executeProfilerId);
            }
            if (this.runtime.breakpoints !== null && this.runtime.breakpoints.has(currentBlockId) &&
                this.hitBreakpoint(thread, currentBlockId)) {
                return;
            }
            if (thread.target === null) {
                this.retireThread(thread);
            } else {
                execute(this, thread);
            }
            thread.blockGlowInFrame = currentBlockId;
            // If the thread has yielded or is waiting, yield to other threads.
            if (thread.status === Thread.STATUS_YIELD) {
                // Mark as running for next iteration.
                thread.status = Thread.STATUS_RUNNING;
                // In warp mode, yielded blocks are re-executed immediately.
                if (isWarpMode &&
                    active(thread.warpTimer).timeElapsed() <= Sequencer.WARP_TIME) {
                    continue;
                }
                return;
            } else if (thread.status === Thread.STATUS_PROMISE_WAIT) {
                // A promise was returned by the primitive. Yield the thread
                // until the promise resolves. Promise resolution should reset
                // thread.status to Thread.STATUS_RUNNING.
                return;
            } else if (thread.status === Thread.STATUS_YIELD_TICK) {
                // stepThreads will reset the thread to Thread.STATUS_RUNNING
                return;
            } else if (thread.status === Thread.STATUS_DONE) {
                // Nothing more to execute.
                return;
            }
            // If no control flow has happened, switch to next block.
            if (
                thread.stack.length === initialStackSize &&
                thread.peekStack() === currentBlockId &&
                !active(thread.peekStackFrame()).waitingReporter
            ) {
                thread.goToNextBlock();
            }
            // If no next block has been found at this point, look on the stack.
            while (!thread.peekStack()) {
                thread.popStack();

                if (thread.stack.length === 0) {
                    // No more stack to run!
                    thread.status = Thread.STATUS_DONE;
                    return;
                }

                const stackFrame = active(thread.peekStackFrame());
                isWarpMode = stackFrame.warpMode;

                if (stackFrame.isLoop) {
                    // The current level of the stack is marked as a loop.
                    // Return to yield for the frame/tick in general.
                    // Unless we're in warp mode - then only return if the
                    // warp timer is up.
                    if (!isWarpMode ||
                        active(thread.warpTimer).timeElapsed() > Sequencer.WARP_TIME) {
                        // Don't do anything to the stack, since loops need
                        // to be re-executed.
                        return;
                    }
                    // Don't go to the next block for this level of the stack,
                    // since loops need to be re-executed.
                    continue;

                } else if (stackFrame.waitingReporter) {
                    // This level of the stack was waiting for a value.
                    // This means a reporter has just returned - so don't go
                    // to the next block for this level of the stack.
                    continue;
                }
                // Get next block of existing block on the stack.
                thread.goToNextBlock();
            }
        }
    }

    /**
     * Report a breakpoint and decide whether the thread stops before the block.
     * A thread resumed at the block passes it once.
     * @param {!Thread} thread Thread at the breakpoint.
     * @param {string} blockId Breakpointed block, or the top block for compiled threads.
     * @return {boolean} True if a listener paused the thread.
     */
    hitBreakpoint (thread: Thread, blockId: string) {
        if (thread.breakpointBlock === blockId) {
            thread.breakpointBlock = null;
            return false;
        }
        const status = thread.status;
        thread.breakpointBlock = blockId;
        this.runtime.emit(RuntimeEvents.BREAKPOINT_HIT, thread, blockId);
        if (thread.status !== status) return true;
        thread.breakpointBlock = null;
        return false;
    }

    /**
     * Step a thread into a block's branch.
     * @param {!Thread} thread Thread object to step to branch.
     * @param {number} branchNum Which branch to step to (i.e., 1, 2).
     * @param {boolean} isLoop Whether this block is a loop.
     */
    stepToBranch (thread: Thread, branchNum: number, isLoop: boolean) {
        if (!branchNum) {
            branchNum = 1;
        }
        const currentBlockId = thread.peekStack();
        const branchId = active(thread.target).blocks.getBranch(
            currentBlockId,
            branchNum
        );
        active(thread.peekStackFrame()).isLoop = isLoop;
        if (branchId) {
            // Push branch ID to the thread's stack.
            thread.pushStack(branchId);
        } else {
            thread.pushStack(null);
        }
    }

    /**
     * Step a procedure.
     * @param {!Thread} thread Thread object to step to procedure.
     * @param {!string} procedureCode Procedure code of procedure to step to.
     */
    stepToProcedure (thread: Thread, procedureCode: string) {
        const definition = active(thread.target).blocks.getProcedureDefinition(procedureCode);
        if (!definition) {
            return;
        }
        // Check if the call is recursive.
        // If so, set the thread to yield after pushing.
        const isRecursive = thread.isRecursiveCall(procedureCode);
        // To step to a procedure, we put its definition on the stack.
        // Execution for the thread will proceed through the definition hat
        // and on to the main definition of the procedure.
        // When that set of blocks finishes executing, it will be popped
        // from the stack by the sequencer, returning control to the caller.
        thread.pushStack(definition);
        // In known warp-mode threads, only yield when time is up.
        if (active(thread.peekStackFrame()).warpMode &&
            active(thread.warpTimer).timeElapsed() > Sequencer.WARP_TIME) {
            thread.status = Thread.STATUS_YIELD;
        } else {
            // Look for warp-mode flag on definition, and set the thread
            // to warp-mode if needed.
            const doWarp = active(thread.target).blocks.getProcedureWarp(definition);
            if (doWarp) {
                active(thread.peekStackFrame()).warpMode = true;
            } else if (isRecursive) {
                // In normal-mode threads, yield any time we have a recursive call.
                thread.status = Thread.STATUS_YIELD;
            }
        }
    }

    /**
     * Contain an error thrown while stepping a thread so the other threads in the frame still run.
     * An interpreted thread has not advanced past the block that threw, so it retries that block
     * next frame, as it did before errors were contained. A compiled thread's generator is finished
     * once it throws, so the thread is retired.
     * @param {!Thread} thread The thread that threw.
     * @param {*} error The thrown value.
     */
    handleThreadError (thread: Thread, error: unknown) {
        this.runtime.reportScriptError(thread, error);
        if (thread.isCompiled) {
            this.retireThread(thread);
        } else {
            thread.status = Thread.STATUS_YIELD_TICK;
        }
    }

    /**
     * Retire a thread in the middle, without considering further blocks.
     * @param {!Thread} thread Thread object to retire.
     */
    retireThread (thread: Thread) {
        const slot = thread.scriptState;
        if (thread.isCompiled && slot && slot.thread === thread && thread.stackFrames.length === 1) {
            slot.frame = thread.stackFrames[0].reset();
            thread.stackFrames.length = 0;
        }
        thread.stack = [];
        thread.requestScriptGlowInFrame = false;
        thread.status = Thread.STATUS_DONE;
        if (thread.isCompiled) {
            thread.procedures = null;
            thread.generator = null;
            thread.compiledFunction = null;
        }
    }
}

export = Sequencer;
