package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/auth"
	"github.com/maxstue/unplayd/apps/api/internal/library"
)

const (
	defaultLibraryLimit = 20
	// maxBodyBytes bounds request bodies; a maximal note is about 40 KB.
	maxBodyBytes = 64 << 10
)

type libraryGameDTO struct {
	ID       string      `json:"id"`
	Title    string      `json:"title"`
	Kind     string      `json:"kind"`
	CoverURL *string     `json:"coverUrl"`
	IsActive bool        `json:"isActive"`
	Release  *releaseDTO `json:"release"`
}

type releaseDTO struct {
	// Date is a day such as 2027-03-31, the same in every time zone.
	Date      string `json:"date"`
	Precision string `json:"precision"`
}

type libraryEntryDTO struct {
	ID string `json:"id"`
	// Game is left out where the entry is embedded in a game response.
	Game            *libraryGameDTO `json:"game,omitempty"`
	GameID          string          `json:"gameId"`
	Platform        *platformDTO    `json:"platform"`
	Ownership       string          `json:"ownership"`
	Status          string          `json:"status"`
	Favorite        bool            `json:"favorite"`
	Rating          *int            `json:"rating"`
	Note            *string         `json:"note"`
	CreatedAt       time.Time       `json:"createdAt"`
	UpdatedAt       time.Time       `json:"updatedAt"`
	StatusChangedAt *time.Time      `json:"statusChangedAt"`
}

type libraryPageDTO struct {
	Items      []libraryEntryDTO `json:"items"`
	NextCursor *string           `json:"nextCursor"`
}

type addLibraryEntryDTO struct {
	GameID     string  `json:"gameId"`
	Ownership  string  `json:"ownership"`
	PlatformID *string `json:"platformId"`
}

// patchLibraryEntryDTO tells an absent field from an explicit null, which
// removes the value.
type patchLibraryEntryDTO struct {
	Ownership  nullable[string] `json:"ownership"`
	PlatformID nullable[string] `json:"platformId"`
	Status     nullable[string] `json:"status"`
	Favorite   nullable[bool]   `json:"favorite"`
	Rating     nullable[int]    `json:"rating"`
	Note       nullable[string] `json:"note"`
}

type nullable[T any] struct{ library.Change[T] }

func (n *nullable[T]) UnmarshalJSON(data []byte) error {
	n.Set = true
	if string(data) == "null" {
		return nil
	}
	var value T
	if err := json.Unmarshal(data, &value); err != nil {
		return err
	}
	n.Value = &value
	return nil
}

func (a api) me(w http.ResponseWriter, r *http.Request) {
	user := currentUser(r)
	writeJSON(w, http.StatusOK, map[string]string{"id": user.ID, "clerkId": user.ClerkID})
}

