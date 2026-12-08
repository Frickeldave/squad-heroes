// Model specs: an explicit Copilot model ID or "family:<prefix>", resolved to the highest numeric version.
// Shared by the installer (src/) and the flows; no dependencies beyond node:fs and node:path.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const FAMILY_PREFIX = 'family:';
export const MODEL_CACHE_DIR = '.squad/.heroes-cache';
export const MODEL_CACHE_FILE = `${MODEL_CACHE_DIR}/models.json`;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const FAMILY_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*[A-Za-z0-9]$|^[A-Za-z0-9]$/u;
const VERSIONED_ID = /^(.+)-(\d+(?:\.\d+)*)$/u;

export function isExplicitModelId(value) {
  return typeof value === 'string' && value !== 'auto' && MODEL_ID.test(value);
}

export function isFamilySpec(value) {
  return typeof value === 'string' && value.startsWith(FAMILY_PREFIX);
}

/** True for an explicit model ID or a well-formed family spec; "auto" is never valid. */
export function isValidModelSpec(value) {
  if (isFamilySpec(value)) return FAMILY_NAME.test(value.slice(FAMILY_PREFIX.length));
  return isExplicitModelId(value);
}

// "gpt-5.4" -> { name: "gpt", version: [5, 4] }; IDs with a suffix after the version ("gpt-5-mini") are unversioned.
function versioned(id) {
  const match = String(id).match(VERSIONED_ID);
  return match ? { name: match[1], version: match[2].split('.').map(Number) } : null;
}

function compareVersions(left, right) {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const delta = (left[index] ?? 0) - (right[index] ?? 0);
    if (delta) return delta;
  }
  return left.length - right.length;
}

/**
 * IDs of the family: the prefix must end at a "-" segment boundary that is directly followed by a numeric
 * version ("claude-opus" -> "claude-opus-6"), or it may already contain a leading part of that version
 * ("gpt-5" -> "gpt-5", "gpt-5.4", never "gpt-55"). Suffix variants ("-mini", "-codex", ...) never match.
 */
export function familyMembers(prefix, models) {
  return models.filter((id) => {
    const parsed = versioned(id);
    if (!parsed) return false;
    if (parsed.name === prefix) return true;
    if (!prefix.startsWith(`${parsed.name}-`)) return false;
    const wanted = prefix.slice(parsed.name.length + 1);
    if (!/^\d+(?:\.\d+)*$/u.test(wanted)) return false;
    const version = parsed.version.join('.');
    return version === wanted || version.startsWith(`${wanted}.`);
  });
}

/** Highest numeric version of the family, or null without a match. */
export function resolveFamily(prefix, models) {
  const members = familyMembers(prefix, models);
  if (!members.length) return null;
  return members.reduce((best, id) => (compareVersions(versioned(id).version, versioned(best).version) > 0 ? id : best));
}

/** Parses the `model` choices of `copilot help config`; "auto" is dropped. */
export function parseModelCatalog(stdout) {
  const section = String(stdout ?? '').match(/^\s*`model`:[\s\S]*?(?=^\s*`[A-Za-z])/mu)?.[0] ?? '';
  const models = [...section.matchAll(/^\s*-\s+"([^"]+)"\s*$/gmu)]
    .map((match) => match[1])
    .filter((model) => model && model !== 'auto');
  return [...new Set(models)];
}

export function readModelCache(root = '.') {
  try {
    const cache = JSON.parse(readFileSync(path.join(root, MODEL_CACHE_FILE), 'utf8'));
    if (cache?.schemaVersion !== 1 || !Array.isArray(cache.models)) return null;
    const models = cache.models.filter(isExplicitModelId);
    return models.length ? { ...cache, models } : null;
  } catch {
    return null;
  }
}

// The cache directory ignores itself, so consumers need no .gitignore change.
export function writeModelCache(root, models, now = new Date()) {
  const directory = path.join(root, MODEL_CACHE_DIR);
  mkdirSync(directory, { recursive: true });
  const ignore = path.join(directory, '.gitignore');
  if (!existsSync(ignore)) writeFileSync(ignore, '*\n');
  const file = path.join(root, MODEL_CACHE_FILE);
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ schemaVersion: 1, updatedAt: now.toISOString(), models }, null, 2)}\n`);
  renameSync(temporary, file);
}

/**
 * Resolves a model spec. Order for families: live model list -> cache -> configured explicit model -> error.
 * `listModels()` returns the live list or null when it is unavailable; it is called only for families.
 * Returns { model, source } with source "explicit", "catalog", "cache" or "configured".
 */
export function resolveModelSpec(spec, { listModels, root = '.', fallback, writeCache = true } = {}) {
  if (!isValidModelSpec(spec)) throw new Error(`invalid model "${spec}": use an explicit model ID or family:<prefix> ("auto" is not accepted)`);
  if (!isFamilySpec(spec)) return { model: spec, source: 'explicit' };
  const prefix = spec.slice(FAMILY_PREFIX.length);
  let live = null;
  try {
    live = listModels?.() ?? null;
  } catch {
    live = null;
  }
  if (live?.length) {
    if (writeCache) {
      try {
        writeModelCache(root, live);
      } catch {
        // A read-only checkout must not block the flow; the live list is authoritative.
      }
    }
    const model = resolveFamily(prefix, live);
    if (!model) throw new Error(`no available model matches ${spec} (available: ${live.join(', ')})`);
    return { model, source: 'catalog' };
  }
  const cached = readModelCache(root);
  const fromCache = cached ? resolveFamily(prefix, cached.models) : null;
  if (fromCache) return { model: fromCache, source: 'cache' };
  if (isExplicitModelId(fallback)) return { model: fallback, source: 'configured' };
  throw new Error(`${spec} cannot be resolved: the Copilot model list is unavailable and ${MODEL_CACHE_FILE} has no matching model; configure an explicit model or retry online`);
}
