package catalog

import (
	"context"
	"errors"
	"log/slog"
	"math/rand/v2"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/maxstue/unplayd/apps/api/internal/catalog/catalogdb"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"
)

var errLeaseLost = errors.New("refresh lease lost")

const (
	// maxRefreshBatch bounds the jobs one worker round claims and checks with a
	// single provider request.
	maxRefreshBatch = 500
	// refreshLoadChunk bounds the changed games loaded with their relatives per
	// provider round trip, as in a search import, so their children stay within
	// the provider's per-request limit.
	refreshLoadChunk = maxSearchLimit
	// recheckAfter is how long a successful check covers a game: reads within
	// this window queue no new check.
	recheckAfter = 24 * time.Hour
	// accessDelay makes queued checks due shortly after the read, so reads close
	// together share one batch.
	accessDelay = 30 * time.Second
)

// RefreshPolicy bounds durable background work independently of HTTP requests.
type RefreshPolicy struct {
	Poll, Timeout, Lease, Retry time.Duration
	// Idle caps the wait while no job is due. Waiting for the next due job instead of
	// polling keeps the database quiet, so Railway can put the service to sleep.
	Idle time.Duration
	// Recovery separates retry rounds after MaxAttempts transient failures.
	Recovery time.Duration
	// MaxAttempts bounds a retry round; transient failures remain recoverable.
	MaxAttempts int
}

func DefaultRefreshPolicy() RefreshPolicy {
	return RefreshPolicy{Poll: 5 * time.Second, Timeout: 2 * time.Minute, Lease: 150 * time.Second, Retry: time.Minute, Recovery: time.Hour, MaxAttempts: 5, Idle: time.Hour}
}
func (p RefreshPolicy) valid() bool {
	return p.Poll > 0 && p.Timeout > 0 && p.Lease > p.Timeout && p.Retry > 0 && p.Recovery >= p.Retry && p.MaxAttempts > 0 && p.Idle >= p.Poll
}

type refreshJob struct {
	ID, ExternalID string
	Attempts       int
	// SourceUpdatedAt is the provider's update time of the stored data, if known.
	SourceUpdatedAt *time.Time
}

// refreshClaim is a batch of jobs claimed together. Claiming moves every job's
// next_run_at to Until, which marks the jobs as the claim's own: a job whose
// next_run_at changed was reclaimed after the lease ran out.
type refreshClaim struct {
	Until time.Time
	Jobs  []refreshJob
}

// queueChecks makes the refresh jobs of the given games due shortly, unless a
// check succeeded within recheckAfter or a retry is already scheduled.
func (s *Store) queueChecks(ctx context.Context, ids []string) error {
	return s.q.QueueChecks(ctx, catalogdb.QueueChecksParams{
		GameIds: ids, DelaySeconds: accessDelay.Seconds(), RecheckAfterSeconds: recheckAfter.Seconds(),
	})
}

// claimRefresh claims up to maxRefreshBatch due jobs for one lease. An empty
// claim means no job is due.
func (s *Store) claimRefresh(ctx context.Context, p RefreshPolicy) (refreshClaim, error) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	rows, err := s.q.ClaimRefreshJobs(ctx, catalogdb.ClaimRefreshJobsParams{
		LeaseSeconds: p.Lease.Seconds(), MaxAttempts: int32(p.MaxAttempts), MaxJobs: maxRefreshBatch,
	})
	var claim refreshClaim
	for _, row := range rows {
		claim.Until = row.NextRunAt
		claim.Jobs = append(claim.Jobs, refreshJob{
			ID: row.GameID, ExternalID: row.ExternalID, Attempts: int(row.Attempts), SourceUpdatedAt: row.SourceUpdatedAt,
		})
	}
	return claim, err
}

// refreshOutcome is how one job of a batch ends.
type refreshOutcome struct {
	code     string
	terminal bool
	// next delays a retry; successful jobs wait for the next read instead.
	next, pause time.Duration
	// checked is the provider's update time confirmed by a successful check.
	checked time.Time
}

