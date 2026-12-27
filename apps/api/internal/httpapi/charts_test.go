package httpapi

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"testing"

	"github.com/maxstue/unplayd/apps/api/internal/catalog"
	"github.com/maxstue/unplayd/apps/api/internal/library"
)

// ownsGame tracks a single game.
type ownsGame struct {
	Library
	id string
}

func (l ownsGame) ForGames(context.Context, string, []string) (map[string]library.Entry, error) {
	return map[string]library.Entry{l.id: {}}, nil
}

func chartIDs(games []chartGameDTO) []string {
	ids := make([]string, len(games))
	for index, game := range games {
		ids[index] = game.Game.ID
	}
	return ids
}

func TestChartsLeaveOutOwnedAndRepeatedGames(t *testing.T) {
	var many []catalog.ChartGame
	for index := range chartSize + 3 {
		many = append(many, catalog.ChartGame{Game: catalog.Game{ID: fmt.Sprint(index)}, ReleasedAt: &updatedAt})
	}
	deps := testDependencies(&fakeCatalog{charts: catalog.Charts{RefreshPending: true, Games: map[catalog.Chart][]catalog.ChartGame{
		catalog.ChartRecent: many, catalog.ChartPlayed: many,
	}}})
	deps.Library = ownsGame{id: "1"}
	response := serve(NewHandler(deps), http.MethodGet, "/games/charts", "")
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", response.Code, response.Body)
	}
	body := decode[chartsDTO](t, response)
	if got := chartIDs(body.Recent); !slices.Equal(got, []string{"0", "2", "3", "4", "5", "6"}) {
		t.Fatalf("recent = %v", got)
	}
	if got := chartIDs(body.Played); !slices.Equal(got, []string{"7", "8"}) {
		t.Fatalf("played = %v", got)
	}
	if body.Upcoming == nil || len(body.Upcoming) != 0 || !body.RefreshPending || !body.Recent[0].ReleasedAt.Equal(updatedAt) {
		t.Fatalf("body = %+v", body)
	}
}

func TestChartsAnswerFromPostgreSQL(t *testing.T) {
	f := newRouteFixture(t)
	body := decode[chartsDTO](t, f.get("/games/charts"))
	if len(body.Recent) == 0 || body.Recent[0].Game.Title == "" || body.RefreshPending {
		t.Fatalf("body = %+v", body)
	}
}