// deleteMe removes the caller's data here; the web app deletes the Clerk user.
func (a api) deleteMe(w http.ResponseWriter, r *http.Request) {
	if err := a.deleteUser(r.Context(), currentUser(r).ID); err != nil {
		a.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a api) listLibrary(w http.ResponseWriter, r *http.Request) {
	filter, message := parseLibraryFilter(r.URL.RawQuery)
	if message != "" {
		writeError(w, r, http.StatusBadRequest, "invalid_request", message)
		return
	}
	page, err := a.library.List(r.Context(), currentUser(r).ID, filter)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	body := libraryPageDTO{Items: make([]libraryEntryDTO, len(page.Entries))}
	gameIDs := make([]string, len(page.Entries))
	for index, entry := range page.Entries {
		body.Items[index] = newLibraryEntryDTO(entry, true)
		gameIDs[index] = entry.Game.ID
	}
	a.games.QueueChecks(r.Context(), gameIDs...)
	if page.NextCursor != "" {
		body.NextCursor = &page.NextCursor
	}
	writeJSON(w, http.StatusOK, body)
}

func parseLibraryFilter(rawQuery string) (library.Filter, string) {
	values, message := singleValues(rawQuery, "query", "status", "ownership", "platformId", "favorite", "playable", "sort", "limit", "cursor")
	if message != "" {
		return library.Filter{}, message
	}
	filter := library.Filter{
		Query: strings.Join(strings.Fields(values.Get("query")), " "), Status: values.Get("status"), Ownership: values.Get("ownership"), PlatformID: values.Get("platformId"),
		Sort: values.Get("sort"), Cursor: values.Get("cursor"), Limit: defaultLibraryLimit,
	}
	for _, name := range []string{"query", "status", "ownership", "platformId", "sort", "cursor"} {
		if values.Has(name) && strings.TrimSpace(values.Get(name)) == "" {
			return library.Filter{}, name + " must not be empty."
		}
	}
	for name, target := range map[string]*bool{"favorite": &filter.FavoritesOnly, "playable": &filter.PlayableOnly} {
		if !values.Has(name) {
			continue
		}
		if values.Get(name) != "true" {
			return library.Filter{}, name + " must be true when given."
		}
		*target = true
	}
	if values.Has("limit") {
		limit, err := strconv.Atoi(values.Get("limit"))
		if err != nil {
			return library.Filter{}, "limit must be an integer."
		}
		filter.Limit = limit
	}
	return filter, ""
}

func (a api) addToLibrary(w http.ResponseWriter, r *http.Request) {
	var body addLibraryEntryDTO
	if message := decodeJSON(r, &body); message != "" {
		writeError(w, r, http.StatusBadRequest, "invalid_request", message)
		return
	}
	entry, created, err := a.library.Add(r.Context(), currentUser(r).ID, library.AddRequest(body))
	if err != nil {
		a.fail(w, r, err)
		return
	}
	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	writeJSON(w, status, newLibraryEntryDTO(entry, true))
}

func (a api) libraryEntry(w http.ResponseWriter, r *http.Request) {
	entry, err := a.library.Get(r.Context(), currentUser(r).ID, r.PathValue("gameId"))
	if err != nil {
		a.fail(w, r, err)
		return
	}
	a.games.QueueChecks(r.Context(), entry.Game.ID)
	writeJSON(w, http.StatusOK, newLibraryEntryDTO(entry, true))
}

func (a api) updateLibraryEntry(w http.ResponseWriter, r *http.Request) {
	var body patchLibraryEntryDTO
	if message := decodeJSON(r, &body); message != "" {
		writeError(w, r, http.StatusBadRequest, "invalid_request", message)
		return
	}
	patch := library.Patch{
		Ownership: body.Ownership.Change, PlatformID: body.PlatformID.Change, Status: body.Status.Change,
		Favorite: body.Favorite.Change, Rating: body.Rating.Change, Note: body.Note.Change,
	}
	entry, err := a.library.Update(r.Context(), currentUser(r).ID, r.PathValue("gameId"), patch)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, newLibraryEntryDTO(entry, true))
}

func (a api) removeFromLibrary(w http.ResponseWriter, r *http.Request) {
	if err := a.library.Delete(r.Context(), currentUser(r).ID, r.PathValue("gameId")); err != nil {
		a.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a api) libraryOverview(w http.ResponseWriter, r *http.Request) {
	overview, err := a.library.Overview(r.Context(), currentUser(r).ID)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"total": overview.Total, "statuses": overview.Statuses})
}

type platformCountDTO struct {
	platformDTO
	Games int `json:"games"`
}

