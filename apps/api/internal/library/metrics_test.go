package library_test

import (
	"maps"
	"testing"

	"github.com/maxstue/unplayd/apps/api/internal/library"
	"go.opentelemetry.io/otel"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/metric/metricdata"
)

func TestUsageIsCountedWithoutUsersOrGames(t *testing.T) {
	f := newFixture(t)
	owned, untracked := f.game(t, "Owned", true), f.game(t, "Untracked", true)
	reader := sdkmetric.NewManualReader()
	otel.SetMeterProvider(sdkmetric.NewMeterProvider(sdkmetric.WithReader(reader)))

	draw := func(exclude string) {
		t.Helper()
		if _, err := f.store.NextGame(t.Context(), f.user, "", exclude); err != nil {
			t.Fatal(err)
		}
	}
	update := func(game string, patch library.Patch) {
		t.Helper()
		if _, err := f.store.Update(t.Context(), f.user, game, patch); err != nil {
			t.Fatal(err)
		}
	}
	draw("")
	for range 2 {
		if _, _, err := f.store.Add(t.Context(), f.user, library.AddRequest{GameID: owned, Ownership: "owned"}); err != nil {
			t.Fatal(err)
		}
	}
	draw("")
	draw(owned)
	for range 2 {
		update(owned, library.Patch{Status: library.To("playing")})
	}
	update(untracked, library.Patch{Favorite: library.To(true)})
	if _, err := f.store.LogPlayed(t.Context(), f.user, owned, ptr("Nice")); err != nil {
		t.Fatal(err)
	}
	// Rejected changes do not count.
	if _, _, err := f.store.Add(t.Context(), f.user, library.AddRequest{GameID: f.user, Ownership: "owned"}); err == nil {
		t.Fatal("an unknown game was added")
	}
	if _, err := f.store.LogPlayed(t.Context(), f.user, owned, ptr("")); err == nil {
		t.Fatal("an empty note was logged")
	}

	var collected metricdata.ResourceMetrics
	if err := reader.Collect(t.Context(), &collected); err != nil {
		t.Fatal(err)
	}
	got := map[string]int64{}
	for _, scope := range collected.ScopeMetrics {
		for _, m := range scope.Metrics {
			sum, ok := m.Data.(metricdata.Sum[int64])
			if !ok {
				continue
			}
			for _, point := range sum.DataPoints {
				key := m.Name
				for _, attribute := range point.Attributes.ToSlice() {
					key += " " + string(attribute.Key) + "=" + attribute.Value.Emit()
				}
				got[key] = point.Value
			}
		}
	}
	want := map[string]int64{
		"unplayd.next_game.draws found=false redraw=false": 1,
		"unplayd.next_game.draws found=true redraw=false":  1,
		"unplayd.next_game.draws found=true redraw=true":   1,
		"unplayd.library.games_added ownership=owned":      1,
		"unplayd.library.games_added ownership=wishlist":   1,
		"unplayd.library.status_changes status=playing":    1,
		"unplayd.library.evenings_logged note=true":        1,
	}
	if !maps.Equal(got, want) {
		t.Fatalf("counted %v, want %v", got, want)
	}
}
