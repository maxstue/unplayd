-- Every entry query selects the same columns, so the generated row types
-- convert into EntryRow.

-- name: GetEntry :one
SELECT e.id, e.game_id, g.title AS game_title, g.kind AS game_kind, g.cover_url AS game_cover_url,
       g.is_active AS game_is_active, e.platform_id, p.name AS platform_name, e.ownership, e.status,
       e.favorite, e.rating, e.note, e.created_at, e.updated_at
FROM library_entries e
JOIN games g ON g.id = e.game_id
LEFT JOIN platforms p ON p.id = e.platform_id
WHERE e.user_id = @user_id AND e.game_id = @game_id;

-- name: ListEntries :many
-- Keyset pagination over (created_at, id), newest first.
SELECT e.id, e.game_id, g.title AS game_title, g.kind AS game_kind, g.cover_url AS game_cover_url,
       g.is_active AS game_is_active, e.platform_id, p.name AS platform_name, e.ownership, e.status,
       e.favorite, e.rating, e.note, e.created_at, e.updated_at
FROM library_entries e
JOIN games g ON g.id = e.game_id
LEFT JOIN platforms p ON p.id = e.platform_id
WHERE e.user_id = @user_id
  AND (sqlc.narg(status)::text IS NULL OR e.status = sqlc.narg(status))
  AND (sqlc.narg(ownership)::text IS NULL OR e.ownership = sqlc.narg(ownership))
  AND (sqlc.narg(platform_id)::uuid IS NULL OR e.platform_id = sqlc.narg(platform_id))
  AND (NOT @favorites_only::boolean OR e.favorite)
  AND (sqlc.narg(after_created_at)::timestamptz IS NULL
       OR (e.created_at, e.id) < (sqlc.narg(after_created_at), sqlc.narg(after_id)::uuid))
ORDER BY e.created_at DESC, e.id DESC
LIMIT @row_limit;

-- name: EntriesForGames :many
SELECT e.id, e.game_id, g.title AS game_title, g.kind AS game_kind, g.cover_url AS game_cover_url,
       g.is_active AS game_is_active, e.platform_id, p.name AS platform_name, e.ownership, e.status,
       e.favorite, e.rating, e.note, e.created_at, e.updated_at
FROM library_entries e
JOIN games g ON g.id = e.game_id
LEFT JOIN platforms p ON p.id = e.platform_id
WHERE e.user_id = @user_id AND e.game_id = ANY(@game_ids::uuid[]);

-- name: NextGame :one
-- A random backlog entry the user can play, so none from the wishlist. The
-- excluded game sorts last, so it is drawn only when it is the sole candidate.
SELECT e.id, e.game_id, g.title AS game_title, g.kind AS game_kind, g.cover_url AS game_cover_url,
       g.is_active AS game_is_active, e.platform_id, p.name AS platform_name, e.ownership, e.status,
       e.favorite, e.rating, e.note, e.created_at, e.updated_at
FROM library_entries e
JOIN games g ON g.id = e.game_id
LEFT JOIN platforms p ON p.id = e.platform_id
WHERE e.user_id = @user_id AND e.status = 'backlog' AND e.ownership <> 'wishlist'
  AND (sqlc.narg(platform_id)::uuid IS NULL OR e.platform_id = sqlc.narg(platform_id))
ORDER BY e.game_id IS NOT DISTINCT FROM sqlc.narg(exclude_game_id)::uuid, random()
LIMIT 1;

-- name: StatusCounts :many
SELECT status, count(*) AS games FROM library_entries WHERE user_id = @user_id GROUP BY status;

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
SET ownership = @ownership, platform_id = sqlc.narg(platform_id), status = @status, favorite = @favorite, rating = sqlc.narg(rating),
    note = sqlc.narg(note), updated_at = now()
WHERE user_id = @user_id AND game_id = @game_id;

-- name: DeleteEntry :exec
DELETE FROM library_entries WHERE user_id = @user_id AND game_id = @game_id;
