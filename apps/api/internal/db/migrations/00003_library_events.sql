-- +goose Up
-- What happened to a library game and when: every status change and every
-- evening the user logs. Entries keep the current state, events the way there.
CREATE TABLE library_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    game_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('played', 'backlog', 'playing', 'paused', 'completed', 'dropped')),
    note text CHECK (length(note) BETWEEN 1 AND 500),
    occurred_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (user_id, game_id) REFERENCES library_entries (user_id, game_id) ON DELETE CASCADE
);
CREATE INDEX library_events_timeline ON library_events (user_id, occurred_at DESC, id DESC);
CREATE INDEX library_events_game ON library_events (user_id, game_id, occurred_at DESC);

-- NULL until the status first changes; earlier changes were not recorded.
ALTER TABLE library_entries ADD COLUMN status_changed_at timestamptz;
