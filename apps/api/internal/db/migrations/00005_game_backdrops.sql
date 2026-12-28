-- +goose Up
ALTER TABLE games ADD COLUMN backdrop_url text;
-- Stored games predate the column. Forgetting the provider's update time makes the next check
-- load them again. Library games are checked shortly after the deployment, others once read.
UPDATE game_refresh_jobs SET source_updated_at = NULL, last_success_at = NULL;
UPDATE game_refresh_jobs j SET next_run_at = now() + interval '10 minutes'
WHERE j.last_error IS NULL AND j.next_run_at = 'infinity'
    AND EXISTS (SELECT 1 FROM library_entries e WHERE e.game_id = j.game_id);
