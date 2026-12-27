-- +goose Up
-- The provider's current lists of notable games, such as recent releases.
-- A refresh replaces every chart the provider answered.
CREATE TABLE game_charts (
    chart text NOT NULL CHECK (chart IN ('recent', 'upcoming', 'played')),
    position integer NOT NULL CHECK (position >= 0),
    game_id uuid NOT NULL REFERENCES games(id) ON DELETE RESTRICT,
    released_at timestamptz,
    PRIMARY KEY (chart, position)
);
CREATE INDEX game_charts_game ON game_charts (game_id);
-- When the provider last answered each chart, even if the answer held no games.
CREATE TABLE game_chart_refreshes (
    chart text PRIMARY KEY CHECK (chart IN ('recent', 'upcoming', 'played')),
    refreshed_at timestamptz NOT NULL
);
