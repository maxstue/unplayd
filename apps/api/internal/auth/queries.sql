-- name: UserIDByClerkID :one
SELECT id FROM users WHERE clerk_id = $1;

-- name: InsertUser :one
-- The no-op update makes RETURNING yield the row a concurrent request created.
-- Returns no row for a recently deleted account.
INSERT INTO users (clerk_id)
SELECT @clerk_id::text
WHERE NOT EXISTS (SELECT 1 FROM deleted_users d WHERE d.clerk_id = @clerk_id::text AND d.expires_at > now())
ON CONFLICT (clerk_id) DO UPDATE SET clerk_id = excluded.clerk_id
RETURNING id;

-- name: DeleteUser :exec
-- Library entries, including notes and ratings, go with the user (ON DELETE CASCADE).
-- The marker is set in the same statement, so no request can create the user in between.
WITH marker AS (
    INSERT INTO deleted_users (clerk_id)
    SELECT u.clerk_id FROM users u WHERE u.id = $1
    ON CONFLICT (clerk_id) DO UPDATE SET expires_at = excluded.expires_at
)
DELETE FROM users WHERE users.id = $1;

-- name: PurgeDeletedUsers :exec
DELETE FROM deleted_users WHERE expires_at <= now();
