import fs from 'node:fs';
import path from 'node:path';
import {ESLint} from 'eslint';
import ts from 'typescript';

const check = process.argv.includes('--check');
const config = ts.getParsedCommandLineOfConfigFile('tsconfig.json', {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: diagnostic => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
    }
});
const program = ts.createProgram(config.fileNames, config.options);
const outputs = new Map();
const result = program.emit(undefined, (file, text) => outputs.set(path.relative(process.cwd(), file), text));
const diagnostics = [...config.errors, ...result.diagnostics];
if (diagnostics.length) {
    console.error(ts.formatDiagnostics(diagnostics, {
        getCanonicalFileName: file => file,
        getCurrentDirectory: process.cwd,
        getNewLine: () => '\n'
    }));
    process.exit(1);
}

const checklist = fs.readFileSync('TYPESCRIPT.md', 'utf8');
const checked = new Set(Array.from(checklist.matchAll(/^- \[x\] `([^`]+)`$/gm), match => path.join('src', match[1])));
if (checked.size !== outputs.size || [...checked].some(file => !outputs.has(file))) {
    throw new Error('Update TYPESCRIPT.md to match the TypeScript modules.');
}

const eslint = new ESLint({fix: true});
const wrapCalls = new ESLint({
    fix: true,
    overrideConfig: {
        rules: {
            'function-paren-newline': ['error', {minItems: 4}],
            'function-call-argument-newline': ['error', 'always']
        }
    }
});
for (const [file, source] of outputs) {
    let [report] = await eslint.lintText(source, {filePath: file});
    if (report.messages.some(message => message.ruleId === 'max-len')) {
        [report] = await wrapCalls.lintText(source, {filePath: file});
    }
    const output = report.output ?? source;
    if (check) {
        if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== output) {
            console.error(`Stale ${file}. Run npm run emit:vm.`);
            process.exitCode = 1;
        }
    } else {
        fs.mkdirSync(path.dirname(file), {recursive: true});
        fs.writeFileSync(file, output);
    }
}
