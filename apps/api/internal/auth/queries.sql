-- name: UserIDByClerkID :one
SELECT id FROM users WHERE clerk_id = $1;

-- name: InsertUser :one
-- The no-op update makes RETURNING yield the row a concurrent request created.
INSERT INTO users (clerk_id) VALUES ($1)
ON CONFLICT (clerk_id) DO UPDATE SET clerk_id = excluded.clerk_id
RETURNING id;
