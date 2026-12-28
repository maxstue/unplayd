package httpapi

import (
	"context"

	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/maxstue/unplayd/apps/api/internal/auth"
	"github.com/maxstue/unplayd/apps/api/internal/auth/authtest"
	"github.com/maxstue/unplayd/apps/api/internal/catalog"
	"github.com/maxstue/unplayd/apps/api/internal/db/dbtest"
	"github.com/maxstue/unplayd/apps/api/internal/library"
)

// providerStub is a provider that knows a fixed set of games and can fail.
type providerStub struct {
	mu       sync.Mutex
	games    []catalog.SourceGame
	err      error
	searches int
}

func (p *providerStub) Search(_ context.Context, query string, _ catalog.SearchFilter, _ int) ([]catalog.SourceGame, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.searches++
	words := strings.Fields(strings.ToLower(query))
	return p.match(func(game catalog.SourceGame) bool {
		return !slices.ContainsFunc(words, func(word string) bool { return !strings.Contains(strings.ToLower(game.Title), word) })
	}), p.err
}

func (p *providerStub) Games(_ context.Context, ids []string) ([]catalog.SourceGame, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.match(func(game catalog.SourceGame) bool { return slices.Contains(ids, game.ExternalID) }), p.err
}

func (p *providerStub) Children(_ context.Context, ids []string) ([]catalog.SourceGame, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.match(func(game catalog.SourceGame) bool { return slices.Contains(ids, game.ParentExternalID) }), p.err
}

func (p *providerStub) UpdatedAt(_ context.Context, ids []string) (map[string]time.Time, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	updated := map[string]time.Time{}
	for _, game := range p.match(func(game catalog.SourceGame) bool { return slices.Contains(ids, game.ExternalID) }) {
		updated[game.ExternalID] = game.SourceUpdatedAt
	}
	return updated, p.err
}

func (p *providerStub) Chart(context.Context, catalog.Chart, time.Time, int) ([]catalog.SourceChartGame, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	games := []catalog.SourceChartGame{}
	for _, game := range p.match(func(game catalog.SourceGame) bool { return game.ParentExternalID == "" }) {
		games = append(games, catalog.SourceChartGame{SourceGame: game})
	}
	return games, p.err
}

func (p *providerStub) match(keep func(catalog.SourceGame) bool) []catalog.SourceGame {
	if p.err != nil {
		return nil
	}
	return slices.DeleteFunc(slices.Clone(p.games), func(game catalog.SourceGame) bool { return !keep(game) })
}

func (p *providerStub) fail(err error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.err = err
}

func (p *providerStub) searchCount() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.searches
}

// routeFixture serves the catalog routes from PostgreSQL with a stub provider.
type routeFixture struct {
	db       *pgxpool.Pool
	provider *providerStub
	handler  http.Handler
	clerk    *authtest.Clerk
	token    string
	witcher  searchHitDTO
}

func newRouteFixture(t *testing.T) *routeFixture {
	db := dbtest.Open(t)
	provider := &providerStub{games: []catalog.SourceGame{
		{Source: "igdb", ExternalID: "1942", Title: "The Witcher 3: Wild Hunt", Kind: catalog.KindGame,
			Platforms: []catalog.SourcePlatform{{ExternalID: "6", Name: "PC (Microsoft Windows)"}}},
		{Source: "igdb", ExternalID: "13166", Title: "The Witcher 3: Wild Hunt - Blood and Wine", Kind: catalog.KindExpansion, ParentExternalID: "1942"},
		{Source: "igdb", ExternalID: "12503", Title: "The Witcher 3: Wild Hunt - Hearts of Stone", Kind: catalog.KindExpansion, ParentExternalID: "1942"},
		{Source: "igdb", ExternalID: "20", Title: "The Witcher 2: Assassins of Kings", Kind: catalog.KindGame},
		{Source: "igdb", ExternalID: "21", Title: "The Witcher", Kind: catalog.KindGame},
	}}
	store := catalog.NewStore(db)
	policy := catalog.SearchPolicy{FreshFor: time.Hour, Wait: 5 * time.Second, RefreshTimeout: 10 * time.Second, Cooldown: time.Minute}
	service := catalog.NewService(store, catalog.NewImporter(provider, store), policy, slog.New(slog.DiscardHandler))
	t.Cleanup(service.Wait)
	clerk := authtest.New(t)
	users := auth.NewUsers(db)
	handler := NewHandler(Dependencies{
		Catalog: service, Library: library.NewStore(db), Authenticate: auth.Authenticator(clerk.Verifier(), users),
		DeleteUser: users.Delete,
		Ready:      db.Ping, Logger: slog.New(slog.DiscardHandler),
	})
	return &routeFixture{db: db, provider: provider, handler: handler, clerk: clerk, token: clerk.SessionToken(t, "user_first")}
}

func (f *routeFixture) get(target string) *httptest.ResponseRecorder {
	return serveAs(f.handler, f.token, http.MethodGet, target, "")
}

func (f *routeFixture) exec(t *testing.T, query string, args ...any) {
	t.Helper()
	if _, err := f.db.Exec(t.Context(), query, args...); err != nil {
		t.Fatal(err)
	}
}

func assertEqual[T comparable](t *testing.T, name string, got, want T) {
	t.Helper()
	if got != want {
		t.Fatalf("%s = %v, want %v", name, got, want)
	}
}

