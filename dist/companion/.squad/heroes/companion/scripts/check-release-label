#!/usr/bin/env node
import { spawnCommandSync } from './heroes-spawn.mjs';
import { readWorkspacePackages } from './heroes-workspaces.mjs';
import { ghOptions, ghRepo, resolveGhHost } from './heroes-gh-host.mjs';

function semver(value) {
  return /^\d+\.\d+\.\d+$/u.test(value);
}
function compare(left, right) {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

function main() {
  const { host } = resolveGhHost();
  let labels = String(process.env.PR_LABELS ?? '').split(',').filter(Boolean);
  if (labels.length === 0 && process.env.PR_NUMBER) {
    const details = spawnCommandSync('gh', [
      'pr', 'view', process.env.PR_NUMBER, '--repo', ghRepo(host, process.env.GITHUB_REPOSITORY),
      '--json', 'labels', '--jq', '(.labels // []) | map(.name) | join(\",\")',
    ], ghOptions(host, { encoding: 'utf8' }));
    if (details.status !== 0) throw new Error('pull request labels are unavailable');
    labels = details.stdout.trim().split(',').filter(Boolean);
  }
  const yesLabel = process.env.RELEASE_LABEL_YES ?? 'release:yes';
  const noLabel = process.env.RELEASE_LABEL_NO ?? 'release:no';
  const yes = labels.includes(yesLabel);
  const no = labels.includes(noLabel);
  if (yes === no) throw new Error(`PR requires exactly one of ${yesLabel} and ${noLabel}`);

  const { packages, warnings } = readWorkspacePackages();
  for (const warning of warnings) console.error(`warning: ${warning}`);
  const version = packages[0].manifest.version;
  if (!semver(version)) throw new Error('root version must use strict X.Y.Z');
  const deviations = packages.slice(1)
    .filter(({ manifest }) => manifest.version !== version)
    .map(({ file, manifest }) => `${file} version ${manifest.version ?? '(missing)'} differs from root ${version}`);
  if (deviations.length > 0) throw new Error(deviations.join('\n'));

  if (yes) {
    if (!process.env.GITHUB_REPOSITORY || !process.env.RELEASE_TAG_PREFIX) {
      throw new Error('positive release gate requires repository and release tag prefix');
    }
    const prefix = process.env.RELEASE_TAG_PREFIX;
    const result = spawnCommandSync('gh', [
      'api', '--hostname', host, `repos/${process.env.GITHUB_REPOSITORY}/releases?per_page=100`,
      '--paginate', '--slurp',
    ], ghOptions(host, { encoding: 'utf8' }));
    if (result.status !== 0) throw new Error(`cannot read releases: ${result.stderr.trim()}`);
    const latest = JSON.parse(result.stdout).flat()
      .map(({ tag_name }) => tag_name?.startsWith(prefix) ? tag_name.slice(prefix.length) : null)
      .filter(semver)
      .reduce((highest, candidate) => (highest === null || compare(candidate, highest) > 0 ? candidate : highest), null);
    if (latest !== null && compare(version, latest) <= 0) {
      throw new Error(`version ${version} must exceed the highest release ${prefix}${latest}`);
    }
  } else {
    let baseSha = process.env.GITHUB_BASE_SHA;
    if (!baseSha && process.env.PR_NUMBER) {
      const base = spawnCommandSync('gh', [
        'pr', 'view', process.env.PR_NUMBER, '--repo', ghRepo(host, process.env.GITHUB_REPOSITORY),
        '--json', 'baseRefOid', '--jq', '.baseRefOid',
      ], ghOptions(host, { encoding: 'utf8' }));
      if (base.status === 0) baseSha = base.stdout.trim();
    }
    if (!baseSha) throw new Error('negative release gate requires the verified PR base SHA');
    const mergeBase = spawnCommandSync('git', ['merge-base', 'HEAD', baseSha], { encoding: 'utf8' });
    if (mergeBase.status !== 0) throw new Error('cannot resolve merge base');
    const baseRef = mergeBase.stdout.trim();
    const changed = [];
    for (const { file } of packages) {
      const base = spawnCommandSync('git', ['show', `${baseRef}:${file}`], { encoding: 'utf8' });
      if (base.status !== 0) {
        // A workspace added by this PR has no base version; it already equals root.
        if (file !== 'package.json') continue;
        changed.push(`${file} is missing at the merge base`);
        continue;
      }
      const baseVersion = JSON.parse(base.stdout).version;
      if (baseVersion !== version) changed.push(`${file} version ${version} differs from merge base ${baseVersion ?? '(missing)'}`);
    }
    if (changed.length > 0) {
      throw new Error(`release:no requires exact version equality with the merge base\n${changed.join('\n')}`);
    }
  }
  console.log(`release gate read-only: ${version}, ${yes ? yesLabel : noLabel}, ${packages.length} package file(s)`);
}

try {
  main();
} catch (error) {
  console.error(`error: ${error.message}`);
  process.exitCode = 1;
}
