// Paginated Project (v2) item reader shared by the Heroes sync scripts. One `gh api graphql` call per page keeps every
// process output small, so it never hits the child-process output buffer that `gh project item-list --limit 10000` can exceed.
// Failures are classified (process / rate limit / permission / GitHub) without ever printing a token.

export const PROJECT_ITEMS_QUERY =
  'query($login:String!,$number:Int!,$after:String){repositoryOwner(login:$login){... on ProjectV2Owner{projectV2(number:$number){' +
  'items(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{id ' +
  'fieldValueByName(name:"Status"){... on ProjectV2ItemFieldSingleSelectValue{name}} ' +
  'content{__typename ... on Issue{number repository{nameWithOwner} labels(first:100){pageInfo{hasNextPage} nodes{name}}}}}}}}}}';

const MAX_PAGES = 1000;
const PERMISSION =
  /INSUFFICIENT_SCOPES|Resource not accessible|missing required scopes|HTTP 40[13]\b/iu;
const RATE_LIMIT = /rate limit|secondary rate|abuse detection/iu;

const firstLine = (text) =>
  String(text ?? '')
    .trim()
    .split(/\r?\n/u)[0] ?? '';

// Redacts anything that looks like a GitHub token before text reaches a message.
const redact = (text) =>
  String(text).replace(new RegExp('\\b(?:gh[pousr]_|github_' + 'pat_)[A-Za-z0-9_]+', 'gu'), '***');

export function classifyGhFailure(result) {
  const detail = redact(firstLine(result.stderr));
  if (result.error || result.status === null || result.status === undefined) {
    const reason = result.error?.code ?? result.error?.message ?? result.signal ?? 'no exit status';
    return `gh process failed (${redact(reason)}), not a GitHub or permission error${detail ? `: ${detail}` : ''}`;
  }
  const text = `${result.stderr}\n${result.stdout}`;
  if (RATE_LIMIT.test(text)) return `GitHub rate limit reached${detail ? `: ${detail}` : ''}`;
  if (PERMISSION.test(text))
    return `Project access denied; the token lacks the required permission or scope${detail ? `: ${detail}` : ''}`;
  return `GitHub error${detail ? `: ${detail}` : ` (exit status ${result.status})`}`;
}

// Reads every Project item. Throws before returning anything when a page fails, so callers never act on a partial list.
// Returns items shaped like the former `gh project item-list` output: { id, status, content:{type,number,repository}, labels }.
export function readProjectItems({ gh, owner, number }) {
  const items = [];
  let after = null;
  const seen = new Set();
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const args = [
      'api',
      'graphql',
      '-f',
      `query=${PROJECT_ITEMS_QUERY}`,
      '-F',
      `login=${owner}`,
      '-F',
      `number=${number}`,
    ];
    if (after) args.push('-f', `after=${after}`);
    const result = gh(args);
    if (result.status !== 0)
      throw new Error(
        `Project #${number} could not be read (page ${page}): ${classifyGhFailure(result)}`
      );
    let body;
    try {
      body = JSON.parse(result.stdout || '{}');
    } catch {
      throw new Error(
        `Project #${number} could not be read (page ${page}): response is not valid JSON`
      );
    }
    if (body.errors?.length)
      throw new Error(
        `Project #${number} could not be read (page ${page}): ${classifyGhFailure({ status: 1, stdout: '', stderr: body.errors[0]?.message ?? '' })}`
      );
    const connection = body.data?.repositoryOwner?.projectV2?.items;
    if (!connection)
      throw new Error(
        `Project #${number} was not found for owner ${owner} or is not readable (page ${page})`
      );
    for (const node of connection.nodes ?? []) {
      const content = node.content;
      items.push({
        id: node.id,
        status: node.fieldValueByName?.name ?? null,
        content:
          content?.__typename === 'Issue'
            ? {
                type: 'Issue',
                number: content.number,
                repository: content.repository?.nameWithOwner,
              }
            : null,
        // Truncated label lists are reported as unknown so callers re-read the issue before writing.
        labels:
          content?.__typename === 'Issue' && !content.labels?.pageInfo?.hasNextPage
            ? (content.labels?.nodes ?? []).map((label) => label.name)
            : null,
      });
    }
    const { hasNextPage, endCursor } = connection.pageInfo ?? {};
    if (!hasNextPage) return items;
    if (!endCursor || seen.has(endCursor))
      throw new Error(`Project #${number} pagination did not advance (page ${page})`);
    seen.add(endCursor);
    after = endCursor;
  }
  throw new Error(`Project #${number} has more than ${MAX_PAGES} pages; aborting`);
}
