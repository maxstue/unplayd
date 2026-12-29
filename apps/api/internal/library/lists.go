package library

import (
	"context"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/maxstue/unplayd/apps/api/internal/db"
	"github.com/maxstue/unplayd/apps/api/internal/library/librarydb"
)

// ErrListNotFound means the list does not exist, belongs to someone else, is
// not shared, or does not hold the game.
var ErrListNotFound = errors.New("list not found")

const (
	// MaxLists bounds the lists of one user.
	MaxLists = 100
	// MaxListGames bounds the games on one list.
	MaxListGames = 500
	// MaxListNameLength is the limit of a list's name in characters.
	MaxListNameLength = 100
	// MaxListDescriptionLength is the limit of a list's description in characters.
	MaxListDescriptionLength = 2000
	// MaxListNoteLength is the limit of a note on a listed game in characters.
	MaxListNoteLength = 500
)

// ListInfo describes a list without its games.
type ListInfo struct {
	ID          string
	Name        string
	Description *string
	// Ranked lists show the positions of their games as places.
	Ranked bool
	// ShareID opens the list to everyone who knows it; nil while the list is private.
	ShareID   *string
	UpdatedAt time.Time
}

// ListSummary is a list as shown among the user's lists.
type ListSummary struct {
	ListInfo
	Games int
	// Completed counts the games the user has completed.
	Completed int
	// CoverURLs are the covers of the first games.
	CoverURLs []string
	// HasGame reports whether the list holds the game asked for.
	HasGame bool
	// HasNote reports whether that game has a note there.
	HasNote bool
}

// List is a list with its games in order.
type List struct {
	ListInfo
	// UserID is the owner.
	UserID string
	Items  []ListItem
}

// ListItem is a game on a list.
type ListItem struct {
	Game Game
	Note *string
}

// NewList describes a list to create, optionally with its first game.
type NewList struct {
	Name        string
	Description *string
	Ranked      bool
	GameID      *string
}

// ListPatch changes a list's values. Sharing a private list gives it a new
// ShareID, so links from an earlier time stay dead.
type ListPatch struct {
	Name        Change[string]
	Description Change[string]
	Ranked      Change[bool]
	Shared      Change[bool]
}

// ListItemPatch changes a listed game. Position counts from 1; one past the
// end moves the game to the end.
type ListItemPatch struct {
	Note     Change[string]
	Position Change[int]
}

// Lists returns the user's lists, latest change first. With a gameID they tell
// whether they hold that game.
func (s *Store) Lists(ctx context.Context, userID, gameID string) ([]ListSummary, error) {
	params := librarydb.ListListsParams{UserID: userID}
	if gameID != "" {
		id, err := canonicalID("gameId", gameID)
		if err != nil {
			return nil, err
		}
		params.GameID = &id
	}
	rows, err := s.q.ListLists(ctx, params)
	if err != nil {
		return nil, err
	}
	lists := make([]ListSummary, len(rows))
	for index, row := range rows {
		lists[index] = ListSummary{
			ListInfo: ListInfo{ID: row.ID, Name: row.Name, Description: row.Description, Ranked: row.Ranked, ShareID: row.ShareID, UpdatedAt: row.UpdatedAt},
			Games:    int(row.Games), Completed: int(row.Completed), CoverURLs: row.CoverUrls, HasGame: row.HasGame, HasNote: row.HasNote,
		}
	}
	return lists, nil
}

// GameList returns one of the user's lists.
func (s *Store) GameList(ctx context.Context, userID, listID string) (List, error) {
	listID, err := canonicalID("listId", listID)
	if err != nil {
		return List{}, err
	}
	row, err := s.q.GetList(ctx, librarydb.GetListParams{ID: listID, UserID: userID})
	return withItems(ctx, s.q, row, err)
}

// SharedList returns the list that is shared under shareID.
func (s *Store) SharedList(ctx context.Context, shareID string) (List, error) {
	shareID, err := canonicalID("shareId", shareID)
	if err != nil {
		return List{}, err
	}
	row, err := s.q.GetSharedList(ctx, shareID)
	return withItems(ctx, s.q, librarydb.GetListRow(row), err)
}

