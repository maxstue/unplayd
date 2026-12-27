package httpapi

import (
	"net/http"
	"strconv"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/catalog"
)

// chartSize is how many games of each chart a response holds at most.
const chartSize = 6

// defaultChartLimit fills whole rows of two, three, four and six covers.
const defaultChartLimit = 24

type chartGameDTO struct {
	Game       gameDTO    `json:"game"`
	ReleasedAt *time.Time `json:"releasedAt"`
}

type listedChartGameDTO struct {
	chartGameDTO
	LibraryEntry *libraryEntryDTO `json:"libraryEntry"`
}

type chartPageDTO struct {
	Items          []listedChartGameDTO `json:"items"`
	NextCursor     *string              `json:"nextCursor"`
	RefreshPending bool                 `json:"refreshPending"`
}

type chartsDTO struct {
	Recent         []chartGameDTO `json:"recent"`
	Upcoming       []chartGameDTO `json:"upcoming"`
	Played         []chartGameDTO `json:"played"`
	RefreshPending bool           `json:"refreshPending"`
}

// charts answers with games the user does not have yet, each in one chart only.
func (a api) charts(w http.ResponseWriter, r *http.Request) {
	charts, err := a.games.Charts(r.Context())
	if err != nil {
		a.fail(w, r, err)
		return
	}
	var ids []string
	for _, games := range charts.Games {
		for _, entry := range games {
			ids = append(ids, entry.Game.ID)
		}
	}
	entries, err := a.library.ForGames(r.Context(), currentUser(r).ID, ids)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	shown := make(map[string]bool, len(entries))
	for id := range entries {
		shown[id] = true
	}
	pick := func(chart catalog.Chart) []chartGameDTO {
		picked := []chartGameDTO{}
		for _, entry := range charts.Games[chart] {
			if len(picked) == chartSize {
				break
			}
			if !shown[entry.Game.ID] {
				shown[entry.Game.ID] = true
				picked = append(picked, chartGameDTO{Game: newGameDTO(entry.Game), ReleasedAt: entry.ReleasedAt})
			}
		}
		return picked
	}
	writeJSON(w, http.StatusOK, chartsDTO{
		Recent: pick(catalog.ChartRecent), Upcoming: pick(catalog.ChartUpcoming), Played: pick(catalog.ChartPlayed),
		RefreshPending: charts.RefreshPending,
	})
}

// chartPage answers with a page of one chart, including games the user has.
func (a api) chartPage(w http.ResponseWriter, r *http.Request) {
	values, message := singleValues(r.URL.RawQuery, "limit", "cursor")
	request := catalog.ChartRequest{Chart: catalog.Chart(r.PathValue("chart")), Limit: defaultChartLimit, Cursor: values.Get("cursor")}
	if message == "" && values.Has("limit") {
		var err error
		if request.Limit, err = strconv.Atoi(values.Get("limit")); err != nil {
			message = "limit must be an integer."
		}
	}
	if message != "" {
		writeError(w, r, http.StatusBadRequest, "invalid_request", message)
		return
	}
	page, err := a.games.ChartPage(r.Context(), request)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	ids := make([]string, len(page.Games))
	for index, entry := range page.Games {
		ids[index] = entry.Game.ID
	}
	entries, err := a.library.ForGames(r.Context(), currentUser(r).ID, ids)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	body := chartPageDTO{Items: make([]listedChartGameDTO, len(page.Games)), RefreshPending: page.RefreshPending}
	for index, entry := range page.Games {
		body.Items[index] = listedChartGameDTO{
			chartGameDTO: chartGameDTO{Game: newGameDTO(entry.Game), ReleasedAt: entry.ReleasedAt},
			LibraryEntry: embeddedEntry(entries, entry.Game.ID),
		}
	}
	if page.NextCursor != "" {
		body.NextCursor = &page.NextCursor
	}
	writeJSON(w, http.StatusOK, body)
}
