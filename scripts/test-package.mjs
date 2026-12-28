import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';

execFileSync(process.execPath, ['scripts/stage-package.mjs'], {stdio: 'inherit'});
const cwd = fs.mkdtempSync(path.resolve('dist/package-test-'));
try {
    const [pack] = JSON.parse(execFileSync('npm', ['pack', './dist/package', '--ignore-scripts', '--json', '--pack-destination', cwd]));
    const files = new Set(pack.files.map(file => file.path));
    assert(![...files].some(file => file.startsWith('src/')));
    for (const entry of ['extension-worker', 'tw-iframe-extension-worker-entry', 'tw-load-script-as-plain-text']) {
        assert(files.has(`dist/src/extension-support/${entry}.js`));
    }
    assert.equal([...files].filter(file => file.endsWith('.mp3')).length, 61);
    fs.writeFileSync(path.join(cwd, 'package.json'), '{"private":true}');
    execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', './' + pack.filename],
        {cwd, stdio: 'inherit'});
    const require = createRequire(path.join(cwd, 'index.cjs'));
    assert.equal(typeof require('scratch-vm'), 'function');
    assert.equal(require('scratch-vm/argument-type').ANGLE, 'angle');
    assert.equal(require('scratch-vm/block-type'), require('scratch-vm/src/extension-support/block-type'));
    assert.equal(require('scratch-vm/core-extensions').CORE_OPCODE_PREFIXES.includes('motion'), true);
    const manifest = require('scratch-vm/package.json');
    for (const key of Object.keys(manifest.exports)) {
        if (!key.includes('*')) require.resolve('scratch-vm' + key.slice(1));
    }
    fs.writeFileSync(path.join(cwd, 'check.ts'), [
        "import ArgumentType = require('scratch-vm/argument-type');",
        "import {CORE_OPCODE_PREFIXES} from 'scratch-vm/core-extensions';",
        "const angle: 'angle' = ArgumentType.ANGLE;",
        'const prefixes: string[] = CORE_OPCODE_PREFIXES;'
    ].join('\n'));
    execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '--ignoreConfig', '--strict', '--noEmit',
        '--module', 'node16', 'check.ts'], {cwd, stdio: 'inherit'});
} finally {
    fs.rmSync(cwd, {recursive: true, force: true});
}
