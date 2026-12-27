package igdb

import (
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/catalog"
)

var chartNow = time.Unix(1_800_000_000, 0)

func externalIDs(games []catalog.SourceChartGame) string {
	ids := make([]string, len(games))
	for index, game := range games {
		ids[index] = game.ExternalID
	}
	return strings.Join(ids, ",")
}

func TestReleaseChartsOnlyHoldExactDaysAndNoEroticGames(t *testing.T) {
	var query string
	_, client := newFakeIGDB(t, func(w http.ResponseWriter, r *http.Request) {
		query = readBody(t, r)
		_, _ = io.WriteString(w, `[
			{"id":1,"name":"Exact","first_release_date":1800100000,"release_dates":[{"id":9,"date":1800100000,"date_format":0}]},
			{"id":2,"name":"Some time this year","first_release_date":1800200000,"release_dates":[{"id":8,"date":1800200000,"date_format":2}]},
			{"id":3,"name":"Adult","themes":[42],"first_release_date":1800100000,"release_dates":[{"id":7,"date":1800100000,"date_format":0}]},
			{"id":4,"name":"No format","first_release_date":1800100000,"release_dates":[{"id":6,"date":1800100000}]},
			{"id":5,"name":"Also exact","first_release_date":1800300000,"release_dates":[{"id":5,"date":1800200000,"date_format":2},{"id":4,"date":1800300000,"date_format":0}]}]`)
	})
	games, err := client.Chart(t.Context(), catalog.ChartUpcoming, chartNow, 5)
	if err != nil || externalIDs(games) != "1,5" || games[0].ReleasedAt.Unix() != 1800100000 {
		t.Fatalf("games = %+v, %v", games, err)
	}
	for _, part := range []string{"first_release_date > 1800000000 & first_release_date <= 1810368000", "sort hypes desc", "limit 15;"} {
		if !strings.Contains(query, part) {
			t.Errorf("query %q lacks %q", query, part)
		}
	}
	if games, err = client.Chart(t.Context(), catalog.ChartRecent, chartNow, 1); err != nil || externalIDs(games) != "1" ||
		!strings.Contains(query, "first_release_date <= 1800000000") {
		t.Fatalf("games = %+v, query %q, %v", games, query, err)
	}
}

func TestReleaseChartsPickByInterestAndSortByDay(t *testing.T) {
	// In the order of interest; 2 and 3 come out on the same day.
	_, client := newFakeIGDB(t, respond(http.StatusOK, `[
		{"id":2,"name":"B","first_release_date":1800200000,"release_dates":[{"date":1800200000,"date_format":0}]},
		{"id":1,"name":"A","first_release_date":1800100000,"release_dates":[{"date":1800100000,"date_format":0}]},
		{"id":3,"name":"C","first_release_date":1800200000,"release_dates":[{"date":1800200000,"date_format":0}]},
		{"id":4,"name":"Least awaited","first_release_date":1800300000,"release_dates":[{"date":1800300000,"date_format":0}]}]`))
	for chart, want := range map[catalog.Chart]string{catalog.ChartRecent: "2,3,1", catalog.ChartUpcoming: "1,2,3"} {
		if games, err := client.Chart(t.Context(), chart, chartNow, 3); err != nil || externalIDs(games) != want {
			t.Errorf("%s = %s, %v; want %s", chart, externalIDs(games), err, want)
		}
	}
}

func TestPlayedChartKeepsThePopularityOrder(t *testing.T) {
	_, client := newFakeIGDB(t, func(w http.ResponseWriter, r *http.Request) {
		query := readBody(t, r)
		if strings.HasSuffix(r.URL.Path, "/popularity_primitives") {
			if !strings.Contains(query, "popularity_type = 3; sort value desc") {
				t.Errorf("popularity query = %q", query)
			}
			_, _ = io.WriteString(w, `[{"id":1,"game_id":30},{"id":2,"game_id":10},{"id":3,"game_id":30},{"id":4,"game_id":20}]`)
			return
		}
		if !strings.Contains(query, "id = (30,10,20)") {
			t.Errorf("details query = %q", query)
		}
		_, _ = io.WriteString(w, `[{"id":10,"name":"Second"},{"id":20,"name":"Third"},{"id":30,"name":"First"}]`)
	})
	games, err := client.Chart(t.Context(), catalog.ChartPlayed, chartNow, 2)
	if err != nil || externalIDs(games) != "30,10" || !games[0].ReleasedAt.IsZero() {
		t.Fatalf("games = %+v, %v", games, err)
	}
}

func TestChartRejectsUnknownChartsAndMalformedAnswers(t *testing.T) {
	_, client := newFakeIGDB(t, respond(http.StatusOK, `{"not":"a list"}`))
	if _, err := client.Chart(t.Context(), "best", chartNow, 5); !errors.Is(err, ErrRejected) {
		t.Fatalf("unknown chart: %v", err)
	}
	if _, err := client.Chart(t.Context(), catalog.ChartPlayed, chartNow, 0); !errors.Is(err, ErrRejected) {
		t.Fatalf("limit 0: %v", err)
	}
	for _, chart := range []catalog.Chart{catalog.ChartRecent, catalog.ChartPlayed} {
		if _, err := client.Chart(t.Context(), chart, chartNow, 5); !errors.Is(err, ErrUnavailable) {
			t.Fatalf("%s: %v", chart, err)
		}
	}
}
