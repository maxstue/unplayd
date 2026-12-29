package catalog

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/maxstue/unplayd/apps/api/internal/catalog/catalogdb"
)

var uuidPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

// Store persists catalog games.
type Store struct {
	pool *pgxpool.Pool
	q    *catalogdb.Queries
}

func NewStore(pool *pgxpool.Pool) *Store { return &Store{pool: pool, q: catalogdb.New(pool)} }

// inTx runs fn with queries bound to one transaction.
func (s *Store) inTx(ctx context.Context, options pgx.TxOptions, fn func(pgx.Tx, *catalogdb.Queries) error) error {
	return pgx.BeginTxFunc(ctx, s.pool, options, func(tx pgx.Tx) error { return fn(tx, s.q.WithTx(tx)) })
}

// readOnly is a consistent snapshot for multi-query reads.
var readOnly = pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}

type sourceKey struct{ source, externalID string }

// lockKey namespaces advisory locks so platforms and games never share a key space.
func (k sourceKey) lockKey(kind string) string { return kind + ":" + k.source + ":" + k.externalID }

// Upsert maps each external identity to exactly one catalog game and returns
// the stored games in input order. Existing UUIDs are kept; updated_at only
// advances when title, images, release, kind, parent or platforms change. Repeated
// entries for the same identity keep their first occurrence.
//
// Each game is linked to the top of its parent chain, resolved within the
// batch and then among stored games, so the hierarchy keeps a single level.
// A parent must be part of the batch or already stored. Stored children of a
// game that becomes a child move to its new parent.
func (s *Store) Upsert(ctx context.Context, games []SourceGame) ([]Game, error) {
	games, err := normalize(games)
	if err != nil || len(games) == 0 {
		return []Game{}, err
	}
	var stored []Game
	err = s.inTx(ctx, pgx.TxOptions{}, func(_ pgx.Tx, q *catalogdb.Queries) error {
		stored, err = upsertGames(ctx, q, games)
		return err
	})
	return stored, err
}

func upsertGames(ctx context.Context, q *catalogdb.Queries, games []SourceGame) ([]Game, error) {
	if err := lockIdentities(ctx, q, games); err != nil {
		return nil, err
	}
	platformIDs := map[sourceKey]string{}
	gameIDs := make(map[sourceKey]string, len(games))
	ordered := make([]string, 0, len(games))
	for _, game := range games {
		ids := make([]string, 0, len(game.Platforms))
		for _, platform := range game.Platforms {
			key := sourceKey{game.Source, platform.ExternalID}
			id, ok := platformIDs[key]
			if !ok {
				var err error
				if id, err = upsertPlatform(ctx, q, key, platform.Name); err != nil {
					return nil, err
				}
				platformIDs[key] = id
			}
			ids = append(ids, id)
		}
		id, err := upsertGame(ctx, q, game, ids)
		if err != nil {
			return nil, err
		}
		gameIDs[sourceKey{game.Source, game.ExternalID}] = id
		ordered = append(ordered, id)
	}
	if err := assignParents(ctx, q, games, gameIDs); err != nil {
		return nil, err
	}
	return loadGames(ctx, q, ordered)
}

func normalize(games []SourceGame) ([]SourceGame, error) {
	seen := map[sourceKey]bool{}
	result := make([]SourceGame, 0, len(games))
	for _, game := range games {
		game.Title = strings.TrimSpace(game.Title)
		if game.Source == "" || game.ExternalID == "" || game.Title == "" {
			return nil, fmt.Errorf("%w: source games require source, external ID and title", ErrInvalidRequest)
		}
		if !slices.Contains(kinds, game.Kind) {
			return nil, fmt.Errorf("%w: unknown game kind %q", ErrInvalidRequest, game.Kind)
		}
		if game.ParentExternalID == game.ExternalID {
			return nil, fmt.Errorf("%w: a game cannot be its own parent", ErrInvalidRequest)
		}
		key := sourceKey{game.Source, game.ExternalID}
		if seen[key] {
			continue
		}
		seen[key] = true
		platforms, err := normalizePlatforms(game.Platforms)
		if err != nil {
			return nil, err
		}
		game.Platforms = platforms
		result = append(result, game)
	}
	return result, nil
}

