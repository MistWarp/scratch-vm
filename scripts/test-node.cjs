const {spawnSync} = require('node:child_process');

const result = spawnSync(process.execPath, [
    '--require', require.resolve('./test-paths.cjs'),
    '--test', '--test-timeout=30000', ...process.argv.slice(2)
], {stdio: 'inherit'});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