// finishRefresh fences both catalog writes and acknowledgement in one
// transaction: the whole batch is discarded unless the claim still owns every job.
func (s *Store) finishRefresh(ctx context.Context, claim refreshClaim, games []SourceGame, outcomes []refreshOutcome) error {
	games, err := normalize(games)
	if err != nil {
		return err
	}
	ids := make([]string, len(claim.Jobs))
	params := catalogdb.FinishRefreshJobsParams{
		ClaimedUntil: claim.Until, GameIds: ids, Codes: make([]string, len(ids)),
		Delays: make([]float64, len(ids)), Terminal: make([]bool, len(ids)), Checked: make([]time.Time, len(ids)),
	}
	for index, job := range claim.Jobs {
		outcome := outcomes[index]
		ids[index] = job.ID
		params.Codes[index], params.Delays[index], params.Terminal[index] = outcome.code, outcome.next.Seconds(), outcome.terminal
		// The zero time precedes the epoch and means unknown.
		params.Checked[index] = outcome.checked
	}
	return s.inTx(ctx, pgx.TxOptions{}, func(_ pgx.Tx, q *catalogdb.Queries) error {
		// Imports lock identities before games; use the same order here.
		if err := lockIdentities(ctx, q, games); err != nil {
			return err
		}
		owned, err := q.LockClaimedJobs(ctx, catalogdb.LockClaimedJobsParams{GameIds: ids, ClaimedUntil: claim.Until})
		if err != nil {
			return err
		}
		if len(owned) != len(claim.Jobs) {
			return errLeaseLost
		}
		if len(games) > 0 {
			if _, err := upsertGames(ctx, q, games); err != nil {
				return err
			}
		}
		return q.FinishRefreshJobs(ctx, params)
	})
}

func jitter(d time.Duration) time.Duration { return d + time.Duration(rand.Float64()*0.1*float64(d)) }

// RunRefresh runs one bounded worker and weekly cache maintenance until cancellation.
// rejected classifies permanent provider errors; credentials classifies shared auth failure.
func (s *Store) RunRefresh(ctx context.Context, importer *Importer, p RefreshPolicy, rejected, credentials func(error) bool, logger *slog.Logger) error {
	if !p.valid() {
		return errors.New("invalid refresh policy")
	}
	timer := time.NewTimer(0)
	defer timer.Stop()
	nextCleanup := time.Time{}
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-timer.C:
		}
		if ctx.Err() != nil {
			return nil
		}
		if time.Now().After(nextCleanup) {
			nextCleanup = s.maintainRefresh(ctx, logger)
		}
		delay := p.Poll
		if importer != nil {
			delay = s.runNextRefresh(ctx, importer, p, rejected, credentials, logger)
		}

		timer.Reset(delay)
	}
}

// maintainRefresh schedules cleanup retries separately from provider work.
func (s *Store) maintainRefresh(ctx context.Context, logger *slog.Logger) time.Time {
	cleanupCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	count, err := s.cleanupSearches(cleanupCtx)
	cancel()
	next := 7 * 24 * time.Hour
	if err != nil {
		logger.Warn("search cache cleanup failed")
		next = time.Minute
	} else {
		logger.Info("search cache cleanup", "removed", count)
	}
	s.logRefreshStats(ctx, logger)
	return time.Now().Add(next)
}

func (p RefreshPolicy) outcome(ctx context.Context, j refreshJob, err error, rejected, credentials func(error) bool) refreshOutcome {
	if err == nil {
		return refreshOutcome{}
	}
	result := refreshOutcome{code: "provider_unavailable",
		next: jitter(min(p.Retry*time.Duration(1<<min(j.Attempts-1, 10)), time.Hour))}
	if j.Attempts >= p.MaxAttempts {
		result.next = jitter(p.Recovery)
	}
	if errors.Is(err, ErrNotFound) {
		result.code = "provider_missing"
		result.terminal = true
	}
	if rejected != nil && rejected(err) {
		result.code = "provider_rejected"
		result.terminal = true
	}
	if credentials != nil && credentials(err) {
		result = refreshOutcome{code: "provider_credentials", next: time.Minute, pause: time.Minute}
	}
	if ctx.Err() != nil {
		result.code = "shutdown"
		result.terminal = false
		result.next = 0
	}
	return result
}

func (s *Store) runNextRefresh(ctx context.Context, importer *Importer, p RefreshPolicy, rejected, credentials func(error) bool, logger *slog.Logger) time.Duration {
	claim, err := s.claimRefresh(ctx, p)
	if err != nil {
		logger.Warn("refresh claim failed")
		return p.Poll
	}
	if len(claim.Jobs) == 0 {
		return s.idleWait(ctx, p)
	}
	// Each round is its own trace; the worker has no request to belong to.
	ctx, span := otel.Tracer("github.com/maxstue/unplayd/apps/api/internal/catalog").Start(ctx, "catalog refresh",
		trace.WithNewRoot(), trace.WithAttributes(attribute.Int("refresh.jobs", len(claim.Jobs))))
	defer span.End()
	started := time.Now()
	jobCtx, cancel := context.WithTimeout(ctx, p.Timeout)
	result, fetchErr := importer.fetchRefresh(jobCtx, claim.Jobs)
	cancel()
	if fetchErr != nil {
		result.games = nil
	}
	outcomes := make([]refreshOutcome, len(claim.Jobs))
	var pause time.Duration
	failed, missing := 0, 0
	for index, job := range claim.Jobs {
		jobErr := fetchErr
		checked, found := result.checked[job.ExternalID]
		if jobErr == nil && !found {
			jobErr = ErrNotFound
			missing++
		}
		outcomes[index] = p.outcome(ctx, job, jobErr, rejected, credentials)
		outcomes[index].checked = checked
		if outcomes[index].code != "" {
			failed++
		}
		pause = max(pause, outcomes[index].pause)
	}
	// Completion has its own bounded context so shutdown can relinquish ownership.
	finishCtx, finishCancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	err = s.finishRefresh(finishCtx, claim, result.games, outcomes)
	finishCancel()
	if err != nil {
		logger.Warn("refresh completion failed", "jobs", len(claim.Jobs), "leaseLost", errors.Is(err, errLeaseLost))
		return pause
	}
	code := ""
	if fetchErr != nil {
		code = outcomes[0].code
	}
	logger.Info("catalog refresh", "jobs", len(claim.Jobs), "changed", result.changed, "missing", missing,
		"failed", failed, "result", code, "durationMs", time.Since(started).Milliseconds())
	return pause
}

