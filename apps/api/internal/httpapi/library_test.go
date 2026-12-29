package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/maxstue/unplayd/apps/api/internal/auth"
	"github.com/maxstue/unplayd/apps/api/internal/auth/authtest"
)

func TestEveryRouteButHealthRequiresASessionToken(t *testing.T) {
	handler := newTestHandler(&fakeCatalog{})
	for _, target := range []string{"/health/live", "/health/ready"} {
		if response := serveAs(handler, "", http.MethodGet, target, ""); response.Code != http.StatusOK {
			t.Fatalf("%s without token = %d", target, response.Code)
		}
	}
	for _, route := range [][2]string{
		{http.MethodGet, "/me"}, {http.MethodDelete, "/me"}, {http.MethodGet, "/games?query=halo"}, {http.MethodGet, "/library"},
		{http.MethodPost, "/library"}, {http.MethodPatch, "/library/00000000-0000-4000-8000-000000000000"},
		{http.MethodGet, "/library/next-game"}, {http.MethodGet, "/unknown"},
	} {
		response := serveAs(handler, "", route[0], route[1], "")
		assertError(t, response, http.StatusUnauthorized, "unauthorized")
		if response.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%v without no-store", route)
		}
	}
	assertError(t, serve(handler, http.MethodGet, "/unknown", ""), http.StatusNotFound, "not_found")
}

func TestAuthorizationHeaderMustBeOneBearerToken(t *testing.T) {
	handler := newTestHandler(&fakeCatalog{})
	for name, values := range map[string][]string{
		"missing":     nil,
		"duplicate":   {"Bearer " + testToken, "Bearer " + testToken},
		"basic":       {"Basic " + testToken},
		"no scheme":   {testToken},
		"empty token": {"Bearer "},
		"two tokens":  {"Bearer " + testToken + " " + testToken},
		"rejected":    {"Bearer forged.token.value"},
		"oversized":   {"Bearer " + strings.Repeat("a", maxAuthorizationLength)},
	} {
		t.Run(name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/me", nil)
			for _, value := range values {
				req.Header.Add("Authorization", value)
			}
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, req)
			assertError(t, response, http.StatusUnauthorized, "unauthorized")
			if strings.Contains(response.Body.String(), "forged") {
				t.Fatal("response echoes the token")
			}
		})
	}
	req := httptest.NewRequest(http.MethodGet, "/me", nil)
	req.Header.Set("Authorization", "bearer "+testToken)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, req)
	if body := decode[map[string]string](t, response); body["id"] != testUser.ID || body["clerkId"] != testUser.ClerkID {
		t.Fatalf("me = %v", body)
	}
}

func TestUserStorageFailuresAreUnavailableNotUnauthorized(t *testing.T) {
	deps := testDependencies(&fakeCatalog{})
	deps.Authenticate = func(context.Context, string) (auth.User, error) { return auth.User{}, errors.New("database down") }
	response := serve(NewHandler(deps), http.MethodGet, "/me", "")
	assertError(t, response, http.StatusServiceUnavailable, "unavailable")
	if strings.Contains(response.Body.String(), "database down") {
		t.Fatal("response leaks the storage error")
	}
}

func TestLibraryRoutesThroughPostgreSQL(t *testing.T) {
	f := newRouteFixture(t)
	witcher := decode[gamePageDTO](t, f.get("/games?query=witcher+3")).Items[0]
	if witcher.LibraryEntry != nil {
		t.Fatalf("untracked game has library entry %+v", witcher.LibraryEntry)
	}
	pc := witcher.Game.Platforms[0].ID
	game := witcher.Game.ID
	add := `{"gameId":"` + game + `","ownership":"owned","platformId":"` + pc + `"}`

	f.testMe(t)
	f.testLibraryWrites(t, game, add)
	f.testEntryVisibility(t, game)
	f.testLibraryReads(t, game, pc)
	f.testLibraryEvents(t, game)
	f.testLibraryValidation(t, game, add)
	for range 2 {
		if response := f.send(f.token, http.MethodDelete, "/library/"+game, ""); response.Code != http.StatusNoContent {
			t.Fatalf("delete = %d", response.Code)
		}
	}
	assertError(t, f.get("/library/"+game), http.StatusNotFound, "not_found")
	assertError(t, f.send(f.clerk.Token(t, authtest.Claims("org_1")), http.MethodGet, "/library", ""), http.StatusUnauthorized, "unauthorized")
}

