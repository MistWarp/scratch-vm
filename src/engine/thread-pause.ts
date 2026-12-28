interface Timer {
    startTime: number;
}
interface PausableThread {
    status: number;
    updateMonitor: boolean;
    timer?: Timer | null;
    compatibilityStackFrame?: {timer?: Timer | null} | null;
    peekStackFrame (): {executionContext?: {timer?: Timer | null} | null} | null | undefined;
}
type Paused = Map<PausableThread, {status: number; time: number}>;
declare function require (name: './thread'): {STATUS_PROMISE_WAIT: number; STATUS_DONE: number};

const Thread = require('./thread');

const shiftTimer = (timer: Timer | null | undefined, elapsed: number) => {
    if (timer) timer.startTime += elapsed;
};

const holdThread = (pausedThreads: Paused, thread: PausableThread, now: number) => {
    if (thread.updateMonitor || pausedThreads.has(thread)) return;
    pausedThreads.set(thread, {status: thread.status, time: now});
    thread.status = Thread.STATUS_PROMISE_WAIT;
};

const keepThreadsHeld = (pausedThreads: Paused, threads: PausableThread[]) => {
    for (let i = 0; i < threads.length; i++) {
        const thread = threads[i];
        const state = pausedThreads.get(thread);
        if (!state || thread.status === Thread.STATUS_DONE || thread.status === Thread.STATUS_PROMISE_WAIT) continue;
        state.status = thread.status;
        thread.status = Thread.STATUS_PROMISE_WAIT;
    }
};

const releaseThreads = (pausedThreads: Paused, threads: PausableThread[], now: number) => {
    for (let i = 0; i < threads.length; i++) {
        const thread = threads[i];
        const state = pausedThreads.get(thread);
        if (!state || thread.status === Thread.STATUS_DONE) continue;
        const elapsed = now - state.time;
        shiftTimer(thread.timer, elapsed);
        if (thread.compatibilityStackFrame) shiftTimer(thread.compatibilityStackFrame.timer, elapsed);
        const stackFrame = thread.peekStackFrame();
        if (stackFrame && stackFrame.executionContext) shiftTimer(stackFrame.executionContext.timer, elapsed);
        if (thread.status === Thread.STATUS_PROMISE_WAIT) thread.status = state.status;
    }
};

const countHeldThreads = (pausedThreads: Paused, threads: PausableThread[]) => {
    let count = 0;
    for (let i = 0; i < threads.length; i++) {
        if (pausedThreads.has(threads[i])) count++;
    }
    return count;
};

export = {
    holdThread,
    keepThreadsHeld,
    releaseThreads,
    countHeldThreads
};
