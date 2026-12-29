-- +goose Up
-- The first release of a game. A vaguer date is the last day of its month, quarter or year.
ALTER TABLE games
    ADD COLUMN release_date date,
    ADD COLUMN release_precision text CHECK (release_precision IN ('day', 'month', 'quarter', 'year')),
    ADD CONSTRAINT games_release_complete CHECK ((release_date IS NULL) = (release_precision IS NULL));
-- Whether a game is 'released', 'upcoming' or 'undated'. A coming year alone is not a date yet.
CREATE FUNCTION release_state(released date, exactness text) RETURNS text LANGUAGE sql STABLE
RETURN CASE
    WHEN released IS NULL THEN 'undated'
    WHEN released < current_date + (exactness = 'day')::integer THEN 'released'
    WHEN exactness = 'year' THEN 'undated'
    ELSE 'upcoming'
END;
-- Orders games by release: the next one first, then those that are out, latest first, then those
-- without a date, of which the ones with a year come first.
CREATE FUNCTION release_order(released date, exactness text) RETURNS integer LANGUAGE sql STABLE
RETURN CASE release_state(released, exactness)
    WHEN 'upcoming' THEN released - date '1970-01-01'
    WHEN 'released' THEN 1000000 - (released - date '1970-01-01')
    ELSE 2000000 + coalesce(released - date '1970-01-01', 1000000)
END;
-- As in 00005, stored games are loaded again: library games shortly after the deployment, others
-- once read.
UPDATE game_refresh_jobs SET source_updated_at = NULL, last_success_at = NULL;
UPDATE game_refresh_jobs j SET next_run_at = now() + interval '10 minutes'
WHERE j.last_error IS NULL AND j.next_run_at = 'infinity'
    AND EXISTS (SELECT 1 FROM library_entries e WHERE e.game_id = j.game_id);
-- A game is on the wishlist or has a status. Whoever plays or finished a game has it.
UPDATE library_entries SET ownership = 'owned' WHERE ownership = 'wishlist' AND status <> 'backlog';
ALTER TABLE library_entries
    ADD CONSTRAINT library_entries_wished CHECK (ownership <> 'wishlist' OR status = 'backlog');
