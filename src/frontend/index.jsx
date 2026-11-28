import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Heading,
  Lozenge,
  Select,
  Spinner,
  Stack,
  Text,
  Textfield,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

// ---------------------------------------------------------------------------
// Issue context panel (jira:issuePanel): blockers, owner, due date, releases,
// linked dev work (PRs / commits / branches) and a one-line verdict.
// ---------------------------------------------------------------------------

function IssuePanel() {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key;
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!issueKey) return;
    invoke('getIssueContext', { issueKey })
      .then(setData)
      .catch((e) => setError(String(e?.message || e)));
  }, [issueKey]);

  if (error) return <Text>Could not load issue context: {error}</Text>;
  if (!data) return <Spinner size="medium" label="Loading Release Ready…" />;

  return (
    <Stack space="space.200">
      <Heading as="h3">Release Ready — {data.key}</Heading>
      <Text>{data.verdict}</Text>
      <Text>
        Status: {data.status}
        {data.priority ? ` · Priority: ${data.priority}` : ''} · Owner:{' '}
        {data.assignee || 'Unassigned'}
      </Text>
      {data.dueDate && (
        <Text>
          Due: {data.dueDate}
          {data.overdue ? ' — OVERDUE' : ''}
        </Text>
      )}
      {data.fixVersions.length > 0 && <Text>Release: {data.fixVersions.join(', ')}</Text>}
      <Text>
        Linked pull requests: {data.devInfo.pullRequests} · Commits:{' '}
        {data.devInfo.commits} · Branches: {data.devInfo.branches} · Blocked by{' '}
        {data.blockedByOpen} open issue(s)
      </Text>
      {data.blockers.length > 0 && (
        <Stack space="space.200">
          <Text>Blocking issues:</Text>
          {data.blockers.map((b) => (
            <Text key={b.key}>
              {b.done ? '✓' : '✗'} {b.key} — {b.summary} ({b.status})
            </Text>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Release Readiness Score (jira:projectPage): pick a version, get a 0–100
// score from live Jira data, the points breakdown, and the fix-these-first
// list naming the exact issues behind every lost point.
// ---------------------------------------------------------------------------

function verdictBadge(result) {
  if (result.total === 0) return { appearance: 'default', label: 'NO ISSUES' };
  if (result.score >= 90) return { appearance: 'success', label: 'READY' };
  if (result.score >= 70) return { appearance: 'inprogress', label: 'ALMOST READY' };
  return { appearance: 'removed', label: 'NOT READY' };
}

function ProjectPage() {
  const context = useProductContext();
  // The project page context usually carries the project key already.
  const [projectKey, setProjectKey] = useState(context?.extension?.project?.key || '');
  const [versions, setVersions] = useState(null);
  const [selectedVersion, setSelectedVersion] = useState(null);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [loadingResult, setLoadingResult] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  const loadVersions = async () => {
    setError(null);
    setResult(null);
    setSelectedVersion(null);
    setLoadingVersions(true);
    try {
      setVersions(await invoke('getVersions', { projectKey: projectKey.trim() }));
    } catch (e) {
      setVersions(null);
      setError(String(e?.message || e));
    } finally {
      setLoadingVersions(false);
    }
  };

  const checkReadiness = async () => {
    if (!selectedVersion) return;
    setError(null);
    setLoadingResult(true);
    try {
      setResult(
        await invoke('getReadiness', {
          projectKey: projectKey.trim(),
          versionId: selectedVersion.value,
        })
      );
    } catch (e) {
      setResult(null);
      setError(String(e?.message || e));
    } finally {
      setLoadingResult(false);
    }
  };

  const badge = result ? verdictBadge(result) : null;

  return (
    <Stack space="space.200">
      <Heading as="h2">Release Ready — can we ship this version?</Heading>
      <Text>
        Pick a version to score it. The score is 0–100 from live Jira data — and
        every lost point names the issues behind it.
      </Text>
      <Textfield
        label="Project key (e.g. PROJ)"
        value={projectKey}
        onChange={(e) => setProjectKey(e.target.value)}
      />
      <Button onClick={loadVersions} isDisabled={loadingVersions || !projectKey.trim()}>
        List versions
      </Button>
      {loadingVersions && <Spinner size="medium" label="Loading versions…" />}
      {versions && versions.length === 0 && (
        <Text>This project has no versions yet — create one in Jira first.</Text>
      )}
      {versions && versions.length > 0 && (
        <Select
          placeholder="Pick a version to score"
          options={versions.map((v) => ({
            label: v.released ? `${v.name} (released)` : v.name,
            value: v.id,
          }))}
          value={selectedVersion}
          onChange={setSelectedVersion}
          isDisabled={loadingVersions}
        />
      )}
      <Button
        appearance="primary"
        onClick={checkReadiness}
        isDisabled={!selectedVersion || loadingResult}
      >
        Check readiness
      </Button>
      {loadingResult && <Spinner size="medium" label="Scoring version…" />}
      {error && <Text>Error: {error}</Text>}
      {result && (
        <Stack space="space.200">
          <Heading as="h3">
            {result.version?.name || 'Version'}: {result.score ?? '?'}/100
          </Heading>
          <Lozenge appearance={badge.appearance}>{badge.label}</Lozenge>
          <Text>{result.verdict}</Text>
          {result.version?.released && (
            <Text>This version is already released — the score is a record of how it shipped.</Text>
          )}
          <Text>
            {result.done ?? 0}/{result.total ?? 0} issues done · {result.open ?? 0} still open
          </Text>
          {(result.breakdown || []).map((b) => (
            <Text key={b.label}>
              {b.label}: {b.points}/{b.max} — {b.detail}
            </Text>
          ))}
          {(result.risks || []).length > 0 && (
            <Stack space="space.200">
              <Text>Fix these first:</Text>
              {(result.risks || []).map((r) => (
                <Text key={`${r.key}-${r.reason}`}>
                  {r.key} — {r.summary} ({r.reason})
                </Text>
              ))}
            </Stack>
          )}
        </Stack>
      )}
    </Stack>
  );
}

// Error boundary: without this, any render error unmounts the whole UI Kit
// iframe and the page goes black with no clue what happened (seen live
// 28 Nov 2026 after pressing Check readiness). With it, the error is shown
// as text so it can be diagnosed — and the demo degrades gracefully.
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error: String(error?.message || error) };
  }

  render() {
    if (this.state.error) {
      return (
        <Stack space="space.200">
          <Heading as="h3">Something went wrong showing this page</Heading>
          <Text>{this.state.error}</Text>
          <Text>Refresh the page and try again. If it keeps happening, copy this message.</Text>
        </Stack>
      );
    }
    return this.props.children;
  }
}

const App = () => {
  const context = useProductContext();
  // The same UI bundle serves both modules; the module key decides the view.
  const moduleKey = context?.moduleKey || '';
  if (moduleKey.includes('issue-panel')) return <IssuePanel />;
  return <ProjectPage />;
};

ForgeReconciler.render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
