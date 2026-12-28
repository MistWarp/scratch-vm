const fs = require('node:fs');
const {execFileSync} = require('node:child_process');

if (fs.existsSync('src')) {
    if (fs.existsSync('node_modules/.bin/patch-package')) {
        execFileSync('node_modules/.bin/patch-package', {stdio: 'inherit'});
    }
    execFileSync(process.execPath, ['scripts/emit-vm.mjs'], {stdio: 'inherit'});
}
