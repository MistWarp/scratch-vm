import BlockUtility = require('../engine/block-utility');

class CompatibilityLayerBlockUtility extends BlockUtility {
    _stackFrame: BlockUtility.Context;
    _startedBranch: [number, boolean] | null;

    constructor () {
        super();
        this._stackFrame = {};
        this._startedBranch = null;
    }

    get stackFrame (): BlockUtility.Context | null {
        const thread = this.thread;
        if (!thread) return thread;
        return thread.compatibilityStackFrame || (thread.compatibilityStackFrame = {});
    }

    startBranch (branchNumber: number, isLoop: boolean) {
        this._startedBranch = [branchNumber, isLoop];
    }

    startProcedure () {
        throw new Error('startProcedure is not supported by this BlockUtility');
    }

    // Parameters are not used by compiled scripts.
    initParams () {
        throw new Error('initParams is not supported by this BlockUtility');
    }
    pushParam () {
        throw new Error('pushParam is not supported by this BlockUtility');
    }
    getParam () {
        throw new Error('getParam is not supported by this BlockUtility');
    }

    init (thread: BlockUtility.Thread, fakeBlockId: string, stackFrame: BlockUtility.Context | null) {
        this.thread = thread;
        if (!thread.target) throw new TypeError('Missing compiled thread target');
        this.sequencer = thread.target.runtime.sequencer;
        this._startedBranch = null;
        thread.stack[0] = fakeBlockId;
        thread.compatibilityStackFrame = stackFrame;
    }
}

// Export a single instance to be reused.
export = new CompatibilityLayerBlockUtility();
