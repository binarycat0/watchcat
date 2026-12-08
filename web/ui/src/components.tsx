import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

export type Tone = 'ok' | 'warn' | 'err' | 'info' | 'idle';

const statusTone: Record<string, Tone> = {
  ok: 'ok', merged: 'info', closed: 'idle', unknown: 'idle', paused: 'idle',
  approved: 'ok', draft: 'idle', unresolved_comments: 'warn', changes_requested: 'warn',
  conflict: 'err', error: 'err',
  queued: 'idle', running: 'info', done: 'ok', failed: 'err',
  on: 'ok', 'dry-run': 'info', off: 'idle', warn: 'warn', fail: 'err', skip: 'idle',
  success: 'ok', failure: 'err', cancelled: 'err', timed_out: 'err', superseded: 'idle', skipped: 'idle', neutral: 'idle',
  open: 'info',
};
const statusLabel: Record<string, string> = {
  changes_requested: 'changes requested', unresolved_comments: 'unresolved comments',
};

/** CI status words and tones; CI is tracked apart from the PR status. */
const ciPill: Record<string, [Tone, string]> = {
  success: ['ok', 'CI passed'], failure: ['err', 'CI failed'], pending: ['info', 'CI running'],
  none: ['idle', 'no CI'], unknown: ['idle', 'CI unknown'],
};
/** Tracking state (see tracking in format.ts): a plain icon, no colour. */
const trackIcon: Record<string, ReactNode> = {
  // eye
  active: <><path d="M1.5 8S4 3 8 3s6.5 5 6.5 5-2.5 5-6.5 5S1.5 8 1.5 8Z" /><circle cx="8" cy="8" r="2" /></>,
  // eye, crossed out
  paused: <><path d="M6.6 3.2A6 6 0 0 1 8 3c4 0 6.5 5 6.5 5a11 11 0 0 1-1.6 2.3M4.3 4.3C2.5 5.5 1.5 8 1.5 8S4 13 8 13a6 6 0 0 0 3.7-1.3" /><path d="M2 2l12 12" /></>,
  // check mark
  done: <path d="M3 8.5l3.2 3L13 4.5" />,
};
export const trackLabel: Record<string, string> = { active: 'Active', paused: 'Paused', done: 'Done' };

/**
 * Tracking state icon. With tip, hovering or focusing it shows a small
 * popover with the details (when it was checked, what comes next).
 */
export function TrackIcon({ state, tip }: { state: string; tip?: ReactNode }) {
  const icon = (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{trackIcon[state]}</svg>
  );
  if (!tip) return <span className="track-icon" title={trackLabel[state] ?? state}>{icon}</span>;
  return (
    <span className="track-icon has-tip" tabIndex={0} aria-label={trackLabel[state] ?? state}>
      {icon}
      <span className="tip" role="tooltip">{tip}</span>
    </span>
  );
}

export const ciLabel = (ci: string) => ciPill[ci]?.[1] ?? 'CI ' + ci;

/** Words for health statuses: the API keeps ok/warn/fail, people read these. */
export const healthLabel: Record<string, string> = {
  ok: 'healthy', warn: 'needs attention', fail: 'unhealthy', skip: 'not installed',
};

export function Pill({ status, label, tone }: { status: string; label?: string; tone?: Tone }) {
  return <span className={`pill ${tone ?? statusTone[status] ?? 'idle'}`}>{label ?? statusLabel[status] ?? status}</span>;
}

export function CIPill({ ci, title }: { ci: string; title?: string }) {
  const [tone, label] = ciPill[ci] ?? ['idle', 'CI ' + ci];
  return <span className={`pill ${tone}`} title={title}>{label}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Time({ ts, children }: { ts?: string | null; children: ReactNode }) {
  return <span title={ts ? new Date(ts).toLocaleString() : ''}>{children}</span>;
}

// ---- toasts ----

type Toast = { msg: string; err: boolean } | null;
const ToastCtx = createContext<(msg: string, err?: boolean) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast>(null);
  const show = useCallback((msg: string, err = false) => {
    setToast({ msg, err });
    window.clearTimeout((show as unknown as { t?: number }).t);
    (show as unknown as { t?: number }).t = window.setTimeout(() => setToast(null), err ? 6000 : 2500);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      <div id="toast" role="status" aria-live="polite" className={toast ? 'show' + (toast.err ? ' err' : '') : ''}>
        {toast?.msg}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);

/**
 * An action button: runs fn, shows a toast, refreshes all data. Disabled
 * while running so a double click can't queue twice.
 */
export function ActionButton({ fn, ok, children, className, confirm: ask }: {
  fn: () => Promise<unknown>;
  ok?: string | ((r: unknown) => string);
  children: ReactNode;
  className?: string;
  confirm?: string;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      if (ok) toast(typeof ok === 'function' ? ok(r) : ok);
    },
    onError: (e: Error) => toast(e.message, true),
    onSettled: () => qc.invalidateQueries(),
  });
  return (
    <button
      type="button"
      className={className}
      disabled={m.isPending}
      onClick={(e) => {
        e.stopPropagation();
        if (ask && !window.confirm(ask)) return;
        m.mutate();
      }}
    >
      {children}
    </button>
  );
}

// ---- pagination ----

/**
 * Client-side paging over an already loaded list. Goes back to the first
 * page when resetKey changes (e.g. a new filter or period) and clamps the
 * page when the list shrinks under it.
 */
export function usePager<T>(items: T[], pageSize = 20, resetKey?: unknown) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  useEffect(() => setPage(0), [resetKey]);
  const current = Math.min(page, pages - 1);
  return {
    rows: items.slice(current * pageSize, (current + 1) * pageSize),
    page: current, pages, total: items.length, pageSize, setPage,
  };
}

