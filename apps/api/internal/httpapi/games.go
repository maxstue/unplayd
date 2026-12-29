package httpapi

import (
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/catalog"
)

const (
	defaultSearchLimit = 20
)

type api struct {
	games      Catalog
	library    Library
	deleteUser DeleteUser
	logger     *slog.Logger
}

type platformDTO struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type parentDTO struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}

type gameDTO struct {
	ID        string        `json:"id"`
	Title     string        `json:"title"`
	Kind      catalog.Kind  `json:"kind"`
	Parent    *parentDTO    `json:"parent"`
	CoverURL  *string       `json:"coverUrl"`
	Platforms []platformDTO `json:"platforms"`
	IsActive  bool          `json:"isActive"`
	UpdatedAt time.Time     `json:"updatedAt"`
	Release   *releaseDTO   `json:"release"`
}

type kindCountDTO struct {
	Kind  catalog.Kind `json:"kind"`
	Count int          `json:"count"`
}

type childGroupDTO struct {
	Kind  catalog.Kind `json:"kind"`
	Games []gameDTO    `json:"games"`
}

type gameDetailDTO struct {
	Game         gameDTO          `json:"game"`
	BackdropURL  *string          `json:"backdropUrl"`
	Children     []childGroupDTO  `json:"children"`
	LibraryEntry *libraryEntryDTO `json:"libraryEntry"`
}

type searchHitDTO struct {
	Game            gameDTO          `json:"game"`
	ChildCounts     []kindCountDTO   `json:"childCounts"`
	MatchedChildren []gameDTO        `json:"matchedChildren"`
	LibraryEntry    *libraryEntryDTO `json:"libraryEntry"`
}

type gamePageDTO struct {
	Items          []searchHitDTO `json:"items"`
	NextCursor     *string        `json:"nextCursor"`
	RefreshPending bool           `json:"refreshPending,omitempty"`
}

func (a api) search(w http.ResponseWriter, r *http.Request) {
	request, message := parseSearch(r.URL.RawQuery)
	if message != "" {
		writeError(w, r, http.StatusBadRequest, "invalid_request", message)
		return
	}
	page, err := a.games.Search(r.Context(), request)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	a.writeSearchPage(w, r, page)
}

func (a api) suggestions(w http.ResponseWriter, r *http.Request) {
	values, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || len(values) != 1 || len(values["query"]) != 1 {
		writeError(w, r, http.StatusBadRequest, "invalid_request", "Only a single query parameter is supported.")
		return
	}
	hits, err := a.games.Suggestions(r.Context(), values.Get("query"))
	if err != nil {
		a.fail(w, r, err)
		return
	}
	a.writeSearchPage(w, r, catalog.SearchPage{Hits: hits})
}

// writeSearchPage answers with the hits and the user's library entries for them.
func (a api) writeSearchPage(w http.ResponseWriter, r *http.Request, page catalog.SearchPage) {
	ids := make([]string, len(page.Hits))
	for index, hit := range page.Hits {
		ids[index] = hit.Game.ID
	}
	entries, err := a.library.ForGames(r.Context(), currentUser(r).ID, ids)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	body := gamePageDTO{Items: make([]searchHitDTO, len(page.Hits)), RefreshPending: page.RefreshPending}
	for index, hit := range page.Hits {
		counts := make([]kindCountDTO, len(hit.ChildCounts))
		for i, count := range hit.ChildCounts {
			counts[i] = kindCountDTO(count)
		}
		body.Items[index] = searchHitDTO{
			Game: newGameDTO(hit.Game), ChildCounts: counts, MatchedChildren: newGameDTOs(hit.MatchedChildren),
			LibraryEntry: embeddedEntry(entries, hit.Game.ID),
		}
	}
	if page.NextCursor != "" {
		body.NextCursor = &page.NextCursor
	}
	writeJSON(w, http.StatusOK, body)
}

// parseSearch reads the search parameters, or returns a public message for
// malformed ones. Value rules are checked by the catalog.
func parseSearch(rawQuery string) (catalog.SearchRequest, string) {
	values, err := url.ParseQuery(rawQuery)
	if err != nil {
		return catalog.SearchRequest{}, "The query string is malformed."
	}
	for _, name := range []string{"query", "platformId", "limit", "cursor"} {
		if len(values[name]) > 1 {
			return catalog.SearchRequest{}, name + " must be given at most once."
		}
	}
	if !values.Has("query") {
		return catalog.SearchRequest{}, "query is required."
	}
	request := catalog.SearchRequest{Query: values.Get("query"), PlatformID: values.Get("platformId"), Cursor: values.Get("cursor"), Limit: defaultSearchLimit}
	if values.Has("platformId") && request.PlatformID == "" {
		return catalog.SearchRequest{}, "platformId must be a UUID."
	}
	if values.Has("cursor") && request.Cursor == "" {
		return catalog.SearchRequest{}, "cursor must not be empty."
	}
	if values.Has("limit") {
		limit, err := strconv.Atoi(values.Get("limit"))
		if err != nil {
			return catalog.SearchRequest{}, "limit must be an integer."
		}
		request.Limit = limit
	}
	for _, kind := range values["kind"] {
		request.Categories = append(request.Categories, catalog.Category(kind))
	}
	return request, ""
}

func (a api) detail(w http.ResponseWriter, r *http.Request) {
	detail, err := a.games.Detail(r.Context(), r.PathValue("gameId"))
	if err != nil {
		a.fail(w, r, err)
		return
	}
	entries, err := a.library.ForGames(r.Context(), currentUser(r).ID, []string{detail.Game.ID})
	if err != nil {
		a.fail(w, r, err)
		return
	}
	body := gameDetailDTO{
		Game: newGameDTO(detail.Game), BackdropURL: detail.Game.BackdropURL, Children: make([]childGroupDTO, len(detail.Children)),
		LibraryEntry: embeddedEntry(entries, detail.Game.ID),
	}
	for index, group := range detail.Children {
		body.Children[index] = childGroupDTO{Kind: group.Kind, Games: newGameDTOs(group.Games)}
	}
	writeJSON(w, http.StatusOK, body)
}

func newGameDTO(game catalog.Game) gameDTO {
	dto := gameDTO{
		ID: game.ID, Title: game.Title, Kind: game.Kind, CoverURL: game.CoverURL,
		Platforms: make([]platformDTO, len(game.Platforms)), IsActive: game.IsActive, UpdatedAt: game.UpdatedAt,
	}
	if game.Release != nil {
		dto.Release = &releaseDTO{Date: game.Release.Date.Format(time.DateOnly), Precision: string(game.Release.Precision)}
	}
	if game.Parent != nil {
		dto.Parent = &parentDTO{ID: game.Parent.ID, Title: game.Parent.Title}
	}
	for index, platform := range game.Platforms {
		dto.Platforms[index] = platformDTO(platform)
	}
	return dto
}

func newGameDTOs(games []catalog.Game) []gameDTO {
	dtos := make([]gameDTO, len(games))
	for index, game := range games {
		dtos[index] = newGameDTO(game)
	}
	return dtos
}
