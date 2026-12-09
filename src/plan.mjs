import { readFileSync, existsSync, lstatSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fail } from './errors.mjs';
import { assertSafeTarget, readUtf8, safeRelativePath } from './io.mjs';

export function sha256(source) {
  return createHash('sha256').update(source).digest('hex');
}

export const DECISIONS = new Set(['use', 'keep', 'merge', 'abort']);

export const DEFAULT_PACKAGE_VERSION = '0.1.0';

// npm-valid, lowercase name from the repository part of "owner/repo".
export function defaultPackageName(repository) {
  const repo = String(repository ?? '').split('/').pop().toLowerCase();
  const name = repo.replace(/[^a-z0-9._~-]+/gu, '-').replace(/^[._-]+/u, '').slice(0, 214).replace(/[-.]+$/u, '');
  return name || 'project';
}

// Adds only a missing name/version in front of the existing keys; existing values and key order stay untouched.
function withPackageIdentity(manifest, defaults) {
  if (!defaults) return manifest;
  const missingName = manifest.name === undefined;
  const missingVersion = manifest.version === undefined;
  if (!missingName && !missingVersion) return manifest;
  const result = missingName ? { name: defaults.name } : {};
  if (missingName && missingVersion) result.version = defaults.version;
  for (const [key, value] of Object.entries(manifest)) {
    result[key] = value;
    if (key === 'name' && missingVersion && !missingName) result.version = defaults.version;
  }
  return result;
}

function managedSection(source, key) {
  const startPattern = new RegExp(`<!--\\s*squad-heroes:${key}:begin(?:\\s+[^>]*)?\\s*-->`, 'gu');
  const end = `<!-- squad-heroes:${key}:end -->`;
  const starts = [...source.matchAll(startPattern)];
  const startIndex = starts.length === 1 ? starts[0].index : -1;
  const endIndex = source.indexOf(end);
  if (starts.length > 1) fail('ambiguous_markers', `Duplicate start markers for ${key}`);
  if (startIndex === -1 && endIndex === -1) return null;
  if (startIndex === -1 || starts.length !== 1 || endIndex === -1 || endIndex <= startIndex ||
      source.indexOf(end, endIndex + end.length) !== -1) {
    fail('ambiguous_markers', `Missing, duplicate or reversed markers for ${key}`);
  }
  return {
    startIndex,
    endIndex: endIndex + end.length,
    content: source.slice(startIndex, endIndex + end.length),
  };
}

function managedChecksum(source, key) {
  return sha256(managedSection(source, key)?.content ?? '');
}

export const INSERT_POSITIONS = Object.freeze(['end', 'after-heading']);

// A unique local span delimited by the incoming text around the markers (for example the
// README badge wrapper after a generator rewrote the block) is adopted instead of duplicated.
function wrapperSpan(existing, incoming, next) {
  const prefix = incoming.slice(0, next.startIndex).trim();
  const suffix = incoming.slice(next.endIndex).trim();
  if (!prefix || !suffix) return null;
  const start = existing.indexOf(prefix);
  if (start === -1 || existing.indexOf(prefix, start + 1) !== -1) return null;
  const end = existing.indexOf(suffix, start + prefix.length);
  if (end === -1 || existing.indexOf(suffix, end + 1) !== -1) return null;
  return { startIndex: start, endIndex: end + suffix.length };
}

function insertBlock(existing, block, insert) {
  if (insert === 'after-heading') {
    const heading = /^# .*(?:\r?\n|$)/mu.exec(existing);
    if (!heading) return existing.length > 0 ? `${block}\n\n${existing}` : `${block}\n`;
    const at = heading.index + heading[0].length;
    const rest = existing.slice(at);
    const lineEnd = heading[0].endsWith('\n') ? '' : '\n';
    const gap = rest === '' || /^\r?\n/u.test(rest) ? '' : '\n';
    return `${existing.slice(0, at)}${lineEnd}\n${block}\n${gap}${rest}`;
  }
  const separator = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
  return `${existing}${separator}${block}\n`;
}

