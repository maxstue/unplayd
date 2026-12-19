package catalog

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/maxstue/unplayd/apps/api/internal/catalog/catalogdb"
)

const (
	maxCursorLength = 512
	// Ranks order local search hits: exact title, title prefix, every query
	// word in the title, and games only the provider matched for the query.
	rankExact    = 0
	rankProvider = 3
)

var errInvalidCursor = fmt.Errorf("%w: cursor does not belong to this search", ErrInvalidRequest)

// SearchRequest is a search as received from a caller. Empty PlatformID and
// Cursor mean no platform filter and the first page.
type SearchRequest struct {
	Query      string
	Categories []Category
	PlatformID string
	Limit      int
	Cursor     string
}

// SearchPage is one page of search hits. NextCursor is empty on the last page.
type SearchPage struct {
	Hits           []SearchHit
	NextCursor     string
	RefreshPending bool
}

// localQuery is a validated search over stored games.
type localQuery struct {
	// key identifies the provider search: normalized query and categories.
	key        string
	text       string
	filter     SearchFilter
	categories []Category
	platformID string
	limit      int
	after      *cursor
}

func newLocalQuery(request SearchRequest) (localQuery, error) {
	text, err := validateQuery(request.Query)
	if err != nil {
		return localQuery{}, err
	}
	if err := validateLimit(request.Limit); err != nil {
		return localQuery{}, err
	}
	categories := slices.Clone(request.Categories)
	slices.Sort(categories)
	if len(slices.Compact(slices.Clone(categories))) != len(categories) {
		return localQuery{}, fmt.Errorf("%w: kind filters must be unique", ErrInvalidRequest)
	}
	filter, err := newSearchFilter(categories)
	if err != nil {
		return localQuery{}, err
	}
	query := localQuery{text: text, filter: filter, categories: categories, limit: request.Limit}
	if request.PlatformID != "" {
		if query.platformID, err = canonicalID(request.PlatformID); err != nil {
			return localQuery{}, fmt.Errorf("%w: platformId must be a UUID", ErrInvalidRequest)
		}
	}
	names := make([]string, len(categories))
	for index, category := range categories {
		names[index] = string(category)
	}
	query.key = strings.ToLower(text) + "\x1f" + strings.Join(names, ",")
	if request.Cursor != "" {
		if query.after, err = decodeCursor(request.Cursor, query.fingerprint()); err != nil {
			return localQuery{}, err
		}
	}
	return query, nil
}

// fingerprint binds cursors to the search they were issued for.
func (q localQuery) fingerprint() string {
	sum := sha256.Sum256([]byte(q.key + "\x1f" + q.platformID))
	return base64.RawURLEncoding.EncodeToString(sum[:12])
}

// patterns returns ILIKE patterns that each require one query word.
func (q localQuery) patterns() []string {
	words := strings.Fields(q.text)
	patterns := make([]string, len(words))
	for index, word := range words {
		patterns[index] = "%" + escapeLike(word) + "%"
	}
	return patterns
}

func escapeLike(value string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(value)
}

// cursor is the position of the last hit of a page.
type cursor struct {
	Rank        int    `json:"r"`
	ID          string `json:"i"`
	Fingerprint string `json:"f"`
	Title       string `json:"t,omitempty"`
	// Very long titles use a bounded version token and expire on modification.
	UpdatedAt *time.Time `json:"u,omitempty"`
}

func (c cursor) encode() string {
	data, _ := json.Marshal(c)
	return base64.RawURLEncoding.EncodeToString(data)
}

