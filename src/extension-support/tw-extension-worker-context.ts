type WorkerTransfer = Exclude<Transferable, ReadableStream | WritableStream | TransformStream> |
    ReadableStream<unknown> | WritableStream<unknown> | TransformStream<unknown, unknown>;

interface WorkerContext {
    isWorker: boolean;
    centralDispatchService: {postMessage (message: unknown, transfer?: WorkerTransfer[]): void};
}

declare const self: WorkerContext["centralDispatchService"];

const context: WorkerContext = {
    isWorker: true,
    // centralDispatchService is the object to call postMessage() on to send a message to parent.
    centralDispatchService: self
};

export = context;