// wishlist answers with the wishlist by release and keeps its dates current.
func (a api) wishlist(w http.ResponseWriter, r *http.Request) {
	entries, err := a.library.Wishlist(r.Context(), currentUser(r).ID)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	items := make([]libraryEntryDTO, len(entries))
	gameIDs := make([]string, len(entries))
	for index, entry := range entries {
		items[index] = newLibraryEntryDTO(entry, true)
		gameIDs[index] = entry.Game.ID
	}
	a.games.QueueChecks(r.Context(), gameIDs...)
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (a api) libraryStats(w http.ResponseWriter, r *http.Request) {
	stats, err := a.library.Stats(r.Context(), currentUser(r).ID)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	platforms := make([]platformCountDTO, len(stats.Platforms))
	for index, platform := range stats.Platforms {
		platforms[index] = platformCountDTO{platformDTO(platform.Platform), platform.Games}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ownership": stats.Ownership, "ratings": stats.Ratings, "platforms": platforms})
}

func (a api) libraryPlatforms(w http.ResponseWriter, r *http.Request) {
	platforms, err := a.library.Platforms(r.Context(), currentUser(r).ID)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	items := make([]platformDTO, len(platforms))
	for index, platform := range platforms {
		items[index] = platformDTO(platform)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (a api) nextGame(w http.ResponseWriter, r *http.Request) {
	values, message := singleValues(r.URL.RawQuery, "platformId", "excludeGameId")
	if message == "" {
		for _, name := range []string{"platformId", "excludeGameId"} {
			if values.Has(name) && values.Get(name) == "" {
				message = name + " must not be empty."
			}
		}
	}
	if message != "" {
		writeError(w, r, http.StatusBadRequest, "invalid_request", message)
		return
	}
	entry, err := a.library.NextGame(r.Context(), currentUser(r).ID, values.Get("platformId"), values.Get("excludeGameId"))
	if err != nil {
		a.fail(w, r, err)
		return
	}
	var body *libraryEntryDTO
	if entry != nil {
		a.games.QueueChecks(r.Context(), entry.Game.ID)
		dto := newLibraryEntryDTO(*entry, true)
		body = &dto
	}
	writeJSON(w, http.StatusOK, map[string]any{"entry": body})
}

// singleValues parses a query string that may only contain the given
// parameters, each at most once.
func singleValues(rawQuery string, allowed ...string) (url.Values, string) {
	values, err := url.ParseQuery(rawQuery)
	if err != nil {
		return nil, "The query string is malformed."
	}
	for name, list := range values {
		if !slices.Contains(allowed, name) {
			return nil, "Unknown query parameter " + name + "."
		}
		if len(list) > 1 {
			return nil, name + " must be given at most once."
		}
	}
	return values, ""
}

// decodeJSON reads one JSON object without unknown fields into target, or
// returns a public message.
func decodeJSON(r *http.Request, target any) string {
	if mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || mediaType != "application/json" {
		return "Content-Type must be application/json."
	}
	decoder := json.NewDecoder(http.MaxBytesReader(nil, r.Body, maxBodyBytes))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			return "The request body is too large."
		}
		return "The request body is not valid JSON for this operation."
	}
	if _, err := decoder.Token(); !errors.Is(err, io.EOF) {
		return "The request body must contain a single JSON object."
	}
	return ""
}

func currentUser(r *http.Request) auth.User {
	user, _ := auth.FromContext(r.Context())
	return user
}

func newLibraryEntryDTO(entry library.Entry, withGame bool) libraryEntryDTO {
	dto := libraryEntryDTO{
		ID: entry.ID, GameID: entry.Game.ID, Ownership: entry.Ownership, Status: entry.Status, Favorite: entry.Favorite,
		Rating: entry.Rating, Note: entry.Note, CreatedAt: entry.CreatedAt, UpdatedAt: entry.UpdatedAt,
		StatusChangedAt: entry.StatusChangedAt,
	}
	if withGame {
		game := newLibraryGameDTO(entry.Game)
		dto.Game = &game
	}
	if entry.Platform != nil {
		platform := platformDTO(*entry.Platform)
		dto.Platform = &platform
	}
	return dto
}

func newLibraryGameDTO(game library.Game) libraryGameDTO {
	dto := libraryGameDTO{ID: game.ID, Title: game.Title, Kind: game.Kind, CoverURL: game.CoverURL, IsActive: game.IsActive}
	if game.Release != nil {
		dto.Release = &releaseDTO{Date: game.Release.Date.Format(time.DateOnly), Precision: game.Release.Precision}
	}
	return dto
}

// embeddedEntry returns the entry for gameID without its game, or nil.
func embeddedEntry(entries map[string]library.Entry, gameID string) *libraryEntryDTO {
	entry, ok := entries[gameID]
	if !ok {
		return nil
	}
	dto := newLibraryEntryDTO(entry, false)
	return &dto
}