func decodeCursor(value, fingerprint string) (*cursor, error) {
	if len(value) > maxCursorLength {
		return nil, errInvalidCursor
	}
	data, err := base64.RawURLEncoding.DecodeString(value)
	if err != nil {
		return nil, errInvalidCursor
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var position cursor
	if err := decoder.Decode(&position); err != nil || decoder.More() {
		return nil, errInvalidCursor
	}
	if position.Fingerprint != fingerprint || position.Rank < rankExact || position.Rank > rankProvider || !uuidPattern.MatchString(position.ID) || (position.Title == "" && position.UpdatedAt == nil) {
		return nil, errInvalidCursor
	}
	return &position, nil
}

// canonicalID returns id in the lowercase form PostgreSQL returns UUIDs in.
func canonicalID(id string) (string, error) {
	if !uuidPattern.MatchString(id) {
		return "", fmt.Errorf("%w: game IDs must be UUIDs", ErrInvalidRequest)
	}
	return strings.ToLower(id), nil
}

// searchIsFresh reports whether the provider answered the search within maxAge.
func (s *Store) searchIsFresh(ctx context.Context, key string, maxAge time.Duration) (bool, error) {
	fresh, err := s.q.SearchIsFresh(ctx, catalogdb.SearchIsFreshParams{QueryKey: key, MaxAgeSeconds: maxAge.Seconds()})
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return fresh, err
}

// recordSearch stores the games the provider returned for a search.
func (s *Store) recordSearch(ctx context.Context, key string, gameIDs []string) error {
	return s.inTx(ctx, pgx.TxOptions{}, func(_ pgx.Tx, q *catalogdb.Queries) error {
		if err := q.TouchSearchQuery(ctx, key); err != nil {
			return err
		}
		if err := q.ClearSearchQueryGames(ctx, key); err != nil {
			return err
		}
		return q.AddSearchQueryGames(ctx, catalogdb.AddSearchQueryGamesParams{QueryKey: key, GameIds: gameIDs})
	})
}

// searchSQL finds the hits of a page. Candidates are active games whose title
// contains the longest query word, which the trigram index answers, and every
// query word, plus the games the provider returned for the search. It is the
// one query sqlc does not generate: its filters and keyset are optional.
const searchSQL = `WITH candidates AS (
		SELECT id FROM games
		WHERE is_active AND title ILIKE @longest::text AND title ILIKE ALL(@patterns::text[])
		UNION
		SELECT game_id FROM search_query_games WHERE query_key = @key::text
	), matches AS (
		SELECT g.id, lower(g.title) AS sort_title,
			CASE WHEN @filtered::boolean THEN g.id ELSE coalesce(g.parent_id, g.id) END AS hit_id,
			CASE WHEN lower(g.title) = lower(@text::text) THEN 0
				WHEN g.title ILIKE @prefix::text THEN 1
				WHEN g.title ILIKE ALL(@patterns::text[]) THEN 2
				ELSE 3 END AS rank
		FROM candidates c JOIN games g ON g.id = c.id
		WHERE g.is_active
			AND (@platform_id::uuid IS NULL OR EXISTS (SELECT 1 FROM game_platforms gp
				WHERE gp.game_id = g.id AND gp.platform_id = @platform_id::uuid))
			AND (NOT @filtered::boolean OR (@parents::boolean AND g.parent_id IS NULL) OR g.kind = ANY(@kinds::text[]))
	), hits AS (
		SELECT m.hit_id, min(m.rank) AS rank, lower(h.title) AS sort_title, h.updated_at,
			coalesce(array_agg(m.id ORDER BY m.rank, m.sort_title, m.id) FILTER (WHERE m.id <> m.hit_id), '{}') AS children
		FROM matches m JOIN games h ON h.id = m.hit_id AND h.is_active
		GROUP BY m.hit_id, h.title, h.updated_at
	)
	SELECT hit_id::text, rank, children::text[], sort_title, updated_at FROM hits
	WHERE @after_id::uuid IS NULL
		OR (rank, sort_title, hit_id) > (@after_rank::int, @after_title::text, @after_id::uuid)
	ORDER BY rank, sort_title, hit_id
	LIMIT @limit`

func (q localQuery) searchArgs() pgx.NamedArgs {
	var afterID *string
	afterRank, afterTitle := 0, ""
	if q.after != nil {
		afterID, afterRank, afterTitle = &q.after.ID, q.after.Rank, q.after.Title
	}
	patterns := q.patterns()
	kinds := make([]string, len(q.filter.Kinds))
	for i, kind := range q.filter.Kinds {
		kinds[i] = string(kind)
	}
	return pgx.NamedArgs{
		"key": q.key, "patterns": patterns, "text": q.text, "prefix": escapeLike(q.text) + "%",
		"longest":     slices.MaxFunc(patterns, func(a, b string) int { return len(a) - len(b) }),
		"platform_id": optional(q.platformID),
		"filtered":    !q.filter.empty(), "parents": q.filter.Parents, "kinds": kinds,
		"after_id": afterID, "after_rank": afterRank, "after_title": afterTitle,
		"limit": q.limit + 1,
	}
}

// hitRow is one row of searchSQL.
type hitRow struct {
	HitID     string    `db:"hit_id"`
	Rank      int       `db:"rank"`
	Children  []string  `db:"children"`
	SortTitle string    `db:"sort_title"`
	UpdatedAt time.Time `db:"updated_at"`
}

// search answers q from stored active games. Games match when their title
// contains every query word or the provider returned them for the same search.
// Without a kind filter every match counts for its parent, which becomes the
// hit; with a filter the matching games themselves are the hits. Hits are
// ordered by their best rank, title and ID; next is nil on the last page.
func (s *Store) search(ctx context.Context, lq localQuery) ([]SearchHit, *cursor, error) {
	var hits []SearchHit
	var next *cursor
	err := s.inTx(ctx, readOnly, func(tx pgx.Tx, q *catalogdb.Queries) error {
		if lq.after != nil && lq.after.Title == "" {
			position, err := q.CursorPosition(ctx, lq.after.ID)
			if errors.Is(err, pgx.ErrNoRows) || (err == nil && !position.UpdatedAt.Equal(*lq.after.UpdatedAt)) {
				return errInvalidCursor
			}
			if err != nil {
				return err
			}
			lq.after.Title = position.SortTitle
		}
		rows, _ := tx.Query(ctx, searchSQL, lq.searchArgs())
		found, err := pgx.CollectRows(rows, pgx.RowToStructByName[hitRow])
		if err != nil {
			return err
		}
		if len(found) > lq.limit {
			found = found[:lq.limit]
			last := found[len(found)-1]
			next = &cursor{Rank: last.Rank, ID: last.HitID, Fingerprint: lq.fingerprint(), Title: last.SortTitle}
			if len(next.encode()) > maxCursorLength {
				next.Title = ""
				next.UpdatedAt = &last.UpdatedAt
			}
		}
		hits, err = loadHits(ctx, q, found)
		return err
	})
	return hits, next, err
}

// loadHits loads the games of found with the child counts of parents.
func loadHits(ctx context.Context, q *catalogdb.Queries, found []hitRow) ([]SearchHit, error) {
	var ids, parentIDs []string
	for _, hit := range found {
		ids = append(ids, hit.HitID)
		ids = append(ids, hit.Children...)
	}
	games, err := loadGames(ctx, q, ids)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]Game, len(games))
	for _, game := range games {
		byID[game.ID] = game
		if game.Parent == nil {
			parentIDs = append(parentIDs, game.ID)
		}
	}
	counts, err := childCounts(ctx, q, parentIDs)
	if err != nil {
		return nil, err
	}
	hits := make([]SearchHit, 0, len(found))
	for _, row := range found {
		hit := newHit(byID[row.HitID])
		if hit.Game.Parent == nil && counts[row.HitID] != nil {
			hit.ChildCounts = counts[row.HitID]
		}
		for _, child := range row.Children {
			hit.MatchedChildren = append(hit.MatchedChildren, byID[child])
		}
		hits = append(hits, hit)
	}
	return hits, nil
}
