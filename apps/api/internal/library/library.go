// Package library manages each user's game library: which games they track,
// on which platform, with status, favorite, rating and note.
package library

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/maxstue/unplayd/apps/api/internal/db"
	"github.com/maxstue/unplayd/apps/api/internal/library/librarydb"
	"go.opentelemetry.io/otel/attribute"
)

var (
	// ErrInvalid marks a request that breaks a library rule. The wrapped
	// message is safe to show to the caller.
	ErrInvalid = errors.New("invalid library request")
	// ErrNotFound means the user does not track the game.
	ErrNotFound = errors.New("library entry not found")
	// ErrConflict means the user tracks the game with other values.
	ErrConflict = errors.New("library entry conflict")
)

// Statuses are the play states, in display order.
var Statuses = []string{"backlog", "playing", "paused", "completed", "dropped"}

// Sorts are the list orders: by when an entry was added, by title, by the
// latest status change, or by release. The first is the default.
var Sorts = []string{"newest", "oldest", "title", "status_changed", "release"}

// releaseStates tell whether a game is out, has a date to look forward to, or neither.
var releaseStates = []string{"upcoming", "released", "undated"}

var ownerships = []string{"owned", wishlist, "subscription"}

// wishlist is the ownership of a game the user does not have yet.
const wishlist = "wishlist"

const (
	// MaxLimit bounds a list page.
	MaxLimit = 50
	// MaxNoteLength is the note limit in characters, as PostgreSQL counts them.
	MaxNoteLength = 10000
	// MaxQueryLength is the title search limit in characters.
	MaxQueryLength = 200
	// cursorTitleLength is how many characters of a title the title order compares.
	cursorTitleLength = 32
	// maxCursorLength rejects oversized cursors before decoding them.
	maxCursorLength = 512
	// msgUnknownGame rejects entries for games that are missing or no longer active.
	msgUnknownGame = "game is unknown or inactive"
	// msgUnavailablePlatform rejects platforms the catalog does not list for a game.
	msgUnavailablePlatform = "platform is not available for this game"
	// msgUnknownOwnership rejects ownerships other than the listed ones.
	msgUnknownOwnership = "ownership must be one of %s"
)

var uuidPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

// Entry is one game in a user's library.
type Entry struct {
	ID        string
	Game      Game
	Platform  *Platform
	Ownership string
	Status    string
	Favorite  bool
	Rating    *int
	Note      *string
	CreatedAt time.Time
	UpdatedAt time.Time
	// StatusChangedAt is nil while the status has not changed since it is recorded.
	StatusChangedAt *time.Time
}

// Game is the current catalog state of an entry's game.
type Game struct {
	ID       string
	Title    string
	Kind     string
	CoverURL *string
	IsActive bool
	// Release is nil while no date is known.
	Release *Release
}

// Release is the first release of a game. Date is the last day of the month,
// quarter or year that Precision names, unless the exact day is known.
type Release struct {
	Date      time.Time
	Precision string
}

// Platform is a platform the user plays a game on.
type Platform struct {
	ID   string
	Name string
}

// Change is an optional update of one value: unset keeps the value, a nil
// Value removes it.
type Change[T any] struct {
	Set   bool
	Value *T
}

// To returns a change that sets value.
func To[T any](value T) Change[T] { return Change[T]{Set: true, Value: &value} }

// Patch changes an entry's values.
type Patch struct {
	Ownership  Change[string]
	PlatformID Change[string]
	Status     Change[string]
	Favorite   Change[bool]
	Rating     Change[int]
	Note       Change[string]
}

// AddRequest adds a game to the library.
type AddRequest struct {
	GameID     string
	Ownership  string
	PlatformID *string
}

// Filter selects and pages library entries. Empty strings mean no filter.
type Filter struct {
	// Query lists only titles that contain each of its words.
	Query string
	// Status is one of Statuses, or played for paused, completed and dropped.
	Status     string
	Ownership  string
	PlatformID string
	// ReleaseState is upcoming, released or undated.
	ReleaseState  string
	FavoritesOnly bool
	// PlayableOnly leaves out the wishlist.
	PlayableOnly bool
	// Sort is one of Sorts; empty means the default.
	Sort   string
	Limit  int
	Cursor string
}