type PagerProps = {
  page: number;
  setPage: (p: number) => void;
  hasNext: boolean;
  /** Known page count; enables the "last page" button. */
  pages?: number;
  label: string;
};

/** Pager for a list paged on the client (see usePager). */
export function Pager({ pager }: { pager: ReturnType<typeof usePager<unknown>> }) {
  const { page, pages, total, pageSize, setPage } = pager;
  if (pages <= 1) return null;
  const label = `${page * pageSize + 1}–${Math.min(total, (page + 1) * pageSize)} of ${total}`;
  return <PagerBar page={page} setPage={setPage} hasNext={page < pages - 1} pages={pages} label={label} />;
}

/** Pager controls; also used directly for lists paged by the server. */
export function PagerBar({ page, setPage, hasNext, pages, label }: PagerProps) {
  if (page === 0 && !hasNext) return null;
  return (
    <div className="pager">
      <span className="muted small">{label}</span>
      <button type="button" disabled={page === 0} onClick={() => setPage(0)} aria-label="First page">«</button>
      <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Prev</button>
      <span className="small">Page {page + 1}{pages ? ` of ${pages}` : ''}</span>
      <button type="button" disabled={!hasNext} onClick={() => setPage(page + 1)}>Next</button>
      {pages !== undefined && (
        <button type="button" disabled={!hasNext} onClick={() => setPage(pages - 1)} aria-label="Last page">»</button>
      )}
    </div>
  );
}

// ---- dropdown menu ----

/**
 * A button that opens a dropdown. Closes on outside click, Escape, or a click
 * on any item. Clicks don't bubble out, so it's safe inside clickable rows.
 */
export function Menu({ trigger, label, className, children }: {
  trigger: ReactNode;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div className="menu" ref={ref} onClick={(e) => e.stopPropagation()}>
      <button type="button" className={className} aria-haspopup="menu" aria-expanded={open}
        aria-label={label} title={label} onClick={() => setOpen((o) => !o)}>
        {trigger}
      </button>
      {open && (
        // Capture so the menu closes even when an item stops propagation;
        // deferred so the item's own click handler still runs first.
        <div className="menu-list" role="menu" onClickCapture={() => window.setTimeout(() => setOpen(false))}>{children}</div>
      )}
    </div>
  );
}

/**
 * A list paged by the server (limit/offset). Fetches one extra row to know
 * whether there's a next page. Goes back to page 1 when key changes.
 */
export function useServerPage<T>(key: unknown[], fetch: (limit: number, offset: number) => Promise<T[]>, pageSize = 20) {
  // The page belongs to a key; a new key (filter) starts at page 1 without
  // first fetching the old page number for it.
  const keyStr = JSON.stringify(key);
  const [at, setAt] = useState({ key: keyStr, page: 0 });
  const page = at.key === keyStr ? at.page : 0;
  const setPage = (n: number) => setAt({ key: keyStr, page: n });
  const q = useQuery({
    queryKey: [...key, 'page', page, pageSize],
    queryFn: () => fetch(pageSize + 1, page * pageSize),
    placeholderData: (prev) => prev,
  });
  const rows = q.data?.slice(0, pageSize);
  const from = page * pageSize + 1;
  return {
    query: q,
    rows,
    pager: {
      page, setPage,
      hasNext: (q.data?.length ?? 0) > pageSize,
      label: rows?.length ? `${from}–${from + rows.length - 1}` : '',
    },
  };
}

// ---- tabs ----

export function Tabs<K extends string>({ tabs, active, onChange }: {
  tabs: { key: K; label: ReactNode; className?: string }[];
  active: K;
  onChange: (k: K) => void;
}) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} type="button" role="tab" aria-selected={t.key === active}
          className={['tab', t.key === active && 'on', t.className].filter(Boolean).join(' ')} onClick={() => onChange(t.key)}>{t.label}</button>
      ))}
    </div>
  );
}

// ---- links to settings pages ----

export const CONFIG_TABS = {
  schedule: 'Schedule', rules: 'Workflow rules', vcs: 'Version control', notifications: 'Notifications',
  agent: 'AI agent', templates: 'Templates',
} as const;
export const HEALTH_TABS = {
  service: 'Service', vcs: 'Version control', notifications: 'Notifications', agent: 'AI agent',
} as const;
export type ConfigTab = keyof typeof CONFIG_TABS;

/** The provider behind each area; one each for now, more may come later. */
export const PROVIDERS = {
  vcs: { area: 'Version control', name: 'GitHub', via: 'gh' },
  notifications: { area: 'Notifications', name: 'Slack' },
  agent: { area: 'AI agent', name: 'opencode' },
} as const;
export type ProviderArea = keyof typeof PROVIDERS;

/** "Version control · GitHub (gh)": heads a tab whose settings or checks belong to one provider. */
export function ProviderHeading({ area }: { area: ProviderArea }) {
  const p: { area: string; name: string; via?: string } = PROVIDERS[area];
  return <h3 className="provider-heading">{p.area} <span className="muted">· {p.name}{p.via && <> (<span className="mono">{p.via}</span>)</>}</span></h3>;
}
export type HealthTab = keyof typeof HEALTH_TABS;

/** One look for every pointer to a settings page: "Config › Workflow rules", opening that tab. */
export function SettingsLink(props: { page: 'config'; tab: ConfigTab } | { page: 'health'; tab: HealthTab }) {
  const [title, label, first] = props.page === 'config'
    ? ['Config', CONFIG_TABS[props.tab], 'schedule']
    : ['Health', HEALTH_TABS[props.tab], 'service'];
  return <Link to={props.tab === first ? `/${props.page}` : `/${props.page}?tab=${props.tab}`}>{title} › {label}</Link>;
}
