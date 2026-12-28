package catalog_test

import (
	"log/slog"
	"os"
	"slices"
	"testing"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/catalog"
	"github.com/maxstue/unplayd/apps/api/internal/igdb"
)

// TestLiveIGDBBundling checks the bundling against the real IGDB API. It only
// runs with IGDB_LIVE=1 and IGDB credentials, for example:
//
//	IGDB_LIVE=1 infisical run --env=dev --path=/API -- go test -run TestLiveIGDBBundling -v ./internal/catalog/
func TestLiveIGDBBundling(t *testing.T) {
	if os.Getenv("IGDB_LIVE") != "1" {
		t.Skip("set IGDB_LIVE=1 with IGDB credentials to check against the real IGDB API")
	}
	client := igdb.NewClient(os.Getenv("IGDB_CLIENT_ID"), os.Getenv("IGDB_CLIENT_SECRET"))
	store, _ := catalog.NewTestStore(t)
	policy := catalog.DefaultSearchPolicy()
	policy.Wait = 30 * time.Second
	policy.RefreshTimeout = policy.Wait
	service := catalog.NewService(store, catalog.NewImporter(client, store), policy, slog.New(slog.DiscardHandler))
	t.Cleanup(func() { service.Stop(); service.Wait() })
	for _, tc := range []struct {
		query, title string
		kinds        []catalog.Kind
	}{
		{"witcher 3", "The Witcher 3: Wild Hunt", []catalog.Kind{catalog.KindEdition, catalog.KindExpansion}},
		{"zelda breath of the wild", "The Legend of Zelda: Breath of the Wild", []catalog.Kind{catalog.KindEdition, catalog.KindDLC}},
		{"elden ring", "Elden Ring", []catalog.Kind{catalog.KindEdition, catalog.KindExpansion}},
	} {
		t.Run(tc.query, func(t *testing.T) {
			hits := liveSearch(t, service, tc.query)
			assertBundled(t, hits)
			assertMainHit(t, hits, tc.title, tc.kinds)
		})
	}
	t.Run("resident evil 2", func(t *testing.T) {
		hits := liveSearch(t, service, "resident evil 2")
		assertBundled(t, hits)
		if !slices.ContainsFunc(hitsTitled(hits, "Resident Evil 2"), func(hit catalog.SearchHit) bool {
			return slices.ContainsFunc(hit.MatchedChildren, func(child catalog.Game) bool { return child.Kind == catalog.KindRemake })
		}) {
			t.Fatal("the Resident Evil 2 remake is not bundled under the original")
		}
	})
	t.Run("updated_at check matches loaded games", func(t *testing.T) { assertLiveUpdatedAt(t, client) })
	for _, tc := range []struct {
		category catalog.Category
		kinds    []catalog.Kind
	}{
		{catalog.CategoryExpansion, []catalog.Kind{catalog.KindExpansion, catalog.KindStandaloneExpansion}},
		{catalog.CategoryDLC, []catalog.Kind{catalog.KindDLC, catalog.KindPack, catalog.KindUpdate}},
	} {
		t.Run("witcher 3 "+string(tc.category), func(t *testing.T) {
			assertFlatChildren(t, liveSearch(t, service, "witcher 3", tc.category), tc.kinds)
		})
	}
}

func liveSearch(t *testing.T, service *catalog.Service, query string, categories ...catalog.Category) []catalog.SearchHit {
	t.Helper()
	page, err := service.Search(t.Context(), catalog.SearchRequest{Query: query, Categories: categories, Limit: 50})
	hits := page.Hits
	if err != nil {
		t.Fatal(err)
	}
	for _, hit := range hits {
		parent := ""
		if hit.Game.Parent != nil {
			parent = " · " + string(hit.Game.Kind) + " of " + hit.Game.Parent.Title
		}
		t.Logf("%s [%s]%s counts=%v matched=%d", hit.Game.Title, hit.Game.Kind, parent, hit.ChildCounts, len(hit.MatchedChildren))
	}
	return hits
}