// Page is one page of entries in the filter's order.
type Page struct {
	Entries    []Entry
	NextCursor string
}

// Overview counts the user's entries. Each is on the wishlist or has a status.
type Overview struct {
	Total    int
	Wishlist int
	Statuses map[string]int
}

// Stats describes how the user's entries are owned, rated and spread over
// platforms.
type Stats struct {
	Ownership map[string]int
	// Ratings counts the entries per rating; index 0 is a rating of 1.
	Ratings [10]int
	// Platforms leaves out entries without a platform, most entries first.
	Platforms []PlatformCount
}

// PlatformCount is a platform with the number of the user's entries on it.
type PlatformCount struct {
	Platform
	Games int
}

// Store is the library on PostgreSQL. Every method acts only on the given
// user's entries.
type Store struct {
	pool *pgxpool.Pool
	q    *librarydb.Queries
}

// NewStore returns the library store on pool.
func NewStore(pool *pgxpool.Pool) *Store { return &Store{pool: pool, q: librarydb.New(pool)} }

// Get returns the user's entry for gameID.
func (s *Store) Get(ctx context.Context, userID, gameID string) (Entry, error) {
	gameID, err := canonicalID("gameId", gameID)
	if err != nil {
		return Entry{}, err
	}
	return get(ctx, s.q, userID, gameID)
}

func get(ctx context.Context, q *librarydb.Queries, userID, gameID string) (Entry, error) {
	row, err := q.GetEntry(ctx, librarydb.GetEntryParams{UserID: userID, GameID: gameID})
	if errors.Is(err, pgx.ErrNoRows) {
		return Entry{}, ErrNotFound
	}
	if err != nil {
		return Entry{}, err
	}
	return newEntry(row), nil
}

// Add tracks an active catalog game in the backlog. Repeating the same add
// returns the existing entry with created false; an add with another
// ownership or platform fails with ErrConflict.
func (s *Store) Add(ctx context.Context, userID string, request AddRequest) (entry Entry, created bool, err error) {
	if request.GameID, err = canonicalID("gameId", request.GameID); err != nil {
		return Entry{}, false, err
	}
	if request.PlatformID != nil {
		id, err := canonicalID("platformId", *request.PlatformID)
		if err != nil {
			return Entry{}, false, err
		}
		request.PlatformID = &id
	}
	if !slices.Contains(ownerships, request.Ownership) {
		return Entry{}, false, invalid(msgUnknownOwnership, strings.Join(ownerships, ", "))
	}
	if entry, err := get(ctx, s.q, userID, request.GameID); !errors.Is(err, ErrNotFound) {
		if err != nil {
			return Entry{}, false, err
		}
		return entry, false, matches(entry, request)
	}
	available, err := s.q.GameAvailability(ctx, librarydb.GameAvailabilityParams{GameID: request.GameID, PlatformID: request.PlatformID})
	switch {
	case errors.Is(err, pgx.ErrNoRows) || err == nil && !available.IsActive:
		return Entry{}, false, invalid(msgUnknownGame)
	case err != nil:
		return Entry{}, false, err
	case !available.PlatformAvailable:
		return Entry{}, false, invalid(msgUnavailablePlatform)
	}
	inserted, err := s.q.InsertEntry(ctx, librarydb.InsertEntryParams{
		UserID: userID, GameID: request.GameID, PlatformID: request.PlatformID, Ownership: request.Ownership,
	})
	if err != nil {
		return Entry{}, false, err
	}
	if inserted > 0 {
		count(ctx, gamesAdded, attribute.String("ownership", request.Ownership))
	}
	if entry, err = get(ctx, s.q, userID, request.GameID); err != nil {
		if errors.Is(err, ErrNotFound) {
			return Entry{}, false, invalid(msgUnknownGame)
		}
		return Entry{}, false, err
	}
	if inserted == 0 {
		// A concurrent request added the game first.
		return entry, false, matches(entry, request)
	}
	return entry, true, nil
}

