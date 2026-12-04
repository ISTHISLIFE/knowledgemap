import {copyFile,lstat,mkdir,readdir} from 'node:fs/promises';
import {staticFiles} from '../src/static.mjs';

const source = new URL('../public/',import.meta.url);
const output = new URL('../dist/',import.meta.url);
await mkdir(output,{recursive:true});
if (!(await lstat(new URL('../dist',import.meta.url))).isDirectory()) throw new Error('dist must be a regular directory.');
for (const entry of await readdir(output,{withFileTypes:true})) {
  if (!entry.isFile() || !staticFiles.includes(entry.name)) throw new Error('dist contains unexpected files. Use a clean build directory.');
}
for (const file of staticFiles) {
  const input = new URL(file,source);
  if (!(await lstat(input)).isFile()) throw new Error(`Invalid static file: ${file}`);
  await copyFile(input,new URL(file,output));
}
console.log(`Built ${staticFiles.length} static assets in dist/.`);
