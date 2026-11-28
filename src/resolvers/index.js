import api, { route } from '@forge/api';
import { blockersOf, computeReadiness, isOverdue } from '../scoring.js';

// Jira keys are uppercase letters followed by letters/digits (e.g. PROJ).
// Version ids are numeric. Validating both keeps user input out of JQL.
const PROJECT_KEY_RE = /^[A-Za-z][A-Za-z0-9]*$/;
const VERSION_ID_RE = /^\d+$/;

function assertProjectKey(projectKey) {
  if (!projectKey || !PROJECT_KEY_RE.test(projectKey)) {
    throw new Error(
      `Invalid project key "${projectKey}". Use the key shown in Jira, e.g. PROJ.`
    );
  }
}

function assertVersionId(versionId) {
  if (!versionId || !VERSION_ID_RE.test(String(versionId))) {
    throw new Error(`Invalid version id "${versionId}". Pick a version from the list.`);
  }
}

async function searchIssues(jql, fields) {
  const all = [];
  // POST /rest/api/3/search/jql (Cloud) paginates with an opaque
  // nextPageToken cursor — there is NO startAt and NO total in the request
  // or the response (legacy /rest/api/3/search was removed in 2025).
  // Sending startAt makes Jira reject the call with 400 (seen live 28 Nov
  // 2026). Terminate on a missing nextPageToken (isLast is unreliable);
  // the page cap is a circuit breaker against a bad token looping forever.
  const maxResults = 100;
  const maxPages = 100;
  let nextPageToken;
  for (let page = 0; page < maxPages; page++) {
    const body = { jql, fields, maxResults };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const res = await api
      .asApp()
      .requestJira(route`/rest/api/3/search/jql`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(
        `Jira search failed (${res.status}) for JQL: ${jql} — ${detail.slice(0, 300)}`
      );
    }
    const data = await res.json();
    all.push(...(data.issues || []));
    if (!data.nextPageToken) break;
    nextPageToken = data.nextPageToken;
  }
  return all;
}

export async function getReadiness({ payload }) {
  const { projectKey, versionId } = payload;
  assertProjectKey(projectKey);
  assertVersionId(versionId);

  const versionRes = await api
    .asApp()
    .requestJira(route`/rest/api/3/version/${versionId}`);
  if (!versionRes.ok) throw new Error(`Version ${versionId} not found (${versionRes.status}).`);
  const version = await versionRes.json();

  const jql = `project = ${projectKey} AND fixVersion = ${versionId}`;
  const fields = ['status', 'assignee', 'duedate', 'issuelinks', 'summary', 'priority'];
  const issues = await searchIssues(jql, fields);

  // Scoring is pure (src/scoring.js) — same math the unit tests cover.
  return computeReadiness(issues, version);
}

// Lists the versions of a project so the user can pick one to score.
export async function getVersions({ payload }) {
  const { projectKey } = payload;
  assertProjectKey(projectKey);
  const res = await api
    .asApp()
    .requestJira(route`/rest/api/3/project/${projectKey}/versions`);
  if (!res.ok) throw new Error(`Project ${projectKey} not found (${res.status}).`);
  const versions = await res.json();
  return versions
    .filter((v) => !v.archived)
    .map((v) => ({ id: String(v.id), name: v.name, released: !!v.released }));
}

// ---------------------------------------------------------------------------
// Issue context panel: what is blocking THIS issue, who owns it, is it
// overdue, and what development work (PRs/commits/branches) is linked to it.
// ---------------------------------------------------------------------------

// Development info (linked PRs / commits / branches), best-effort: older
// sites or unlinked repos may not return it, so a failure here never breaks
// the panel. Counts Bitbucket and GitHub links.
async function fetchDevInfo(issueId) {
  const devInfo = { pullRequests: 0, commits: 0, branches: 0 };
  for (const applicationType of ['bitbucket', 'github']) {
    try {
      const devRes = await api
        .asApp()
        .requestJira(
          route`/rest/dev-status/1.0/issue/detail?issueId=${issueId}&applicationType=${applicationType}&dataType=pullrequest`
        );
      if (!devRes.ok) continue;
      const dev = await devRes.json();
      for (const repo of dev.detail || []) {
        devInfo.pullRequests += (repo.pullRequests || []).length;
        devInfo.commits += (repo.commits || []).length;
        devInfo.branches += (repo.branches || []).length;
      }
    } catch (e) {
      // No dev info from this source — panel still renders everything else.
    }
  }
  return devInfo;
}

export async function getIssueContext({ payload }) {
  const { issueKey } = payload;
  if (!issueKey) throw new Error('getIssueContext needs issueKey.');

  const res = await api
    .asApp()
    .requestJira(
      route`/rest/api/3/issue/${issueKey}?fields=status,assignee,duedate,priority,issuelinks,summary,fixVersions`
    );
  if (!res.ok) throw new Error(`Issue ${issueKey} not found (${res.status}).`);
  const issue = await res.json();
  const f = issue.fields || {};

  const blockers = blockersOf(issue);
  const blockedByOpen = blockers.filter((b) => !b.done);

  return {
    key: issue.key,
    summary: f.summary || '',
    status: f.status?.name || '',
    assignee: f.assignee?.displayName || null,
    overdue: isOverdue(issue),
    dueDate: f.duedate || null,
    priority: f.priority?.name || null,
    fixVersions: (f.fixVersions || []).map((v) => v.name),
    blockers,
    blockedByOpen: blockedByOpen.length,
    devInfo: await fetchDevInfo(issue.id),
    verdict:
      blockedByOpen.length > 0
        ? `Blocked by ${blockedByOpen.length} open issue(s) — resolve those first.`
        : !f.assignee
          ? 'No owner — assign someone before this can move.'
          : isOverdue(issue)
            ? 'Past its due date — re-plan or escalate.'
            : 'No blockers on this issue.',
  };
}