func matches(entry Entry, request AddRequest) error {
	platform := ""
	if entry.Platform != nil {
		platform = entry.Platform.ID
	}
	if entry.Ownership != request.Ownership || platform != deref(request.PlatformID) {
		return fmt.Errorf("%w: game is already tracked with another ownership or platform", ErrConflict)
	}
	return nil
}

// Update applies patch to the user's entry. A patch that sets a value on an
// untracked game first adds the game to the wishlist; a patch that only
// removes values fails with ErrNotFound there. updatedAt changes only when a
// value does. A new status also becomes an event of the game.
//
// The wishlist takes the place of a status: a status takes the game off it, and
// a wished game waits as backlog without counting as such.
func (s *Store) Update(ctx context.Context, userID, gameID string, patch Patch) (Entry, error) {
	gameID, err := canonicalID("gameId", gameID)
	if err != nil {
		return Entry{}, err
	}
	if err := patch.validate(); err != nil {
		return Entry{}, err
	}
	if patch.PlatformID.Value != nil {
		id, err := canonicalID("platformId", *patch.PlatformID.Value)
		if err != nil {
			return Entry{}, err
		}
		patch.PlatformID = To(id)
	}
	var entry Entry
	var added, statusChanged bool
	err = db.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		q := s.q.WithTx(tx)
		current, inserted, err := lockOrAdd(ctx, q, userID, gameID, patch.setsValue())
		if err != nil {
			return err
		}
		if next := patch.apply(current); !sameValues(next, current) {
			if err := save(ctx, q, userID, gameID, current, next); err != nil {
				return err
			}
		}
		entry, err = get(ctx, q, userID, gameID)
		added, statusChanged = inserted, entry.Status != current.Status
		return err
	})
	if err != nil {
		return Entry{}, err
	}
	if added {
		count(ctx, gamesAdded, attribute.String("ownership", entry.Ownership))
	}
	if statusChanged {
		count(ctx, statusChanges, attribute.String("status", entry.Status))
	}
	return entry, nil
}

// lockOrAdd locks the user's entry for the transaction. An untracked game is
// first added to the wishlist if add is set, which added reports, and fails with
// ErrNotFound otherwise.
func lockOrAdd(ctx context.Context, q *librarydb.Queries, userID, gameID string, add bool) (current librarydb.LockEntryRow, added bool, err error) {
	key := librarydb.LockEntryParams{UserID: userID, GameID: gameID}
	current, err = q.LockEntry(ctx, key)
	if !errors.Is(err, pgx.ErrNoRows) {
		return current, false, err
	}
	if !add {
		return current, false, ErrNotFound
	}
	inserted, err := q.InsertEntry(ctx, librarydb.InsertEntryParams{UserID: userID, GameID: gameID, Ownership: wishlist})
	if err != nil {
		return current, false, err
	}
	// Also finds an entry a concurrent request inserted meanwhile.
	current, err = q.LockEntry(ctx, key)
	if errors.Is(err, pgx.ErrNoRows) {
		return current, false, invalid(msgUnknownGame)
	}
	return current, inserted > 0, err
}

// save writes the changed values of a locked entry and records a new status as an event.
func save(ctx context.Context, q *librarydb.Queries, userID, gameID string, current, next librarydb.LockEntryRow) error {
	// An unchanged platform stays valid when the catalog drops it.
	if !equal(next.PlatformID, current.PlatformID) {
		available, err := q.GameAvailability(ctx, librarydb.GameAvailabilityParams{GameID: gameID, PlatformID: next.PlatformID})
		if err != nil {
			return err
		}
		if !available.PlatformAvailable {
			return invalid(msgUnavailablePlatform)
		}
	}
	if err := q.UpdateEntry(ctx, librarydb.UpdateEntryParams{
		UserID: userID, GameID: gameID, Ownership: next.Ownership, PlatformID: next.PlatformID,
		Status: next.Status, Favorite: next.Favorite, Rating: next.Rating, Note: next.Note,
	}); err != nil {
		return err
	}
	// Putting a game on the wishlist is not a return to the backlog.
	if next.Status == current.Status || next.Ownership == wishlist {
		return nil
	}
	return q.InsertStatusEvent(ctx, librarydb.InsertStatusEventParams{UserID: userID, GameID: gameID, Status: next.Status})
}

