// ---------------------------------------------------------------------------
// Release Ready — pure scoring logic.
// No Forge imports here, so this module is unit-testable in plain Node.
// The resolvers call computeReadiness() with live Jira data; the tests call
// it with fixtures. Same math, same verdicts, no hardcoded demo.
// ---------------------------------------------------------------------------

export const DONE_CATEGORY = 'done';

// Points budget (sums to 100):
//   Done issues ............ 40  (share of version issues in a Done status)
//   No open blockers ....... 25  (share of open issues not blocked by an open issue)
//   Everything assigned ... 15  (share of open issues with an assignee)
//   Nothing overdue ....... 20  (share of open issues not past their due date)
export const SCORE_WEIGHTS = Object.freeze({
  done: 40,
  blockers: 25,
  assigned: 15,
  overdue: 20,
});

// Verdict thresholds (inclusive lower bounds).
export const VERDICT_READY_AT = 90;
export const VERDICT_ALMOST_AT = 70;

// Max issues listed per risk category in the fix-these-first list.
export const MAX_RISKS_PER_CATEGORY = 20;

export function isOverdue(issue, now = new Date()) {
  const due = issue.fields?.duedate;
  if (!due) return false;
  const d = new Date(due);
  if (Number.isNaN(d.getTime())) return false;
  return d < now;
}

export function isDone(issue) {
  return issue.fields?.status?.statusCategory?.key === DONE_CATEGORY;
}

// True when another, still-open issue blocks this one (Jira "Blocks" link,
// inward direction: the linked issue blocks this issue).
export function isBlockedByOpenIssue(issue) {
  const links = issue.fields?.issuelinks || [];
  return links.some(
    (l) =>
      l.type?.name === 'Blocks' &&
      l.inwardIssue &&
      l.inwardIssue.fields?.status?.statusCategory?.key !== DONE_CATEGORY
  );
}

// The blocking issues of one issue, with their status, for the issue panel.
export function blockersOf(issue) {
  return (issue.fields?.issuelinks || [])
    .filter((l) => l.type?.name === 'Blocks' && l.inwardIssue)
    .map((l) => ({
      key: l.inwardIssue.key,
      summary: l.inwardIssue.fields?.summary || '',
      status: l.inwardIssue.fields?.status?.name || '',
      done: l.inwardIssue.fields?.status?.statusCategory?.key === DONE_CATEGORY,
    }));
}

export function verdictForScore(score, total) {
  if (total === 0) {
    return 'No issues in this version yet — add issues to the version to score it.';
  }
  if (score >= VERDICT_READY_AT) {
    return 'Ready to ship — no material risk in this version.';
  }
  if (score >= VERDICT_ALMOST_AT) {
    return 'Almost ready — clear the risks below, then ship.';
  }
  return 'Not ready — fix the blockers and overdue work first.';
}

// Score a version's issues. `issues` are Jira REST issue objects
// (fields: status, assignee, duedate, issuelinks, summary).
// `version` is { id, name, released }.
// Returns everything the project page renders: score, breakdown, fix list,
// verdict. An empty version scores 0 with an explicit "no issues" verdict.
export function computeReadiness(issues, version) {
  const total = issues.length;
  const open = issues.filter((i) => !isDone(i));
  const doneCount = total - open.length;
  const blocked = open.filter(isBlockedByOpenIssue);
  const unassigned = open.filter((i) => !i.fields?.assignee);
  const overdue = open.filter((i) => isOverdue(i));

  const pct = (n, d) => (d === 0 ? 100 : Math.round((n / d) * 100));

  let doneScore = 0;
  let blockerScore = 0;
  let assignScore = 0;
  let overdueScore = 0;
  if (total > 0) {
    doneScore = Math.round((doneCount / total) * SCORE_WEIGHTS.done);
    blockerScore =
      open.length === 0
        ? SCORE_WEIGHTS.blockers
        : Math.round(((open.length - blocked.length) / open.length) * SCORE_WEIGHTS.blockers);
    assignScore = Math.round(
      (pct(open.length - unassigned.length, open.length) / 100) * SCORE_WEIGHTS.assigned
    );
    overdueScore = Math.round(
      (pct(open.length - overdue.length, open.length) / 100) * SCORE_WEIGHTS.overdue
    );
  }
  const score = doneScore + blockerScore + assignScore + overdueScore;

  const riskList = (list, reason) =>
    list.slice(0, MAX_RISKS_PER_CATEGORY).map((i) => ({
      key: i.key,
      summary: i.fields?.summary || '',
      reason,
    }));

  return {
    version: { id: version.id, name: version.name, released: !!version.released },
    total,
    done: doneCount,
    open: open.length,
    score,
    breakdown: [
      {
        label: 'Issues done',
        points: doneScore,
        max: SCORE_WEIGHTS.done,
        detail: `${doneCount}/${total} done`,
      },
      {
        label: 'No open blockers',
        points: blockerScore,
        max: SCORE_WEIGHTS.blockers,
        detail: `${blocked.length} blocked`,
      },
      {
        label: 'Everything assigned',
        points: assignScore,
        max: SCORE_WEIGHTS.assigned,
        detail: `${unassigned.length} unassigned`,
      },
      {
        label: 'Nothing overdue',
        points: overdueScore,
        max: SCORE_WEIGHTS.overdue,
        detail: `${overdue.length} overdue`,
      },
    ],
    risks: [
      ...riskList(blocked, 'Blocked by an open issue'),
      ...riskList(unassigned, 'No assignee'),
      ...riskList(overdue, 'Past due date'),
    ],
    verdict: verdictForScore(score, total),
  };
}
