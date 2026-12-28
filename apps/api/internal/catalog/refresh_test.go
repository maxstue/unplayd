package catalog

import (
	"context"
	"errors"
	"log/slog"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func dueRefresh(t *testing.T, db *pgxpool.Pool) {
	t.Helper()
	if _, err := db.Exec(t.Context(), `UPDATE game_refresh_jobs SET next_run_at=now()-interval '1 day'`); err != nil {
		t.Fatal(err)
	}
}
func claimJobs(t *testing.T, store *Store) refreshClaim {
	t.Helper()
	claim, err := store.claimRefresh(t.Context(), DefaultRefreshPolicy())
	if err != nil {
		t.Fatal(err)
	}
	return claim
}

func succeeded(claim refreshClaim) []refreshOutcome {
	return make([]refreshOutcome, len(claim.Jobs))
}

func TestRefreshLeaseRecoveryFencesOldResults(t *testing.T) {
	store, db := newTestStore(t)
	game := upsertOne(t, store, zelda)
	upsertOne(t, store, witcher)
	dueRefresh(t, db)
	old := claimJobs(t, store)
	if len(old.Jobs) != 2 {
		t.Fatalf("claimed %d jobs, want both due jobs in one batch", len(old.Jobs))
	}
	if again := claimJobs(t, store); len(again.Jobs) != 0 {
		t.Fatalf("duplicate claim: %+v", again)
	}
	// Only one job of the batch expires and moves to a new owner.
	if _, err := db.Exec(t.Context(), `UPDATE game_refresh_jobs SET next_run_at=now()-interval '1 second' WHERE game_id=$1`, game.ID); err != nil {
		t.Fatal(err)
	}
	fresh := claimJobs(t, NewStore(db))
	if len(fresh.Jobs) != 1 || fresh.Jobs[0].ID != game.ID {
		t.Fatalf("recovered claim: %+v", fresh)
	}
	changed := zelda
	changed.Title = "New title"
	if err := store.finishRefresh(t.Context(), old, []SourceGame{changed}, succeeded(old)); !errors.Is(err, errLeaseLost) {
		t.Fatalf("stale owner: %v", err)
	}
	assertCount(t, db, 0, `SELECT count(*) FROM games WHERE title='New title'`)
	assertCount(t, db, 2, `SELECT count(*) FROM game_refresh_jobs WHERE isfinite(next_run_at) AND next_run_at > now()`)
	if err := store.finishRefresh(t.Context(), fresh, []SourceGame{zelda}, succeeded(fresh)); err != nil {
		t.Fatal(err)
	}
	detail, err := store.Detail(t.Context(), game.ID)
	if err != nil {
		t.Fatal(err)
	}
	if detail.Game.Title != game.Title || !detail.Game.UpdatedAt.Equal(game.UpdatedAt) {
		t.Fatal("unchanged refresh changed data")
	}
	assertCount(t, db, 1, `SELECT count(*) FROM game_refresh_jobs WHERE last_error IS NULL AND attempts=0 AND last_success_at IS NOT NULL AND next_run_at='infinity'`)
}
func TestConcurrentRefreshClaimsHaveOneOwner(t *testing.T) {
	store, db := newTestStore(t)
	upsertOne(t, store, zelda)
	upsertOne(t, store, witcher)
	dueRefresh(t, db)
	var wg sync.WaitGroup
	results := make(chan refreshClaim, 2)
	for range 2 {
		wg.Go(func() { results <- claimJobs(t, store) })
	}
	wg.Wait()
	close(results)
	claimed := 0
	for claim := range results {
		claimed += len(claim.Jobs)
	}
	if claimed != 2 {
		t.Fatalf("claimed %d jobs, want each job once", claimed)
	}
	assertCount(t, db, 1, `SELECT count(DISTINCT next_run_at) FROM game_refresh_jobs`)
}

func TestNewGamesWaitForAReadBeforeTheirFirstCheck(t *testing.T) {
	store, db := newTestStore(t)
	game := upsertOne(t, store, zelda)
	assertCount(t, db, 1, `SELECT count(*) FROM game_refresh_jobs WHERE next_run_at='infinity'`)
	if claim := claimJobs(t, store); len(claim.Jobs) != 0 {
		t.Fatalf("unread game claimed: %+v", claim)
	}
	if got := store.idleWait(t.Context(), DefaultRefreshPolicy()); got != DefaultRefreshPolicy().Idle {
		t.Fatalf("parked jobs wait %s", got)
	}
	if err := store.queueChecks(t.Context(), []string{game.ID}); err != nil {
		t.Fatal(err)
	}
	assertCount(t, db, 1, `SELECT count(*) FROM game_refresh_jobs WHERE next_run_at BETWEEN now() AND now()+interval '31 seconds'`)
}

func TestQueueChecksRespectsRecentChecksAndRetries(t *testing.T) {
	store, db := newTestStore(t)
	checked := upsertOne(t, store, zelda)
	stale := upsertOne(t, store, witcher)
	retrying := upsertOne(t, store, bloodAndWine)
	if _, err := db.Exec(t.Context(), `UPDATE game_refresh_jobs SET last_success_at=now()-interval '1 hour' WHERE game_id=$1`, checked.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(t.Context(), `UPDATE game_refresh_jobs SET last_success_at=now()-interval '25 hours' WHERE game_id=$1`, stale.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(t.Context(), `UPDATE game_refresh_jobs SET attempts=2, last_error='provider_unavailable', next_run_at=now()+interval '10 minutes' WHERE game_id=$1`, retrying.ID); err != nil {
		t.Fatal(err)
	}
	ids := []string{checked.ID, stale.ID, retrying.ID}
	if err := store.queueChecks(t.Context(), ids); err != nil {
		t.Fatal(err)
	}
	assertCount(t, db, 1, `SELECT count(*) FROM game_refresh_jobs WHERE game_id=$1 AND next_run_at='infinity'`, checked.ID)
	assertCount(t, db, 1, `SELECT count(*) FROM game_refresh_jobs WHERE game_id=$1 AND next_run_at<now()+interval '31 seconds'`, stale.ID)
	assertCount(t, db, 1, `SELECT count(*) FROM game_refresh_jobs WHERE game_id=$1 AND next_run_at>now()+interval '9 minutes'`, retrying.ID)
	// A second read of a queued game must not push its check further out.
	if _, err := db.Exec(t.Context(), `UPDATE game_refresh_jobs SET next_run_at=now()+interval '5 seconds' WHERE game_id=$1`, stale.ID); err != nil {
		t.Fatal(err)
	}
	if err := store.queueChecks(t.Context(), ids); err != nil {
		t.Fatal(err)
	}
	assertCount(t, db, 1, `SELECT count(*) FROM game_refresh_jobs WHERE game_id=$1 AND next_run_at<now()+interval '6 seconds'`, stale.ID)
}

func TestRefreshBatchLoadsOnlyChangedGames(t *testing.T) {
	store, db := newTestStore(t)
	before := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)
	unchanged, changed := zelda, witcher
	unchanged.SourceUpdatedAt, changed.SourceUpdatedAt = before, before
	upsertOne(t, store, unchanged)
	upsertOne(t, store, changed)
	dueRefresh(t, db)
	changed.SourceUpdatedAt = before.Add(48 * time.Hour)
	changed.Title = "The Witcher 3: Wild Hunt (updated)"
	source := &fakeSource{known: []SourceGame{unchanged, changed, bloodAndWine}}
	store.runNextRefresh(t.Context(), NewImporter(source, store), DefaultRefreshPolicy(), nil, nil, slog.New(slog.DiscardHandler))
	if want := []string{"updated", "games", "children", "children"}; !slices.Equal(source.requests, want) {
		t.Fatalf("provider requests = %v, want %v", source.requests, want)
	}
	if len(source.externalIDs) != 1 || source.externalIDs[0] != witcher.ExternalID {
		t.Fatalf("loaded %v, want only the changed game", source.externalIDs)
	}
	assertCount(t, db, 1, `SELECT count(*) FROM games WHERE title=$1`, changed.Title)
	assertCount(t, db, 1, `SELECT count(*) FROM games WHERE title=$1`, bloodAndWine.Title)
	assertCount(t, db, 2, `SELECT count(*) FROM game_refresh_jobs j JOIN game_external_ids e USING (game_id)
		WHERE e.external_id IN ('7346','1942') AND j.last_error IS NULL AND j.next_run_at='infinity' AND j.last_success_at IS NOT NULL`)
	assertCount(t, db, 1, `SELECT count(*) FROM game_refresh_jobs j JOIN game_external_ids e USING (game_id)
		WHERE e.external_id='1942' AND j.source_updated_at=$1`, changed.SourceUpdatedAt)
}

func TestRefreshBatchMarksOnlyVanishedGamesMissing(t *testing.T) {
	store, db := newTestStore(t)
	upsertOne(t, store, zelda)
	upsertOne(t, store, witcher)
	dueRefresh(t, db)
	source := &fakeSource{known: []SourceGame{zelda}}
	store.runNextRefresh(t.Context(), NewImporter(source, store), DefaultRefreshPolicy(), nil, nil, slog.New(slog.DiscardHandler))
	assertCount(t, db, 1, `SELECT count(*) FROM game_refresh_jobs j JOIN game_external_ids e USING (game_id)
		WHERE e.external_id='1942' AND j.next_run_at='infinity' AND j.last_error='provider_missing'`)
	assertCount(t, db, 1, `SELECT count(*) FROM game_refresh_jobs j JOIN game_external_ids e USING (game_id)
		WHERE e.external_id='7346' AND j.last_error IS NULL`)
}

func TestRestartedWorkerProcessesWaitingJobs(t *testing.T) {
	store, db := newTestStore(t)
	upsertOne(t, store, zelda)
	upsertOne(t, store, witcher)
	dueRefresh(t, db)
	// A previous process died while holding one job.
	if _, err := db.Exec(t.Context(), `UPDATE game_refresh_jobs SET attempts=1, next_run_at=now()-interval '1 second'
		WHERE game_id=(SELECT game_id FROM game_external_ids WHERE external_id='7346')`); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 300*time.Millisecond)
	defer cancel()
	source := &fakeSource{known: []SourceGame{zelda, witcher}}
	if err := NewStore(db).RunRefresh(ctx, NewImporter(source, store), DefaultRefreshPolicy(), nil, nil, slog.New(slog.DiscardHandler)); err != nil {
		t.Fatal(err)
	}
	assertCount(t, db, 2, `SELECT count(*) FROM game_refresh_jobs WHERE last_error IS NULL AND last_success_at IS NOT NULL AND next_run_at='infinity'`)
	if got := slices.Index(source.requests, "updated"); got != 0 || slices.Index(source.requests[1:], "updated") != -1 {
		t.Fatalf("provider requests = %v, want one batch check", source.requests)
	}
}

type refreshOutcomeCase struct {
	name                            string
	providerErr                     error
	missing, permanent, credentials bool
	want                            string
}

func TestRefreshWorkerOutcomes(t *testing.T) {
	for _, tc := range []refreshOutcomeCase{
		{name: "success", want: "pending"},
		{name: "retry", providerErr: errors.New("offline"), want: "pending"},
		{name: "permanent", providerErr: errors.New("rejected"), permanent: true, want: "failed"},
		{name: "credentials pause", providerErr: errors.New("credentials"), credentials: true, want: "pending"},
		{name: "missing", missing: true, want: "failed"},
	} {
		t.Run(tc.name, tc.run)
	}
}

func (tc refreshOutcomeCase) run(t *testing.T) {
	t.Helper()
	store, db := newTestStore(t)
	upsertOne(t, store, zelda)
	dueRefresh(t, db)
	source := &fakeSource{games: []SourceGame{zelda}, err: tc.providerErr}
	if tc.missing {
		source.games = nil
	}
	ctx, cancel := context.WithTimeout(t.Context(), 300*time.Millisecond)
	defer cancel()
	p := DefaultRefreshPolicy()
	p.Poll = time.Millisecond
	err := store.RunRefresh(ctx, NewImporter(source, store), p, func(error) bool { return tc.permanent }, func(error) bool { return tc.credentials }, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	var state string
	var attempts int
	var success *time.Time
	if err := db.QueryRow(t.Context(), `SELECT CASE WHEN last_error IS NOT NULL AND next_run_at='infinity' THEN 'failed' ELSE 'pending' END,
		attempts, last_success_at FROM game_refresh_jobs`).Scan(&state, &attempts, &success); err != nil {
		t.Fatal(err)
	}
	if state != tc.want || (success != nil) != (tc.providerErr == nil && !tc.missing) {
		t.Fatalf("state=%s attempts=%d success=%v", state, attempts, success != nil)
	}
	if tc.credentials && attempts != 0 {
		t.Fatalf("auth consumed attempt: %d", attempts)
	}
	if tc.want == "failed" {
		// A permanent failure stays parked; only a new read could requeue it.
		assertCount(t, db, 1, `SELECT count(*) FROM game_refresh_jobs WHERE next_run_at='infinity' AND last_error IS NOT NULL`)
		if claim := claimJobs(t, store); len(claim.Jobs) != 0 {
			t.Fatalf("permanent failure reclaimed: %+v", claim)
		}
	}
}
func TestTransientRefreshFailuresStartANewRoundAfterRecovery(t *testing.T) {
	store, db := newTestStore(t)
	upsertOne(t, store, zelda)
	p := DefaultRefreshPolicy()
	source := &fakeSource{games: []SourceGame{zelda}, err: errors.New("offline")}
	importer := NewImporter(source, store)
	logger := slog.New(slog.DiscardHandler)
	for attempt := 1; attempt <= p.MaxAttempts; attempt++ {
		dueRefresh(t, db)
		store.runNextRefresh(t.Context(), importer, p, nil, nil, logger)
		var actual int
		var delay float64
		if err := db.QueryRow(t.Context(), `SELECT attempts,extract(epoch FROM next_run_at-now()) FROM game_refresh_jobs WHERE last_error='provider_unavailable'`).Scan(&actual, &delay); err != nil {
			t.Fatal(err)
		}
		if actual != attempt {
			t.Fatalf("attempt=%d, want %d", actual, attempt)
		}
		if attempt == p.MaxAttempts && delay < p.Recovery.Seconds()-1 {
			t.Fatalf("exhausted retry round waits %fs, want at least %v", delay, p.Recovery)
		}
	}
	if claim := claimJobs(t, store); len(claim.Jobs) != 0 {
		t.Fatalf("refresh reclaimed before recovery: %+v", claim)
	}
	// The next round must call the provider again and commit its recovered data.
	dueRefresh(t, db)
	source.err = nil
	source.games[0].Title = "Recovered title"
	store.runNextRefresh(t.Context(), importer, p, nil, nil, logger)
	assertCount(t, db, 1, `SELECT count(*) FROM game_refresh_jobs WHERE attempts=0 AND last_error IS NULL AND last_success_at IS NOT NULL`)
	assertCount(t, db, 1, `SELECT count(*) FROM games WHERE title='Recovered title'`)
}

func TestSearchCleanupRetainsGamesAndRecentQueries(t *testing.T) {
	store, db := newTestStore(t)
	game := upsertOne(t, store, zelda)
	for _, key := range []string{"old", "recent"} {
		if err := store.recordSearch(t.Context(), key, []string{game.ID}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Exec(t.Context(), `UPDATE search_queries SET refreshed_at=now()-interval '31 days' WHERE query_key='old'`); err != nil {
		t.Fatal(err)
	}
	n, err := store.cleanupSearches(t.Context())
	if err != nil || n != 1 {
		t.Fatalf("cleanup %d %v", n, err)
	}
	assertCount(t, db, 1, `SELECT count(*) FROM games`)
	assertCount(t, db, 1, `SELECT count(*) FROM search_query_games`)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if err := store.RunRefresh(ctx, nil, DefaultRefreshPolicy(), nil, nil, slog.New(slog.DiscardHandler)); err != nil {
		t.Fatal(err)
	}
	if err := store.RunRefresh(ctx, nil, RefreshPolicy{}, nil, nil, slog.Default()); err == nil {
		t.Fatal("invalid policy accepted")
	}
}

type blockedRefreshSource struct {
	Source
	started chan struct{}
}

func (s blockedRefreshSource) UpdatedAt(ctx context.Context, _ []string) (map[string]time.Time, error) {
	close(s.started)
	<-ctx.Done()
	return nil, ctx.Err()
}
func TestRefreshShutdownRelinquishesClaim(t *testing.T) {
	store, db := newTestStore(t)
	upsertOne(t, store, zelda)
	dueRefresh(t, db)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	source := blockedRefreshSource{started: make(chan struct{})}
	done := make(chan error, 1)
	go func() {
		done <- store.RunRefresh(ctx, NewImporter(source, store), DefaultRefreshPolicy(), nil, nil, slog.New(slog.DiscardHandler))
	}()
	select {
	case <-source.started:
	case <-time.After(5 * time.Second):
		t.Fatal("worker never fetched")
	}
	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(6 * time.Second):
		t.Fatal("shutdown blocked")
	}
	assertCount(t, db, 1, `SELECT count(*) FROM game_refresh_jobs WHERE attempts=0 AND last_error='shutdown' AND next_run_at <= now()`)
}
func TestCleanupSkipsConcurrentSearchRenewal(t *testing.T) {
	store, db := newTestStore(t)
	game := upsertOne(t, store, zelda)
	if err := store.recordSearch(t.Context(), "renewing", []string{game.ID}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(t.Context(), `UPDATE search_queries SET refreshed_at=now()-interval '31 days'`); err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(context.Background())
	if _, err := tx.Exec(t.Context(), `UPDATE search_queries SET refreshed_at=now()`); err != nil {
		t.Fatal(err)
	}
	n, err := store.cleanupSearches(t.Context())
	if err != nil || n != 0 {
		t.Fatalf("cleanup during renewal: %d %v", n, err)
	}
	if err := tx.Commit(t.Context()); err != nil {
		t.Fatal(err)
	}
	n, err = store.cleanupSearches(t.Context())
	if err != nil || n != 0 {
		t.Fatalf("renewed query deleted: %d %v", n, err)
	}
}

type blockedSearchSource struct {
	Source
	started chan struct{}
}

func (s blockedSearchSource) Search(ctx context.Context, _ string, _ SearchFilter, _ int) ([]SourceGame, error) {
	close(s.started)
	<-ctx.Done()
	return nil, ctx.Err()
}

func TestServiceStopCancelsAndRejectsSearchRefreshes(t *testing.T) {
	source := blockedSearchSource{started: make(chan struct{})}
	service := newTestService(nil, source, DefaultSearchPolicy())
	query, err := newLocalQuery(SearchRequest{Query: "zelda", Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- service.run(t.Context(), service.searchRefresh(query)) }()
	t.Cleanup(service.Stop)
	select {
	case <-source.started:
	case <-time.After(time.Second):
		t.Fatal("search refresh did not start")
	}
	service.Stop()
	var refreshErr error
	select {
	case refreshErr = <-done:
	case <-time.After(time.Second):
		t.Fatal("search refresh did not stop")
	}
	service.Wait()
	if !errors.Is(refreshErr, context.Canceled) {
		t.Fatalf("refresh error: %v", refreshErr)
	}
	if err := service.run(t.Context(), service.searchRefresh(query)); !errors.Is(err, context.Canceled) {
		t.Fatalf("refresh started after Stop: %v", err)
	}
	service.Stop()
}

func TestIdleWaitFollowsNextDueJob(t *testing.T) {
	store, db := newTestStore(t)
	p := DefaultRefreshPolicy()
	if got := store.idleWait(t.Context(), p); got != p.Idle {
		t.Fatalf("empty queue waits %s, want %s", got, p.Idle)
	}
	upsertOne(t, store, zelda)
	if got := store.idleWait(t.Context(), p); got != p.Idle {
		t.Fatalf("parked job waits %s, want %s", got, p.Idle)
	}
	if _, err := db.Exec(t.Context(), `UPDATE game_refresh_jobs SET next_run_at=now()+interval '10 minutes'`); err != nil {
		t.Fatal(err)
	}
	// The database clock may run slightly ahead of the test process.
	if got := store.idleWait(t.Context(), p); got < 9*time.Minute || got > 10*time.Minute+time.Second {
		t.Fatalf("waits %s, want about 10m", got)
	}
	if _, err := db.Exec(t.Context(), `UPDATE game_refresh_jobs SET next_run_at=now()+interval '30 days'`); err != nil {
		t.Fatal(err)
	}
	if got := store.idleWait(t.Context(), p); got != p.Idle {
		t.Fatalf("distant job waits %s, want %s", got, p.Idle)
	}
	dueRefresh(t, db)
	if got := store.idleWait(t.Context(), p); got != p.Poll {
		t.Fatalf("due job waits %s, want %s", got, p.Poll)
	}
}