func (p Patch) validate() error {
	switch {
	case !p.Ownership.Set && !p.PlatformID.Set && !p.Status.Set && !p.Favorite.Set && !p.Rating.Set && !p.Note.Set:
		return invalid("at least one of ownership, platformId, status, favorite, rating or note is required")
	case p.Ownership.Set && (p.Ownership.Value == nil || !slices.Contains(ownerships, *p.Ownership.Value)):
		return invalid(msgUnknownOwnership, strings.Join(ownerships, ", "))
	case p.Status.Set && (p.Status.Value == nil || !slices.Contains(Statuses, *p.Status.Value)):
		return invalid("status must be one of %s", strings.Join(Statuses, ", "))
	case p.Status.Set && p.Ownership.Set && *p.Ownership.Value == wishlist:
		return invalid("a game on the wishlist has no status")
	case p.Favorite.Set && p.Favorite.Value == nil:
		return invalid("favorite must be true or false")
	case p.Rating.Value != nil && (*p.Rating.Value < 1 || *p.Rating.Value > 10):
		return invalid("rating must be an integer from 1 to 10")
	case p.Note.Value != nil && !validNote(*p.Note.Value):
		return invalid("note must contain 1 to %d characters", MaxNoteLength)
	}
	return nil
}

// validNote counts characters like PostgreSQL's length(). NUL cannot be
// stored in a text column.
func validNote(note string) bool {
	length := utf8.RuneCountInString(note)
	return length >= 1 && length <= MaxNoteLength && utf8.ValidString(note) && !strings.ContainsRune(note, 0)
}

// setsValue reports whether the patch stores something, as opposed to only
// removing values.
func (p Patch) setsValue() bool {
	return p.Ownership.Set || p.PlatformID.Value != nil || p.Status.Set || p.Favorite.Value != nil && *p.Favorite.Value || p.Rating.Value != nil || p.Note.Value != nil
}

func (p Patch) apply(current librarydb.LockEntryRow) librarydb.LockEntryRow {
	next := current
	if p.Ownership.Set {
		next.Ownership = *p.Ownership.Value
	}
	if p.PlatformID.Set {
		next.PlatformID = p.PlatformID.Value
	}
	if p.Status.Set {
		next.Status = *p.Status.Value
		if next.Ownership == wishlist {
			next.Ownership = "owned"
		}
	} else if next.Ownership == wishlist {
		next.Status = "backlog"
	}
	if p.Favorite.Set {
		next.Favorite = *p.Favorite.Value
	}
	if p.Rating.Set {
		next.Rating = nil
		if p.Rating.Value != nil {
			rating := int16(*p.Rating.Value)
			next.Rating = &rating
		}
	}
	if p.Note.Set {
		next.Note = p.Note.Value
	}
	return next
}

func sameValues(a, b librarydb.LockEntryRow) bool {
	return a.Ownership == b.Ownership && equal(a.PlatformID, b.PlatformID) && a.Status == b.Status && a.Favorite == b.Favorite && equal(a.Rating, b.Rating) && equal(a.Note, b.Note)
}

// Delete removes the user's entry for gameID. Removing an untracked game succeeds.
func (s *Store) Delete(ctx context.Context, userID, gameID string) error {
	gameID, err := canonicalID("gameId", gameID)
	if err != nil {
		return err
	}
	return s.q.DeleteEntry(ctx, librarydb.DeleteEntryParams{UserID: userID, GameID: gameID})
}

