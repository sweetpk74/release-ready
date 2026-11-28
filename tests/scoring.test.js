// Unit tests for Release Ready scoring (src/scoring.js).
// Pure functions only — no Forge, no network. Run: node --test tests/
// (also wired as `npm test` in package.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_RISKS_PER_CATEGORY,
  blockersOf,
  computeReadiness,
  isBlockedByOpenIssue,
  isOverdue,
  verdictForScore,
} from '../src/scoring.js';

// --- Fixture builders (Jira REST issue shape) -------------------------------

function makeIssue(key, opts = {}) {
  const {
    done = false,
    assignee = 'Alice',
    duedate = null,
    links = [],
    summary = `Summary of ${key}`,
  } = opts;
  return {
    key,
    fields: {
      summary,
      status: {
        name: done ? 'Done' : 'In Progress',
        statusCategory: { key: done ? 'done' : 'indeterminate' },
      },
      assignee: assignee ? { displayName: assignee } : null,
      duedate,
      issuelinks: links,
    },
  };
}

// A "Blocks" link whose inward issue blocks this issue.
function blocksLink(inwardKey, inwardDone = false) {
  return {
    type: { name: 'Blocks' },
    inwardIssue: {
      key: inwardKey,
      fields: {
        summary: `Blocking ${inwardKey}`,
        status: {
          name: inwardDone ? 'Done' : 'To Do',
          statusCategory: { key: inwardDone ? 'done' : 'new' },
        },
      },
    },
  };
}

const VERSION = { id: '10001', name: 'v1.0', released: false };

// --- isOverdue ---------------------------------------------------------------

test('isOverdue: no due date is never overdue', () => {
  assert.equal(isOverdue(makeIssue('A-1')), false);
});

test('isOverdue: past due date is overdue, future is not, bad date is not', () => {
  const now = new Date('2026-11-28T12:00:00Z');
  assert.equal(isOverdue(makeIssue('A-1', { duedate: '2026-11-01' }), now), true);
  assert.equal(isOverdue(makeIssue('A-2', { duedate: '2026-12-15' }), now), false);
  assert.equal(isOverdue(makeIssue('A-3', { duedate: 'not-a-date' }), now), false);
});

// --- isBlockedByOpenIssue ----------------------------------------------------

test('isBlockedByOpenIssue: no links means not blocked', () => {
  assert.equal(isBlockedByOpenIssue(makeIssue('A-1')), false);
});

test('isBlockedByOpenIssue: Blocks link to an open issue blocks', () => {
  assert.equal(isBlockedByOpenIssue(makeIssue('A-1', { links: [blocksLink('B-1')] })), true);
});

test('isBlockedByOpenIssue: Blocks link to a done issue does not block', () => {
  assert.equal(
    isBlockedByOpenIssue(makeIssue('A-1', { links: [blocksLink('B-1', true)] })),
    false
  );
});

test('isBlockedByOpenIssue: other link types and outward-only links do not block', () => {
  const relates = { type: { name: 'Relates' }, inwardIssue: blocksLink('B-1').inwardIssue };
  assert.equal(isBlockedByOpenIssue(makeIssue('A-1', { links: [relates] })), false);
  const outwardOnly = { type: { name: 'Blocks' }, outwardIssue: blocksLink('B-1').inwardIssue };
  assert.equal(isBlockedByOpenIssue(makeIssue('A-1', { links: [outwardOnly] })), false);
});

test('blockersOf: lists blockers with status and done flag', () => {
  const issue = makeIssue('A-1', { links: [blocksLink('B-1'), blocksLink('B-2', true)] });
  assert.deepEqual(blockersOf(issue), [
    { key: 'B-1', summary: 'Blocking B-1', status: 'To Do', done: false },
    { key: 'B-2', summary: 'Blocking B-2', status: 'Done', done: true },
  ]);
});

// --- verdict thresholds ------------------------------------------------------

test('verdictForScore: boundaries 90 / 70 and empty version', () => {
  assert.match(verdictForScore(100, 5), /Ready to ship/);
  assert.match(verdictForScore(90, 5), /Ready to ship/);
  assert.match(verdictForScore(89, 5), /Almost ready/);
  assert.match(verdictForScore(70, 5), /Almost ready/);
  assert.match(verdictForScore(69, 5), /Not ready/);
  assert.match(verdictForScore(0, 5), /Not ready/);
  assert.match(verdictForScore(0, 0), /No issues in this version yet/);
});

// --- computeReadiness ---------------------------------------------------------

