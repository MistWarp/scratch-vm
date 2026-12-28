import type compile = require('./compile');

declare function require (name: './compile'): typeof compile;
declare function require (name: './jsgen'): typeof import('./jsgen');
declare function require (name: './irgen'): typeof import('./irgen');
declare function require (name: './intermediate'): typeof import('./intermediate');

type Loadable<T> = T | Promise<T>;
interface Internals {
    JSGenerator: typeof import('./jsgen');
    irgen: typeof import('./irgen');
    intermediate: typeof import('./intermediate');
}

const parts: {
    compile: () => Loadable<typeof compile>;
    internals: () => Loadable<Internals>;
} = {
    compile: () => require('./compile'),
    internals: () => ({
        JSGenerator: require('./jsgen'),
        irgen: require('./irgen'),
        intermediate: require('./intermediate')
    })
};

export = parts;