func normalizePlatforms(platforms []SourcePlatform) ([]SourcePlatform, error) {
	result := make([]SourcePlatform, 0, len(platforms))
	seen := map[string]bool{}
	for _, platform := range platforms {
		platform.Name = strings.TrimSpace(platform.Name)
		if platform.ExternalID == "" || platform.Name == "" {
			return nil, fmt.Errorf("%w: source platforms require external ID and name", ErrInvalidRequest)
		}
		if !seen[platform.ExternalID] {
			seen[platform.ExternalID] = true
			result = append(result, platform)
		}
	}
	return result, nil
}

// lockIdentities serializes concurrent imports of the same external identity,
// including the parents a batch links to. Keys are acquired in one global
// order (platforms, then games, each sorted) so overlapping imports cannot deadlock.
func lockIdentities(ctx context.Context, q *catalogdb.Queries, games []SourceGame) error {
	var platformKeys, gameKeys []string
	for _, game := range games {
		gameKeys = append(gameKeys, sourceKey{game.Source, game.ExternalID}.lockKey("game"))
		if game.ParentExternalID != "" {
			gameKeys = append(gameKeys, sourceKey{game.Source, game.ParentExternalID}.lockKey("game"))
		}
		for _, platform := range game.Platforms {
			platformKeys = append(platformKeys, sourceKey{game.Source, platform.ExternalID}.lockKey("platform"))
		}
	}
	slices.Sort(platformKeys)
	slices.Sort(gameKeys)
	for _, key := range slices.Concat(slices.Compact(platformKeys), slices.Compact(gameKeys)) {
		if err := q.LockIdentity(ctx, key); err != nil {
			return err
		}
	}
	return nil
}

func upsertPlatform(ctx context.Context, q *catalogdb.Queries, key sourceKey, name string) (string, error) {
	id, err := q.PlatformIDByExternalID(ctx, catalogdb.PlatformIDByExternalIDParams{Source: key.source, ExternalID: key.externalID})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		if id, err = q.InsertPlatform(ctx, name); err != nil {
			return "", err
		}
		return id, q.InsertPlatformExternalID(ctx, catalogdb.InsertPlatformExternalIDParams{
			Source: key.source, ExternalID: key.externalID, PlatformID: id,
		})
	case err != nil:
		return "", err
	}
	return id, q.RenamePlatform(ctx, catalogdb.RenamePlatformParams{ID: id, Name: name})
}

// upsertGame stores everything but the parent, which assignParents sets once
// every game of the batch has an ID.
func upsertGame(ctx context.Context, q *catalogdb.Queries, game SourceGame, platformIDs []string) (string, error) {
	cover, backdrop := optional(game.CoverURL), optional(game.BackdropURL)
	var releaseDate *time.Time
	var precision *string
	if game.Release != nil {
		releaseDate, precision = &game.Release.Date, optional(string(game.Release.Precision))
	}
	id, err := q.GameIDByExternalID(ctx, catalogdb.GameIDByExternalIDParams{Source: game.Source, ExternalID: game.ExternalID})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		if id, err = q.InsertGame(ctx, catalogdb.InsertGameParams{
			Title: game.Title, CoverUrl: cover, BackdropUrl: backdrop, Kind: string(game.Kind),
			ReleaseDate: releaseDate, ReleasePrecision: precision,
		}); err != nil {
			return "", err
		}
		if err := q.InsertGameExternalID(ctx, catalogdb.InsertGameExternalIDParams{
			Source: game.Source, ExternalID: game.ExternalID, GameID: id,
		}); err != nil {
			return "", err
		}
		if game.Source == "igdb" {
			if err := q.InsertRefreshJob(ctx, catalogdb.InsertRefreshJobParams{GameID: id, SourceUpdatedAt: knownTime(game.SourceUpdatedAt)}); err != nil {
				return "", err
			}
		}
		return id, q.AddGamePlatforms(ctx, catalogdb.AddGamePlatformsParams{GameID: id, PlatformIds: platformIDs})
	case err != nil:
		return "", err
	}
	platformsChanged, err := q.SyncGamePlatforms(ctx, catalogdb.SyncGamePlatformsParams{GameID: id, PlatformIds: platformIDs})
	if err != nil {
		return "", err
	}
	if game.Source == "igdb" && !game.SourceUpdatedAt.IsZero() {
		if err := q.AdvanceSourceUpdatedAt(ctx, catalogdb.AdvanceSourceUpdatedAtParams{
			GameID: id, SourceUpdatedAt: game.SourceUpdatedAt,
		}); err != nil {
			return "", err
		}
	}
	return id, q.UpdateGame(ctx, catalogdb.UpdateGameParams{
		ID: id, Title: game.Title, CoverUrl: cover, BackdropUrl: backdrop, Kind: string(game.Kind),
		ReleaseDate: releaseDate, ReleasePrecision: precision, PlatformsChanged: platformsChanged,
	})
}

