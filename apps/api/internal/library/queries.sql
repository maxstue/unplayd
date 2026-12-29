-- Every entry query selects the same columns, so the generated row types
-- convert into EntryRow.

-- name: GetEntry :one
SELECT e.id, e.game_id, g.title AS game_title, g.kind AS game_kind, g.cover_url AS game_cover_url,
       g.is_active AS game_is_active, g.release_date AS game_release_date,
       g.release_precision AS game_release_precision, e.platform_id, p.name AS platform_name, e.ownership, e.status,
       e.favorite, e.rating, e.note, e.created_at, e.updated_at, e.status_changed_at
FROM library_entries e
JOIN games g ON g.id = e.game_id
LEFT JOIN platforms p ON p.id = e.platform_id
WHERE e.user_id = @user_id AND e.game_id = @game_id;

-- name: ListEntries :many
-- Keyset pagination over the sort key and id. Titles compare by their first 32
-- characters, so a cursor stays short.
SELECT e.id, e.game_id, g.title AS game_title, g.kind AS game_kind, g.cover_url AS game_cover_url,
       g.is_active AS game_is_active, g.release_date AS game_release_date,
       g.release_precision AS game_release_precision, e.platform_id, p.name AS platform_name, e.ownership, e.status,
       e.favorite, e.rating, e.note, e.created_at, e.updated_at, e.status_changed_at
FROM library_entries e
JOIN games g ON g.id = e.game_id
LEFT JOIN platforms p ON p.id = e.platform_id
WHERE e.user_id = @user_id
  AND (sqlc.narg(status)::text IS NULL OR e.status = sqlc.narg(status))
  AND (sqlc.narg(ownership)::text IS NULL OR e.ownership = sqlc.narg(ownership))
  AND (sqlc.narg(platform_id)::uuid IS NULL OR e.platform_id = sqlc.narg(platform_id))
  AND (NOT @favorites_only::boolean OR e.favorite)
  AND (NOT @playable_only::boolean OR e.ownership <> 'wishlist')
  AND g.title ILIKE ALL(@title_patterns::text[])
  AND (sqlc.narg(after_id)::uuid IS NULL OR CASE @sort::text
       WHEN 'title' THEN (lower(left(g.title, 32)), e.id) > (lower(sqlc.narg(after_title)::text), sqlc.narg(after_id)::uuid)
       WHEN 'oldest' THEN (e.created_at, e.id) > (sqlc.narg(after_time)::timestamptz, sqlc.narg(after_id)::uuid)
       WHEN 'status_changed' THEN (coalesce(e.status_changed_at, 'epoch'), e.id) < (sqlc.narg(after_time)::timestamptz, sqlc.narg(after_id)::uuid)
       ELSE (e.created_at, e.id) < (sqlc.narg(after_time)::timestamptz, sqlc.narg(after_id)::uuid)
       END)
ORDER BY CASE WHEN @sort = 'title' THEN lower(left(g.title, 32)) END,
         CASE WHEN @sort = 'oldest' THEN e.created_at END,
         CASE @sort WHEN 'newest' THEN e.created_at
                    WHEN 'status_changed' THEN coalesce(e.status_changed_at, 'epoch') END DESC,
         CASE WHEN @sort IN ('title', 'oldest') THEN e.id END,
         e.id DESC
LIMIT @row_limit;

-- name: EntriesForGames :many
SELECT e.id, e.game_id, g.title AS game_title, g.kind AS game_kind, g.cover_url AS game_cover_url,
       g.is_active AS game_is_active, g.release_date AS game_release_date,
       g.release_precision AS game_release_precision, e.platform_id, p.name AS platform_name, e.ownership, e.status,
       e.favorite, e.rating, e.note, e.created_at, e.updated_at, e.status_changed_at
FROM library_entries e
JOIN games g ON g.id = e.game_id
LEFT JOIN platforms p ON p.id = e.platform_id
WHERE e.user_id = @user_id AND e.game_id = ANY(@game_ids::uuid[]);

-- name: Wishlist :many
-- The next release first, games without a date last.
SELECT e.id, e.game_id, g.title AS game_title, g.kind AS game_kind, g.cover_url AS game_cover_url,
       g.is_active AS game_is_active, g.release_date AS game_release_date,
       g.release_precision AS game_release_precision, e.platform_id, p.name AS platform_name, e.ownership, e.status,
       e.favorite, e.rating, e.note, e.created_at, e.updated_at, e.status_changed_at
FROM library_entries e
JOIN games g ON g.id = e.game_id
LEFT JOIN platforms p ON p.id = e.platform_id
WHERE e.user_id = @user_id AND e.ownership = 'wishlist'
ORDER BY g.release_date, lower(g.title), e.id
LIMIT @row_limit;

-- name: NextGame :one
-- A random backlog entry the user can play, so none from the wishlist. The
-- excluded game sorts last, so it is drawn only when it is the sole candidate.
SELECT e.id, e.game_id, g.title AS game_title, g.kind AS game_kind, g.cover_url AS game_cover_url,
       g.is_active AS game_is_active, g.release_date AS game_release_date,
       g.release_precision AS game_release_precision, e.platform_id, p.name AS platform_name, e.ownership, e.status,
       e.favorite, e.rating, e.note, e.created_at, e.updated_at, e.status_changed_at
