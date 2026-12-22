// Package dbtest starts an isolated, migrated PostgreSQL instance for tests.
package dbtest

import (
	"crypto/rand"
	"net/url"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/maxstue/unplayd/apps/api/internal/db"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/modules/postgres"
)

// Open starts PostgreSQL with the production bootstrap, applies the
// migrations and returns a pool connected as the app role. Docker is required.
func Open(t testing.TB) *pgxpool.Pool {
	t.Helper()
	pool, _ := OpenWithURL(t)
	return pool
}

// OpenWithURL is Open that also returns the app role's database URL.
func OpenWithURL(t testing.TB) (*pgxpool.Pool, string) {
	t.Helper()
	_, filename, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("locate the PostgreSQL bootstrap")
	}
	appPassword := rand.Text()
	// renovate: datasource=docker depName=postgres
	const image = "postgres:18.7-bookworm"
	container, err := postgres.Run(t.Context(), image,
		postgres.WithDatabase("unplayd"),
		postgres.WithUsername("postgres"),
		postgres.WithPassword(rand.Text()),
		postgres.WithInitScripts(filepath.Join(filepath.Dir(filename), "../../../../../infra/postgres/init.sh")),
		testcontainers.WithEnv(map[string]string{"APP_DB_PASSWORD": appPassword}),
		postgres.BasicWaitStrategies(),
	)
	if container != nil {
		testcontainers.CleanupContainer(t, container)
	}
	if err != nil {
		t.Fatalf("start PostgreSQL (Docker is required): %v", err)
	}
	connection, err := container.ConnectionString(t.Context(), "sslmode=disable")
	if err != nil {
		t.Fatalf("resolve PostgreSQL's mapped port: %v", err)
	}
	endpoint, err := url.Parse(connection)
	if err != nil {
		t.Fatal("parse PostgreSQL endpoint")
	}
	endpoint.User = url.UserPassword("app", appPassword)
	if err := db.Migrate(t.Context(), endpoint.String()); err != nil {
		t.Fatalf("apply migrations: %v", err)
	}
	pool, err := db.Open(t.Context(), endpoint.String())
	if err != nil {
		t.Fatalf("open pool: %v", err)
	}
	t.Cleanup(pool.Close)
	return pool, endpoint.String()
}
