#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnCommandSync } from './heroes-spawn.mjs';
import { resolveWorkspaces } from './heroes-workspaces.mjs';

function main() {
  const version = process.argv[2];
  if (!/^\d+\.\d+\.\d+$/u.test(version ?? '')) throw new Error('version must use strict X.Y.Z');
  const { files, warnings } = resolveWorkspaces();
  for (const warning of warnings) console.error(`warning: ${warning}`);
  for (const file of ['package.json', ...files]) {
    const json = JSON.parse(readFileSync(file, 'utf8'));
    json.version = version;
    writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
  }
  console.log(`Updated ${files.length + 1} package file(s) to ${version}; no commit, push or deploy performed.`);
  if (process.env.SKIP_LOCKFILE !== 'true') {
    const result = spawnCommandSync('npm', ['install', '--package-lock-only', '--ignore-scripts'], { stdio: 'inherit' });
    if (result.status !== 0) throw new Error('could not regenerate package lock');
  }
}

try {
  main();
} catch (error) {
  console.error(`error: ${error.message}`);
  process.exitCode = 1;
}