// withItems completes the result of a list query with the list's games.
func withItems(ctx context.Context, q *librarydb.Queries, row librarydb.GetListRow, err error) (List, error) {
	if err != nil {
		return List{}, listError(err)
	}
	rows, err := q.ListItems(ctx, row.ID)
	if err != nil {
		return List{}, err
	}
	list := List{
		ListInfo: ListInfo{ID: row.ID, Name: row.Name, Description: row.Description, Ranked: row.Ranked, ShareID: row.ShareID, UpdatedAt: row.UpdatedAt},
		UserID:   row.UserID, Items: make([]ListItem, len(rows)),
	}
	for index, item := range rows {
		list.Items[index] = ListItem{Note: item.Note, Game: Game{
			ID: item.GameID, Title: item.GameTitle, Kind: item.GameKind, CoverURL: item.GameCoverUrl, IsActive: item.GameIsActive,
			Release: newRelease(item.GameReleaseDate, item.GameReleasePrecision),
		}}
	}
	return list, nil
}

// CreateList adds a private list.
func (s *Store) CreateList(ctx context.Context, userID string, request NewList) (List, error) {
	patch := ListPatch{Name: To(request.Name), Description: Change[string]{Set: true, Value: request.Description}}
	if err := patch.validate(); err != nil {
		return List{}, err
	}
	var gameID string
	if request.GameID != nil {
		id, err := canonicalID("gameId", *request.GameID)
		if err != nil {
			return List{}, err
		}
		gameID = id
	}
	var list List
	err := db.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		q := s.q.WithTx(tx)
		id, err := q.InsertList(ctx, librarydb.InsertListParams{
			UserID: userID, Name: request.Name, Description: request.Description, Ranked: request.Ranked, MaxLists: MaxLists,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			return invalid("a user can have at most %d lists", MaxLists)
		}
		if err != nil {
			return err
		}
		if gameID != "" {
			if err := addItem(ctx, q, id, gameID); err != nil {
				return err
			}
		}
		row, err := q.GetList(ctx, librarydb.GetListParams{ID: id, UserID: userID})
		list, err = withItems(ctx, q, row, err)
		return err
	})
	if err != nil {
		return List{}, err
	}
	count(ctx, listsCreated)
	return list, nil
}

// UpdateList applies patch to one of the user's lists.
func (s *Store) UpdateList(ctx context.Context, userID, listID string, patch ListPatch) (List, error) {
	if err := patch.validate(); err != nil {
		return List{}, err
	}
	var list List
	var shared bool
	err := s.changeList(ctx, userID, listID, func(q *librarydb.Queries, listID string, current librarydb.LockListRow) error {
		next := patch.apply(current)
		shared = next.Shared && !current.Shared
		if err := q.UpdateList(ctx, librarydb.UpdateListParams{
			ID: listID, Name: next.Name, Description: next.Description, Ranked: next.Ranked, Shared: next.Shared,
		}); err != nil {
			return err
		}
		row, err := q.GetList(ctx, librarydb.GetListParams{ID: listID, UserID: userID})
		list, err = withItems(ctx, q, row, err)
		return err
	})
	if err != nil {
		return List{}, err
	}
	if shared {
		count(ctx, listsShared)
	}
	return list, nil
}

// DeleteList removes one of the user's lists. Removing an unknown list succeeds.
func (s *Store) DeleteList(ctx context.Context, userID, listID string) error {
	listID, err := canonicalID("listId", listID)
	if err != nil {
		return err
	}
	return s.q.DeleteList(ctx, librarydb.DeleteListParams{ID: listID, UserID: userID})
}

// AddToList puts an active catalog game at the end of the user's list. A game
// that is already on it stays where it is.
func (s *Store) AddToList(ctx context.Context, userID, listID, gameID string) error {
	gameID, err := canonicalID("gameId", gameID)
	if err != nil {
		return err
	}
	return s.changeList(ctx, userID, listID, func(q *librarydb.Queries, listID string, _ librarydb.LockListRow) error {
		return addItem(ctx, q, listID, gameID)
	})
}

// addItem needs the list to be locked or new.
func addItem(ctx context.Context, q *librarydb.Queries, listID, gameID string) error {
	listed, err := q.CountListItem(ctx, librarydb.CountListItemParams{ListID: listID, GameID: gameID})
	if err != nil || listed.HasGame {
		return err
	}
	if listed.Games >= MaxListGames {
		return invalid("a list can hold at most %d games", MaxListGames)
	}
	inserted, err := q.InsertListItem(ctx, librarydb.InsertListItemParams{ListID: listID, GameID: gameID})
	if err != nil {
		return err
	}
	if inserted == 0 {
		return invalid(msgUnknownGame)
	}
	return q.TouchList(ctx, listID)
}