export function mergeManagedSection(existing, incoming, key, decision, { insert = 'end' } = {}) {
  const current = managedSection(existing, key);
  const next = managedSection(incoming, key);
  if (!next) fail('section_marker', `Incoming managed section markers are missing or ambiguous for ${key}`);
  if (decision === 'keep') return existing;
  if (decision === 'abort') fail('conflict_aborted', `Conflict aborted for ${key}`);
  if (!INSERT_POSITIONS.includes(insert)) fail('insert_position', `Invalid insert position ${insert} for ${key}`);
  if (!current) {
    if (decision !== 'use' && decision !== 'merge') fail('decision', `Invalid conflict decision for ${key}`);
    // Without local markers both choices only add the Heroes block; every local byte stays.
    const block = incoming.replace(/\r?\n$/u, '');
    const wrapper = wrapperSpan(existing, incoming, next);
    const merged = wrapper
      ? existing.slice(0, wrapper.startIndex) + block + existing.slice(wrapper.endIndex)
      : insertBlock(existing, block, insert);
    if (!managedSection(merged, key)) fail('merge_invalid', `Merged section is invalid for ${key}`);
    return merged;
  }
  if (decision === 'merge') {
    const retained = existing.slice(0, current.startIndex) + next.content + existing.slice(current.endIndex);
    if (!managedSection(retained, key)) fail('merge_invalid', `Merged section is invalid for ${key}`);
    return retained;
  }
  if (decision === 'use') {
    return existing.slice(0, current.startIndex) + next.content + existing.slice(current.endIndex);
  }
  fail('decision', `Invalid conflict decision for ${key}`);
}

export function classifyOperation(repoRoot, item, decisions = {}) {
  if (item.mode === 'external') {
    return { ...item, action: 'execute', content: '' };
  }
  const target = assertSafeTarget(repoRoot, item.target);
  const exists = existsSync(target);
  if (exists && lstatSync(target).isSymbolicLink()) {
    fail('unsafe_symlink', `Target is a symlink: ${item.target}`);
  }
  const incoming = item.rendered;
  if (!exists) {
    if (item.mode !== 'package-json') {
      return { ...item, action: 'create', content: incoming, before: null };
    }
    let scripts;
    try {
      scripts = JSON.parse(incoming);
    } catch {
      fail('package_json', 'managed package script definitions must be valid JSON');
    }
    const created = item.packageDefaults
      ? { name: item.packageDefaults.name, version: item.packageDefaults.version, private: true, scripts }
      : { scripts };
    const content = `${JSON.stringify(created, null, 2)}\n`;
    return { ...item, action: 'create', content, before: null };
  }
  const before = readUtf8(target, { maxBytes: item.maxBytes ?? 262_144 });
  if (before === incoming) return { ...item, action: 'noop', content: before, before };
  if (item.mode === 'seed-once') {
    // Consumer-owned after the first write: never overwritten, independent of decisions or
    // conflict policy. The baseline holds the last seed hash (a former whole-file baseline
    // is the hash of the file as installed, i.e. the old seed), so a changed seed is reported.
    const seedUpdate = item.baselineHash !== sha256(incoming);
    return { ...item, action: 'noop', content: before, before, preserved: true, ...(seedUpdate ? { seedUpdate } : {}) };
  }
  if (item.mode === 'append-only') {
    const entry = item.appendId ? `\n${item.appendId}\n` : incoming;
    if (before.includes(item.appendId ?? incoming)) return { ...item, action: 'noop', content: before, before };
    return { ...item, action: 'append', content: `${before}${entry}`, before };
  }
  if (item.mode === 'package-json') {
    let parsed;
    let scripts;
    try {
      parsed = JSON.parse(before);
      scripts = JSON.parse(incoming);
    } catch {
      fail('package_json', 'package.json and managed script definitions must be valid JSON');
    }
    const differences = Object.entries(scripts).filter(
      ([name, command]) => parsed.scripts?.[name] && parsed.scripts[name] !== command
    );
    if (differences.length > 0 && !decisions[item.target]) {
      return {
        ...item,
        action: 'conflict',
        before,
        base: item.baseline ?? '',
        incoming,
        options: [...DECISIONS],
        recommendation: 'merge',
        recommendationReason: 'merge updates managed script commands and preserves unrelated package.json content',
      };
    }
    const decision = decisions[item.target];
    if (decision === 'keep') return { ...item, action: 'noop', content: before, before, decision };
    if (decision === 'abort') fail('conflict_aborted', `Conflict aborted for ${item.target}`);
    if (decision && !['use', 'merge'].includes(decision)) {
      fail('decision', `Invalid package script decision: ${decision}`);
    }
    const merged = {
      ...withPackageIdentity(parsed, item.packageDefaults),
      scripts: { ...(parsed.scripts ?? {}), ...scripts },
    };
    const content = `${JSON.stringify(merged, null, 2)}\n`;
    return { ...item, action: content === before ? 'noop' : 'merge', content, before };
  }
  if (item.mode === 'managed-section') {
    let local = null;
    let ambiguousLocal = false;
    try {
      local = managedSection(before, item.section);
    } catch {
      ambiguousLocal = true;
    }
    const next = managedSection(incoming, item.section);
    if (!next) fail('section_marker', `Incoming managed section markers are missing or ambiguous for ${item.section}`);
    // A file without markers always needs a decision, even if it matches a recorded baseline
    // (for example after "keep"), so a former choice is never silently overridden.
    const unchangedBaseline = item.baselineHash && local &&
      managedChecksum(before, item.section) === item.baselineHash;
    if (unchangedBaseline) {
      const content = mergeManagedSection(before, incoming, item.section, 'use', { insert: item.insert });
      return { ...item, action: content === before ? 'noop' : 'merge', content, before, decision: 'use' };
    }
    const decision = decisions[item.target];
    if (!decision) {
      return {
        ...item,
        action: 'conflict',
        before,
        base: item.baseline ?? '',
        incoming,
        options: [...DECISIONS],
        recommendation: 'merge',
        recommendationReason: local || ambiguousLocal
          ? 'merge replaces only the managed section and preserves content outside it'
          : 'managed-section marker is absent; merge inserts the incoming section and preserves every local byte',
      };
    }
    if (!DECISIONS.has(decision)) fail('decision', `Invalid decision ${decision} for ${item.target}`);
    const content = mergeManagedSection(before, incoming, item.section, decision, { insert: item.insert });
    return { ...item, action: content === before ? 'noop' : 'merge', content, before, decision };
  }
  const currentHash = sha256(before);
  const previousHash = item.baselineHash;
  if (previousHash && currentHash === previousHash) {
    return { ...item, action: 'update', content: incoming, before };
  }
  const decision = decisions[item.target];
  if (!decision) {
    return {
      ...item,
      action: 'conflict',
      before,
      base: item.baseline ?? '',
      incoming,
      options: ['use', 'keep', 'abort'],
      recommendation: 'use',
      recommendationReason: 'the incoming complete file is selected after review; local replacement is explicit',
    };
  }
  if (!DECISIONS.has(decision)) fail('decision', `Invalid decision ${decision} for ${item.target}`);
  if (decision === 'keep') return { ...item, action: 'noop', content: before, before, decision };
  if (decision === 'abort') fail('conflict_aborted', `Conflict aborted for ${item.target}`);
  if (decision === 'use') return { ...item, action: 'update', content: incoming, before, decision };
  fail('whole_file_merge', `A whole-file merge is not supported for ${item.target}`);
}

