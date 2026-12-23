-- +goose Up
-- Session tokens stay valid for a short time after an account is deleted.
-- Until its marker expires, such a token must not create the user again.
CREATE TABLE deleted_users (
    clerk_id text PRIMARY KEY,
    expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes'
);