FROM library_entries e
JOIN games g ON g.id = e.game_id
LEFT JOIN platforms p ON p.id = e.platform_id
WHERE e.user_id = @user_id AND e.status = 'backlog' AND e.ownership <> 'wishlist'
  AND (sqlc.narg(platform_id)::uuid IS NULL OR e.platform_id = sqlc.narg(platform_id))
ORDER BY e.game_id IS NOT DISTINCT FROM sqlc.narg(exclude_game_id)::uuid, random()
LIMIT 1;

-- name: StatusCounts :many
SELECT status, count(*) AS games FROM library_entries WHERE user_id = @user_id GROUP BY status;

-- name: OwnershipCounts :many
SELECT ownership, count(*) AS games FROM library_entries WHERE user_id = @user_id GROUP BY ownership;

-- name: RatingCounts :many
SELECT rating::smallint AS rating, count(*) AS games
FROM library_entries
WHERE user_id = @user_id AND rating IS NOT NULL
GROUP BY rating;

-- name: PlatformCounts :many
SELECT p.id, p.name, count(*) AS games
FROM library_entries e
JOIN platforms p ON p.id = e.platform_id
WHERE e.user_id = @user_id
GROUP BY p.id, p.name
ORDER BY games DESC, p.name, p.id;

-- name: Platforms :many
SELECT DISTINCT p.id, p.name
FROM library_entries e
JOIN platforms p ON p.id = e.platform_id
WHERE e.user_id = @user_id
ORDER BY p.name, p.id;

-- name: GameAvailability :one
-- Whether the game can be added, and whether the platform is one of its own.
SELECT g.is_active,
       (sqlc.narg(platform_id)::uuid IS NULL OR EXISTS (
           SELECT 1 FROM game_platforms gp WHERE gp.game_id = g.id AND gp.platform_id = sqlc.narg(platform_id)
       ))::boolean AS platform_available
FROM games g
WHERE g.id = @game_id;

-- name: InsertEntry :execrows
-- Adds an active game; zero rows means the user already tracks it or the
-- game is unknown or inactive.
INSERT INTO library_entries (user_id, game_id, platform_id, ownership)
SELECT @user_id, g.id, sqlc.narg(platform_id), @ownership
FROM games g
WHERE g.id = @game_id AND g.is_active
ON CONFLICT (user_id, game_id) DO NOTHING;

-- name: LockEntry :one
SELECT ownership, platform_id, status, favorite, rating, note
FROM library_entries
WHERE user_id = @user_id AND game_id = @game_id
FOR UPDATE;

-- name: UpdateEntry :exec
UPDATE library_entries
SET ownership = @ownership, platform_id = sqlc.narg(platform_id), status = @status, favorite = @favorite,
    rating = sqlc.narg(rating), note = sqlc.narg(note), updated_at = now(),
    status_changed_at = CASE WHEN status = @status THEN status_changed_at ELSE now() END
WHERE user_id = @user_id AND game_id = @game_id;

-- name: DeleteEntry :exec
DELETE FROM library_entries WHERE user_id = @user_id AND game_id = @game_id;

-- Every event query selects the same columns, so the generated row types
-- convert into ListEventsRow.

-- name: ListEvents :many
SELECT v.id, v.kind, v.note, v.occurred_at, e.rating, v.game_id, g.title AS game_title, g.kind AS game_kind,
       g.cover_url AS game_cover_url, g.is_active AS game_is_active, g.release_date AS game_release_date,
       g.release_precision AS game_release_precision
FROM library_events v
JOIN library_entries e ON e.user_id = v.user_id AND e.game_id = v.game_id
JOIN games g ON g.id = v.game_id
WHERE v.user_id = @user_id
  AND (sqlc.narg(game_id)::uuid IS NULL OR v.game_id = sqlc.narg(game_id))
  AND (sqlc.narg(from_time)::timestamptz IS NULL OR v.occurred_at >= sqlc.narg(from_time))
  AND (sqlc.narg(to_time)::timestamptz IS NULL OR v.occurred_at < sqlc.narg(to_time))
ORDER BY v.occurred_at DESC, v.id DESC
LIMIT @row_limit;

-- name: LogPlayed :one
-- No row means the user does not track the game.
WITH logged AS (
    INSERT INTO library_events (user_id, game_id, kind, note, occurred_at)
    SELECT t.user_id, t.game_id, 'played', sqlc.narg(note), COALESCE(sqlc.narg(occurred_at)::timestamptz, now())
    FROM library_entries t
    WHERE t.user_id = @user_id AND t.game_id = @game_id
    RETURNING *
)
SELECT v.id, v.kind, v.note, v.occurred_at, e.rating, v.game_id, g.title AS game_title, g.kind AS game_kind,
       g.cover_url AS game_cover_url, g.is_active AS game_is_active, g.release_date AS game_release_date,
       g.release_precision AS game_release_precision
FROM logged v
JOIN library_entries e ON e.user_id = v.user_id AND e.game_id = v.game_id
JOIN games g ON g.id = v.game_id;

-- name: InsertStatusEvent :exec
INSERT INTO library_events (user_id, game_id, kind) VALUES (@user_id, @game_id, @status);

-- name: DeleteEvent :exec
DELETE FROM library_events WHERE user_id = @user_id AND id = @id;