func TestDeletingTheAccountRemovesOnlyTheCallersData(t *testing.T) {
	f := newRouteFixture(t)
	game := decode[gamePageDTO](t, f.get("/games?query=witcher+3")).Items[0].Game.ID
	other := f.clerk.SessionToken(t, "user_second")
	for _, token := range []string{f.token, other} {
		response := f.send(token, http.MethodPatch, "/library/"+game, `{"note":"private","rating":9}`)
		assertEqual(t, "patch status", response.Code, http.StatusOK)
	}
	// Deleting twice succeeds, so the web app can retry a half-finished deletion.
	for range 2 {
		assertEqual(t, "delete status", f.send(f.token, http.MethodDelete, "/me", "").Code, http.StatusNoContent)
	}
	var users, entries int
	if err := f.db.QueryRow(t.Context(), `SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM library_entries)`).Scan(&users, &entries); err != nil {
		t.Fatal(err)
	}
	assertEqual(t, "users", users, 1)
	assertEqual(t, "entries", entries, 1)
	assertEqual(t, "other user's entry", f.send(other, http.MethodGet, "/library/"+game, "").Code, http.StatusOK)
}

func TestDeletedAccountIsNotRecreatedByAValidToken(t *testing.T) {
	f := newRouteFixture(t)
	game := decode[gamePageDTO](t, f.get("/games?query=witcher+3")).Items[0].Game.ID
	assertEqual(t, "delete status", f.send(f.token, http.MethodDelete, "/me", "").Code, http.StatusNoContent)
	assertError(t, f.send(f.token, http.MethodPatch, "/library/"+game, `{"note":"private"}`), http.StatusUnauthorized, "unauthorized")
	assertError(t, f.send(f.token, http.MethodGet, "/me", ""), http.StatusUnauthorized, "unauthorized")
	var users int
	if err := f.db.QueryRow(t.Context(), `SELECT count(*) FROM users`).Scan(&users); err != nil {
		t.Fatal(err)
	}
	assertEqual(t, "users", users, 0)
	// If deleting the Clerk user failed for good, the account works again once the marker expires.
	if _, err := f.db.Exec(t.Context(), `UPDATE deleted_users SET expires_at = now()`); err != nil {
		t.Fatal(err)
	}
	assertEqual(t, "me after expiry", f.get("/me").Code, http.StatusOK)
}

func TestLibraryReadsQueueRefreshChecks(t *testing.T) {
	f := newRouteFixture(t)
	game := decode[gamePageDTO](t, f.get("/games?query=witcher+3")).Items[0].Game.ID
	if response := f.send(f.token, http.MethodPost, "/library", `{"gameId":"`+game+`","ownership":"owned"}`); response.Code != http.StatusCreated {
		t.Fatalf("add = %d", response.Code)
	}
	for _, target := range []string{"/library", "/library/" + game, "/library/next-game"} {
		t.Run(target, func(t *testing.T) {
			f.exec(t, "UPDATE game_refresh_jobs SET next_run_at = 'infinity', last_success_at = NULL")
			if response := f.get(target); response.Code != http.StatusOK {
				t.Fatalf("read = %d", response.Code)
			}
			var queued []string
			if err := f.db.QueryRow(t.Context(), "SELECT coalesce(array_agg(game_id::text), '{}') FROM game_refresh_jobs WHERE isfinite(next_run_at)").Scan(&queued); err != nil {
				t.Fatal(err)
			}
			if len(queued) != 1 || queued[0] != game {
				t.Fatalf("queued = %v, want only %s", queued, game)
			}
		})
	}
}

