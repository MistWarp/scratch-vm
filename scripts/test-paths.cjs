const {registerHooks} = require('node:module');
const {pathToFileURL, fileURLToPath} = require('node:url');
const path = require('node:path');

const source = pathToFileURL(path.resolve(__dirname, '../src') + path.sep).href;
const output = pathToFileURL(path.resolve(__dirname, '../dist/src') + path.sep).href;

registerHooks({
    resolve (specifier, context, nextResolve) {
        if (context.parentURL && specifier.startsWith('.')) {
            const url = new URL(specifier, context.parentURL).href;
            if (url.startsWith(source)) return nextResolve(fileURLToPath(output + url.slice(source.length)));
        }
        return nextResolve(specifier);
    }
});
