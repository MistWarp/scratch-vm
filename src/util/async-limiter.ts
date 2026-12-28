class AsyncLimiter<Args extends unknown[], Result> {
    callback: (...args: Args) => Promise<Result>;
    maxConcurrent: number;
    _current: number;
    _queue: [(result: Result) => void, (error: unknown) => void, Args][];

    constructor (callback: (...args: Args) => Promise<Result>, maxConcurrent: number) {
        this.callback = callback;
        this.maxConcurrent = maxConcurrent;
        this._current = 0;
        this._queue = [];
    }

    do (...args: Args) {
        return new Promise<Result>((resolve, reject) => {
            this._queue.push([resolve, reject, args]);
            this._startNext();
        });
    }

    _startNext () {
        if (this._current >= this.maxConcurrent || this._queue.length === 0) {
            return;
        }
        this._current++;
        const [resolve, reject, args] = this._queue.shift()!;
        this.callback.apply(null, args)
            .then(result => {
                resolve(result);
                this._current--;
                this._startNext();
            })
            .catch((error: unknown) => {
                reject(error);
                this._current--;
                this._startNext();
            });
    }
}

export = AsyncLimiter;
