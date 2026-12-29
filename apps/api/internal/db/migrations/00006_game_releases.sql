-- +goose Up
-- The first release of a game. A vaguer date is the last day of its month, quarter or year.
ALTER TABLE games
    ADD COLUMN release_date date,
    ADD COLUMN release_precision text CHECK (release_precision IN ('day', 'month', 'quarter', 'year')),
    ADD CONSTRAINT games_release_complete CHECK ((release_date IS NULL) = (release_precision IS NULL));
-- As in 00005, stored games are loaded again: library games shortly after the deployment, others
-- once read.
UPDATE game_refresh_jobs SET source_updated_at = NULL, last_success_at = NULL;
UPDATE game_refresh_jobs j SET next_run_at = now() + interval '10 minutes'
WHERE j.last_error IS NULL AND j.next_run_at = 'infinity'
    AND EXISTS (SELECT 1 FROM library_entries e WHERE e.game_id = j.game_id);