func (f *routeFixture) send(token, method, target, body string) *httptest.ResponseRecorder {
	return serveAs(f.handler, token, method, target, body)
}

func (f *routeFixture) testMe(t *testing.T) {
	me := decode[map[string]string](t, f.get("/me"))
	if me["clerkId"] != "user_first" || decode[map[string]string](t, f.get("/me"))["id"] != me["id"] {
		t.Fatalf("me = %v", me)
	}
}

// testLibraryWrites adds the game, repeats and conflicts the add, and patches
// and clears the personal fields.
func (f *routeFixture) testLibraryWrites(t *testing.T, game, add string) {
	created := f.send(f.token, http.MethodPost, "/library", add)
	if created.Code != http.StatusCreated {
		t.Fatalf("add = %d: %s", created.Code, created.Body)
	}
	var entry libraryEntryDTO
	if err := json.Unmarshal(created.Body.Bytes(), &entry); err != nil {
		t.Fatal(err)
	}
	if entry.Game == nil || entry.Game.Title != "The Witcher 3: Wild Hunt" || entry.Platform == nil || entry.Platform.Name != "PC (Microsoft Windows)" ||
		entry.Status != "backlog" || entry.GameID != game {
		t.Fatalf("entry = %s", created.Body)
	}
	if repeat := f.send(f.token, http.MethodPost, "/library", add); repeat.Code != http.StatusOK {
		t.Fatalf("repeat = %d", repeat.Code)
	}
	assertError(t, f.send(f.token, http.MethodPost, "/library", `{"gameId":"`+game+`","ownership":"wishlist"}`), http.StatusConflict, "conflict")

	patched := decode[libraryEntryDTO](t, f.send(f.token, http.MethodPatch, "/library/"+game, `{"status":"playing","favorite":true,"rating":9,"note":"Gwent!"}`))
	if patched.Status != "playing" || !patched.Favorite || *patched.Rating != 9 || *patched.Note != "Gwent!" {
		t.Fatalf("patched = %+v", patched)
	}
	removed := decode[libraryEntryDTO](t, f.send(f.token, http.MethodPatch, "/library/"+game, `{"rating":null,"note":null}`))
	if removed.Rating != nil || removed.Note != nil || removed.Status != "playing" || !removed.Favorite {
		t.Fatalf("removed = %+v", removed)
	}
	wished := decode[libraryEntryDTO](t, f.send(f.token, http.MethodPatch, "/library/"+game, `{"ownership":"wishlist","platformId":null}`))
	if wished.Ownership != "wishlist" || wished.Platform != nil || wished.Status != "playing" {
		t.Fatalf("wished = %+v", wished)
	}
	f.testWishlist(t, game)
	owned := decode[libraryEntryDTO](t, f.send(f.token, http.MethodPatch, "/library/"+game, `{"ownership":"owned","platformId":"`+entry.Platform.ID+`"}`))
	if owned.Ownership != "owned" || owned.Platform == nil || owned.Platform.ID != entry.Platform.ID {
		t.Fatalf("owned = %+v", owned)
	}
}

// testWishlist checks that the wished game is listed for the caller only.
func (f *routeFixture) testWishlist(t *testing.T, game string) {
	if wishlist := decode[libraryPageDTO](t, f.get("/library?ownership=wishlist&sort=release")).Items; len(wishlist) != 1 || wishlist[0].GameID != game {
		t.Fatalf("wishlist = %+v", wishlist)
	}
	second := f.clerk.SessionToken(t, "user_second")
	if wishlist := decode[libraryPageDTO](t, f.send(second, http.MethodGet, "/library?ownership=wishlist&sort=release", "")).Items; wishlist == nil || len(wishlist) != 0 {
		t.Fatalf("another user's wishlist = %+v", wishlist)
	}
}

