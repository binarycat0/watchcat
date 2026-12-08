package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/binarycat0/watchcat/internal/agent"
	"github.com/binarycat0/watchcat/internal/api"
	"github.com/binarycat0/watchcat/internal/core"
	"github.com/binarycat0/watchcat/internal/worker"
)

// fakeOpencode knows a set of sessions and validates like agent.Opencode.
type fakeOpencode struct{ sessions []agent.Session }

func (f fakeOpencode) Sessions(context.Context, string) ([]agent.Session, error) {
	return f.sessions, nil
}
func (f fakeOpencode) Resolve(_ context.Context, id, worktree string) (agent.Session, error) {
	for _, s := range f.sessions {
		if s.ID == id {
			return s, nil
		}
	}
	return agent.Session{}, errors.New("session " + id + " not found")
}

func newMCPTest(t *testing.T, sessions []agent.Session, cwd string) (*mcpTools, *core.Store) {
	t.Helper()
	store, err := core.Open(filepath.Join(t.TempDir(), "db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	srv := &api.Server{Store: store, Pool: &worker.Pool{Store: store}, Agent: fakeOpencode{sessions}}
	ts := httptest.NewServer(srv.Handler(1))
	t.Cleanup(ts.Close)
	return &mcpTools{cl: &api.Client{Base: ts.URL, HTTP: ts.Client()}, cwd: cwd}, store
}

func args(m map[string]string) json.RawMessage { b, _ := json.Marshal(m); return b }

func TestMCPWatchDetectsSession(t *testing.T) {
	wt := t.TempDir()
	tools, store := newMCPTest(t, []agent.Session{
		{ID: "ses_mine", Title: "fix flaky test", Directory: wt},
		{ID: "ses_other", Title: "other", Directory: "/elsewhere"},
		{ID: "ses_parent", Title: "in a parent dir", Directory: filepath.Dir(wt)},
	}, filepath.Join(wt)) // the agent runs in its worktree
	ctx := context.Background()

	out, err := tools.watchPR(ctx, args(map[string]string{"pr": "https://github.com/o/r/pull/7"}))
	if err != nil || !strings.Contains(out, "linked to session ses_mine") {
		t.Fatalf("%q %v", out, err)
	}
	pr, _ := store.FindPR(ctx, core.PRRef{Host: "github.com", Owner: "o", Repo: "r", Number: 7})
	if pr.AgentSession != "ses_mine" || pr.AgentWorktree != wt {
		t.Fatalf("binding: %+v", pr)
	}
	// Calling again is fine (already watched) and keeps the link.
	if _, err := tools.watchPR(ctx, args(map[string]string{"pr": "https://github.com/o/r/pull/7"})); err != nil {
		t.Fatal(err)
	}

	if out, _ := tools.myPRs(ctx, args(nil)); !strings.Contains(out, "o/r#7") {
		t.Fatalf("my_prs: %q", out)
	}
	snap := core.Snapshot{Title: "Fix", State: "OPEN", HeadSHA: "abcdef12", CI: core.CIFailure,
		FailedChecks: []core.Check{{Name: "unit", URL: "https://ci/1"}}, Unresolved: 2}
	store.RecordCheck(ctx, pr.ID, core.CheckResult{Status: core.StatusOpen, Snapshot: &snap}, time.Now(), time.Now())
	if out, err := tools.prStatus(ctx, args(map[string]string{"pr": "https://github.com/o/r/pull/7"})); err != nil ||
		!strings.Contains(out, "failed check: unit https://ci/1") || !strings.Contains(out, "unresolved threads: 2") {
		t.Fatalf("pr_status: %q %v", out, err)
	}
	if out, err := tools.unwatchPR(ctx, args(map[string]string{"pr": "https://github.com/o/r/pull/7"})); err != nil || !strings.Contains(out, "paused") {
		t.Fatalf("unwatch: %q %v", out, err)
	}
	if pr, _ = store.GetPR(ctx, pr.ID); pr.AgentSession != "" || !pr.Paused {
		t.Fatalf("after unwatch: %+v", pr)
	}
}

func TestMCPSessionAmbiguity(t *testing.T) {
	wt := t.TempDir()
	tools, _ := newMCPTest(t, []agent.Session{
		{ID: "ses_a", Title: "a", Directory: wt},
		{ID: "ses_b", Title: "b", Directory: wt},
	}, wt)
	ctx := context.Background()
	_, err := tools.watchPR(ctx, args(map[string]string{"pr": "https://github.com/o/r/pull/1"}))
	if err == nil || !strings.Contains(err.Error(), "several opencode sessions") {
		t.Fatalf("two sessions in one worktree must ask for session_id: %v", err)
	}
	if _, err := tools.watchPR(ctx, args(map[string]string{"pr": "https://github.com/o/r/pull/1", "session_id": "ses_b"})); err != nil {
		t.Fatal(err)
	}

	lonely, _ := newMCPTest(t, nil, t.TempDir())
	if _, err := lonely.watchPR(ctx, args(map[string]string{"pr": "https://github.com/o/r/pull/1"})); err == nil || !strings.Contains(err.Error(), "no open opencode session") {
		t.Fatalf("no session: %v", err)
	}
	if _, err := lonely.prStatus(ctx, args(map[string]string{"pr": "https://github.com/o/r/pull/99"})); err == nil || !strings.Contains(err.Error(), "call watch_pr first") {
		t.Fatalf("unwatched PR: %v", err)
	}
}

func TestMCPDaemonDown(t *testing.T) {
	tools := &mcpTools{cl: api.NewClient("127.0.0.1:1"), cwd: t.TempDir()}
	if _, err := tools.health(context.Background(), nil); err == nil || !strings.Contains(err.Error(), "watchcat service start") {
		t.Fatalf("%v", err)
	}
}

func TestMCPListAndReassign(t *testing.T) {
	oldWT, newWT := t.TempDir(), t.TempDir()
	sessions := []agent.Session{
		{ID: "ses_old", Title: "original", Directory: oldWT},
		{ID: "ses_new", Title: "new chat", Directory: newWT},
	}
	old, store := newMCPTest(t, sessions, oldWT)
	ctx := context.Background()
	url := "https://github.com/o/r/pull/7"
	if _, err := old.watchPR(ctx, args(map[string]string{"pr": url})); err != nil {
		t.Fatal(err)
	}
	pr, _ := store.FindPR(ctx, core.PRRef{Host: "github.com", Owner: "o", Repo: "r", Number: 7})
	snap := core.Snapshot{Title: "Fix login redirect", State: "OPEN", HeadRef: "fix-login"}
	store.RecordCheck(ctx, pr.ID, core.CheckResult{Status: core.StatusOpen, Snapshot: &snap}, time.Now(), time.Now())
	done, _ := store.AddPR(ctx, core.PRRef{Host: "github.com", Owner: "o", Repo: "r", Number: 8})
	store.RecordCheck(ctx, done.ID, core.CheckResult{Status: core.StatusMerged, Snapshot: &core.Snapshot{Title: "Old login work", State: "MERGED"}}, time.Now(), time.Now())

	// A new session in another directory sees the PR it didn't create.
	fresh := &mcpTools{cl: old.cl, cwd: newWT}
	if out, _ := fresh.myPRs(ctx, args(nil)); strings.Contains(out, "o/r#7") {
		t.Fatalf("my_prs should not list another session's PR: %q", out)
	}
	out, err := fresh.listPRs(ctx, args(map[string]string{"query": "login"}))
	if err != nil || !strings.Contains(out, "o/r#7") || !strings.Contains(out, "Fix login redirect") ||
		!strings.Contains(out, "linked session: ses_old") || strings.Contains(out, "o/r#8") || !strings.Contains(out, "1 more PRs") {
		t.Fatalf("list_prs: %q %v", out, err)
	}
	if out, _ := fresh.listPRs(ctx, args(map[string]string{"tracking": "done"})); !strings.Contains(out, "o/r#8") || strings.Contains(out, "o/r#7") {
		t.Fatalf("list_prs done: %q", out)
	}
	if out, _ := fresh.listPRs(ctx, args(map[string]string{"repo": "x/y", "tracking": "all"})); !strings.Contains(out, "No tracked PRs match") {
		t.Fatalf("list_prs repo: %q", out)
	}
	if _, err := fresh.listPRs(ctx, args(map[string]string{"tracking": "bogus"})); err == nil {
		t.Fatal("bad tracking must fail")
	}

	out, err = fresh.reassignPR(ctx, args(map[string]string{"pr": url}))
	if err != nil || !strings.Contains(out, "from session ses_old to ses_new") {
		t.Fatalf("reassign: %q %v", out, err)
	}
	if pr, _ = store.GetPR(ctx, pr.ID); pr.AgentSession != "ses_new" || pr.AgentWorktree != newWT {
		t.Fatalf("after reassign: %+v", pr)
	}
	if out, _ := fresh.listPRs(ctx, args(nil)); !strings.Contains(out, "ses_new (this session)") {
		t.Fatalf("list_prs should mark the caller's PR: %q", out)
	}
	out, err = fresh.prStatus(ctx, args(map[string]string{"pr": url}))
	if err != nil || !strings.Contains(out, "session history: ses_new (linked") || !strings.Contains(out, "session history: ses_old (earlier session") {
		t.Fatalf("pr_status history: %q %v", out, err)
	}
	if out, _ := fresh.reassignPR(ctx, args(map[string]string{"pr": url})); !strings.Contains(out, "already linked") {
		t.Fatalf("reassign again: %q", out)
	}
}