// idleWait returns how long the worker may wait while no job is due: until the
// next due job or expiring lease, bounded by Poll and Idle.
func (s *Store) idleWait(ctx context.Context, p RefreshPolicy) time.Duration {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	next, err := s.q.NextDueAt(ctx)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return p.Idle
	case err != nil:
		return p.Poll
	}
	return min(max(time.Until(next), p.Poll), p.Idle)
}

// refreshResult is what a batch check found at the provider.
type refreshResult struct {
	// games are the changed games with their relatives, ready to store.
	games []SourceGame
	// checked maps the external IDs the provider still knows to their update time.
	checked map[string]time.Time
	// changed counts the games loaded again because the provider changed them.
	changed int
}

type backgroundRefreshKey struct{}

// IsBackgroundRefresh reports whether a provider call belongs to the refresh worker.
func IsBackgroundRefresh(ctx context.Context) bool {
	return ctx.Value(backgroundRefreshKey{}) == true
}

// fetchRefresh performs no writes: only the current lease owner may commit
// results. It checks every job with one request and loads only the games the
// provider changed since their stored data.
func (i *Importer) fetchRefresh(ctx context.Context, jobs []refreshJob) (refreshResult, error) {
	ctx = context.WithValue(ctx, backgroundRefreshKey{}, true)
	result := refreshResult{checked: map[string]time.Time{}}
	ids := make([]string, 0, len(jobs))
	for _, job := range jobs {
		if job.ExternalID != "" && !slices.Contains(ids, job.ExternalID) {
			ids = append(ids, job.ExternalID)
		}
	}
	if len(ids) == 0 {
		return result, nil
	}
	checked, err := i.source.UpdatedAt(ctx, ids)
	if err != nil {
		return refreshResult{}, err
	}
	changed := changedSince(jobs, ids, checked)
	result.checked = checked
	for chunk := range slices.Chunk(changed, refreshLoadChunk) {
		games, err := i.loadChanged(ctx, chunk, result.checked)
		if err != nil {
			return refreshResult{}, err
		}
		result.games = append(result.games, games...)
	}
	result.changed = len(changed)
	return result, nil
}

// changedSince lists the checked games the provider changed after their stored data.
func changedSince(jobs []refreshJob, ids []string, checked map[string]time.Time) []string {
	var changed []string
	for _, id := range ids {
		at, ok := checked[id]
		if !ok {
			continue
		}
		if stored := storedUpdate(jobs, id); stored == nil || at.After(*stored) {
			changed = append(changed, id)
		}
	}
	return changed
}

// loadChanged loads changed games with their relatives. Games the provider no
// longer returns are removed from checked, so their jobs end as missing.
func (i *Importer) loadChanged(ctx context.Context, ids []string, checked map[string]time.Time) ([]SourceGame, error) {
	found, err := i.source.Games(ctx, ids)
	if err != nil {
		return nil, err
	}
	for _, id := range ids {
		if !slices.ContainsFunc(found, func(game SourceGame) bool { return game.ExternalID == id }) {
			delete(checked, id)
		}
	}
	batch, err := i.withRelatives(ctx, found)
	return batch.games, err
}

func storedUpdate(jobs []refreshJob, externalID string) *time.Time {
	for _, job := range jobs {
		if job.ExternalID == externalID {
			return job.SourceUpdatedAt
		}
	}
	return nil
}

func (s *Store) cleanupSearches(ctx context.Context) (int64, error) {
	var total int64
	for {
		n, err := s.q.CleanupSearches(ctx)
		total += n
		if err != nil || n < 500 {
			return total, err
		}
	}
}

func (s *Store) logRefreshStats(ctx context.Context, logger *slog.Logger) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	if stats, err := s.q.RefreshStats(ctx); err == nil {
		logger.InfoContext(ctx, "refresh queue", "due", stats.Due, "failed", stats.Failed)
	}
}
