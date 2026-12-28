interface Compiler {
    runAsChild (done: (error: Error | null, entries: {files: string[]}[], compilation: {
        assets: Record<string, {source (): string}>;
    }) => void): void;
}
interface Loader {
    target: string;
    context: string;
    cacheable (enabled: boolean): void;
    async (): (error: Error | null, source?: string) => void;
    _compilation: {createChildCompiler (name: string, options: object): Compiler};
}
declare function require (name: 'webpack/lib/SingleEntryPlugin'): {
    new (context: string, request: string, name: string): {apply (compiler: Compiler): void};
};

// Based on https://github.com/webpack-contrib/worker-loader/tree/v2.0.0

const SingleEntryPlugin = require('webpack/lib/SingleEntryPlugin');

const pitch = function (this: Loader, request: string) {
    // Technically this loader does work in other environments, but our use case does not want that.
    if (this.target !== 'web') {
        return 'throw new Error("Not supported in non-web environment");';
    }
    this.cacheable(false);
    const callback = this.async();
    const compiler = this._compilation.createChildCompiler('extension worker', {});
    new SingleEntryPlugin(this.context, `!!${request}`, 'extension worker').apply(compiler);
    compiler.runAsChild((err, entries, compilation) => {
        if (err) return callback(err);
        const file = entries[0].files[0];
        const source = `module.exports = ${JSON.stringify(compilation.assets[file].source())};`;
        return callback(null, source);
    });
};

export = {pitch};
