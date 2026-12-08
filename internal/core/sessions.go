package core

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// PRSession is one agent session a PR has been linked to. A PR has at most
// one current session (Current); the others are its history.
type PRSession struct {
	Session     string     `json:"session"`
	Worktree    string     `json:"worktree,omitempty"`
	FirstLinked time.Time  `json:"first_linked"`
	LastLinked  time.Time  `json:"last_linked"`
	Unlinked    *time.Time `json:"unlinked,omitempty"` // nil while current
	Current     bool       `json:"current"`
	Prompts     int        `json:"prompts"` // prompts watchcat sent to it for this PR
	LastPrompt  *time.Time `json:"last_prompt,omitempty"`
}

// SetAgentSession links a PR to the agent session that owns it and the
// worktree that session works in ("" for both unlinks). It returns the
// session that was linked before (or ""). Every session ever linked stays in
// the PR's session history; see Sessions.
func (s *Store) SetAgentSession(ctx context.Context, id int64, session, worktree string) (string, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback() // no-op after Commit
	var prev string
	err = tx.QueryRowContext(ctx, `SELECT agent_session FROM prs WHERE id = ?`, id).Scan(&prev)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	now := time.Now().Unix()
	if _, err := tx.ExecContext(ctx, `UPDATE prs SET agent_session = ?, agent_worktree = ? WHERE id = ?`, session, worktree, id); err != nil {
		return "", err
	}
	if prev != "" && prev != session {
		if _, err := tx.ExecContext(ctx, `UPDATE pr_sessions SET unlinked = ? WHERE pr_id = ? AND session = ?`, now, id, prev); err != nil {
			return "", err
		}
	}
	if session != "" {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO pr_sessions (pr_id, session, worktree, first_linked, last_linked) VALUES (?, ?, ?, ?, ?)
			ON CONFLICT (pr_id, session) DO UPDATE SET worktree = excluded.worktree, last_linked = excluded.last_linked, unlinked = NULL`,
			id, session, worktree, now, now); err != nil {
			return "", err
		}
	}
	return prev, tx.Commit()
}

// RecordPrompt notes that a prompt for a PR was sent to a session.
func (s *Store) RecordPrompt(ctx context.Context, prID int64, session string) error {
	_, err := s.db.ExecContext(ctx,
		`UPDATE pr_sessions SET prompts = prompts + 1, last_prompt = ? WHERE pr_id = ? AND session = ?`,
		time.Now().Unix(), prID, session)
	return err
}

// Sessions returns every agent session a PR has been linked to: the current
// one first, then the rest by when they were last linked, newest first.
func (s *Store) Sessions(ctx context.Context, prID int64) ([]PRSession, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT session, worktree, first_linked, last_linked, unlinked, prompts, last_prompt
		FROM pr_sessions WHERE pr_id = ? ORDER BY unlinked IS NOT NULL, last_linked DESC, session`, prID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PRSession{}
	for rows.Next() {
		var p PRSession
		var first, last int64
		var unlinked, lastPrompt sql.NullInt64
		if err := rows.Scan(&p.Session, &p.Worktree, &first, &last, &unlinked, &p.Prompts, &lastPrompt); err != nil {
			return nil, err
		}
		p.FirstLinked, p.LastLinked = time.Unix(first, 0), time.Unix(last, 0)
		p.Unlinked, p.LastPrompt = nullTime(unlinked), nullTime(lastPrompt)
		p.Current = p.Unlinked == nil
		out = append(out, p)
	}
	return out, rows.Err()
}

func nullTime(n sql.NullInt64) *time.Time {
	if !n.Valid {
		return nil
	}
	t := time.Unix(n.Int64, 0)
	return &t
}
