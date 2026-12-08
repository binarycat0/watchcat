# HTTP API

Served under `http://127.0.0.1:7878/api/v1` (`host`/`port` in config.json). Loopback only, no auth;
requests with a non-local `Host` or a cross-site `Origin` are rejected.

| Method | Path | |
|---|---|---|
| GET | `/status` | daemon info |
| GET | `/health?refresh=1` | setup, daemon and tool health, same report as `watchcat health` (cached for a minute) |
| GET | `/prs` | list |
| POST | `/prs` | `{"ref": "<PR URL>"}` |
| GET | `/prs/{id}` | PR, history and `sessions` (every agent session it has been linked to, current first) |
| DELETE | `/prs/{id}` | stop watching |
| POST | `/prs/{id}/check` | check now |
| POST | `/prs/{id}/retrigger` | re-run failed CI |
| POST | `/prs/{id}/pause`, `/prs/{id}/resume` | |
| PUT | `/prs/{id}/agent` | `{"session": "ses_...", "worktree": ""}`; empty session unlinks, another session reassigns; returns `{"session", "worktree", "previous"}` |
| POST | `/prs/{id}/agent/prompt` | `{"prompt": "ci_failed" \| "review_threads"}` |
| GET | `/prs/{id}/rules` | workflow rules: mode, matches now, last fired |
| GET | `/prs/{id}/events?limit=&offset=` | PR history, newest first (paged) |
| GET | `/prs/{id}/ci-runs` | CI run history |
| GET | `/agent/sessions` | open AI agent sessions |
| GET | `/tasks?status=&pr=&limit=&offset=` | background tasks, newest first (`offset` skips rows for paging) |
| GET | `/stats?days=N` | PR lifecycle and CI stats |
| GET, PUT | `/settings` | live-editable settings |
| POST | `/slack/test` | send a test notification |
| GET | `/templates`, `/templates/{name}` | message templates: current text, default, whether edited |
| PUT | `/templates/{name}` | `{"text": "..."}`; checked first, 400 if it doesn't render |
| DELETE | `/templates/{name}` | restore the default (deletes the file) |
| POST | `/templates/{name}/preview` | `{"text": "..."}`; renders with a sample PR, returns `{"output": "..."}` |

Each PR carries two separate statuses:

- `status`: the PR itself: `open`, `draft`, `approved`, `unresolved_comments`, `changes_requested`, `conflict`, `merged`, `closed`; `unknown` before the first check and `error` when the last check failed. `summary` describes it in words.
- `ci_status`: the checks on the head commit: `success`, `pending`, `failure`, `none` (no checks), `unknown` before the first check. `ci_summary` names the failing checks or counts the pending ones.
