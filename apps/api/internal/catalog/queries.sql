-- Fixed catalog queries; sqlc generates catalogdb from them. The search query
-- is assembled in search.go.

-- Import

-- name: LockIdentity :exec
SELECT pg_advisory_xact_lock(hashtextextended(@key::text, 0));

-- name: PlatformIDByExternalID :one
SELECT platform_id FROM platform_external_ids WHERE source = @source AND external_id = @external_id;

-- name: InsertPlatform :one
INSERT INTO platforms (name) VALUES (@name) RETURNING id;

-- name: InsertPlatformExternalID :exec
INSERT INTO platform_external_ids (source, external_id, platform_id) VALUES (@source, @external_id, @platform_id);

-- name: RenamePlatform :exec
UPDATE platforms SET name = @name WHERE id = @id AND name <> @name;

-- name: GameIDByExternalID :one
SELECT game_id FROM game_external_ids WHERE source = @source AND external_id = @external_id;

-- name: InsertGame :one
INSERT INTO games (title, cover_url, backdrop_url, kind, release_date, release_precision)
VALUES (@title, @cover_url, @backdrop_url, @kind, @release_date, @release_precision) RETURNING id;

-- name: InsertGameExternalID :exec
INSERT INTO game_external_ids (source, external_id, game_id) VALUES (@source, @external_id, @game_id);

-- name: InsertRefreshJob :exec
-- Jobs only become due once the game is read (QueueChecks).
INSERT INTO game_refresh_jobs (game_id, next_run_at, source_updated_at) VALUES (@game_id, 'infinity', @source_updated_at);

-- name: AddGamePlatforms :exec
INSERT INTO game_platforms (game_id, platform_id) SELECT @game_id::uuid, unnest(@platform_ids::uuid[]);

-- name: SyncGamePlatforms :one
-- Replaces the platforms of a game and reports whether they changed.
WITH removed AS (
    DELETE FROM game_platforms WHERE game_id = @game_id::uuid AND NOT (platform_id = ANY(@platform_ids::uuid[])) RETURNING 1
), added AS (
    INSERT INTO game_platforms (game_id, platform_id) SELECT @game_id::uuid, unnest(@platform_ids::uuid[])
    ON CONFLICT DO NOTHING RETURNING 1
)
SELECT (EXISTS (SELECT 1 FROM removed) OR EXISTS (SELECT 1 FROM added))::boolean AS changed;

-- name: UpdateGame :exec
-- updated_at only advances when stored data changes.
UPDATE games SET title = @title::text, cover_url = sqlc.narg('cover_url')::text,
    backdrop_url = sqlc.narg('backdrop_url')::text, kind = @kind::text,
    release_date = sqlc.narg('release_date')::date, release_precision = sqlc.narg('release_precision')::text, updated_at = now()
WHERE id = @id::uuid AND (title IS DISTINCT FROM @title::text OR cover_url IS DISTINCT FROM sqlc.narg('cover_url')::text
    OR backdrop_url IS DISTINCT FROM sqlc.narg('backdrop_url')::text OR kind IS DISTINCT FROM @kind::text
    OR release_date IS DISTINCT FROM sqlc.narg('release_date')::date
    OR release_precision IS DISTINCT FROM sqlc.narg('release_precision')::text OR @platforms_changed::boolean);

-- name: AdvanceSourceUpdatedAt :exec
-- Loaded data is as new as the provider reports; a later check can skip it.
UPDATE game_refresh_jobs SET source_updated_at = @source_updated_at::timestamptz
WHERE game_id = @game_id::uuid AND (source_updated_at IS NULL OR source_updated_at < @source_updated_at::timestamptz);

-- name: ParentID :one
SELECT parent_id FROM games WHERE id = @id;

-- name: MoveChildren :exec
-- Moves stored children of games that become children to their new top
-- parent. parent_ids holds '' for games without a parent.
UPDATE games g SET parent_id = m.parent_id, updated_at = now()
FROM (SELECT unnest(@ids::uuid[]) AS id, NULLIF(unnest(@parent_ids::text[]), '')::uuid AS parent_id) m
WHERE m.parent_id IS NOT NULL AND g.parent_id = m.id AND g.id <> m.parent_id AND NOT (g.id = ANY(@ids::uuid[]));

