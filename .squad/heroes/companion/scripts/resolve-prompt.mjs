import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

const names = { reqeng: 'startreqeng', work: 'startwork', review: 'startreview' };
const credentialPattern = new RegExp([
  `${['ghp', '_'].join('')}[A-Za-z0-9]{20,}`,
  `${['github', '_', 'pat_'].join('')}[A-Za-z0-9_]+`,
  '-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',
].join('|'), 'u');

function regularUtf8(file) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 262_144) throw new Error(`invalid prompt file: ${file}`);
  const content = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file));
  if (credentialPattern.test(content)) {
    throw new Error(`prompt file contains a credential-shaped value: ${file}`);
  }
  return content;
}

// A leading HTML comment carries installer guidance for humans, not prompt content.
export function withoutLeadingComment(content) {
  return content.replace(/^\uFEFF?\s*<!--[\s\S]*?-->[ \t]*(?:\r?\n)*/u, '');
}

// Project layers are found by naming convention: .github/prompts/common.custom.md, then
// .github/prompts/<name>.custom.md. A missing or empty layer is skipped silently; an unsafe one fails.
export function customLayers(flow) {
  const name = names[flow];
  if (!name) throw new Error('invalid flow');
  return ['.github/prompts/common.custom.md', `.github/prompts/${name}.custom.md`];
}

function insideWorkingDirectory(file) {
  const root = realpathSync(process.cwd());
  const relative = path.relative(root, realpathSync(file));
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`unsafe prompt layer: ${file}`);
}

export function resolvePrompt(flow, language) {
  const name = names[flow];
  if (!name || !['de', 'en'].includes(language)) throw new Error('invalid flow or language');
  const base = regularUtf8(path.resolve(`.github/prompts/${name}.prompt.md`));
  const layers = [];
  for (const layer of customLayers(flow)) {
    if (!lstatSync(layer, { throwIfNoEntry: false })) continue;
    const content = withoutLeadingComment(regularUtf8(layer));
    insideWorkingDirectory(layer);
    if (!content.trim()) continue;
    layers.push(`PROJECT_LAYER: ${layer}\n\n${content}`);
  }
  return [base, `LANGUAGE=${language}`, ...layers].join('\n\n---\n\n');
}
