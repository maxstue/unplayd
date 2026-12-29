-- +goose Up
-- Lists of games that users put together. They hold any catalog game, also ones outside the library.
CREATE TABLE game_lists (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
    description text CHECK (length(description) BETWEEN 1 AND 2000),
    -- Shows the positions as places.
    ranked boolean NOT NULL DEFAULT false,
    -- Whoever knows it can read the list, without an account. NULL while the list is private.
    share_id uuid UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX game_lists_user ON game_lists (user_id, updated_at DESC, id);

CREATE TABLE game_list_items (
    list_id uuid NOT NULL REFERENCES game_lists(id) ON DELETE CASCADE,
    game_id uuid NOT NULL REFERENCES games(id) ON DELETE RESTRICT,
    -- Only orders the games; removed ones leave gaps.
    position integer NOT NULL,
    note text CHECK (length(note) BETWEEN 1 AND 500),
    PRIMARY KEY (list_id, game_id)
);
CREATE INDEX game_list_items_order ON game_list_items (list_id, position);
CREATE INDEX game_list_items_game ON game_list_items (game_id);