// testEntryVisibility checks that search and detail carry the caller's entry, and only theirs.
func (f *routeFixture) testEntryVisibility(t *testing.T, game string) {
	tracked := decode[gamePageDTO](t, f.get("/games?query=witcher+3")).Items[0]
	if tracked.LibraryEntry == nil || tracked.LibraryEntry.Status != "playing" || tracked.LibraryEntry.Game != nil {
		t.Fatalf("search entry = %+v", tracked.LibraryEntry)
	}
	if detail := decode[gameDetailDTO](t, f.get("/games/"+game)); detail.LibraryEntry == nil || !detail.LibraryEntry.Favorite {
		t.Fatalf("detail entry = %+v", detail.LibraryEntry)
	}
	second := f.clerk.SessionToken(t, "user_second")
	if other := decode[gamePageDTO](t, f.send(second, http.MethodGet, "/games?query=witcher+3", "")).Items[0]; other.LibraryEntry != nil {
		t.Fatal("another user sees the entry in search")
	}
	assertError(t, f.send(second, http.MethodGet, "/library/"+game, ""), http.StatusNotFound, "not_found")
	if f.send(second, http.MethodDelete, "/library/"+game, "").Code != http.StatusNoContent {
		t.Fatal("foreign delete failed")
	}
	decode[libraryEntryDTO](t, f.get("/library/"+game))
}

func (f *routeFixture) testLibraryReads(t *testing.T, game, pc string) {
	page := decode[libraryPageDTO](t, f.get("/library?query=+wild++witcher&favorite=true&playable=true&status=playing&ownership=owned&platformId="+pc+"&limit=1"))
	if len(page.Items) != 1 || page.NextCursor != nil {
		t.Fatalf("page = %+v", page)
	}
	if missing := decode[libraryPageDTO](t, f.get("/library?query=zelda")); len(missing.Items) != 0 {
		t.Fatalf("missing = %+v", missing)
	}
	overview := decode[map[string]any](t, f.get("/library/overview"))
	if overview["total"] != float64(1) || overview["statuses"].(map[string]any)["playing"] != float64(1) {
		t.Fatalf("overview = %v", overview)
	}
	stats := decode[map[string]any](t, f.get("/library/stats"))
	if len(stats["ratings"].([]any)) != 10 || stats["ownership"].(map[string]any)["owned"] != float64(1) || stats["platforms"].([]any)[0].(map[string]any)["id"] != pc {
		t.Fatalf("stats = %v", stats)
	}
	platforms := decode[map[string][]platformDTO](t, f.get("/library/platforms"))
	if len(platforms["items"]) != 1 || platforms["items"][0].ID != pc {
		t.Fatalf("platforms = %v", platforms)
	}
	if next := f.get("/library/next-game"); next.Body.String() != "{\"entry\":null}\n" {
		t.Fatalf("next game = %s", next.Body)
	}
	f.send(f.token, http.MethodPatch, "/library/"+game, `{"status":"backlog"}`)
	if next := decode[map[string]*libraryEntryDTO](t, f.get("/library/next-game?excludeGameId="+game)); next["entry"] == nil || next["entry"].GameID != game {
		t.Fatalf("next game = %v", next)
	}
}

