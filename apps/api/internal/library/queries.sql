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
  AND (sqlc.narg(status)::text IS NULL OR (e.ownership <> 'wishlist'
       AND (e.status = sqlc.narg(status) OR (sqlc.narg(status) = 'played' AND e.status IN ('paused', 'completed', 'dropped')))))
  AND (sqlc.narg(ownership)::text IS NULL OR e.ownership = sqlc.narg(ownership))
  AND (sqlc.narg(platform_id)::uuid IS NULL OR e.platform_id = sqlc.narg(platform_id))
  AND (sqlc.narg(release_state)::text IS NULL OR release_state(g.release_date, g.release_precision) = sqlc.narg(release_state))
  AND (NOT @favorites_only::boolean OR e.favorite)
  AND (NOT @playable_only::boolean OR e.ownership <> 'wishlist')
  AND g.title ILIKE ALL(@title_patterns::text[])
  AND (sqlc.narg(after_id)::uuid IS NULL OR CASE @sort::text
       WHEN 'title' THEN (lower(left(g.title, 32)), e.id) > (lower(sqlc.narg(after_title)::text), sqlc.narg(after_id)::uuid)
       WHEN 'release' THEN (release_order(g.release_date, g.release_precision), e.id)
            > (release_order(sqlc.narg(after_release)::date, sqlc.narg(after_precision)::text), sqlc.narg(after_id)::uuid)
       WHEN 'oldest' THEN (e.created_at, e.id) > (sqlc.narg(after_time)::timestamptz, sqlc.narg(after_id)::uuid)
       WHEN 'status_changed' THEN (coalesce(e.status_changed_at, 'epoch'), e.id) < (sqlc.narg(after_time)::timestamptz, sqlc.narg(after_id)::uuid)
       ELSE (e.created_at, e.id) < (sqlc.narg(after_time)::timestamptz, sqlc.narg(after_id)::uuid)
       END)
ORDER BY CASE WHEN @sort = 'title' THEN lower(left(g.title, 32)) END,
         CASE WHEN @sort = 'release' THEN release_order(g.release_date, g.release_precision) END,
         CASE WHEN @sort = 'oldest' THEN e.created_at END,
         CASE @sort WHEN 'newest' THEN e.created_at
                    WHEN 'status_changed' THEN coalesce(e.status_changed_at, 'epoch') END DESC,
         CASE WHEN @sort IN ('title', 'release', 'oldest') THEN e.id END,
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
SELECT status, count(*) FILTER (WHERE ownership <> 'wishlist') AS games,
       count(*) FILTER (WHERE ownership = 'wishlist') AS wished
FROM library_entries
WHERE user_id = @user_id
GROUP BY status;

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

-- name: ListLists :many
SELECT l.id, l.name, l.description, l.ranked, l.share_id, l.updated_at, count(i.game_id) AS games,
       count(e.id) FILTER (WHERE e.status = 'completed') AS completed,
       COALESCE(bool_or(i.game_id = sqlc.narg(game_id)::uuid), false)::boolean AS has_game,
       COALESCE(bool_or(i.game_id = sqlc.narg(game_id)::uuid AND i.note IS NOT NULL), false)::boolean AS has_note,
       ARRAY(SELECT g.cover_url FROM game_list_items c JOIN games g ON g.id = c.game_id
             WHERE c.list_id = l.id AND g.cover_url IS NOT NULL
             ORDER BY c.position LIMIT 5)::text[] AS cover_urls
FROM game_lists l
LEFT JOIN game_list_items i ON i.list_id = l.id
LEFT JOIN library_entries e ON e.user_id = l.user_id AND e.game_id = i.game_id
WHERE l.user_id = @user_id
GROUP BY l.id
ORDER BY l.updated_at DESC, l.id;

-- name: GetList :one
SELECT id, user_id, name, description, ranked, share_id, updated_at
FROM game_lists
WHERE id = @id AND user_id = @user_id;

-- name: GetSharedList :one
SELECT id, user_id, name, description, ranked, share_id, updated_at
FROM game_lists
WHERE share_id = @share_id::uuid;

-- name: ListItems :many
SELECT i.note, i.game_id, g.title AS game_title, g.kind AS game_kind, g.cover_url AS game_cover_url,
       g.is_active AS game_is_active, g.release_date AS game_release_date,
       g.release_precision AS game_release_precision
FROM game_list_items i
JOIN games g ON g.id = i.game_id
WHERE i.list_id = @list_id
ORDER BY i.position, i.game_id;

-- name: InsertList :one
-- No row means the user has the maximum number of lists.
INSERT INTO game_lists (user_id, name, description, ranked)
SELECT @user_id, @name, sqlc.narg(description), @ranked
WHERE (SELECT count(*) FROM game_lists WHERE user_id = @user_id) < @max_lists::integer
RETURNING id;

-- name: LockList :one
SELECT name, description, ranked, (share_id IS NOT NULL)::boolean AS shared
FROM game_lists
WHERE id = @id AND user_id = @user_id
FOR UPDATE;

-- name: UpdateList :exec
-- Sharing a private list gives it a new random ID.
UPDATE game_lists
SET name = @name, description = sqlc.narg(description), ranked = @ranked, updated_at = now(),
    share_id = CASE WHEN @shared::boolean THEN COALESCE(share_id, gen_random_uuid()) END
WHERE id = @id;

-- name: TouchList :exec
UPDATE game_lists SET updated_at = now() WHERE id = @id;

-- name: DeleteList :exec
DELETE FROM game_lists WHERE id = @id AND user_id = @user_id;

-- name: CountListItem :one
SELECT count(*) AS games, COALESCE(bool_or(game_id = @game_id), false)::boolean AS has_game
FROM game_list_items
WHERE list_id = @list_id;

-- name: InsertListItem :execrows
-- Appends an active game; zero rows means the game is unknown or inactive.
INSERT INTO game_list_items (list_id, game_id, position)
SELECT @list_id, g.id, (SELECT COALESCE(max(position), 0) + 1 FROM game_list_items WHERE list_id = @list_id)
FROM games g
WHERE g.id = @game_id AND g.is_active;

-- name: UpdateListItemNote :exec
UPDATE game_list_items SET note = sqlc.narg(note) WHERE list_id = @list_id AND game_id = @game_id;

-- name: MoveListItem :exec
-- Numbers the other games from 1 and leaves the new position free for the moved one.
WITH others AS (
    SELECT o.game_id, row_number() OVER (ORDER BY o.position, o.game_id) AS place
    FROM game_list_items o
    WHERE o.list_id = @list_id AND o.game_id <> @game_id
)
UPDATE game_list_items i
SET position = COALESCE(o.place + (o.place >= @position::integer)::integer, @position)
FROM game_list_items t
LEFT JOIN others o ON o.game_id = t.game_id
WHERE t.list_id = @list_id AND i.list_id = t.list_id AND i.game_id = t.game_id;

-- name: DeleteListItem :execrows
DELETE FROM game_list_items WHERE list_id = @list_id AND game_id = @game_id;
