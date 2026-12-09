#!/usr/bin/env node
import { parseJsonFile, safeRelativePath } from '../src/io.mjs';
import { validateManifest } from '../src/manifest.mjs';
import { validateMessageCatalogs } from '../src/messages.mjs';
import { INSERT_POSITIONS } from '../src/plan.mjs';
import { PROFILE_ID, validateHeroesConfig } from '../src/config.mjs';
import { loadRetiredCatalog } from '../src/obsolete.mjs';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const plugin = parseJsonFile(path.join(root, 'plugin.json'));
if (plugin.id !== 'squad-heroes' || plugin.name !== 'squad-heroes') throw new Error('invalid product identity');
validateManifest(root, parseJsonFile(path.join(root, '.squad/heroes/manifest.json')));
validateMessageCatalogs();
const profile = parseJsonFile(path.join(root, '.squad/heroes/001/profile.json'));
if (profile.id !== PROFILE_ID || profile.agents.map(({ id }) => id).join(',') !== 'tony,pepper,bruce,clint,maria,natasha,nick') {
  throw new Error('profile matrix is invalid');
}
const catalog = parseJsonFile(path.join(root, '.squad/heroes/companion-targets.json'));
const TARGET_MODES = new Set(['whole-file', 'managed-section', 'seed-once']);
for (const target of catalog.targets) {
  if (!TARGET_MODES.has(target.mode)) throw new Error(`unsupported catalog mode ${target.mode} for ${target.id}`);
  if ((target.mode === 'managed-section') !== Boolean(target.section)) throw new Error(`invalid section for ${target.id}`);
  if (target.insert !== undefined && (target.mode !== 'managed-section' || !INSERT_POSITIONS.includes(target.insert))) {
    throw new Error(`invalid insert position for ${target.id}`);
  }
  if (!safeRelativePath(target.source) || !safeRelativePath(target.target)) throw new Error('unsafe catalog path');
  if (target.layer !== undefined && (target.mode !== 'managed-section' || !safeRelativePath(target.layer) ||
      catalog.targets.find((entry) => entry.target === target.layer)?.mode !== 'seed-once')) {
    throw new Error(`layer of ${target.id} must be a seed-once target of a managed section`);
  }
  if (target.target.startsWith('.squad/heroes/') && target.owner === 'companion') throw new Error('ownership collision');
  for (const language of ['de', 'en']) {
    const source = target.source.replaceAll('{{language}}', language);
    if (!existsSync(path.join(root, source))) throw new Error(`missing catalog source ${source} for ${target.id}`);
    const skill = /^\.github\/skills\/([a-z0-9-]+)\/SKILL\.md$/u.exec(target.target)?.[1];
    if (skill && !new RegExp(`^---\\nname: ${skill}\\ndescription: \\S`, 'u').test(readFileSync(path.join(root, source), 'utf8'))) {
      throw new Error(`skill ${source} needs front matter name: ${skill} and a description`);
    }
  }
  assertLanguageSelection(target);
}

