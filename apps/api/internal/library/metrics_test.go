package library_test

import (
	"errors"
	"maps"
	"testing"

	"github.com/maxstue/unplayd/apps/api/internal/library"
	"go.opentelemetry.io/otel"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/metric/metricdata"
)

// counted reads the counters as "name attribute=value ..." with their sums.
func counted(t *testing.T, reader sdkmetric.Reader) map[string]int64 {
	t.Helper()
	var collected metricdata.ResourceMetrics
	if err := reader.Collect(t.Context(), &collected); err != nil {
		t.Fatal(err)
	}
	counts := map[string]int64{}
	for _, scope := range collected.ScopeMetrics {
		for _, m := range scope.Metrics {
			if sum, ok := m.Data.(metricdata.Sum[int64]); ok {
				addPoints(counts, m.Name, sum.DataPoints)
			}
		}
	}
	return counts
}

func addPoints(counts map[string]int64, name string, points []metricdata.DataPoint[int64]) {
	for _, point := range points {
		key := name
		for _, attribute := range point.Attributes.ToSlice() {
			key += " " + string(attribute.Key) + "=" + attribute.Value.Emit()
		}
		counts[key] = point.Value
	}
}

func TestUsageIsCountedWithoutUsersOrGames(t *testing.T) {
	f := newFixture(t)
	owned, untracked := f.game(t, "Owned", true), f.game(t, "Untracked", true)
	reader := sdkmetric.NewManualReader()
	otel.SetMeterProvider(sdkmetric.NewMeterProvider(sdkmetric.WithReader(reader)))
	add := func(game string) error {
		_, _, err := f.store.Add(t.Context(), f.user, library.AddRequest{GameID: game, Ownership: "owned"})
		return err
	}
	draw := func(exclude string) error {
		_, err := f.store.NextGame(t.Context(), f.user, "", exclude)
		return err
	}
	update := func(game string, patch library.Patch) error {
		_, err := f.store.Update(t.Context(), f.user, game, patch)
		return err
	}
	log := func(note string) error {
		_, err := f.store.LogPlayed(t.Context(), f.user, owned, &note, nil)
		return err
	}
	playing := library.Patch{Status: library.To("playing")}

	// Repeated and rejected changes do not count.
	if err := errors.Join(
		draw(""), add(owned), add(owned), draw(""), draw(owned),
		update(owned, playing), update(owned, playing),
		update(untracked, library.Patch{Favorite: library.To(true)}),
		log("Nice"),
	); err != nil {
		t.Fatal(err)
	}
	assertIs(t, add(f.user), library.ErrInvalid)
	assertIs(t, log(""), library.ErrInvalid)

	want := map[string]int64{
		"unplayd.next_game.draws found=false redraw=false": 1,
		"unplayd.next_game.draws found=true redraw=false":  1,
		"unplayd.next_game.draws found=true redraw=true":   1,
		"unplayd.library.games_added ownership=owned":      1,
		"unplayd.library.games_added ownership=wishlist":   1,
		"unplayd.library.status_changes status=playing":    1,
		"unplayd.library.evenings_logged note=true":        1,
	}
	if got := counted(t, reader); !maps.Equal(got, want) {
		t.Fatalf("counted %v, want %v", got, want)
	}
}
