# MCP server

`watchcat mcp` is an MCP server on stdio. It lets an agent link the PR it
just opened to its own session and check on it. The daemon must be running.

Register it with your AI agent as a local MCP server that runs
`watchcat mcp` (for opencode, see
[AI agent (opencode)](configuration/index.md#ai-agent-opencode)), and tell agents to
use it, e.g. in `AGENTS.md`:

```markdown
After you create a pull request, call the `watchcat.watch_pr` tool so the PR
is linked to this session. Use `watchcat.pr_status` to check CI and reviews.
```

| Tool | What it does |
|---|---|
| `watch_pr(pr?, session_id?)` | watch the PR and link it to the calling session |
| `pr_status(pr?)` | PR status and CI status (tracked separately), failing checks, review state, unresolved threads, recent CI runs |
| `my_prs(session_id?)` | PRs linked to the session |
| `list_prs(query?, repo?, tracking?)` | every tracked PR, whichever session it is linked to; filter by text, `owner/repo` or tracking state (`active`, `paused`, `done`, `open` = active or paused, the default, or `all`) |
| `reassign_pr(pr?, session_id?)` | link a tracked PR to another session, by default the calling one |
| `check_now(pr?)` | re-check now, e.g. after a push |
| `unwatch_pr(pr?)` | unlink and pause (history kept) |
| `health()` | setup, daemon and tool health (same report as `watchcat health`) |

## Picking up a PR in a new session

When the session that opened a PR is gone, or you'd rather continue in a new
one, ask the new session about the PR: it can find it with `list_prs` (e.g.
by title or branch) and take it over with `reassign_pr`. Follow-ups then go
to the new session. Every session a PR has been linked to stays in its
session history, shown by `pr_status`, `watchcat pr show` and the PR page.

By default the PR is the one for the branch checked out where the agent
started, and the session is the one working in that directory. There are
deliberately no tools to merge, retrigger CI or change settings.
