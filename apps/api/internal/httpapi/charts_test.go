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

func TestChartPageMarksOwnedGames(t *testing.T) {
	games := &fakeCatalog{chartPage: catalog.ChartPage{
		Games: []catalog.ChartGame{{Game: catalog.Game{ID: "1"}, ReleasedAt: &updatedAt}, {Game: catalog.Game{ID: "2"}}}, NextCursor: "9",
	}}
	deps := testDependencies(games)
	deps.Library = ownsGame{id: "1"}
	handler := NewHandler(deps)
	body := decode[chartPageDTO](t, serve(handler, http.MethodGet, "/games/charts/recent?limit=2&cursor=7", ""))
	if games.chart != (catalog.ChartRequest{Chart: catalog.ChartRecent, Limit: 2, Cursor: "7"}) {
		t.Fatalf("request = %+v", games.chart)
	}
	if len(body.Items) != 2 || body.Items[0].LibraryEntry == nil || !body.Items[0].ReleasedAt.Equal(updatedAt) ||
		body.Items[1].LibraryEntry != nil || body.NextCursor == nil || *body.NextCursor != "9" {
		t.Fatalf("body = %+v", body)
	}
	games.chartPage = catalog.ChartPage{}
	body = decode[chartPageDTO](t, serve(handler, http.MethodGet, "/games/charts/played", ""))
	if games.chart.Limit != defaultChartLimit || body.Items == nil || body.NextCursor != nil {
		t.Fatalf("request = %+v, body = %+v", games.chart, body)
	}
	for _, query := range []string{"limit=ten", "limit=1&limit=2", "page=2", "cursor=1&cursor=2"} {
		assertError(t, serve(handler, http.MethodGet, "/games/charts/recent?"+query, ""), http.StatusBadRequest, "invalid_request")
	}
}

func TestChartPagesAnswerFromPostgreSQL(t *testing.T) {
	f := newRouteFixture(t)
	body := decode[chartPageDTO](t, f.get("/games/charts/recent?limit=1"))
	if len(body.Items) != 1 || body.Items[0].Game.Title == "" {
		t.Fatalf("body = %+v", body)
	}
	for _, path := range []string{"best", "recent?limit=51", "recent?cursor=x"} {
		assertError(t, f.get("/games/charts/"+path), http.StatusBadRequest, "invalid_request")
	}
}
