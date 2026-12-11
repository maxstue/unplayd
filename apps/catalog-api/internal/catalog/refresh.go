package catalog

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"math/rand/v2"
	"slices"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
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
	SourceUpdatedAt sql.NullTime
}

// refreshClaim is a batch of jobs leased together under one token.
type refreshClaim struct {
	Token string
	Jobs  []refreshJob
}

// queueChecks makes the refresh jobs of the given games due shortly, unless a
// check succeeded within recheckAfter or a retry is already scheduled.
func (s *Store) queueChecks(ctx context.Context, ids []string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE catalog.refresh_jobs SET next_run_at=now()+make_interval(secs=>$2)
 WHERE game_id=ANY($1::uuid[]) AND state='pending' AND last_error_code IS NULL
 AND next_run_at>now()+make_interval(secs=>$2)
 AND (last_success_at IS NULL OR last_success_at<now()-make_interval(secs=>$3))`,
		ids, accessDelay.Seconds(), recheckAfter.Seconds())
	return err
}

// claimRefresh leases up to maxRefreshBatch due jobs under one token. An empty
// claim means no job is due.
func (s *Store) claimRefresh(ctx context.Context, p RefreshPolicy) (refreshClaim, error) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	rows, err := s.db.QueryContext(ctx, `WITH candidate AS (
 SELECT j.game_id FROM catalog.refresh_jobs j JOIN catalog.games g ON g.id=j.game_id
 WHERE g.is_active AND ((j.state='pending' AND j.next_run_at<=now()) OR (j.state='running' AND j.lease_until<=now()))
 ORDER BY j.next_run_at, j.game_id FOR UPDATE OF j SKIP LOCKED LIMIT $3
 ), lease AS MATERIALIZED (SELECT gen_random_uuid() AS token)
 UPDATE catalog.refresh_jobs j SET state='running',
 attempts=CASE WHEN j.attempts >= $2 THEN 1 ELSE j.attempts+1 END,
 lease_token=lease.token, lease_until=now()+make_interval(secs=>$1), last_attempt_at=now()
 FROM candidate c, lease WHERE j.game_id=c.game_id
 RETURNING j.game_id, j.lease_token, j.attempts, j.source_updated_at,
 (SELECT external_id FROM catalog.external_game_ids WHERE game_id=j.game_id AND source='igdb' ORDER BY external_id LIMIT 1)`,
		p.Lease.Seconds(), p.MaxAttempts, maxRefreshBatch)
	if err != nil {
		return refreshClaim{}, err
	}
	defer rows.Close()
	var claim refreshClaim
	for rows.Next() {
		var j refreshJob
		var externalID sql.NullString
		if err := rows.Scan(&j.ID, &claim.Token, &j.Attempts, &j.SourceUpdatedAt, &externalID); err != nil {
			return refreshClaim{}, err
		}
		j.ExternalID = externalID.String
		claim.Jobs = append(claim.Jobs, j)
	}
	return claim, rows.Err()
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
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// Normal imports lock identities before games; use the same order here.
	if err := lockIdentities(ctx, tx, games); err != nil {
		return err
	}
	rows, err := tx.QueryContext(ctx, `SELECT game_id FROM catalog.refresh_jobs
 WHERE lease_token=$1::uuid AND state='running' AND lease_until>clock_timestamp() FOR UPDATE`, claim.Token)
	if err != nil {
		return err
	}
	owned := 0
	for rows.Next() {
		owned++
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	if owned != len(claim.Jobs) {
		return errLeaseLost
	}
	if len(games) > 0 {
		if _, err := upsertGames(ctx, tx, games); err != nil {
			return err
		}
	}
	ids := make([]string, len(claim.Jobs))
	codes := make([]string, len(claim.Jobs))
	delays := make([]float64, len(claim.Jobs))
	failed := make([]bool, len(claim.Jobs))
	checked := make([]pgtype.Timestamptz, len(claim.Jobs))
	for index, job := range claim.Jobs {
		outcome := outcomes[index]
		ids[index], codes[index], delays[index], failed[index] = job.ID, outcome.code, outcome.next.Seconds(), outcome.terminal
		checked[index] = pgtype.Timestamptz{Time: outcome.checked, Valid: !outcome.checked.IsZero()}
	}
	_, err = tx.ExecContext(ctx, `UPDATE catalog.refresh_jobs j SET
 state=CASE WHEN u.failed THEN 'failed' ELSE 'pending' END, lease_token=NULL, lease_until=NULL,
 next_run_at=CASE WHEN u.code='' THEN 'infinity' ELSE now()+make_interval(secs=>u.delay) END,
 last_error_code=NULLIF(u.code,''),
 last_success_at=CASE WHEN u.code='' THEN now() ELSE j.last_success_at END,
 source_updated_at=CASE WHEN u.code='' THEN greatest(j.source_updated_at, u.checked) ELSE j.source_updated_at END,
 attempts=CASE WHEN u.code='' THEN 0 WHEN u.code IN ('provider_credentials','shutdown') THEN greatest(j.attempts-1,0) ELSE j.attempts END
 FROM unnest($2::uuid[], $3::text[], $4::float8[], $5::bool[], $6::timestamptz[]) AS u(game_id, code, delay, failed, checked)
 WHERE j.game_id=u.game_id AND j.lease_token=$1::uuid`, claim.Token, ids, codes, delays, failed, checked)
	if err != nil {
		return err
	}
	return tx.Commit()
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
		logger.Warn("refresh completion failed", "jobs", len(claim.Jobs), "leaseLost", errors.Is(err, errLeaseLost), "claimId", claim.Token)
		return pause
	}
	code := ""
	if fetchErr != nil {
		code = outcomes[0].code
	}
	logger.Info("catalog refresh", "jobs", len(claim.Jobs), "changed", result.changed, "missing", missing,
		"failed", failed, "result", code, "durationMs", time.Since(started).Milliseconds(), "claimId", claim.Token)
	return pause
}

// idleWait returns how long the worker may wait while no job is due: until the next
// pending job or expiring lease, bounded by Poll and Idle.
func (s *Store) idleWait(ctx context.Context, p RefreshPolicy) time.Duration {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	var wait sql.NullFloat64
	err := s.db.QueryRowContext(ctx, `SELECT extract(epoch FROM least(
 (SELECT min(j.next_run_at) FROM catalog.refresh_jobs j JOIN catalog.games g ON g.id=j.game_id WHERE g.is_active AND j.state='pending' AND isfinite(j.next_run_at)),
 (SELECT min(lease_until) FROM catalog.refresh_jobs WHERE state='running')) - now())`).Scan(&wait)
	if err != nil {
		return p.Poll
	}
	if !wait.Valid {
		return p.Idle
	}
	return min(max(time.Duration(wait.Float64*float64(time.Second)), p.Poll), p.Idle)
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
		if stored := storedUpdate(jobs, id); !stored.Valid || at.After(stored.Time) {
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

func storedUpdate(jobs []refreshJob, externalID string) sql.NullTime {
	for _, job := range jobs {
		if job.ExternalID == externalID {
			return job.SourceUpdatedAt
		}
	}
	return sql.NullTime{}
}

func (s *Store) cleanupSearches(ctx context.Context) (int64, error) {
	var total int64
	for {
		result, err := s.db.ExecContext(ctx, `DELETE FROM catalog.search_queries WHERE query_key IN (
 SELECT query_key FROM catalog.search_queries WHERE refreshed_at < now()-interval '30 days'
 ORDER BY refreshed_at FOR UPDATE SKIP LOCKED LIMIT 500)`)
		if err != nil {
			return total, err
		}
		n, err := result.RowsAffected()
		if err != nil {
			return total, err
		}
		total += n
		if n < 500 {
			return total, nil
		}
	}
}
func (s *Store) logRefreshStats(ctx context.Context, logger *slog.Logger) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	var pending, running, failed int64
	var oldest sql.NullTime
	err := s.db.QueryRowContext(ctx, `SELECT count(*) FILTER(WHERE state='pending' AND next_run_at<=now()),count(*) FILTER(WHERE state='running'),count(*) FILTER(WHERE state='failed'),min(next_run_at) FILTER(WHERE state='pending' AND isfinite(next_run_at)) FROM catalog.refresh_jobs`).Scan(&pending, &running, &failed, &oldest)
	if err == nil {
		logger.Info("refresh queue", "due", pending, "running", running, "failed", failed, "oldestDueAt", oldest.Time)
	}
}
