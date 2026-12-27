package httpapi

import (
	"net/http"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/catalog"
)

// chartSize is how many games of each chart a response holds at most.
const chartSize = 6

type chartGameDTO struct {
	Game       gameDTO    `json:"game"`
	ReleasedAt *time.Time `json:"releasedAt"`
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
