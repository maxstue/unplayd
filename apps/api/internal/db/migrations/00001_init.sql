-- +goose Up
-- pg_trgm is created by infra/postgres/init.sh: the app role may not create extensions.

-- Catalog

CREATE TABLE games (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title text NOT NULL CHECK (length(title) > 0),
    kind text NOT NULL CHECK (kind IN (
        'game', 'edition', 'dlc', 'expansion', 'standalone_expansion', 'pack', 'update', 'bundle',
        'remake', 'remaster', 'expanded_game', 'port', 'mod', 'fork', 'episode', 'season'
    )),
    parent_id uuid REFERENCES games(id) ON DELETE RESTRICT CHECK (parent_id <> id),
    cover_url text,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX games_active_title ON games (lower(title), id) WHERE is_active;
CREATE INDEX games_active_title_trgm ON games USING gin (title gin_trgm_ops) WHERE is_active;
CREATE INDEX games_parent_kind ON games (parent_id, kind) WHERE parent_id IS NOT NULL;

-- Keeps the hierarchy at one level: a parent has no parent and a child has no
-- children, which also rules out cycles. The check runs at commit so a
-- transaction may re-parent in any order; locking the parent row makes
-- concurrent transactions see each other's committed hierarchy changes.
-- +goose StatementBegin
CREATE FUNCTION check_game_hierarchy() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    current_parent uuid;
BEGIN
    SELECT parent_id INTO current_parent FROM games WHERE id = NEW.id;
    IF current_parent IS NULL THEN
        RETURN NULL;
    END IF;
    PERFORM 1 FROM games WHERE id = current_parent AND parent_id IS NULL FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Game % cannot have a parent that has a parent itself', NEW.id
            USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM games WHERE parent_id = NEW.id) THEN
        RAISE EXCEPTION 'Game % cannot have a parent while it has children', NEW.id
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END;
$$;
-- +goose StatementEnd
CREATE CONSTRAINT TRIGGER games_single_level AFTER INSERT OR UPDATE OF parent_id ON games
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION check_game_hierarchy();

CREATE TABLE platforms (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (length(name) > 0)
);

CREATE TABLE game_platforms (
    game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    platform_id uuid NOT NULL REFERENCES platforms(id) ON DELETE RESTRICT,
    PRIMARY KEY (game_id, platform_id)
);

CREATE TABLE game_external_ids (
    source text NOT NULL CHECK (length(source) > 0),
    external_id text NOT NULL CHECK (length(external_id) > 0),
    game_id uuid NOT NULL REFERENCES games(id) ON DELETE RESTRICT,
    PRIMARY KEY (source, external_id)
);
CREATE INDEX game_external_ids_game ON game_external_ids (game_id);

CREATE TABLE platform_external_ids (
    source text NOT NULL CHECK (length(source) > 0),
    external_id text NOT NULL CHECK (length(external_id) > 0),
    platform_id uuid NOT NULL REFERENCES platforms(id) ON DELETE RESTRICT,
    PRIMARY KEY (source, external_id)
);
CREATE INDEX platform_external_ids_platform ON platform_external_ids (platform_id);

-- Remembers when a normalized search was last answered by the provider and
-- which games it returned, so later searches are answered locally, including
-- provider matches whose titles do not contain the query.
CREATE TABLE search_queries (
    query_key text PRIMARY KEY CHECK (length(query_key) BETWEEN 1 AND 400),
    refreshed_at timestamptz NOT NULL
);
CREATE INDEX search_queries_refreshed ON search_queries (refreshed_at);

CREATE TABLE search_query_games (
    query_key text NOT NULL REFERENCES search_queries(query_key) ON DELETE CASCADE,
    game_id uuid NOT NULL REFERENCES games(id) ON DELETE RESTRICT,
    PRIMARY KEY (query_key, game_id)
);
CREATE INDEX search_query_games_game ON search_query_games (game_id);

-- One job per provider game. A job is due when next_run_at has passed; the
-- worker claims it by moving next_run_at forward by its lease, which also
-- fences its results. 'infinity' parks a job until the game is read again or
-- marks a permanent failure (last_error set).
CREATE TABLE game_refresh_jobs (
    game_id uuid PRIMARY KEY REFERENCES games(id) ON DELETE RESTRICT,
    next_run_at timestamptz NOT NULL,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    last_error text,
    last_success_at timestamptz,
    -- The provider's update time of the stored data, if known.
    source_updated_at timestamptz
);
CREATE INDEX game_refresh_jobs_due ON game_refresh_jobs (next_run_at);

-- Users and their libraries

CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    clerk_id text NOT NULL UNIQUE CHECK (length(clerk_id) > 0),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE library_entries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    game_id uuid NOT NULL REFERENCES games(id) ON DELETE RESTRICT,
    platform_id uuid REFERENCES platforms(id) ON DELETE RESTRICT,
    ownership text NOT NULL CHECK (ownership IN ('owned', 'wishlist', 'subscription')),
    status text NOT NULL DEFAULT 'backlog' CHECK (status IN ('backlog', 'playing', 'paused', 'completed', 'dropped')),
    favorite boolean NOT NULL DEFAULT false,
    rating smallint CHECK (rating BETWEEN 1 AND 10),
    note text CHECK (length(note) BETWEEN 1 AND 10000),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, game_id)
);
CREATE INDEX library_entries_page ON library_entries (user_id, created_at DESC, id DESC);
CREATE INDEX library_entries_status ON library_entries (user_id, status);
CREATE INDEX library_entries_filters ON library_entries (user_id, ownership, platform_id);
