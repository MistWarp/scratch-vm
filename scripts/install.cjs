const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const root = path.resolve(__dirname, '..');
const options = {cwd: root, stdio: 'inherit'};
if (fs.existsSync(path.join(root, 'src'))) {
    const patch = path.join(root, 'node_modules/patch-package/index.js');
    if (fs.existsSync(patch)) {
        execFileSync(process.execPath, [patch], options);
    }
    execFileSync(process.execPath, ['scripts/emit-vm.mjs'], options);
}
