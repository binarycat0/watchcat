import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { ActionButton, CIPill, Empty, PagerBar, Pill, SettingsLink, Tabs, TrackIcon, trackLabel, Time, useServerPage, useToast } from '../components';
import { ago, human, prRef, tracking } from '../format';
import type { AgentSession, CIRun, PRDetail, PRSession, RuleInfo, Snapshot } from '../types';
import { TaskTable } from './Tasks';
import { WatchActions } from '../WatchActions';

type Tab = 'ci' | 'automations' | 'history' | 'tasks';

export function PRPage() {
  const id = Number(useParams().id);
  const pr = useQuery({ queryKey: ['pr', id], queryFn: () => api.pr(id) });
  const rules = useQuery({ queryKey: ['rules', id], queryFn: () => api.rules(id) });
  const runs = useQuery({ queryKey: ['ci-runs', id], queryFn: () => api.ciRuns(id) });
  const [params, setParams] = useSearchParams();
  const tab = (['ci', 'automations', 'history', 'tasks'].includes(params.get('tab') ?? '') ? params.get('tab') : 'ci') as Tab;
  const navigate = useNavigate();

  if (pr.isError) return <Empty>{(pr.error as Error).message}</Empty>;
  if (!pr.data) return null;
  const p = pr.data;
  const s = p.snapshot;
  const ws = tracking(p);

  return (
    <>
      <div className="muted small"><Link to="/">Pull requests</Link> /</div>
      <div className="pr-head">
        <div className="pr-title">
          <h1><a className="title-link" href={p.url} target="_blank" rel="noopener">{s?.title || prRef(p)}</a>{s?.title && <> <span className="pr-num">#{p.number}</span></>}</h1>
          <span className="muted small track-name">
            <TrackIcon state={ws} />
            <span>
              {trackLabel[ws]} · checked <Time ts={p.last_checked}>{ago(p.last_checked)}</Time>
              {ws === 'active' && <>, next <Time ts={p.next_check}>{ago(p.next_check)}</Time></>}
            </span>
          </span>
        </div>
        <WatchActions p={p} variant="menu" onRemoved={() => navigate('/')} />
      </div>
      {(s?.head_ref || p.agent_worktree) && (
        <div className="pr-meta">
          {s?.head_ref && (
            <span className="branches mono" title={`${s.head_ref} into ${s.base_ref ?? ''}`}>
              {s.base_ref && <><span className="branch">{s.base_ref}</span> ← </>}
              <span className="branch">{s.head_ref}</span>
            </span>
          )}
          {p.agent_worktree && (
            <span className="worktree mono" title={`Worktree of agent session ${p.agent_session ?? ''}`}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M1.75 2A1.75 1.75 0 0 0 0 3.75v8.5C0 13.22.78 14 1.75 14h12.5A1.75 1.75 0 0 0 16 12.25v-7A1.75 1.75 0 0 0 14.25 3.5H7.5l-1.2-1.1a1.75 1.75 0 0 0-1.2-.4H1.75Zm-.25 1.75a.25.25 0 0 1 .25-.25h3.35a.25.25 0 0 1 .17.07L6.6 4.8a.75.75 0 0 0 .5.2h7.15a.25.25 0 0 1 .25.25v7a.25.25 0 0 1-.25.25H1.75a.25.25 0 0 1-.25-.25v-8.5Z" /></svg>
              <span className="sr-only">Worktree: </span>{p.agent_worktree}
            </span>
          )}
        </div>
      )}
      <div className="pr-sub">
        <Pill status={p.status} />
        <CIPill ci={p.ci_status} title={p.ci_summary} />
      </div>

      <h2>Current state</h2>
      {s ? <Facts s={s} /> : <Empty>Not checked yet.</Empty>}

      {!!s?.failed_checks?.length && (<>
        <div className="section-head">
          <h2>Failed checks</h2>
          <ActionButton fn={() => api.retrigger(id)} ok="Retrigger queued; see the Tasks tab">Retrigger failed</ActionButton>
        </div>
        <ul className="list">{s.failed_checks.map((c) => <li key={c.name}>{c.url ? <a href={c.url} target="_blank" rel="noopener">{c.name}</a> : c.name}</li>)}</ul>
      </>)}
      {!!s?.pending_checks?.length && (<>
        <h2>Pending checks</h2>
        <ul className="list">{s.pending_checks.map((n) => <li key={n}>{n}</li>)}</ul>
      </>)}

      <div className="tab-block">
        <Tabs<Tab>
          active={tab}
          onChange={(t) => setParams(t === 'ci' ? {} : { tab: t }, { replace: true })}
          tabs={[
            { key: 'ci', label: <>CI runs{runs.data?.length ? <span className="tab-note"> · {runs.data.length}</span> : null}</> },
            { key: 'automations', label: <>Automations{p.agent_session ? <span className="tab-note"> · agent linked</span> : null}</> },
            { key: 'history', label: 'History' },
            { key: 'tasks', label: 'Tasks' },
          ]}
        />
        <div className="tab-panel" role="tabpanel">
          {tab === 'history' && <History id={id} />}
          {tab === 'ci' && (runs.data?.length ? <CIRuns runs={runs.data} head={s?.head_sha} /> : <Empty>No CI runs recorded yet.</Empty>)}
          {tab === 'tasks' && <PRTasks id={id} />}
          {tab === 'automations' && (<>
            <h3>AI agent session</h3>
            <AgentSection p={p} rules={rules.data} />
            {!!p.sessions?.length && <SessionHistory sessions={p.sessions} />}
            {rules.data && <Rules rules={rules.data} />}
          </>)}
        </div>
      </div>
    </>
  );
}

const PAGE_SIZE = 20;

function History({ id }: { id: number }) {
  const { rows, pager } = useServerPage(['events', id], (limit, offset) => api.events(id, limit, offset), PAGE_SIZE);
  if (!rows) return null;
  if (!rows.length) return <Empty>No history yet.</Empty>;
  return (<>
    <table>
      <thead><tr><th>When</th><th>Event</th><th>Details</th></tr></thead>
      <tbody>{rows.map((e) => (
        <tr key={e.id}>
          <td className="nowrap"><Time ts={e.created_at}>{ago(e.created_at)}</Time></td>
          <td><Pill status={e.kind === 'ci_failed' || e.kind === 'conflict' ? 'error' : 'unknown'} label={e.kind} /></td>
          <td>{e.message}</td>
        </tr>
      ))}</tbody>
    </table>
    <PagerBar {...pager} />
  </>);
}

function PRTasks({ id }: { id: number }) {
  const { rows, pager } = useServerPage(['tasks', 'pr', id], (limit, offset) => api.tasks({ pr: id, limit, offset }), PAGE_SIZE);
  if (!rows) return null;
  return (<>
    <TaskTable tasks={rows} />
    <PagerBar {...pager} />
  </>);
}

/** What the title rows don't already say: review, merge readiness, commits, dates. */
function Facts({ s }: { s: Snapshot }) {
  const review: Record<string, string> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes requested', REVIEW_REQUIRED: 'review required' };
  const mergeable: Record<string, string> = { MERGEABLE: 'yes', CONFLICTING: 'no, merge conflict', UNKNOWN: 'unknown' };
  const rows: [string, ReactNode][] = [
    ['Review', review[s.review_decision] || 'none'],
    ['Unresolved threads', s.unresolved_threads ? <span className="bad">{s.unresolved_threads}</span> : '0'],
    ['Mergeable', s.mergeable === 'CONFLICTING' ? <span className="bad">{mergeable.CONFLICTING}</span> : mergeable[s.mergeable] || (s.mergeable || '–').toLowerCase()],
    ['Pending checks', String(s.pending_checks?.length ?? 0)],
    ['Head commit', <span className="mono">{(s.head_sha || '').slice(0, 7) || '–'}</span>],
  ];
  if (s.auto_merge !== undefined) rows.push(['Auto-merge', s.auto_merge ? 'on' : 'off']);
  if (s.opened_at) rows.push(['Opened', <Time ts={s.opened_at}>{ago(s.opened_at)}</Time>]);
  if (s.merged_at) rows.push(['Merged', <Time ts={s.merged_at}>{ago(s.merged_at)}</Time>]);
  else if (s.closed_at) rows.push(['Closed', <Time ts={s.closed_at}>{ago(s.closed_at)}</Time>]);
  return (
    <div className="table-scroll">
      <table className="state-row">
        <thead><tr>{rows.map(([k]) => <th key={k}>{k}</th>)}</tr></thead>
        <tbody><tr>{rows.map(([k, v]) => <td key={k}>{v}</td>)}</tr></tbody>
      </table>
    </div>
  );
}

/** Sessions that mention this PR's repo or number first. */
function sortSessions(list: AgentSession[], p: PRDetail) {
  const score = (s: AgentSession) => {
    const text = `${s.title} ${s.directory}`.toLowerCase();
    return (text.includes(p.repo.toLowerCase()) ? 2 : 0) + (text.includes(String(p.number)) ? 1 : 0);
  };
  return [...list].sort((a, b) => score(b) - score(a));
}

function AgentSection({ p, rules }: { p: PRDetail; rules?: RuleInfo[] }) {
  // Listing shells out to opencode, so cache it for 30s and don't poll.
  const sessions = useQuery({ queryKey: ['agent-sessions'], queryFn: api.agentSessions, staleTime: 30000, refetchInterval: false, retry: false });
  const [session, setSession] = useState('');
  const toast = useToast();
  const qc = useQueryClient();
  const bind = useMutation({
    mutationFn: (s: string) => api.bindAgent(p.id, s),
    onSuccess: (r, s) => {
      setSession('');
      toast(!s ? 'Unlinked' : r?.previous && r.previous !== s ? `Reassigned from ${r.previous} to ${s}` : 'Linked to ' + s);
    },
    onError: (e: Error) => toast(e.message, true),
    onSettled: () => qc.invalidateQueries(),
  });
  const s = p.snapshot;
  const mode = (rule: string) => rules?.find((r) => r.name === rule)?.mode || 'off';

  return (<>
    {p.agent_session && (
      <p>Prompts go to opencode session <span className="mono">{p.agent_session}</span> in <span className="mono">{p.agent_worktree || '?'}</span></p>
    )}
    <form className="toolbar" onSubmit={(e) => { e.preventDefault(); if (session.trim()) bind.mutate(session.trim()); }}>
      <input list="sessions" value={session} onChange={(e) => setSession(e.target.value)} autoComplete="off" aria-label="opencode session"
        placeholder={sessions.isError ? 'opencode session ID (ses_...)' : 'Pick or type an opencode session'} />
      <datalist id="sessions">
        {sortSessions(sessions.data ?? [], p).map((x) => <option key={x.id} value={x.id}>{`${x.title || '(untitled)'} · ${x.directory}`}</option>)}
      </datalist>
      <button disabled={bind.isPending}>{p.agent_session ? 'Change' : 'Link'}</button>
      {p.agent_session && <button type="button" className="danger" onClick={() => bind.mutate('')}>Unlink</button>}
    </form>
    {sessions.isError && <p className="muted small">Couldn't list opencode sessions: {(sessions.error as Error).message}</p>}
    {p.agent_session && s && (
      <div className="toolbar">
        {s.ci === 'failure' && <PromptButton id={p.id} rule="ci_failed" what="CI failure" mode={mode('ci_failed')} />}
        {s.unresolved_threads > 0 && <PromptButton id={p.id} rule="review_threads" what="review threads" mode={mode('review_threads')} />}
      </div>
    )}
  </>);
}

/** Every session the PR has been linked to, the current one first. */
function SessionHistory({ sessions }: { sessions: PRSession[] }) {
  return (<>
    <h3>Session history</h3>
    <div className="table-scroll">
      <table>
        <thead><tr><th>Session</th><th className="hide-sm">Worktree</th><th>Linked</th><th>Unlinked</th><th>Prompts</th></tr></thead>
        <tbody>{sessions.map((x) => (
          <tr key={x.session}>
            <td><span className="mono">{x.session}</span>{x.current && <span className="muted small"> · current</span>}</td>
            <td className="hide-sm mono small">{x.worktree || '–'}</td>
            <td className="nowrap"><Time ts={x.last_linked}>{ago(x.last_linked)}</Time></td>
            <td className="nowrap">{x.unlinked ? <Time ts={x.unlinked}>{ago(x.unlinked)}</Time> : <span className="muted">–</span>}</td>
            <td>{x.prompts}{x.last_prompt && <span className="muted small"> · last <Time ts={x.last_prompt}>{ago(x.last_prompt)}</Time></span>}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
    <p className="muted small">Linking another session reassigns the PR: follow-up prompts go to the new session, and earlier ones stay listed here.</p>
  </>);
}

/** Manual prompts follow the matching rule's mode, and the label says so. */
function PromptButton({ id, rule, what, mode }: { id: number; rule: string; what: string; mode: string }) {
  return (
    <ActionButton fn={() => api.promptAgent(id, rule)}
      ok={(r) => (r as { dry_run: boolean })?.dry_run
        ? 'Dry-run: prompt built, not sent (see the Tasks tab). Switch the rule to "on" in Config › Workflow rules to send.'
        : 'Prompt queued; see the Tasks tab for the result'}>
      {mode === 'on' ? `Send ${what} to agent` : `Preview ${what} prompt (${mode}, not sent)`}
    </ActionButton>
  );
}

/**
 * CI runs as one row per job, however many commits the PR went through: the
 * latest run's result and duration, then a strip with a mark per run (oldest
 * left), split by commit. Hovering a mark tells the commit, result and time.
 */
function CIRuns({ runs, head }: { runs: CIRun[]; head?: string }) {
  const duration = (r: CIRun) => r.completed_at
    ? human((new Date(r.completed_at).getTime() - new Date(r.started_at).getTime()) / 1000)
    : `running for ${human((Date.now() - new Date(r.started_at).getTime()) / 1000)}`;
  const byJob = new Map<string, CIRun[]>(); // runs arrive newest first
  for (const r of runs) byJob.set(r.name, [...(byJob.get(r.name) ?? []), r]);
  const commits = new Set(runs.map((r) => r.head_sha)).size;
  // Jobs on the current commit first, failing ones on top; the rest after.
  const rank = (rs: CIRun[]) => (rs[0].head_sha === head ? 0 : 2) + (rs[0].result === 'failure' ? 0 : 1);
  const jobs = [...byJob.entries()].sort(([a, x], [b, y]) => rank(x) - rank(y) || a.localeCompare(b));
  return (<>
    <p className="muted small">{runs.length} runs over {commits} {commits === 1 ? 'commit' : 'commits'}; one row per job, newest result first.</p>
    <div className="table-scroll">
      <table>
        <thead><tr><th>Job</th><th>Latest</th><th className="hide-sm">History <span className="muted">(oldest first)</span></th></tr></thead>
        <tbody>{jobs.map(([name, rs]) => {
          const last = rs[0];
          const stale = last.head_sha !== head;
          return (
            <tr key={name}>
              <td>
                {last.url ? <a href={last.url} target="_blank" rel="noopener">{name}</a> : name}
                <div className="show-sm"><RunStrip runs={[...rs].reverse()} duration={duration} /></div>
              </td>
              <td>
                <Pill status={last.result || 'running'} /> <span className="muted small nowrap">{duration(last)}</span>
                {stale && <div className="muted small">on <span className="mono">{last.head_sha.slice(0, 7)}</span>, not the current commit</div>}
              </td>
              <td className="hide-sm"><RunStrip runs={[...rs].reverse()} duration={duration} /></td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  </>);
}

/** A mark per run, oldest first, with a gap where the commit changes. */
function RunStrip({ runs, duration }: { runs: CIRun[]; duration: (r: CIRun) => string }) {
  return (
    <span className="run-strip">
      {runs.map((r, i) => {
        const result = r.result || 'running';
        const tip = `${r.head_sha.slice(0, 7)} · ${result} · ${duration(r)} · ${new Date(r.started_at).toLocaleString()}`;
        const cls = `run-mark ${result === 'failure' ? 'fail' : result === 'running' ? 'running' : result === 'success' ? 'ok' : 'other'}` +
          (i > 0 && runs[i - 1].head_sha !== r.head_sha ? ' new-commit' : '');
        return r.url
          ? <a key={r.id} className={cls} href={r.url} target="_blank" rel="noopener" title={tip} aria-label={tip} />
          : <span key={r.id} className={cls} title={tip} aria-label={tip} />;
      })}
    </span>
  );
}

function Rules({ rules }: { rules: RuleInfo[] }) {
  return (<>
    <h3>Workflow rules</h3>
    <table>
      <thead><tr><th>Rule</th><th>Mode</th><th>Matches now</th><th className="hide-sm">Last fired</th></tr></thead>
      <tbody>{rules.map((r) => (
        <tr key={r.name}>
          <td><span className="mono">{r.name}</span><div className="muted small">{r.action}</div></td>
          <td><Pill status={r.mode || 'off'} /></td>
          <td>{r.matches ? <Pill status="warn" label="yes" /> : <span className="muted">no</span>}</td>
          <td className="hide-sm">{r.last_run
            ? <><Time ts={r.last_run.created_at}>{ago(r.last_run.created_at)}</Time> <span className="muted small">({r.last_run.mode})</span></>
            : <span className="muted">never</span>}</td>
        </tr>
      ))}</tbody>
    </table>
    <p className="muted small">A rule fires once per PR state (new commit, new failures or threads). Change modes on the <SettingsLink page="config" tab="rules" /> page.</p>
  </>);
}