// User-facing text targets follow the configured language: their source carries {{language}} with distinct de and en
// variants, or the entry states why it is language-independent.
function assertLanguageSelection(target) {
  const userFacing = target.target.endsWith('.md') || target.target.startsWith('.github/ISSUE_TEMPLATE/');
  const selected = target.source.includes('{{language}}');
  if (target.languageIndependent !== undefined) {
    if (typeof target.languageIndependent !== 'string' || !target.languageIndependent.trim()) {
      throw new Error(`languageIndependent for ${target.id} needs a reason`);
    }
    if (selected) throw new Error(`${target.id} is language-selected and must not be marked languageIndependent`);
    return;
  }
  if (!userFacing) return;
  if (!selected) throw new Error(`user-facing target ${target.target} (${target.id}) needs a {{language}} source or a languageIndependent reason`);
  const [de, en] = ['de', 'en'].map((language) => readFileSync(path.join(root, target.source.replaceAll('{{language}}', language)), 'utf8'));
  if (de === en) throw new Error(`${target.id} has identical de and en sources`);
}
for (const { id } of profile.agents) {
  const layer = catalog.targets.find(({ target }) => target === `.squad/agents/${id}/customizing.md`);
  if (layer?.mode !== 'seed-once') throw new Error(`agent ${id} needs a seed-once customizing layer`);
  for (const language of ['de', 'en']) {
    const charter = readFileSync(path.join(root, `.squad/heroes/001/agents/${id}.${language}.md`), 'utf8');
    if (!charter.startsWith(`<!-- squad-heroes:charter:${id}:begin -->\n`) || !charter.endsWith(`<!-- squad-heroes:charter:${id}:end -->\n`)) {
      throw new Error(`charter ${id}.${language} must be one complete marker block`);
    }
    if (/^## Model/mu.test(charter)) throw new Error(`charter ${id}.${language} must not contain a model section`);
    if (!charter.includes(`.squad/agents/${id}/customizing.md`)) throw new Error(`charter ${id}.${language} must reference its customizing layer`);
  }
}
// Skills are shared across project types and installed only through the companion catalog.
if ('skills' in profile || existsSync(path.join(root, '.squad/heroes/001/skills'))) {
  throw new Error('skills belong to .squad/heroes/skills/ and companion-targets.json, not to the project type');
}
const activeTargets = new Set([
  ...catalog.targets.map(({ target }) => target),
  ...profile.agents.flatMap(({ id }) => [`.squad/agents/${id}/charter.md`, `.squad/agents/${id}/history.md`]),
]);
for (const { target } of loadRetiredCatalog(root).files) {
  if (activeTargets.has(target)) throw new Error(`retired file ${target} is still installed`);
}
// The installer writes one variant per artifact in the configured language, never side-by-side .de/.en copies.
for (const target of activeTargets) {
  if (/\.(?:de|en)\.[a-z]+$/u.test(target)) throw new Error(`target ${target} is a pinned language variant`);
}
// Prompt custom layers are seed-once project files found by naming convention; every base prompt
// names them so a direct Copilot invocation without the start script reads them too.
for (const flow of ['startreqeng', 'startwork', 'startreview']) {
  const layers = ['.github/prompts/common.custom.md', `.github/prompts/${flow}.custom.md`];
  for (const layer of layers) {
    if (catalog.targets.find(({ target }) => target === layer)?.mode !== 'seed-once') throw new Error(`${layer} needs a seed-once target`);
  }
  const base = catalog.targets.find(({ target }) => target === `.github/prompts/${flow}.prompt.md`);
  for (const language of ['de', 'en']) {
    const prompt = readFileSync(path.join(root, base.source.replaceAll('{{language}}', language)), 'utf8');
    for (const layer of layers) {
      if (!prompt.includes(`\`${layer}\``)) throw new Error(`${flow} prompt (${language}) must name ${layer}`);
    }
    if (!prompt.includes('PROJECT_LAYER:')) throw new Error(`${flow} prompt (${language}) must explain appended PROJECT_LAYER sections`);
  }
}
if (catalog.targets.some(({ target }) => target === '.github/prompts/addon.config.json' || target.startsWith('.github/prompts/addon-layers/'))) {
  throw new Error('prompt layers are resolved by naming convention; addon.config.json and addon-layers/ are retired');
}
// Copilot does not load the project instructions file on its own, so the managed section must tell it to.
const INSTRUCTIONS_LAYER = '.github/copilot-instructions.custom.md';
const instructionsLayer = catalog.targets.find(({ target }) => target === INSTRUCTIONS_LAYER);
if (instructionsLayer?.mode !== 'seed-once') throw new Error(`${INSTRUCTIONS_LAYER} needs a seed-once target`);
if (catalog.targets.some(({ target }) => target.startsWith('.github/instructions/'))) {
  throw new Error('.github/instructions/ is retired; project instructions live in .github/copilot-instructions.custom.md');
}
const copilotInstructions = catalog.targets.find(({ id }) => id === 'copilot-instructions');
for (const language of ['de', 'en']) {
  const seed = readFileSync(path.join(root, instructionsLayer.source.replaceAll('{{language}}', language)), 'utf8');
  if (seed.startsWith('---\n')) throw new Error(`${INSTRUCTIONS_LAYER} seed (${language}) must not carry front matter`);
  const managed = readFileSync(path.join(root, copilotInstructions.source.replaceAll('{{language}}', language)), 'utf8');
  const firstRule = managed.split('\n').find((line) => line.startsWith('- '));
  if (!firstRule?.includes(`\`${INSTRUCTIONS_LAYER}\``)) {
    throw new Error(`copilot-instructions (${language}) must tell Copilot to read ${INSTRUCTIONS_LAYER} in its first rule`);
  }
}
// A pull_request_target run carries a write token; it must never check out or run code from the PR head.
for (const { source } of catalog.targets.filter(({ target }) => /^\.github\/workflows\/[^/]+\.yml$/u.test(target))) {
  const workflow = readFileSync(path.join(root, source), 'utf8');
  if (!/^\s+pull_request_target:/mu.test(workflow)) continue;
  const checkouts = workflow.split('\n').flatMap((line, index, lines) => (
    /uses:\s*actions\/checkout@/u.test(line) ? [lines.slice(index + 1, index + 4).join('\n')] : []));
  if (checkouts.some((step) => !/^\s+ref: \$\{\{ github\.event\.repository\.default_branch \}\}$/mu.test(step))) {
    throw new Error(`${source} runs on pull_request_target; every checkout must pin ref to the default branch`);
  }
}
console.log(`validated squad-heroes ${plugin.version}: ${catalog.targets.length} companion targets`);