func (f *routeFixture) testLibraryEvents(t *testing.T, game string) {
	logged := f.send(f.token, http.MethodPost, "/library/events", `{"gameId":"`+game+`","note":"Found Ciri."}`)
	assertEqual(t, "log status", logged.Code, http.StatusCreated)
	events := func(query string) []libraryEventDTO {
		return decode[map[string][]libraryEventDTO](t, f.get("/library/events"+query))["items"]
	}
	all := events("?gameId=" + game)
	if len(all) != 3 || all[0].Kind != "played" || *all[0].Note != "Found Ciri." || all[0].Game.ID != game || all[1].Kind != "backlog" || all[2].Kind != "playing" {
		t.Fatalf("events = %+v", all)
	}
	assertEqual(t, "events before 2020", len(events("?to=2020-01-01T00:00:00Z")), 0)
	assertEqual(t, "events since 2020", len(events("?from=2020-01-01T00:00:00Z")), 3)
	assertError(t, f.send(f.clerk.SessionToken(t, "user_second"), http.MethodPost, "/library/events", `{"gameId":"`+game+`"}`), http.StatusNotFound, "not_found")
	assertEqual(t, "delete status", f.send(f.token, http.MethodDelete, "/library/events/"+all[0].ID, "").Code, http.StatusNoContent)
	assertEqual(t, "events after delete", len(events("")), 2)
}

func (f *routeFixture) testLibraryValidation(t *testing.T, game, add string) {
	for _, request := range [][3]string{
		{http.MethodPost, "/library", `{"gameId":"` + game + `","ownership":"owned","status":"completed"}`},
		{http.MethodPost, "/library", `{`},
		{http.MethodPost, "/library", `{} {}`},
		{http.MethodPost, "/library", `{"gameId":"bad","ownership":"owned"}`},
		{http.MethodPatch, "/library/" + game, `{}`},
		{http.MethodPatch, "/library/" + game, `{"rating":7.5}`},
		{http.MethodPatch, "/library/" + game, `{"rating":11}`},
		{http.MethodPatch, "/library/" + game, `{"favorite":null}`},
		{http.MethodPatch, "/library/" + game, `{"note":"x","extra":1}`},
		{http.MethodPatch, "/library/" + game, `{"ownership":"borrowed"}`},
		{http.MethodPatch, "/library/" + game, `{"ownership":null}`},
		{http.MethodPatch, "/library/" + game, `{"platformId":"00000000-0000-4000-8000-000000000000"}`},
		{http.MethodPatch, "/library/bad", `{"favorite":true}`},
		{http.MethodDelete, "/library/1-1-1-1-1", ``},
		{http.MethodGet, "/library?limit=0", ``},
		{http.MethodGet, "/library?limit=no", ``},
		{http.MethodGet, "/library?favorite=false", ``},
		{http.MethodGet, "/library?playable=false", ``},
		{http.MethodGet, "/library?query=+", ``},
		{http.MethodGet, "/library?status=bad", ``},
		{http.MethodGet, "/library?cursor=", ``},
		{http.MethodGet, "/library?sort=rating", ``},
		{http.MethodGet, "/library?sort=", ``},
		{http.MethodGet, "/library?status=playing&status=paused", ``},
		{http.MethodGet, "/library/next-game?platformId=", ``},
		{http.MethodGet, "/library/next-game?excludeGameId=x", ``},
		{http.MethodGet, "/library/events?gameId=x", ``},
		{http.MethodGet, "/library/events?gameId=", ``},
		{http.MethodGet, "/library/events?from=yesterday", ``},
		{http.MethodPost, "/library/events", `{"gameId":"` + game + `","note":""}`},
		{http.MethodPost, "/library/events", `{"gameId":"` + game + `","kind":"completed"}`},
		{http.MethodPost, "/library/events", `{"gameId":"` + game + `","occurredAt":"yesterday"}`},
		{http.MethodPost, "/library/events", `{"gameId":"` + game + `","occurredAt":"2999-01-01T12:00:00Z"}`},
		{http.MethodDelete, "/library/events/x", ``},
	} {
		assertError(t, f.send(f.token, request[0], request[1], request[2]), http.StatusBadRequest, "invalid_request")
	}
	req := httptest.NewRequest(http.MethodPost, "/library", strings.NewReader(add))
	req.Header.Set("Authorization", "Bearer "+f.token)
	req.Header.Set("Content-Type", "text/plain")
	response := httptest.NewRecorder()
	f.handler.ServeHTTP(response, req)
	assertError(t, response, http.StatusBadRequest, "invalid_request")
}
