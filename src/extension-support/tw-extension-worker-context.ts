interface WorkerContext {
    isWorker: boolean;
    centralDispatchService: {postMessage (message: unknown, transfer?: Transferable[]): void};
}

declare const self: WorkerContext["centralDispatchService"];

const context: WorkerContext = {
    isWorker: true,
    // centralDispatchService is the object to call postMessage() on to send a message to parent.
    centralDispatchService: self
};

export = context;
