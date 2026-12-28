type Sink = (...args: unknown[]) => void;

interface Logger {
    (namespace: string): Logger;
    debug: Sink;
    log: Sink;
    info: Sink;
    warn: Sink;
    warning: Sink;
    error: Sink;
}

declare function require (name: '@turbowarp/nanolog'): {
    (namespace: string): Logger;
    enable (): void;
};

const nanolog = require('@turbowarp/nanolog');
nanolog.enable();

export = nanolog('vm');