// List returns one page of the user's entries matching filter. A cursor only
// continues the filter it was issued for.
func (s *Store) List(ctx context.Context, userID string, filter Filter) (Page, error) {
	params, err := filter.params(userID)
	if err != nil {
		return Page{}, err
	}
	rows, err := s.q.ListEntries(ctx, params)
	if err != nil {
		return Page{}, err
	}
	page := Page{Entries: make([]Entry, 0, min(len(rows), filter.Limit))}
	for _, row := range rows[:min(len(rows), filter.Limit)] {
		page.Entries = append(page.Entries, newEntry(librarydb.GetEntryRow(row)))
	}
	if len(rows) > filter.Limit {
		last := page.Entries[len(page.Entries)-1]
		page.NextCursor = filter.position(last).encode()
	}
	return page, nil
}

// cursor is the position after the last entry of a page, bound to the
// filter that produced it. Title orders continue after Title, release orders
// after Release, which is nil for a game without a date, all others after Time.
type cursor struct {
	Time          *time.Time `json:"time,omitempty"`
	Title         *string    `json:"title,omitempty"`
	Release       *Release   `json:"release,omitempty"`
	ID            string     `json:"id"`
	Query         string     `json:"query,omitempty"`
	Status        string     `json:"status,omitempty"`
	Ownership     string     `json:"ownership,omitempty"`
	PlatformID    string     `json:"platformId,omitempty"`
	ReleaseState  string     `json:"releaseState,omitempty"`
	FavoritesOnly bool       `json:"favorite,omitempty"`
	PlayableOnly  bool       `json:"playable,omitempty"`
	Sort          string     `json:"sort"`
}

func (f Filter) position(last Entry) cursor {
	c := cursor{
		ID: last.ID, Query: f.queryKey(), Status: f.Status, Ownership: f.Ownership, PlatformID: f.PlatformID, ReleaseState: f.ReleaseState,
		FavoritesOnly: f.FavoritesOnly, PlayableOnly: f.PlayableOnly, Sort: f.Sort,
	}
	switch f.Sort {
	case "title":
		title := []rune(last.Game.Title)
		start := string(title[:min(len(title), cursorTitleLength)])
		c.Title = &start
	case "release":
		c.Release = last.Game.Release
	case "status_changed":
		// The query sorts entries without a recorded change at the epoch.
		changed := time.Unix(0, 0).UTC()
		if last.StatusChangedAt != nil {
			changed = *last.StatusChangedAt
		}
		c.Time = &changed
	default:
		c.Time = &last.CreatedAt
	}
	return c
}

// queryKey stands for the query in cursors, which have no room for a long one.
func (f Filter) queryKey() string {
	if f.Query == "" {
		return ""
	}
	sum := sha256.Sum256([]byte(f.Query))
	return base64.RawURLEncoding.EncodeToString(sum[:6])
}

// titlePatterns returns ILIKE patterns that each require one query word.
func (f Filter) titlePatterns() []string {
	words := strings.Fields(f.Query)
	patterns := make([]string, len(words))
	for index, word := range words {
		patterns[index] = "%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(word) + "%"
	}
	return patterns
}

func (c cursor) encode() string {
	data, _ := json.Marshal(c)
	return base64.RawURLEncoding.EncodeToString(data)
}