test('computeReadiness: empty version scores 0 with a no-issues verdict', () => {
  const r = computeReadiness([], VERSION);
  assert.equal(r.score, 0);
  assert.equal(r.total, 0);
  assert.equal(r.done, 0);
  assert.equal(r.open, 0);
  assert.deepEqual(
    r.breakdown.map((b) => b.points),
    [0, 0, 0, 0]
  );
  assert.deepEqual(r.risks, []);
  assert.match(r.verdict, /No issues in this version yet/);
});

test('computeReadiness: all done scores 100 with no risks', () => {
  const issues = [makeIssue('A-1', { done: true }), makeIssue('A-2', { done: true })];
  const r = computeReadiness(issues, VERSION);
  assert.equal(r.score, 100);
  assert.equal(r.done, 2);
  assert.equal(r.open, 0);
  assert.deepEqual(
    r.breakdown.map((b) => b.points),
    [40, 25, 15, 20]
  );
  assert.deepEqual(r.risks, []);
  assert.match(r.verdict, /Ready to ship/);
});

test('computeReadiness: mixed version deducts each category and names the risks', () => {
  const issues = [
    makeIssue('A-1', { done: true }),
    makeIssue('A-2', { done: true }),
    // Blocked by an open issue.
    makeIssue('A-3', { links: [blocksLink('B-1')] }),
    // No assignee.
    makeIssue('A-4', { assignee: null }),
    // Past due date.
    makeIssue('A-5', { duedate: '2026-11-01' }),
    // Clean open issue.
    makeIssue('A-6', { duedate: '2099-06-01' }),
  ];
  const r = computeReadiness(issues, VERSION);
  // done 2/6 -> round(2/6*40) = 13; blockers 3/4 -> round(3/4*25) = 19;
  // assigned 3/4 -> round(75/100*15) = 11; overdue 3/4 -> round(75/100*20) = 15.
  assert.equal(r.score, 13 + 19 + 11 + 15);
  assert.equal(r.total, 6);
  assert.equal(r.done, 2);
  assert.equal(r.open, 4);
  assert.deepEqual(
    r.breakdown.map((b) => b.detail),
    ['2/6 done', '1 blocked', '1 unassigned', '1 overdue']
  );
  assert.deepEqual(r.risks, [
    { key: 'A-3', summary: 'Summary of A-3', reason: 'Blocked by an open issue' },
    { key: 'A-4', summary: 'Summary of A-4', reason: 'No assignee' },
    { key: 'A-5', summary: 'Summary of A-5', reason: 'Past due date' },
  ]);
  assert.match(r.verdict, /Not ready/);
});

test('computeReadiness: done is decided by status category, not status name', () => {
  // Status named "Done" but in a non-done category must NOT count as done.
  const tricky = makeIssue('A-1');
  tricky.fields.status = { name: 'Done', statusCategory: { key: 'indeterminate' } };
  const r = computeReadiness([tricky], VERSION);
  assert.equal(r.done, 0);
  assert.equal(r.open, 1);
});

test('computeReadiness: risk list caps at 20 per category', () => {
  const issues = Array.from({ length: 21 }, (_, i) =>
    makeIssue(`A-${i + 1}`, { links: [blocksLink(`B-${i + 1}`)] })
  );
  const r = computeReadiness(issues, VERSION);
  const blockedRisks = r.risks.filter((x) => x.reason === 'Blocked by an open issue');
  assert.equal(blockedRisks.length, MAX_RISKS_PER_CATEGORY);
  assert.equal(r.risks.length, MAX_RISKS_PER_CATEGORY);
  // All 21 open and blocked: done 0, blockers 0, assigned 15, overdue 20.
  assert.equal(r.score, 35);
});

test('computeReadiness: passes the version through, including released flag', () => {
  const r = computeReadiness([makeIssue('A-1', { done: true })], {
    id: '7',
    name: 'v2.0',
    released: true,
  });
  assert.deepEqual(r.version, { id: '7', name: 'v2.0', released: true });
});

test('computeReadiness: issue with every problem at once appears once per reason', () => {
  const bad = makeIssue('A-1', {
    assignee: null,
    duedate: '2026-01-01',
    links: [blocksLink('B-1')],
  });
  const r = computeReadiness([bad], VERSION);
  assert.equal(r.risks.length, 3);
  assert.deepEqual(
    r.risks.map((x) => x.reason),
    ['Blocked by an open issue', 'No assignee', 'Past due date']
  );
});