// kindNames lists the kinds in presentation order for array_position.
func kindNames() []string {
	names := make([]string, len(kinds))
	for i, kind := range kinds {
		names[i] = string(kind)
	}
	return names
}

func optional(value string) *string {
	if value == "" {
		return nil
	}
	return &value
}

// knownTime returns nil for the zero time, which marks an unknown one.
func knownTime(value time.Time) *time.Time {
	if value.IsZero() {
		return nil
	}
	return &value
}

// assignParents links every batch game to the top of its parent chain. Stored
// children of games that become children move to the same top first, so the
// explicit assignments of batch games always win.
func assignParents(ctx context.Context, q *catalogdb.Queries, games []SourceGame, ids map[sourceKey]string) error {
	resolver := hierarchy{q: q, batch: map[sourceKey]SourceGame{}, ids: ids, keys: map[string]sourceKey{}}
	for _, game := range games {
		key := sourceKey{game.Source, game.ExternalID}
		resolver.batch[key] = game
		resolver.keys[ids[key]] = key
	}
	gameIDs := make([]string, 0, len(games))
	parentIDs := make([]string, 0, len(games))
	for _, game := range games {
		parent, err := resolver.top(ctx, game)
		if err != nil {
			return err
		}
		gameIDs = append(gameIDs, ids[sourceKey{game.Source, game.ExternalID}])
		parentIDs = append(parentIDs, parent)
	}
	if err := q.MoveChildren(ctx, catalogdb.MoveChildrenParams{Ids: gameIDs, ParentIds: parentIDs}); err != nil {
		return err
	}
	return q.SetParents(ctx, catalogdb.SetParentsParams{Ids: gameIDs, ParentIds: parentIDs})
}

// hierarchy resolves parent chains over the batch, falling back to stored
// games for parents outside it. Batch data wins over stored data.
type hierarchy struct {
	q     *catalogdb.Queries
	batch map[sourceKey]SourceGame
	ids   map[sourceKey]string
	keys  map[string]sourceKey
}

// top returns the catalog ID of the first ancestor without a parent, or ""
// when game has no parent. Cyclic chains leave the game without a parent.
func (h hierarchy) top(ctx context.Context, game SourceGame) (string, error) {
	self := h.ids[sourceKey{game.Source, game.ExternalID}]
	current := self
	seen := map[string]bool{self: true}
	for {
		next, err := h.parent(ctx, current)
		if err != nil {
			return "", err
		}
		if next == "" {
			if current == self {
				return "", nil
			}
			return current, nil
		}
		if seen[next] {
			return "", nil
		}
		seen[next] = true
		current = next
	}
}