func TestCatalogRoutesServeStoredGamesThroughPostgreSQL(t *testing.T) {
	fixture := newRouteFixture(t)
	page := decode[gamePageDTO](t, fixture.get("/games?query=witcher+3"))
	assertEqual(t, "hits", len(page.Items), 1)
	assertEqual(t, "next cursor", page.NextCursor, nil)
	fixture.witcher = page.Items[0]
	assertEqual(t, "title", fixture.witcher.Game.Title, "The Witcher 3: Wild Hunt")
	assertEqual(t, "matched children", len(fixture.witcher.MatchedChildren), 2)
	assertEqual(t, "child counts", fmt.Sprint(fixture.witcher.ChildCounts), "[{expansion 2}]")
	assertEqual(t, "platforms", len(fixture.witcher.Game.Platforms), 1)

	t.Run("search pages with an opaque cursor", fixture.testPagination)
	t.Run("detail validates the UUID and lists children", fixture.testDetail)
	t.Run("provider outage keeps stored games readable", fixture.testProviderOutage)
}

func (f *routeFixture) testPagination(t *testing.T) {
	decode[gamePageDTO](t, f.get("/games?query=witcher&limit=50"))
	var seen []string
	target := "/games?query=witcher&limit=2"
	for target != "" {
		page := decode[gamePageDTO](t, f.get(target))
		for _, item := range page.Items {
			seen = append(seen, item.Game.Title)
		}
		target = ""
		if page.NextCursor != nil {
			target = "/games?query=witcher&limit=2&cursor=" + url.QueryEscape(*page.NextCursor)
		}
	}
	assertEqual(t, "paged titles", fmt.Sprint(seen), fmt.Sprint([]string{"The Witcher", "The Witcher 2: Assassins of Kings", "The Witcher 3: Wild Hunt"}))
	assertError(t, f.get("/games?query=zelda&limit=2&cursor=bm90LWEtY3Vyc29y"), http.StatusBadRequest, "invalid_request")
}

func (f *routeFixture) testDetail(t *testing.T) {
	detail := decode[gameDetailDTO](t, f.get("/games/"+strings.ToUpper(f.witcher.Game.ID)))
	assertEqual(t, "id", detail.Game.ID, f.witcher.Game.ID)
	assertEqual(t, "child groups", len(detail.Children), 1)
	assertEqual(t, "children", len(detail.Children[0].Games), 2)
	assertError(t, f.get("/games/not-a-uuid"), http.StatusBadRequest, "invalid_request")
	assertError(t, f.get("/games/00000000-0000-4000-8000-000000000000"), http.StatusNotFound, "not_found")
}

func (f *routeFixture) testProviderOutage(t *testing.T) {
	f.exec(t, `UPDATE search_queries SET refreshed_at = now() - interval '2 hours'`)
	f.provider.fail(errors.New("igdb unavailable"))
	before := f.provider.searchCount()
	page := decode[gamePageDTO](t, f.get("/games?query=witcher+3"))
	assertEqual(t, "stale hits", len(page.Items), 1)
	assertEqual(t, "provider searches", f.provider.searchCount(), before+1)
	assertError(t, f.get("/games?query=elden+ring"), http.StatusServiceUnavailable, "unavailable")
	decode[gameDetailDTO](t, f.get("/games/"+f.witcher.Game.ID))
}

func TestSuggestionsOnlyReadStoredGames(t *testing.T) {
	fixture := newRouteFixture(t)
	for index := range 5 {
		fixture.provider.games = append(fixture.provider.games, catalog.SourceGame{
			Source: "igdb", ExternalID: fmt.Sprint(100 + index), Title: fmt.Sprintf("Witcher Quest %d", index), Kind: catalog.KindGame,
		})
	}

	cold := decode[gamePageDTO](t, fixture.get("/games/suggestions?query=witch"))
	assertEqual(t, "cold suggestions", len(cold.Items), 0)
	assertEqual(t, "no provider search on a cold catalog", fixture.provider.searchCount(), 0)

	seed := decode[gamePageDTO](t, fixture.get("/games?query=witcher&limit=50"))
	assertEqual(t, "full search imports matches", len(seed.Items), 8)
	fixture.exec(t, `UPDATE search_queries SET refreshed_at = now() - interval '2 hours'`)
	fixture.provider.fail(errors.New("igdb unavailable"))

	stored := decode[gamePageDTO](t, fixture.get("/games/suggestions?query=WITCHER"))
	assertEqual(t, "suggestion count", len(stored.Items), 5)
	assertEqual(t, "no pagination", stored.NextCursor, nil)
	detail := decode[gameDetailDTO](t, fixture.get("/games/"+stored.Items[0].Game.ID))
	assertEqual(t, "stored suggestion can be opened", detail.Game.Title, stored.Items[0].Game.Title)
	child := decode[gamePageDTO](t, fixture.get("/games/suggestions?query=blood+and+wine"))
	assertEqual(t, "child match count", len(child.Items), 1)
	assertEqual(t, "child match returns its parent", child.Items[0].Game.Title, "The Witcher 3: Wild Hunt")
	unknown := decode[gamePageDTO](t, fixture.get("/games/suggestions?query=unknown-game"))
	assertEqual(t, "unknown game", len(unknown.Items), 0)
	assertEqual(t, "suggestions never consult IGDB", fixture.provider.searchCount(), 1)
}
