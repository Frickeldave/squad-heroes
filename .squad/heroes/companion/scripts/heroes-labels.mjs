// Single source of the labels Heroes needs in a consumer repository. Used by heroes-configure (workflow), the installer
// (right after the files are written) and the E2E run (which verifies that they exist).

// GitHub rejects label descriptions longer than 100 characters (422); one overlong description aborts the whole run.
export const LABEL_DESCRIPTION_MAX = 100;

export const GO_LABELS = Object.freeze(['go:no', 'go:needs-research', 'go:yes']);
export const RELEASE_LABELS = Object.freeze(['release:yes', 'release:no']);

const FIXED_LABELS = Object.freeze([
  { name: 'squad', color: '5319e7', description: 'Squad triage inbox' },
  { name: 'go:no', color: 'b60205', description: 'Not approved yet (default for new issues); ReqEng replaces it' },
  { name: 'go:needs-research', color: 'fbca04', description: 'ReqEng is clarifying the requirements; Tony sets go:yes afterwards' },
  { name: 'go:yes', color: '0e8a16', description: 'Set by Tony (Lead) once requirements are clear; start-work also needs Ready to Implement' },
  { name: 'release:yes', color: '0e8a16', description: 'Versioned release' },
  { name: 'release:no', color: '6a737d', description: 'No release version change' },
]);

// Member slugs from the first column of the roster tables in .squad/team.md; `@copilot` maps to squad:copilot.
export function rosterSlugs(source) {
  const rows = [...String(source).matchAll(/^\|\s*([^|]+)\s*\|/gmu)].map((match) => match[1].trim().toLowerCase().replace(/^@/u, ''));
  return [...new Set(rows)].filter((row) => /^[a-z0-9][a-z0-9-]*$/u.test(row) && !['name', '---'].includes(row));
}

export function heroesLabels(slugs) {
  return [
    ...slugs.map((slug) => ({ name: `squad:${slug}`, color: '0366d6', description: `Assigned to Squad member ${slug}` })),
    ...FIXED_LABELS.map((label) => ({ ...label })),
  ];
}

// Compares the Heroes definitions with the repository's labels (`gh label list --json name,color,description`).
// Only labels Heroes defines are considered: missing ones are created, existing ones whose colour (case-insensitive) or
// description differs are updated; every other repository label is ignored.
export function planLabelChanges(definitions, current) {
  const byName = new Map((current ?? []).map((label) => [label?.name, label]));
  const plan = { create: [], update: [], unchanged: [] };
  for (const label of definitions) {
    const found = byName.get(label.name);
    if (!found) { plan.create.push({ ...label }); continue; }
    const color = String(found.color ?? '').toLowerCase();
    const description = String(found.description ?? '');
    if (color === label.color.toLowerCase() && description === label.description) {
      plan.unchanged.push(label.name);
      continue;
    }
    plan.update.push({ ...label, from: { color, description } });
  }
  return plan;
}