// parent returns the catalog ID of the direct parent of id, or "" for none.
func (h hierarchy) parent(ctx context.Context, id string) (string, error) {
	key, inBatch := h.keys[id]
	if !inBatch {
		parent, err := h.q.ParentID(ctx, id)
		if parent == nil {
			return "", err
		}
		return *parent, err
	}
	game := h.batch[key]
	if game.ParentExternalID == "" {
		return "", nil
	}
	parentKey := sourceKey{game.Source, game.ParentExternalID}
	if parent, ok := h.ids[parentKey]; ok {
		return parent, nil
	}
	parent, err := h.q.GameIDByExternalID(ctx, catalogdb.GameIDByExternalIDParams{Source: parentKey.source, ExternalID: parentKey.externalID})
	if errors.Is(err, pgx.ErrNoRows) {
		return "", fmt.Errorf("%w: parent %s of %s %s is neither in the batch nor stored",
			ErrInvalidRequest, game.ParentExternalID, game.Source, game.ExternalID)
	}
	return parent, err
}

// ChildCounts returns the number of active children per kind for each of the
// given parents, in presentation order. Parents without children are omitted.
func (s *Store) ChildCounts(ctx context.Context, parentIDs []string) (map[string][]KindCount, error) {
	return childCounts(ctx, s.q, parentIDs)
}

func childCounts(ctx context.Context, q *catalogdb.Queries, parentIDs []string) (map[string][]KindCount, error) {
	counts := map[string][]KindCount{}
	if len(parentIDs) == 0 {
		return counts, nil
	}
	rows, err := q.ChildCounts(ctx, catalogdb.ChildCountsParams{ParentIds: parentIDs, Kinds: kindNames()})
	for _, row := range rows {
		counts[row.ParentID] = append(counts[row.ParentID], KindCount{Kind: Kind(row.Kind), Count: int(row.Count)})
	}
	return counts, err
}

// Detail returns a game with its active children grouped by kind. Children
// reference their parent and have no children themselves.
func (s *Store) Detail(ctx context.Context, id string) (Detail, error) {
	if !uuidPattern.MatchString(id) {
		return Detail{}, ErrNotFound
	}
	var games []Game
	err := s.inTx(ctx, readOnly, func(_ pgx.Tx, q *catalogdb.Queries) error {
		children, err := q.ActiveChildIDs(ctx, catalogdb.ActiveChildIDsParams{ParentID: &id, Kinds: kindNames()})
		if err != nil {
			return err
		}
		games, err = loadGames(ctx, q, append([]string{id}, children...))
		return err
	})
	if err != nil {
		return Detail{}, err
	}
	if len(games) == 0 || games[0].ID != id {
		return Detail{}, ErrNotFound
	}
	detail := Detail{Game: games[0], Children: []ChildGroup{}}
	for _, child := range games[1:] {
		if last := len(detail.Children) - 1; last >= 0 && detail.Children[last].Kind == child.Kind {
			detail.Children[last].Games = append(detail.Children[last].Games, child)
		} else {
			detail.Children = append(detail.Children, ChildGroup{Kind: child.Kind, Games: []Game{child}})
		}
	}
	return detail, nil
}

// loadGames returns the stored games in the order of ids, skipping unknown IDs.
func loadGames(ctx context.Context, q *catalogdb.Queries, ids []string) ([]Game, error) {
	rows, err := q.LoadGames(ctx, ids)
	if err != nil {
		return nil, err
	}
	byID := map[string]*Game{}
	for _, row := range rows {
		game, ok := byID[row.ID]
		if !ok {
			game = &Game{
				ID: row.ID, Title: row.Title, Kind: Kind(row.Kind), CoverURL: row.CoverUrl, BackdropURL: row.BackdropUrl,
				IsActive: row.IsActive, UpdatedAt: row.UpdatedAt.UTC(), Platforms: []Platform{},
			}
			if row.ReleaseDate != nil && row.ReleasePrecision != nil {
				game.Release = &Release{Date: *row.ReleaseDate, Precision: Precision(*row.ReleasePrecision)}
			}
			if row.ParentID != nil {
				game.Parent = &ParentRef{ID: *row.ParentID, Title: *row.ParentTitle}
			}
			byID[row.ID] = game
		}
		if row.PlatformID != nil {
			game.Platforms = append(game.Platforms, Platform{ID: *row.PlatformID, Name: *row.PlatformName})
		}
	}
	result := make([]Game, 0, len(ids))
	for _, id := range ids {
		if game, ok := byID[id]; ok {
			result = append(result, *game)
		}
	}
	return result, nil
}