// UpdateListItem changes the note or the position of a game on the user's list.
func (s *Store) UpdateListItem(ctx context.Context, userID, listID, gameID string, patch ListItemPatch) error {
	gameID, err := canonicalID("gameId", gameID)
	if err != nil {
		return err
	}
	if err := patch.validate(); err != nil {
		return err
	}
	return s.changeList(ctx, userID, listID, func(q *librarydb.Queries, listID string, _ librarydb.LockListRow) error {
		listed, err := q.CountListItem(ctx, librarydb.CountListItemParams{ListID: listID, GameID: gameID})
		if err != nil {
			return err
		}
		if !listed.HasGame {
			return ErrListNotFound
		}
		if patch.Note.Set {
			if err := q.UpdateListItemNote(ctx, librarydb.UpdateListItemNoteParams{ListID: listID, GameID: gameID, Note: patch.Note.Value}); err != nil {
				return err
			}
		}
		if patch.Position.Set {
			if err := q.MoveListItem(ctx, librarydb.MoveListItemParams{ListID: listID, GameID: gameID, Position: int32(*patch.Position.Value)}); err != nil {
				return err
			}
		}
		return q.TouchList(ctx, listID)
	})
}

// RemoveFromList takes a game off the user's list. Removing a game that is not
// on it succeeds.
func (s *Store) RemoveFromList(ctx context.Context, userID, listID, gameID string) error {
	gameID, err := canonicalID("gameId", gameID)
	if err != nil {
		return err
	}
	return s.changeList(ctx, userID, listID, func(q *librarydb.Queries, listID string, _ librarydb.LockListRow) error {
		removed, err := q.DeleteListItem(ctx, librarydb.DeleteListItemParams{ListID: listID, GameID: gameID})
		if err != nil || removed == 0 {
			return err
		}
		return q.TouchList(ctx, listID)
	})
}

// changeList runs change in a transaction that holds the lock on the user's
// list, so changes of the same list never interleave.
func (s *Store) changeList(ctx context.Context, userID, listID string, change func(q *librarydb.Queries, listID string, current librarydb.LockListRow) error) error {
	listID, err := canonicalID("listId", listID)
	if err != nil {
		return err
	}
	return db.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		q := s.q.WithTx(tx)
		current, err := q.LockList(ctx, librarydb.LockListParams{ID: listID, UserID: userID})
		if err != nil {
			return listError(err)
		}
		return change(q, listID, current)
	})
}

func listError(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrListNotFound
	}
	return err
}

func (p ListPatch) validate() error {
	switch {
	case !p.Name.Set && !p.Description.Set && !p.Ranked.Set && !p.Shared.Set:
		return invalid("at least one of name, description, ranked or shared is required")
	case p.Name.Set && (p.Name.Value == nil || !validText(*p.Name.Value, MaxListNameLength)):
		return invalid("name must contain 1 to %d characters", MaxListNameLength)
	case p.Description.Value != nil && !validText(*p.Description.Value, MaxListDescriptionLength):
		return invalid("description must contain 1 to %d characters", MaxListDescriptionLength)
	case p.Ranked.Set && p.Ranked.Value == nil:
		return invalid("ranked must be true or false")
	case p.Shared.Set && p.Shared.Value == nil:
		return invalid("shared must be true or false")
	}
	return nil
}

func (p ListPatch) apply(current librarydb.LockListRow) librarydb.LockListRow {
	next := current
	if p.Name.Set {
		next.Name = *p.Name.Value
	}
	if p.Description.Set {
		next.Description = p.Description.Value
	}
	if p.Ranked.Set {
		next.Ranked = *p.Ranked.Value
	}
	if p.Shared.Set {
		next.Shared = *p.Shared.Value
	}
	return next
}

func (p ListItemPatch) validate() error {
	switch {
	case !p.Note.Set && !p.Position.Set:
		return invalid("at least one of note or position is required")
	case p.Note.Value != nil && !validText(*p.Note.Value, MaxListNoteLength):
		return invalid("note must contain 1 to %d characters", MaxListNoteLength)
	case p.Position.Set && (p.Position.Value == nil || *p.Position.Value < 1 || *p.Position.Value > MaxListGames):
		return invalid("position must be from 1 to %d", MaxListGames)
	}
	return nil
}

// validText is validNote with another limit that also rejects blank text.
func validText(text string, limit int) bool {
	return strings.TrimSpace(text) != "" && validNote(text) && utf8.RuneCountInString(text) <= limit
}
