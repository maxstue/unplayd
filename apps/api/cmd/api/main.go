// Command api serves the unplayd HTTP API. "api migrate" applies the
// database migrations and exits.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/auth"
	"github.com/maxstue/unplayd/apps/api/internal/catalog"
	"github.com/maxstue/unplayd/apps/api/internal/config"
	"github.com/maxstue/unplayd/apps/api/internal/db"
	"github.com/maxstue/unplayd/apps/api/internal/httpapi"
	"github.com/maxstue/unplayd/apps/api/internal/igdb"
	"github.com/maxstue/unplayd/apps/api/internal/library"
	"github.com/maxstue/unplayd/apps/api/internal/telemetry"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Args[1:]); err != nil {
		slog.Error("api failed", "error", err.Error())
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string) error {
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		return err
	}
	switch {
	case len(args) == 1 && args[0] == "migrate":
		return db.Migrate(ctx, cfg.DatabaseURL)
	case len(args) > 0:
		return fmt.Errorf("unknown arguments %q; usage: api [migrate]", args)
	}
	logger, shutdownTelemetry, err := telemetry.Setup(ctx, os.Stdout, os.Getenv)
	if err != nil {
		return fmt.Errorf("telemetry: %w", err)
	}
	slog.SetDefault(logger)
	defer func() {
		flush, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := shutdownTelemetry(flush); err != nil {
			logger.Warn("telemetry flush failed", telemetry.ErrorType(err))
		}
	}()
	return serve(ctx, cfg, logger)
}

func serve(ctx context.Context, cfg config.Config, logger *slog.Logger) error {
	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("database: %w", err)
	}
	defer pool.Close()

	verifier, err := auth.NewVerifier(ctx, cfg.ClerkIssuer, cfg.ClerkAuthorizedParty)
	if err != nil {
		return err
	}
	users := auth.NewUsers(pool)
	store := catalog.NewStore(pool)
	var importer *catalog.Importer
	if cfg.IGDBEnabled() {
		importer = catalog.NewImporter(igdb.NewClient(cfg.IGDBClientID, cfg.IGDBClientSecret), store)
	}
	games := catalog.NewService(store, importer, catalog.DefaultSearchPolicy(), logger)
	workerDone := make(chan struct{})
	go func() {
		defer close(workerDone)
		err := store.RunRefresh(ctx, importer, catalog.DefaultRefreshPolicy(),
			func(err error) bool { return errors.Is(err, igdb.ErrRejected) },
			func(err error) bool { return errors.Is(err, igdb.ErrCredentials) }, logger)
		if err != nil {
			logger.Error("refresh worker failed", telemetry.ErrorType(err))
		}
	}()

	server := &http.Server{
		Addr: ":" + cfg.Port,
		Handler: httpapi.NewHandler(httpapi.Dependencies{
			Catalog: games, Library: library.NewStore(pool), Authenticate: auth.Authenticator(verifier, users),
			DeleteUser: users.Delete,
			Ready:      pool.Ping, Logger: logger,
		}),
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second,
		WriteTimeout: 15 * time.Second, IdleTimeout: 60 * time.Second,
	}
	serveErr := make(chan error, 1)
	go func() {
		logger.Info("api listening", "port", cfg.Port, "igdbEnabled", cfg.IGDBEnabled())
		serveErr <- server.ListenAndServe()
	}()
	select {
	case err := <-serveErr:
		games.Stop()
		return err
	case <-ctx.Done():
	}
	games.Stop()
	shutdown, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	err = server.Shutdown(shutdown)
	games.Wait()
	<-workerDone
	return err
}