-- name: SetParents :exec
-- parent_ids holds '' for games without a parent.
UPDATE games g SET parent_id = m.parent_id, updated_at = now()
FROM (SELECT unnest(@ids::uuid[]) AS id, NULLIF(unnest(@parent_ids::text[]), '')::uuid AS parent_id) m
WHERE g.id = m.id AND g.parent_id IS DISTINCT FROM m.parent_id;

-- Reads

-- name: LoadGames :many
-- One row per game and platform, platforms sorted by name.
SELECT g.id, g.title, g.kind, g.parent_id, parent.title AS parent_title, g.cover_url, g.backdrop_url, g.release_date, g.release_precision,
    g.is_active, g.updated_at,
    p.id AS platform_id, p.name AS platform_name
FROM games g
LEFT JOIN games parent ON parent.id = g.parent_id
LEFT JOIN game_platforms gp ON gp.game_id = g.id
LEFT JOIN platforms p ON p.id = gp.platform_id
WHERE g.id = ANY(@ids::uuid[])
ORDER BY g.id, lower(p.name), p.id;

-- name: ActiveChildIDs :many
SELECT id FROM games WHERE parent_id = @parent_id AND is_active
ORDER BY array_position(@kinds::text[], kind), lower(title), id;

-- name: ChildCounts :many
SELECT g.parent_id::uuid AS parent_id, g.kind, count(*)::int AS count
FROM games g WHERE g.parent_id = ANY(@parent_ids::uuid[]) AND g.is_active
GROUP BY g.parent_id, g.kind
ORDER BY g.parent_id, array_position(@kinds::text[], g.kind);

-- name: CursorPosition :one
SELECT lower(title)::text AS sort_title, updated_at FROM games WHERE id = @id;

-- Search cache

-- name: SearchIsFresh :one
SELECT (refreshed_at > now() - make_interval(secs => @max_age_seconds::float8))::boolean AS fresh
FROM search_queries WHERE query_key = @query_key;

-- name: TouchSearchQuery :exec
INSERT INTO search_queries (query_key, refreshed_at) VALUES (@query_key, now())
ON CONFLICT (query_key) DO UPDATE SET refreshed_at = excluded.refreshed_at;

-- name: ClearSearchQueryGames :exec
DELETE FROM search_query_games WHERE query_key = @query_key;

-- name: AddSearchQueryGames :exec
INSERT INTO search_query_games (query_key, game_id) SELECT @query_key::text, unnest(@game_ids::uuid[])
ON CONFLICT DO NOTHING;

-- name: CleanupSearches :execrows
DELETE FROM search_queries WHERE query_key IN (
    SELECT query_key FROM search_queries WHERE refreshed_at < now() - interval '30 days'
    ORDER BY refreshed_at LIMIT 500 FOR UPDATE SKIP LOCKED
);

-- Refresh jobs

-- name: QueueChecks :exec
-- Makes the jobs of just-read games due shortly, unless a check succeeded
-- recently, the job is running or a retry is scheduled.
UPDATE game_refresh_jobs SET next_run_at = now() + make_interval(secs => @delay_seconds::float8)
WHERE game_id = ANY(@game_ids::uuid[]) AND attempts = 0 AND last_error IS NULL
    AND next_run_at > now() + make_interval(secs => @delay_seconds::float8)
    AND (last_success_at IS NULL OR last_success_at < now() - make_interval(secs => @recheck_after_seconds::float8));

-- name: ClaimRefreshJobs :many
-- Claims due jobs by moving next_run_at to the end of the lease. All claimed
-- jobs share that value, which fences their results (FinishRefreshJobs).
WITH due AS (
    SELECT j.game_id FROM game_refresh_jobs j JOIN games g ON g.id = j.game_id
    WHERE g.is_active AND j.next_run_at <= now()
    ORDER BY j.next_run_at, j.game_id
    LIMIT @max_jobs FOR UPDATE OF j SKIP LOCKED
)
UPDATE game_refresh_jobs j SET
    next_run_at = now() + make_interval(secs => @lease_seconds::float8),
    attempts = CASE WHEN j.attempts >= @max_attempts::int THEN 1 ELSE j.attempts + 1 END
