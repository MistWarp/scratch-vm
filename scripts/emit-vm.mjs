import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const config = ts.getParsedCommandLineOfConfigFile('tsconfig.json', {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: diagnostic => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
    }
});
const program = ts.createProgram(config.fileNames, config.options);
const outputs = new Map();
const result = program.emit(undefined, (file, text) => outputs.set(file, text));
const diagnostics = [...config.errors, ...result.diagnostics];
if (diagnostics.length) {
    console.error(ts.formatDiagnostics(diagnostics, {
        getCanonicalFileName: file => file,
        getCurrentDirectory: process.cwd,
        getNewLine: () => '\n'
    }));
    process.exit(1);
}

for (const file of config.fileNames) {
    if (fs.existsSync(file.replace(/\.ts$/, '.js'))) throw new Error(`Duplicate source for ${file}`);
}
fs.rmSync('dist/src', {recursive: true, force: true});
fs.cpSync('src', 'dist/src', {
    recursive: true,
    filter: file => !file.endsWith('.ts') && path.basename(file) !== '.eslintrc.js'
});
for (const [file, text] of outputs) {
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, text);
}