// assertMainHit checks that title is exactly one hit with children of kinds.
func assertMainHit(t *testing.T, hits []catalog.SearchHit, title string, kinds []catalog.Kind) {
	t.Helper()
	main := hitsTitled(hits, title)
	if len(main) != 1 {
		t.Fatalf("%d hits for %q, want exactly one", len(main), title)
	}
	for _, kind := range kinds {
		if !slices.ContainsFunc(main[0].ChildCounts, func(count catalog.KindCount) bool { return count.Kind == kind }) {
			t.Errorf("%s has no %s children: %v", title, kind, main[0].ChildCounts)
		}
	}
}

// assertFlatChildren checks that a filtered search yields only children of kinds.
func assertFlatChildren(t *testing.T, hits []catalog.SearchHit, kinds []catalog.Kind) {
	t.Helper()
	if len(hits) == 0 {
		t.Fatal("no hits")
	}
	for _, hit := range hits {
		if !slices.Contains(kinds, hit.Game.Kind) || hit.Game.Parent == nil || len(hit.MatchedChildren) != 0 {
			t.Errorf("unexpected hit: %+v", hit.Game)
		}
	}
}

// assertBundled checks that every game appears once and only parents are hits.
func assertBundled(t *testing.T, hits []catalog.SearchHit) {
	t.Helper()
	seen := map[string]bool{}
	for _, hit := range hits {
		if hit.Game.Parent != nil {
			t.Errorf("child %s appears as its own hit", hit.Game.Title)
		}
		for _, game := range append([]catalog.Game{hit.Game}, hit.MatchedChildren...) {
			if seen[game.ID] {
				t.Errorf("%s appears more than once", game.Title)
			}
			seen[game.ID] = true
		}
	}
}

func hitsTitled(hits []catalog.SearchHit, title string) []catalog.SearchHit {
	var result []catalog.SearchHit
	for _, hit := range hits {
		if hit.Game.Title == title {
			result = append(result, hit)
		}
	}
	return result
}

// assertLiveUpdatedAt checks that the light update check agrees with fully
// loaded games and omits unknown IDs.
func assertLiveUpdatedAt(t *testing.T, client *igdb.Client) {
	t.Helper()
	loaded, err := client.Games(t.Context(), []string{"1942", "7346"})
	if err != nil || len(loaded) != 2 {
		t.Fatalf("games = %+v, %v", loaded, err)
	}
	updated, err := client.UpdatedAt(t.Context(), []string{"1942", "7346", "999999999"})
	if err != nil {
		t.Fatal(err)
	}
	if len(updated) != 2 {
		t.Fatalf("updated = %v, want only the two known games", updated)
	}
	for _, game := range loaded {
		if game.SourceUpdatedAt.IsZero() || !updated[game.ExternalID].Equal(game.SourceUpdatedAt) {
			t.Fatalf("%s: check %v, loaded %v", game.ExternalID, updated[game.ExternalID], game.SourceUpdatedAt)
		}
	}
}

// TestLiveIGDBCharts checks the chart queries against the real IGDB API, like
// TestLiveIGDBBundling.
func TestLiveIGDBCharts(t *testing.T) {
	if os.Getenv("IGDB_LIVE") != "1" {
		t.Skip("set IGDB_LIVE=1 with IGDB credentials to check against the real IGDB API")
	}
	client := igdb.NewClient(os.Getenv("IGDB_CLIENT_ID"), os.Getenv("IGDB_CLIENT_SECRET"))
	for _, chart := range []catalog.Chart{catalog.ChartRecent, catalog.ChartUpcoming, catalog.ChartPlayed} {
		games, err := client.Chart(t.Context(), chart, time.Now(), 120)
		if err != nil || len(games) < 6 {
			t.Errorf("%s: %d games, %v", chart, len(games), err)
		}
		for _, game := range games {
			t.Log(chart, game.Title, game.ReleasedAt.Format(time.DateOnly))
		}
	}
}