func (f *Filter) params(userID string) (librarydb.ListEntriesParams, error) {
	if f.Sort == "" {
		f.Sort = Sorts[0]
	}
	switch {
	case !validQuery(f.Query):
		return librarydb.ListEntriesParams{}, invalid("query must contain at most %d characters", MaxQueryLength)
	case !slices.Contains(Sorts, f.Sort):
		return librarydb.ListEntriesParams{}, invalid("sort must be one of %s", strings.Join(Sorts, ", "))
	case f.Status != "" && f.Status != "played" && !slices.Contains(Statuses, f.Status):
		return librarydb.ListEntriesParams{}, invalid("status must be played or one of %s", strings.Join(Statuses, ", "))
	case f.Ownership != "" && !slices.Contains(ownerships, f.Ownership):
		return librarydb.ListEntriesParams{}, invalid(msgUnknownOwnership, strings.Join(ownerships, ", "))
	case f.ReleaseState != "" && !slices.Contains(releaseStates, f.ReleaseState):
		return librarydb.ListEntriesParams{}, invalid("release must be one of %s", strings.Join(releaseStates, ", "))
	case f.Limit < 1 || f.Limit > MaxLimit:
		return librarydb.ListEntriesParams{}, invalid("limit must be from 1 to %d", MaxLimit)
	}
	if f.PlatformID != "" {
		id, err := canonicalID("platformId", f.PlatformID)
		if err != nil {
			return librarydb.ListEntriesParams{}, err
		}
		f.PlatformID = id
	}
	params := librarydb.ListEntriesParams{
		UserID: userID, Status: optional(f.Status), Ownership: optional(f.Ownership), PlatformID: optional(f.PlatformID), ReleaseState: optional(f.ReleaseState),
		FavoritesOnly: f.FavoritesOnly, PlayableOnly: f.PlayableOnly, TitlePatterns: f.titlePatterns(),
		Sort: f.Sort, RowLimit: int32(f.Limit + 1),
	}
	if f.Cursor != "" {
		after, err := f.decode()
		if err != nil {
			return librarydb.ListEntriesParams{}, invalid("cursor is invalid or belongs to other filters")
		}
		params.AfterTime, params.AfterTitle, params.AfterID = after.Time, after.Title, &after.ID
		if after.Release != nil {
			params.AfterRelease, params.AfterPrecision = &after.Release.Date, &after.Release.Precision
		}
	}
	return params, nil
}

// validQuery rejects what PostgreSQL cannot store as text, like validNote.
func validQuery(query string) bool {
	return utf8.RuneCountInString(query) <= MaxQueryLength && utf8.ValidString(query) && !strings.ContainsRune(query, 0)
}

func (f Filter) decode() (cursor, error) {
	if len(f.Cursor) > maxCursorLength {
		return cursor{}, errors.New("cursor too long")
	}
	data, err := base64.RawURLEncoding.DecodeString(f.Cursor)
	if err != nil {
		return cursor{}, err
	}
	var c cursor
	decoder := json.NewDecoder(strings.NewReader(string(data)))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&c); err != nil {
		return cursor{}, err
	}
	complete := c.Time != nil
	// PostgreSQL rejects NUL, which only a forged cursor contains.
	switch f.Sort {
	case "release":
		complete = c.Release == nil || !strings.ContainsRune(c.Release.Precision, 0)
	case "title":
		complete = c.Title != nil && !strings.ContainsRune(*c.Title, 0)
	}
	if !complete || !uuidPattern.MatchString(c.ID) || c.Query != f.queryKey() || c.Status != f.Status || c.Ownership != f.Ownership ||
		c.PlatformID != f.PlatformID || c.ReleaseState != f.ReleaseState || c.FavoritesOnly != f.FavoritesOnly || c.PlayableOnly != f.PlayableOnly || c.Sort != f.Sort {
		return cursor{}, errors.New("cursor does not match the filter")
	}
	return c, nil
}

// ForGames returns the user's entries for the given canonical game IDs,
// keyed by game ID. Untracked games are left out.
func (s *Store) ForGames(ctx context.Context, userID string, gameIDs []string) (map[string]Entry, error) {
	entries := make(map[string]Entry)
	if len(gameIDs) == 0 {
		return entries, nil
	}
	rows, err := s.q.EntriesForGames(ctx, librarydb.EntriesForGamesParams{UserID: userID, GameIds: gameIDs})
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		entries[row.GameID] = newEntry(librarydb.GetEntryRow(row))
	}
	return entries, nil
}

// Overview counts the user's entries, with every status present.
func (s *Store) Overview(ctx context.Context, userID string) (Overview, error) {
	rows, err := s.q.StatusCounts(ctx, userID)
	if err != nil {
		return Overview{}, err
	}
	overview := Overview{Statuses: make(map[string]int, len(Statuses))}
	for _, status := range Statuses {
		overview.Statuses[status] = 0
	}
	for _, row := range rows {
		overview.Statuses[row.Status] = int(row.Games)
		overview.Total += int(row.Games + row.Wished)
		overview.Wishlist += int(row.Wished)
	}
	return overview, nil
}

