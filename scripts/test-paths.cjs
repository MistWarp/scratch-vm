const {registerHooks} = require('node:module');
const {pathToFileURL, fileURLToPath} = require('node:url');
const path = require('node:path');

const source = pathToFileURL(path.resolve(__dirname, '../src') + path.sep).href;
const output = pathToFileURL(path.resolve(__dirname, '../dist/src') + path.sep).href;

registerHooks({
    resolve (specifier, context, nextResolve) {
        const absolute = path.isAbsolute(specifier);
        if (absolute || (context.parentURL && specifier.startsWith('.'))) {
            const url = absolute ? pathToFileURL(specifier).href : new URL(specifier, context.parentURL).href;
            if (url.startsWith(source)) return nextResolve(fileURLToPath(output + url.slice(source.length)));
        }
        return nextResolve(specifier);
    }
});
