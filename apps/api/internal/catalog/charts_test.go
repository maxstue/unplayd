package catalog

import (
	"errors"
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
	execSQL(t, db, `UPDATE game_charts SET refreshed_at = now() - interval '2 hours'`)
	assertTitles(t, chartTitles(readCharts(t, service).Games[ChartRecent]), witcher.Title)
}

func TestChartFailuresKeepStoredGamesAndSearchesRunning(t *testing.T) {
	store, db := newTestStore(t)
	source := &fakeSource{games: []SourceGame{zelda}, charts: map[Chart][]SourceChartGame{
		ChartRecent: chartOf(zelda), ChartPlayed: chartOf(zelda),
	}}
	service := newTestService(store, source, testPolicy)
	readCharts(t, service)

	execSQL(t, db, `UPDATE game_charts SET refreshed_at = now() - interval '2 hours'`)
	source.charts[ChartRecent] = chartOf(witcher)
	source.chartErrs = map[Chart]error{ChartPlayed: errors.New("rejected")}
	charts := readCharts(t, service)
	assertTitles(t, chartTitles(charts.Games[ChartRecent]), witcher.Title)
	assertTitles(t, chartTitles(charts.Games[ChartPlayed]), zelda.Title)

	execSQL(t, db, `UPDATE game_charts SET refreshed_at = now() - interval '2 hours'`)
	source.err = errors.New("down")
	assertTitles(t, chartTitles(readCharts(t, service).Games[ChartRecent]), witcher.Title)
	source.err = nil
	// The failed charts cool down on their own.
	searchPage(t, service, SearchRequest{Query: "zelda"})
	assertProviderSearches(t, source, 1)
}