// Stats counts the user's entries by ownership, with every one present, by
// rating and by platform.
func (s *Store) Stats(ctx context.Context, userID string) (Stats, error) {
	stats := Stats{Ownership: make(map[string]int, len(ownerships))}
	for _, ownership := range ownerships {
		stats.Ownership[ownership] = 0
	}
	owned, err := s.q.OwnershipCounts(ctx, userID)
	if err != nil {
		return Stats{}, err
	}
	for _, row := range owned {
		stats.Ownership[row.Ownership] = int(row.Games)
	}
	ratings, err := s.q.RatingCounts(ctx, userID)
	if err != nil {
		return Stats{}, err
	}
	for _, row := range ratings {
		stats.Ratings[row.Rating-1] = int(row.Games)
	}
	platforms, err := s.q.PlatformCounts(ctx, userID)
	if err != nil {
		return Stats{}, err
	}
	stats.Platforms = make([]PlatformCount, len(platforms))
	for index, row := range platforms {
		stats.Platforms[index] = PlatformCount{Platform{ID: row.ID, Name: row.Name}, int(row.Games)}
	}
	return stats, nil
}

// Platforms returns the platforms of the user's entries, by name.
func (s *Store) Platforms(ctx context.Context, userID string) ([]Platform, error) {
	rows, err := s.q.Platforms(ctx, userID)
	if err != nil {
		return nil, err
	}
	platforms := make([]Platform, len(rows))
	for index, row := range rows {
		platforms[index] = Platform(row)
	}
	return platforms, nil
}

// NextGame draws a random backlog entry that is not on the wishlist,
// optionally on one platform. The excluded game, usually the previous draw, is drawn only when it is the
// sole candidate. Without candidates it returns nil.
func (s *Store) NextGame(ctx context.Context, userID, platformID, excludeGameID string) (*Entry, error) {
	params := librarydb.NextGameParams{UserID: userID}
	for _, field := range []struct {
		name, value string
		target      **string
	}{{"platformId", platformID, &params.PlatformID}, {"excludeGameId", excludeGameID, &params.ExcludeGameID}} {
		if field.value == "" {
			continue
		}
		id, err := canonicalID(field.name, field.value)
		if err != nil {
			return nil, err
		}
		*field.target = &id
	}
	row, err := s.q.NextGame(ctx, params)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	count(ctx, nextGameDraws, attribute.Bool("found", err == nil), attribute.Bool("redraw", excludeGameID != ""))
	if err != nil {
		return nil, nil
	}
	entry := newEntry(librarydb.GetEntryRow(row))
	return &entry, nil
}

func newEntry(row librarydb.GetEntryRow) Entry {
	entry := Entry{
		ID: row.ID,
		Game: Game{ID: row.GameID, Title: row.GameTitle, Kind: row.GameKind, CoverURL: row.GameCoverUrl, IsActive: row.GameIsActive,
			Release: newRelease(row.GameReleaseDate, row.GameReleasePrecision)},
		Ownership: row.Ownership, Status: row.Status, Favorite: row.Favorite, Note: row.Note,
		CreatedAt: row.CreatedAt, UpdatedAt: row.UpdatedAt, StatusChangedAt: row.StatusChangedAt,
	}
	if row.PlatformID != nil {
		entry.Platform = &Platform{ID: *row.PlatformID, Name: deref(row.PlatformName)}
	}
	if row.Rating != nil {
		rating := int(*row.Rating)
		entry.Rating = &rating
	}
	return entry
}

func newRelease(date *time.Time, precision *string) *Release {
	if date == nil || precision == nil {
		return nil
	}
	return &Release{Date: *date, Precision: *precision}
}

// canonicalID validates a UUID and returns it in PostgreSQL's lowercase form.
func canonicalID(name, id string) (string, error) {
	if !uuidPattern.MatchString(id) {
		return "", invalid("%s must be a UUID", name)
	}
	return strings.ToLower(id), nil
}

func invalid(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalid, fmt.Sprintf(format, args...))
}

func optional(value string) *string {
	if value == "" {
		return nil
	}
	return &value
}

func deref(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func equal[T comparable](a, b *T) bool {
	return a == nil && b == nil || a != nil && b != nil && *a == *b
}