FROM due WHERE j.game_id = due.game_id
RETURNING j.game_id, j.next_run_at, j.attempts, j.source_updated_at,
    coalesce((SELECT e.external_id FROM game_external_ids e
        WHERE e.game_id = j.game_id AND e.source = 'igdb' ORDER BY e.external_id LIMIT 1), '')::text AS external_id;

-- name: LockClaimedJobs :many
-- Returns the jobs the claim still owns; an expired lease owns nothing.
SELECT game_id FROM game_refresh_jobs
WHERE game_id = ANY(@game_ids::uuid[]) AND next_run_at = @claimed_until::timestamptz
    AND @claimed_until::timestamptz > clock_timestamp()
FOR UPDATE;

-- name: FinishRefreshJobs :exec
-- An empty code is a success. checked holds the provider's update time or a
-- time before the epoch when unknown.
UPDATE game_refresh_jobs j SET
    next_run_at = CASE WHEN u.code = '' OR u.terminal THEN 'infinity' ELSE now() + make_interval(secs => u.delay) END,
    last_error = NULLIF(u.code, ''),
    last_success_at = CASE WHEN u.code = '' THEN now() ELSE j.last_success_at END,
    source_updated_at = CASE WHEN u.code = ''
        THEN greatest(j.source_updated_at, CASE WHEN u.checked > 'epoch' THEN u.checked END)
        ELSE j.source_updated_at END,
    attempts = CASE WHEN u.code = '' THEN 0
        WHEN u.code IN ('provider_credentials', 'shutdown') THEN greatest(j.attempts - 1, 0)
        ELSE j.attempts END
FROM (SELECT unnest(@game_ids::uuid[]) AS game_id, unnest(@codes::text[]) AS code,
    unnest(@delays::float8[]) AS delay, unnest(@terminal::boolean[]) AS terminal,
    unnest(@checked::timestamptz[]) AS checked) u
WHERE j.game_id = u.game_id AND j.next_run_at = @claimed_until::timestamptz;

-- name: NextDueAt :one
SELECT j.next_run_at FROM game_refresh_jobs j JOIN games g ON g.id = j.game_id
WHERE g.is_active AND isfinite(j.next_run_at)
ORDER BY j.next_run_at LIMIT 1;

-- name: RefreshStats :one
SELECT count(*) FILTER (WHERE next_run_at <= now()) AS due,
    count(*) FILTER (WHERE last_error IS NOT NULL AND next_run_at = 'infinity') AS failed
FROM game_refresh_jobs;

-- Charts

-- name: FreshCharts :many
SELECT chart FROM game_chart_refreshes
WHERE refreshed_at > now() - make_interval(secs => @max_age_seconds::float8);

-- name: RecordChartRefresh :exec
INSERT INTO game_chart_refreshes (chart, refreshed_at) VALUES (@chart, now())
ON CONFLICT (chart) DO UPDATE SET refreshed_at = excluded.refreshed_at;

-- name: LockCharts :exec
SELECT pg_advisory_xact_lock(hashtextextended('game_charts', 0));

-- name: ClearChart :exec
DELETE FROM game_charts WHERE chart = @chart;

-- name: AddChartGame :exec
INSERT INTO game_charts (chart, position, game_id, released_at)
VALUES (@chart, @position, @game_id, sqlc.narg('released_at'));

-- name: TopChartGames :many
SELECT c.chart, c.game_id, c.released_at FROM game_charts c JOIN games g ON g.id = c.game_id
WHERE g.is_active AND c.position < @size ORDER BY c.chart, c.position;

-- name: ChartPage :many
SELECT c.position, c.game_id, c.released_at FROM game_charts c JOIN games g ON g.id = c.game_id
WHERE g.is_active AND c.chart = @chart AND c.position >= @from_position
ORDER BY c.position LIMIT @page_limit;
