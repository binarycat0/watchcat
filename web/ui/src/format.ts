import type { PR } from './types';

export function ago(ts?: string | null): string {
  if (!ts) return 'never';
  const s = Math.round((Date.now() - new Date(ts).getTime()) / 1000);
  if (s < 0) return 'in ' + dur(-s);
  if (s < 5) return 'just now';
  return dur(s) + ' ago';
}

function dur(s: number): string {
  if (s < 60) return s + 's';
  if (s < 3600) return Math.round(s / 60) + 'm';
  if (s < 86400) return Math.round(s / 3600) + 'h';
  return Math.round(s / 86400) + 'd';
}

/** Seconds as "3d 4h", "5h 12m" or "18m". */
export function human(secs: number): string {
  const m = Math.round(secs / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (d > 0) return `${d}d ${h % 24}h`;
  if (h > 0) return `${h}h ${m % 60}m`;
  return `${m}m`;
}

export const fullTime = (ts?: string | null) => (ts ? new Date(ts).toLocaleString() : '');

/** Same format as the CLI: owner/repo#123 on every host. */
export const prRef = (p: PR) => `${p.owner}/${p.repo}#${p.number}`;
export const prURL = (p: PR) => `https://${p.host}/${p.owner}/${p.repo}/pull/${p.number}`;

export const isFinished = (p: PR) => p.status === 'merged' || p.status === 'closed';
export const needsAttention = (p: PR) =>
  !p.paused && (p.ci_status === 'failure' || ['conflict', 'changes_requested', 'unresolved_comments', 'error'].includes(p.status));

/**
 * Tracking state: whether watchcat is still checking the PR, separate from
 * the PR's own state. Merged and closed PRs are paused automatically, so
 * they show "done".
 */
export type Tracking = 'active' | 'paused' | 'done';
export const TRACKING: Tracking[] = ['active', 'paused', 'done'];
export const tracking = (p: PR): Tracking =>
  isFinished(p) ? 'done' : p.paused ? 'paused' : 'active';

/** Repository a PR belongs to, as shown in lists. Key includes the host. */
export const repoKey = (p: PR) => `${p.host}/${p.owner}/${p.repo}`;
export const repoName = (p: PR) => `${p.owner}/${p.repo}`;

/** When the PR was opened; falls back to when watchcat started watching it. */
export const prOpened = (p: PR) => p.snapshot?.opened_at ?? p.created_at;

/** Last activity on the PR; falls back to the latest lifecycle time known. */
export const prUpdated = (p: PR) =>
  p.snapshot?.updated_at ?? p.snapshot?.merged_at ?? p.snapshot?.closed_at ?? prOpened(p);
