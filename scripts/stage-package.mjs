import fs from 'node:fs';
import path from 'node:path';

const output = 'dist/package';
const manifest = JSON.parse(fs.readFileSync('package.json', 'utf8'));
delete manifest.devDependencies;
delete manifest.dependencies.typescript;
delete manifest.scripts;
manifest.files = ['dist/src', 'scripts/install.cjs'];
fs.rmSync(output, {recursive: true, force: true});
for (const entry of [...manifest.files, 'LICENSE', 'README.md']) {
    fs.cpSync(entry, path.join(output, entry), {recursive: true});
}
fs.writeFileSync(path.join(output, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
