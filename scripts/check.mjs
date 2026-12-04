import {spawnSync} from 'node:child_process';
import {readdir} from 'node:fs/promises';

const files = ['server.mjs'];
for (const directory of ['api','public','scripts','src','test']) {
  for (const file of await readdir(directory)) {
    if (/\.m?js$/.test(file)) files.push(directory + '/' + file);
  }
}
for (const file of files) {
  const {status,error} = spawnSync(process.execPath,['--check',file],{stdio:'inherit'});
  if (error) throw error;
  if (status !== 0) process.exit(status ?? 1);
}
console.log(`Syntax checked ${files.length} JavaScript files.`);
