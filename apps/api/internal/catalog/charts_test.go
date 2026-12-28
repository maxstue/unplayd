package catalog

import (
	"errors"
	"fmt"
	"slices"
	"testing"
	"time"
)

func chartOf(games ...SourceGame) []SourceChartGame {
	chart := make([]SourceChartGame, len(games))
	for index, game := range games {
		chart[index] = SourceChartGame{SourceGame: game}
	}
	return chart
}

func chartTitles(games []ChartGame) []string {
	titles := make([]string, len(games))
	for index, game := range games {
		titles[index] = game.Game.Title
	}
	return titles
}

func readCharts(t *testing.T, service *Service) Charts {
	t.Helper()
	charts, err := service.Charts(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	return charts
}

func TestChartsKeepProviderOrderAndRefreshOnceStale(t *testing.T) {
	store, db := newTestStore(t)
	released := time.Date(2026, 12, 4, 0, 0, 0, 0, time.UTC)
	source := &fakeSource{charts: map[Chart][]SourceChartGame{
		ChartRecent: {{SourceGame: zelda, ReleasedAt: released}, {SourceGame: witcher}},
		ChartPlayed: chartOf(witcher, zelda),
	}}
	service := newTestService(store, source, testPolicy)

	charts := readCharts(t, service)
	assertTitles(t, chartTitles(charts.Games[ChartRecent]), zelda.Title, witcher.Title)
	assertTitles(t, chartTitles(charts.Games[ChartPlayed]), witcher.Title, zelda.Title)
	recent := charts.Games[ChartRecent]
	if recent[0].ReleasedAt == nil || !recent[0].ReleasedAt.Equal(released) || recent[1].ReleasedAt != nil {
		t.Fatalf("release days = %v, %v", recent[0].ReleasedAt, recent[1].ReleasedAt)
	}
	if len(charts.Games[ChartUpcoming]) != 0 || charts.RefreshPending {
		t.Fatalf("unexpected charts: %+v", charts)
	}

	calls := source.calls
	source.charts[ChartRecent] = chartOf(witcher)
	assertTitles(t, chartTitles(readCharts(t, service).Games[ChartRecent]), zelda.Title, witcher.Title)
	if source.calls != calls {
		t.Fatal("fresh charts asked the provider again")
	}
	execSQL(t, db, `UPDATE game_chart_refreshes SET refreshed_at = now() - interval '2 hours'`)
	assertTitles(t, chartTitles(readCharts(t, service).Games[ChartRecent]), witcher.Title)
}

func TestChartFailuresKeepStoredGamesAndSearchesRunning(t *testing.T) {
	store, db := newTestStore(t)
	source := &fakeSource{games: []SourceGame{zelda}, charts: map[Chart][]SourceChartGame{
		ChartRecent: chartOf(zelda), ChartPlayed: chartOf(zelda),
	}}
	service := newTestService(store, source, testPolicy)
	readCharts(t, service)

	execSQL(t, db, `UPDATE game_chart_refreshes SET refreshed_at = now() - interval '2 hours'`)
	source.charts[ChartRecent] = chartOf(witcher)
	source.chartErrs = map[Chart]error{ChartPlayed: errors.New("rejected")}
	charts := readCharts(t, service)
	assertTitles(t, chartTitles(charts.Games[ChartRecent]), witcher.Title)
	assertTitles(t, chartTitles(charts.Games[ChartPlayed]), zelda.Title)

	// Only the failed chart is asked again, once its cooldown is over.
	source.chartErrs = nil
	source.charts[ChartPlayed] = chartOf(witcher)
	calls := source.calls
	assertTitles(t, chartTitles(readCharts(t, service).Games[ChartPlayed]), zelda.Title)
	if source.calls != calls {
		t.Fatal("a cooling chart asked the provider")
	}
	service.chartsCoolUntil = time.Time{}
	source.requests = nil
	assertTitles(t, chartTitles(readCharts(t, service).Games[ChartPlayed]), witcher.Title)
	if count := len(slices.DeleteFunc(source.requests, func(kind string) bool { return kind != "chart" })); count != 1 {
		t.Fatalf("asked for %d charts, want only the failed one", count)
	}

	execSQL(t, db, `UPDATE game_chart_refreshes SET refreshed_at = now() - interval '2 hours'`)
	source.err = errors.New("down")
	assertTitles(t, chartTitles(readCharts(t, service).Games[ChartRecent]), witcher.Title)
	source.err = nil
	// The failed charts cool down on their own.
	searchPage(t, service, SearchRequest{Query: "zelda"})
	assertProviderSearches(t, source, 1)
}

func TestChartPagesCoverTheWholeChartOnce(t *testing.T) {
	store, db := newTestStore(t)
	var games []SourceGame
	var titles []string
	for index := range maxChartGames {
		title := fmt.Sprintf("Game %03d", index)
		games = append(games, SourceGame{Source: "igdb", ExternalID: fmt.Sprint(index + 1), Title: title, Kind: KindGame})
		titles = append(titles, title)
	}
	source := &fakeSource{charts: map[Chart][]SourceChartGame{ChartRecent: chartOf(games...), ChartPlayed: chartOf(zelda)}}
	service := newTestService(store, source, testPolicy)

	if top := readCharts(t, service).Games[ChartRecent]; len(top) != topChartGames {
		t.Fatalf("top games = %d", len(top))
	}
	// A game the provider dropped leaves no gap and no short page.
	execSQL(t, db, `UPDATE games SET is_active = false WHERE title = 'Game 001'`)
	titles = append(titles[:1], titles[2:]...)
	calls := source.calls
	var read []string
	request := ChartRequest{Chart: ChartRecent, Limit: 50}
	for _, size := range []int{50, 50, 19} {
		page, err := service.ChartPage(t.Context(), request)
		if err != nil || len(page.Games) != size || (page.NextCursor == "") != (size == 19) {
			t.Fatalf("page after %q: %d games, next %q, %v", request.Cursor, len(page.Games), page.NextCursor, err)
		}
		read = append(read, chartTitles(page.Games)...)
		request.Cursor = page.NextCursor
	}
	assertTitles(t, read, titles...)
	if source.calls != calls {
		t.Fatal("fresh charts asked the provider again")
	}
}

func TestChartPagesRejectInvalidRequests(t *testing.T) {
	service := NewService(nil, nil, testPolicy, nil)
	for _, request := range []ChartRequest{
		{Chart: "best", Limit: 1}, {Chart: ChartRecent}, {Chart: ChartRecent, Limit: 51},
		{Chart: ChartRecent, Limit: 1, Cursor: "x"}, {Chart: ChartRecent, Limit: 1, Cursor: "-1"},
	} {
		if _, err := service.ChartPage(t.Context(), request); !errors.Is(err, ErrInvalidRequest) {
			t.Errorf("%+v: %v", request, err)
		}
	}
}
