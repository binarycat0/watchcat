import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { WatchActions } from '../WatchActions';
import { api } from '../api';
import { CIPill, Empty, Pill, Time, TrackIcon, trackLabel, useToast } from '../components';
import { TRACKING, ago, needsAttention, prOpened, prRef, prUpdated, prURL, repoKey, repoName, tracking } from '../format';
import type { PR } from '../types';

type Filter = 'all' | 'attention';
type Sort = 'updated' | 'created';
type Dir = 'desc' | 'asc';

/** How the list is filtered and sorted; kept in this browser between visits. */
interface View {
  repo: string | null; // repoKey, null = all repositories
  hidden: string[]; // PR statuses not shown
  hiddenCI: string[]; // CI statuses not shown
  hiddenTracking: string[]; // tracking states not shown
  filter: Filter;
  sort: Sort;
  dir: Dir;
}

const DEFAULT_VIEW: View = { repo: null, hidden: [], hiddenCI: [], hiddenTracking: [], filter: 'all', sort: 'updated', dir: 'desc' };
const VIEW_KEY = 'watchcat.prs.view';

// PR statuses in the order the sidebar lists them: open ones by urgency, then finished.
const STATUS_ORDER = [
  'conflict', 'error', 'changes_requested', 'unresolved_comments', 'draft', 'open', 'approved', 'unknown',
  'merged', 'closed',
];
// CI statuses, the same way.
const CI_ORDER = ['failure', 'pending', 'success', 'none', 'unknown'];
const FINISHED = ['merged', 'closed'];

function loadView(): View {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}');
    const strings = (a: unknown) => (Array.isArray(a) ? a.filter((s): s is string => typeof s === 'string') : []);
    return {
      repo: typeof v.repo === 'string' ? v.repo : null,
      hidden: strings(v.hidden),
      hiddenCI: strings(v.hiddenCI),
      hiddenTracking: strings(v.hiddenTracking),
      filter: ['all', 'attention'].includes(v.filter) ? v.filter : DEFAULT_VIEW.filter,
      sort: ['updated', 'created'].includes(v.sort) ? v.sort : DEFAULT_VIEW.sort,
      dir: ['desc', 'asc'].includes(v.dir) ? v.dir : DEFAULT_VIEW.dir,
    };
  } catch {
    return DEFAULT_VIEW;
  }
}

function useView() {
  const [view, setView] = useState<View>(loadView);
  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify(view));
    } catch {
      // Storage full or disabled: the view still works for this visit.
    }
  }, [view]);
  const update = (patch: Partial<View>) => setView((v) => ({ ...v, ...patch }));
  return [view, update] as const;
}

const byOrder = (order: string[]) => (a: string, b: string) => {
  const ia = order.indexOf(a), ib = order.indexOf(b);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
};

const countBy = (prs: PR[], key: (p: PR) => string) => {
  const m = new Map<string, number>();
  for (const p of prs) m.set(key(p), (m.get(key(p)) ?? 0) + 1);
  return m;
};