export function summarizePlan(operations) {
  return operations.map(({
    target,
    action,
    owner,
    options,
    base,
    before,
    incoming,
    section,
    externalAction,
    actionDetails,
    recommendation,
    recommendationReason,
    obsolete,
    seedUpdate,
  }) => ({
    target,
    action,
    owner,
    ...(obsolete ? { obsolete } : {}),
    ...(seedUpdate ? { seedUpdate } : {}),
    ...(externalAction ? { operation: externalAction, details: actionDetails } : {}),
    ...(options ? {
      options,
      section,
      ...(recommendation ? { recommendation, recommendationReason } : {}),
      preview: { base, local: before, incoming },
    } : {}),
  }));
}

export function recoveryBaselines(operations) {
  const targets = {};
  for (const operation of operations) {
    if (operation.mode === 'external' || operation.mode === 'remove-obsolete') continue;
    if (operation.action === 'conflict' || operation.target === '.squad/heroes.json') continue;
    if (operation.mode === 'seed-once') {
      targets[operation.target] = sha256(operation.rendered);
    } else if (operation.mode === 'managed-section') {
      targets[operation.target] = managedSection(operation.content, operation.section)
        ? managedChecksum(operation.content, operation.section)
        : sha256(operation.content);
    } else {
      targets[operation.target] = sha256(operation.content);
    }
  }
  return targets;
}

export function assertPlanSafe(operations) {
  for (const operation of operations) {
    if (operation.mode === 'external') {
      if (!operation.externalAction || typeof operation.actionDetails !== 'object') {
        fail('external_plan', 'External operation is incomplete');
      }
      continue;
    }
    if (!safeRelativePath(operation.target)) fail('unsafe_target', `Unsafe target ${operation.target}`);
    if (operation.action === 'conflict') continue;
    if (typeof operation.content !== 'string') fail('plan_content', `Plan missing content for ${operation.target}`);
  }
}
