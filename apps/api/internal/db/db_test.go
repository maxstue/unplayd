package db_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/maxstue/unplayd/apps/api/internal/db"
	"github.com/maxstue/unplayd/apps/api/internal/db/dbtest"
)

func exec(t *testing.T, pool *pgxpool.Pool, sql string, args ...any) {
	t.Helper()
	if _, err := pool.Exec(t.Context(), sql, args...); err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
}

func insertGame(t *testing.T, pool *pgxpool.Pool, title string) string {
	t.Helper()
	var id string
	if err := pool.QueryRow(t.Context(), `INSERT INTO games(title, kind) VALUES ($1, 'game') RETURNING id`, title).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func assertSQLState(t *testing.T, err error, state string) {
	t.Helper()
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != state {
		t.Fatalf("err = %v, want SQLSTATE %s", err, state)
	}
}

func TestMigrateIsRepeatable(t *testing.T) {
	pool, url := dbtest.OpenWithURL(t)
	if err := db.Migrate(t.Context(), url); err != nil {
		t.Fatalf("second migration run: %v", err)
	}
	var version int
	if err := pool.QueryRow(t.Context(), `SELECT max(version_id) FROM goose_db_version`).Scan(&version); err != nil || version != 2 {
		t.Fatalf("version = %d, %v; want 2", version, err)
	}
}

func TestQueriesHaveBoundedWaits(t *testing.T) {
	pool := dbtest.Open(t)
	var statement, lock string
	if err := pool.QueryRow(t.Context(), `SELECT current_setting('statement_timeout'), current_setting('lock_timeout')`).Scan(&statement, &lock); err != nil {
		t.Fatal(err)
	}
	if statement != "2s" || lock != "1s" {
		t.Fatalf("statement_timeout = %s, lock_timeout = %s; want 2s and 1s", statement, lock)
	}
}

func TestAppRoleIsNotPrivileged(t *testing.T) {
	pool := dbtest.Open(t)
	var role string
	var super, createRole bool
	if err := pool.QueryRow(t.Context(), `SELECT current_user, rolsuper, rolcreaterole FROM pg_roles WHERE rolname = current_user`).Scan(&role, &super, &createRole); err != nil {
		t.Fatal(err)
	}
	if role != "app" || super || createRole {
		t.Fatalf("role %s super=%v createRole=%v, want unprivileged app", role, super, createRole)
	}
	_, err := pool.Exec(t.Context(), `CREATE EXTENSION hstore`)
	assertSQLState(t, err, "42501")
}

func TestGameHierarchyKeepsASingleLevel(t *testing.T) {
	pool := dbtest.Open(t)
	parent := insertGame(t, pool, "Parent")
	child := insertGame(t, pool, "Child")
	grandchild := insertGame(t, pool, "Grandchild")
	exec(t, pool, `UPDATE games SET parent_id = $1 WHERE id = $2`, parent, child)
	_, err := pool.Exec(t.Context(), `UPDATE games SET parent_id = $1 WHERE id = $2`, child, grandchild)
	assertSQLState(t, err, "23514")
	_, err = pool.Exec(t.Context(), `UPDATE games SET parent_id = $1 WHERE id = $2`, grandchild, parent)
	assertSQLState(t, err, "23514")
	_, err = pool.Exec(t.Context(), `UPDATE games SET parent_id = id WHERE id = $1`, parent)
	assertSQLState(t, err, "23514")
	// Within one transaction the order of re-parenting does not matter.
	err = pgx.BeginFunc(t.Context(), pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(t.Context(), `UPDATE games SET parent_id = $1 WHERE id = $2`, grandchild, child); err != nil {
			return err
		}
		_, err := tx.Exec(t.Context(), `UPDATE games SET parent_id = NULL WHERE id = $1`, child)
		return err
	})
	if err != nil {
		t.Fatalf("re-parenting in any order: %v", err)
	}
}

func TestConcurrentHierarchyChangesCannotNestGames(t *testing.T) {
	pool := dbtest.Open(t)
	a, b, c := insertGame(t, pool, "A"), insertGame(t, pool, "B"), insertGame(t, pool, "C")
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	first, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer first.Rollback(ctx)
	if _, err := first.Exec(ctx, `UPDATE games SET parent_id = $1 WHERE id = $2`, a, b); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		_, err := pool.Exec(ctx, `UPDATE games SET parent_id = $1 WHERE id = $2`, b, c)
		done <- err
	}()
	time.Sleep(200 * time.Millisecond)
	if err := first.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	assertSQLState(t, <-done, "23514")
}

func TestLibraryEntriesReferenceUsersGamesAndPlatforms(t *testing.T) {
	pool := dbtest.Open(t)
	game := insertGame(t, pool, "Game")
	var user string
	if err := pool.QueryRow(t.Context(), `INSERT INTO users(clerk_id) VALUES ('user_1') RETURNING id`).Scan(&user); err != nil {
		t.Fatal(err)
	}
	exec(t, pool, `INSERT INTO library_entries(user_id, game_id, ownership) VALUES ($1, $2, 'owned')`, user, game)
	_, err := pool.Exec(t.Context(), `INSERT INTO library_entries(user_id, game_id, ownership) VALUES ($1, gen_random_uuid(), 'owned')`, user)
	assertSQLState(t, err, "23503")
	_, err = pool.Exec(t.Context(), `DELETE FROM games WHERE id = $1`, game)
	assertSQLState(t, err, "23001")
	for _, update := range []string{
		`UPDATE library_entries SET rating = 11`,
		`UPDATE library_entries SET note = ''`,
		`UPDATE library_entries SET status = 'done'`,
		`UPDATE library_entries SET ownership = 'borrowed'`,
	} {
		_, err := pool.Exec(t.Context(), update)
		assertSQLState(t, err, "23514")
	}
	exec(t, pool, `DELETE FROM users WHERE id = $1`, user)
	var entries int
	if err := pool.QueryRow(t.Context(), `SELECT count(*) FROM library_entries`).Scan(&entries); err != nil || entries != 0 {
		t.Fatalf("entries after user deletion = %d, %v", entries, err)
	}
}
