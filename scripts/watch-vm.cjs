const fs = require('node:fs');
const {execFileSync, spawn} = require('node:child_process');

const emit = () => execFileSync(process.execPath, [require.resolve('./emit-vm.mjs')], {stdio: 'inherit'});
emit();
const child = spawn(process.execPath, [require.resolve(process.argv[2]), ...process.argv.slice(3)], {stdio: 'inherit'});
let timer;
const watcher = fs.watch('src', {recursive: true}, () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
        try {
            emit();
        } catch (error) {
            console.error(error.message);
        }
    }, 100);
});
child.on('exit', code => {
    clearTimeout(timer);
    watcher.close();
    process.exitCode = code ?? 1;
});
