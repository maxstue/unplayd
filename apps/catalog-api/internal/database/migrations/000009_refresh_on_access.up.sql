BEGIN;
-- IGDB's updated_at of the game when it was last checked or loaded. A check
-- only loads the full game again when IGDB reports a newer value.
ALTER TABLE catalog.refresh_jobs ADD COLUMN source_updated_at timestamptz;
-- Refreshes now only run after a game is read. Jobs without a pending retry
-- wait until then; retries keep their schedule.
UPDATE catalog.refresh_jobs SET next_run_at = 'infinity'
WHERE state = 'pending' AND last_error_code IS NULL;
COMMIT;