export function PRsPage() {
  const prs = useQuery({ queryKey: ['prs'], queryFn: api.prs });
  const [view, update] = useView();
  const [showFilters, setShowFilters] = useState(false); // narrow screens only
  const list = prs.data ?? [];

  // A saved repository that is no longer watched falls back to all.
  const repos = new Map<string, { name: string; count: number }>();
  for (const p of list) {
    const r = repos.get(repoKey(p)) ?? { name: repoName(p), count: 0 };
    r.count++;
    repos.set(repoKey(p), r);
  }
  const repo = view.repo && repos.has(view.repo) ? view.repo : null;
  const inRepo = list.filter((p) => !repo || repoKey(p) === repo);

  // Each list counts the PRs the other lists let through, so the numbers
  // match what turning a value on would show.
  const passes = (p: PR, skip: 'status' | 'ci' | 'tracking') =>
    (skip === 'status' || !view.hidden.includes(p.status)) &&
    (skip === 'ci' || !view.hiddenCI.includes(p.ci_status)) &&
    (skip === 'tracking' || !view.hiddenTracking.includes(tracking(p)));
  const statusCounts = countBy(inRepo.filter((p) => passes(p, 'status')), (p) => p.status);
  const ciCounts = countBy(inRepo.filter((p) => passes(p, 'ci')), (p) => p.ci_status);
  const trackingCounts = countBy(inRepo.filter((p) => passes(p, 'tracking')), tracking);
  // Hidden statuses stay listed with 0 so they can be turned back on.
  const statuses = [...new Set([...countBy(inRepo, (p) => p.status).keys(), ...view.hidden])].sort(byOrder(STATUS_ORDER));
  const ciStatuses = [...new Set([...countBy(inRepo, (p) => p.ci_status).keys(), ...view.hiddenCI])].sort(byOrder(CI_ORDER));
  const visible = inRepo.filter((p) => passes(p, 'status') && passes(p, 'ci') && passes(p, 'tracking'));

  const counts = {
    all: visible.length,
    attention: visible.filter(needsAttention).length,
  };
  const when = view.sort === 'updated' ? prUpdated : prOpened;
  const shown = visible
    .filter((p) => view.filter === 'all' || needsAttention(p))
    .sort((a, b) => {
      const d = new Date(when(a)).getTime() - new Date(when(b)).getTime();
      return (view.dir === 'asc' ? d : -d) || a.id - b.id;
    });

  const toggle = (list: string[], s: string) => (list.includes(s) ? list.filter((h) => h !== s) : [...list, s]);
  const onlyOpen = FINISHED.every((s) => view.hidden.includes(s)) && view.hidden.length === FINISHED.length;
  const filtered = repo !== null || view.hidden.length > 0 || view.hiddenCI.length > 0 || view.hiddenTracking.length > 0 || view.filter !== 'all';

  const filters = (
    <>
      <section>
        <h2>Repositories</h2>
        <ul className="side-list">
          <li>
            <button className={`side-item ${repo === null ? 'on' : ''}`} onClick={() => update({ repo: null })}>
              <span className="side-name">All repositories</span><span className="side-count">{list.length}</span>
            </button>
          </li>
          {[...repos.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name)).map(([key, r]) => (
            <li key={key}>
              <button className={`side-item ${repo === key ? 'on' : ''}`} title={key}
                onClick={() => update({ repo: repo === key ? null : key })}>
                <span className="side-name">{r.name}</span><span className="side-count">{r.count}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <div className="side-head">
          <h2>Tracking</h2>
          <span className="side-presets">
            <button className={`link ${view.hiddenTracking.length === 0 ? 'on' : ''}`} onClick={() => update({ hiddenTracking: [] })}>All</button>
          </span>
        </div>
        <ul className="side-list">
          {TRACKING.map((s) => (
            <li key={s}>
              <label className="side-item check">
                <input type="checkbox" checked={!view.hiddenTracking.includes(s)} onChange={() => update({ hiddenTracking: toggle(view.hiddenTracking, s) })} />
                <span className="side-name track-name"><TrackIcon state={s} />{trackLabel[s]}</span>
                <span className="side-count">{trackingCounts.get(s) ?? 0}</span>
              </label>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <div className="side-head">
          <h2>Status</h2>
          <span className="side-presets">
            <button className={`link ${view.hidden.length === 0 ? 'on' : ''}`} onClick={() => update({ hidden: [] })}>All</button>
            <button className={`link ${onlyOpen ? 'on' : ''}`} onClick={() => update({ hidden: [...FINISHED] })}>Open only</button>
          </span>
        </div>
        {statuses.length === 0 && <div className="muted small">No PRs yet.</div>}
        <ul className="side-list">
          {statuses.map((s) => (
            <li key={s}>
              <label className="side-item check">
                <input type="checkbox" checked={!view.hidden.includes(s)} onChange={() => update({ hidden: toggle(view.hidden, s) })} />
                <span className="side-name"><Pill status={s} /></span>
                <span className="side-count">{statusCounts.get(s) ?? 0}</span>
              </label>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <div className="side-head">
          <h2>CI</h2>
          <span className="side-presets">
            <button className={`link ${view.hiddenCI.length === 0 ? 'on' : ''}`} onClick={() => update({ hiddenCI: [] })}>All</button>
          </span>
        </div>
        {ciStatuses.length === 0 && <div className="muted small">No PRs yet.</div>}
        <ul className="side-list">
          {ciStatuses.map((s) => (
            <li key={s}>
              <label className="side-item check">
                <input type="checkbox" checked={!view.hiddenCI.includes(s)} onChange={() => update({ hiddenCI: toggle(view.hiddenCI, s) })} />
                <span className="side-name"><CIPill ci={s} /></span>
                <span className="side-count">{ciCounts.get(s) ?? 0}</span>
              </label>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
  const active = (repo !== null ? 1 : 0) + view.hidden.length + view.hiddenCI.length + view.hiddenTracking.length;

  return (
    <div className="prs-page">
      <aside className="prs-side" aria-label="Filters">{filters}</aside>

      <div className="prs-main">
        <h1>Pull requests</h1>
        <div className="toolbar stacked">
          <AddForm />
          <div className="list-controls">
            <div className="chips">
              {(['all', 'attention'] as Filter[]).map((f) => (
                <button key={f} className={`chip ${view.filter === f ? 'on' : ''}`} onClick={() => update({ filter: f })}>
                  {{ all: 'All', attention: 'Needs attention' }[f]} {counts[f]}
                </button>
              ))}
            </div>
            <button type="button" className={`filters-toggle ${showFilters ? 'on' : ''}`} aria-expanded={showFilters}
              onClick={() => setShowFilters(!showFilters)}>
              Filters{active ? ` (${active})` : ''}
            </button>
          </div>
        </div>
        {showFilters && <div className="prs-side prs-side-inline">{filters}</div>}
        {prs.isError && <Empty>{(prs.error as Error).message}</Empty>}
        {prs.isSuccess && (shown.length ? (
          <div className="table-scroll"><table>
            <thead><tr>
              <th className="track-cell"><span className="sr-only">Tracking</span></th>
              <th>PR</th>
              <SortHeader col="created" view={view} update={update}>Created</SortHeader>
              <SortHeader col="updated" view={view} update={update}>Updated</SortHeader>
              <th>Status</th><th>CI</th><th className="actions">Actions</th>
            </tr></thead>
            <tbody>{shown.map((p) => <Row key={p.id} p={p} />)}</tbody>
          </table></div>
        ) : (
          <Empty>
            {list.length ? <>Nothing matches these filters. {filtered && (
              <button className="link" onClick={() => update({ repo: null, hidden: [], hiddenCI: [], hiddenTracking: [], filter: 'all' })}>Clear filters</button>
            )}</> : 'No PRs watched yet. Paste one above.'}
          </Empty>
        ))}
      </div>
    </div>
  );
}

/** Date column header; click to sort by it, click again to flip the order. */
function SortHeader({ col, view, update, children }: {
  col: Sort; view: View; update: (patch: Partial<View>) => void; children: string;
}) {
  const on = view.sort === col;
  const next = on && view.dir === 'desc' ? 'asc' : 'desc';
  return (
    <th className="sortable" aria-sort={on ? (view.dir === 'desc' ? 'descending' : 'ascending') : 'none'}>
      <button type="button" className={`sort-head ${on ? 'on' : ''}`} onClick={() => update({ sort: col, dir: on ? next : 'desc' })}
        title={on ? (view.dir === 'desc' ? 'Newest first' : 'Oldest first') : `Sort by ${children.toLowerCase()}`}>
        {children}<span className="sort-arrow" aria-hidden="true">{on ? (view.dir === 'desc' ? '↓' : '↑') : '↕'}</span>
      </button>
    </th>
  );
}

/** Popover text for a PR's tracking icon. */
export function TrackTip({ p }: { p: PR }) {
  const t = tracking(p);
  return (
    <>
      <strong>{trackLabel[t]}</strong>
      <span>{{ active: 'Checked on schedule.', paused: 'Not checked until resumed.', done: 'Merged or closed; no longer checked.' }[t]}</span>
      <span className="muted">
        Last checked <Time ts={p.last_checked}>{ago(p.last_checked)}</Time>
        {t === 'active' && <>, next <Time ts={p.next_check}>{ago(p.next_check)}</Time></>}
      </span>
    </>
  );
}

function Row({ p }: { p: PR }) {
  const navigate = useNavigate();
  return (
    <tr className="click" onClick={(e) => { if (!(e.target as HTMLElement).closest('a')) navigate(`/pr/${p.id}`); }}>
      <td className="track-cell"><TrackIcon state={tracking(p)} tip={<TrackTip p={p} />} /></td>
      <td>
        <a className="pr-link" href={prURL(p)} target="_blank" rel="noopener" title={prRef(p)}>{p.snapshot?.title || prRef(p)}</a>{p.snapshot?.title && <> <span className="pr-num">#{p.number}</span></>}
        {p.snapshot?.head_ref && (
          <div className="pr-meta small">
            <span className="branches mono" title={`${p.snapshot.head_ref} into ${p.snapshot.base_ref ?? ''}`}>
              {p.snapshot.base_ref && <><span className="branch">{p.snapshot.base_ref}</span> ← </>}
              <span className="branch">{p.snapshot.head_ref}</span>
            </span>
          </div>
        )}
      </td>
      <td className="nowrap"><Time ts={prOpened(p)}>{ago(prOpened(p))}</Time></td>
      <td className="nowrap"><Time ts={prUpdated(p)}>{ago(prUpdated(p))}</Time></td>
      <td>
        <Pill status={p.status} />
        {/* Closed and merged PRs have the state itself as summary; don't repeat it. */}
        {p.summary && p.summary !== p.status && <div className="muted small">{p.summary}</div>}
      </td>
      <td>
        <CIPill ci={p.ci_status} />
        {p.ci_status === 'failure' || p.ci_status === 'pending' ? <div className="muted small">{p.ci_summary}</div> : null}
      </td>
      <td className="actions"><WatchActions p={p} variant="menu" /></td>
    </tr>
  );
}

function AddForm() {
  const [ref, setRef] = useState('');
  const toast = useToast();
  const qc = useQueryClient();
  const add = useMutation({
    mutationFn: api.addPR,
    onSuccess: (pr) => { setRef(''); toast(`Watching ${prRef(pr)}`); },
    onError: (e: Error) => toast(e.message, true),
    onSettled: () => qc.invalidateQueries(),
  });
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (ref.trim()) add.mutate(ref.trim()); }}>
      <input value={ref} onChange={(e) => setRef(e.target.value)} autoComplete="off" aria-label="PR to watch"
        placeholder="PR URL, e.g. https://github.com/owner/repo/pull/123" />
      <button className="primary" disabled={add.isPending}>Watch</button>
    </form>
  );
}
