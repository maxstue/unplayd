package igdb

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/catalog"
	"golang.org/x/time/rate"
)

type fakeIGDB struct {
	t            *testing.T
	clientID     string
	clientSecret string
	tokenCalls   atomic.Int32
	gameCalls    atomic.Int32
	// tokenStatus overrides the token endpoint response when non-zero.
	tokenStatus int
	tokenBody   string
	games       http.HandlerFunc
}

func newFakeIGDB(t *testing.T, games http.HandlerFunc) (*fakeIGDB, *Client) {
	t.Helper()
	fake := &fakeIGDB{t: t, clientID: rand.Text(), clientSecret: rand.Text(), games: games}
	server := httptest.NewServer(fake)
	t.Cleanup(server.Close)
	client := NewClient(fake.clientID, fake.clientSecret)
	client.http = server.Client()
	client.tokenClient = server.Client()
	client.apiURL = server.URL + "/v4"
	client.credentials.TokenURL = server.URL + "/oauth2/token"
	client.retryDelay = time.Millisecond
	client.rate.SetLimit(rate.Inf)
	return fake, client
}

// issuedToken is the token handed out by the n-th successful token request.
func issuedToken(n int32) string { return fmt.Sprintf("token-%d", n) }

func (f *fakeIGDB) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case "/oauth2/token":
		calls := f.tokenCalls.Add(1)
		if r.Method != http.MethodPost || r.URL.RawQuery != "" || r.Header.Get("Content-Type") != "application/x-www-form-urlencoded" {
			f.t.Errorf("unexpected token request: %s %s", r.Method, r.URL)
		}
		if err := r.ParseForm(); err != nil || r.PostForm.Get("client_id") != f.clientID ||
			r.PostForm.Get("client_secret") != f.clientSecret || r.PostForm.Get("grant_type") != "client_credentials" {
			f.t.Error("token request did not carry client credentials in the form body")
		}
		// Twitch answers with JSON; oauth2 parses other content types as form data.
		w.Header().Set("Content-Type", "application/json")
		if f.tokenStatus != 0 {
			w.WriteHeader(f.tokenStatus)
			_, _ = io.WriteString(w, f.tokenBody)
			return
		}
		_, _ = fmt.Fprintf(w, `{"access_token":%q,"expires_in":3600,"token_type":"bearer"}`, issuedToken(calls))
	case "/v4/games", "/v4/popularity_primitives":
		f.gameCalls.Add(1)
		if r.Method != http.MethodPost || r.Header.Get("Client-ID") != f.clientID || r.Header.Get("Content-Type") != "text/plain" {
			f.t.Errorf("unexpected IGDB request headers: %s %v", r.Method, r.Header)
		}
		f.games(w, r)
	default:
		f.t.Errorf("unexpected path %s", r.URL.Path)
		w.WriteHeader(http.StatusNotFound)
	}
}

func respond(status int, body string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	}
}

// sequence answers successive calls with the given handlers and repeats the last one.
func sequence(handlers ...http.HandlerFunc) http.HandlerFunc {
	var calls atomic.Int32
	return func(w http.ResponseWriter, r *http.Request) {
		handlers[min(int(calls.Add(1)), len(handlers))-1](w, r)
	}
}

func readBody(t *testing.T, r *http.Request) string {
	t.Helper()
	body, err := io.ReadAll(r.Body)
	if err != nil {
		t.Error(err)
	}
	return string(body)
}

func assertNoSecrets(t *testing.T, err error, fake *fakeIGDB) {
	t.Helper()
	for _, value := range []string{fake.clientID, fake.clientSecret, issuedToken(1), "127.0.0.1"} {
		if strings.Contains(err.Error(), value) {
			t.Errorf("error exposes sensitive or internal value: %v", err)
		}
	}
}

func TestSearchMapsGamesWithCoversAndPlatforms(t *testing.T) {
	_, client := newFakeIGDB(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+issuedToken(1) {
			t.Error("IGDB request did not use the issued app token")
		}
		want := `search "Zelda \"Breath\" \\"; fields ` + gameFields + `; limit 10;`
		if body := readBody(t, r); body != want {
			t.Errorf("query = %q, want %q", body, want)
		}
		_, _ = io.WriteString(w, `[
			{"id": 7346, "name": " The Legend of Zelda: Breath of the Wild ", "cover": {"image_id": "co3p2d"},
			 "platforms": [{"id": 130, "name": "Nintendo Switch"}, {"id": 41, "name": "Wii U"}, {"id": 0, "name": "Broken"}, {"id": 5, "name": " "}]},
			{"id": 1, "name": "Unsafe cover", "cover": {"image_id": "../../evil"}},
			{"id": 2, "name": "No cover"},
			{"id": 3, "name": "   "},
			{"id": 0, "name": "Missing identity"}
		]`)
	})
	games, err := client.Search(t.Context(), " Zelda \"Breath\" \\\x00 ", catalog.SearchFilter{}, 10)
	if err != nil {
		t.Fatal(err)
	}
	want := []catalog.SourceGame{
		{Source: "igdb", ExternalID: "7346", Title: "The Legend of Zelda: Breath of the Wild", Kind: catalog.KindGame,
			CoverURL:  "https://images.igdb.com/igdb/image/upload/t_cover_big/co3p2d.jpg",
			Platforms: []catalog.SourcePlatform{{ExternalID: "130", Name: "Nintendo Switch"}, {ExternalID: "41", Name: "Wii U"}}},
		{Source: "igdb", ExternalID: "1", Title: "Unsafe cover", Kind: catalog.KindGame, Platforms: []catalog.SourcePlatform{}},
		{Source: "igdb", ExternalID: "2", Title: "No cover", Kind: catalog.KindGame, Platforms: []catalog.SourcePlatform{}},
	}
	if !reflect.DeepEqual(games, want) {
		t.Fatalf("mapped games = %+v, want %+v", games, want)
	}
}

func TestBackdropPrefersWideOpaqueArtworksOverScreenshots(t *testing.T) {
	const wide, tall = `"width": 1920, "height": 1080`, `"width": 1080, "height": 1920`
	for _, tc := range []struct{ name, images, want string }{
		{"artwork first", `"artworks": [{"image_id": "ar1", ` + wide + `}], "screenshots": [{"image_id": "sc1", ` + wide + `}]`, "ar1"},
		{"skips tall and transparent artworks", `"artworks": [{"image_id": "ar1", ` + tall + `}, {"image_id": "ar2", "alpha_channel": true, ` + wide + `}],
			"screenshots": [{"image_id": "sc1", ` + wide + `}]`, "sc1"},
		{"skips small images", `"screenshots": [{"image_id": "sc1", "width": 640, "height": 360}]`, ""},
		{"skips unsafe image IDs", `"artworks": [{"image_id": "../../evil", ` + wide + `}]`, ""},
		{"no images", `"artworks": []`, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, client := newFakeIGDB(t, respond(http.StatusOK, `[{"id": 1, "name": "Game", `+tc.images+`}]`))
			games, err := client.Games(t.Context(), []string{"1"})
			if err != nil || len(games) != 1 {
				t.Fatalf("games = %+v, %v", games, err)
			}
			want := tc.want
			if want != "" {
				want = "https://images.igdb.com/igdb/image/upload/t_1080p/" + want + ".jpg"
			}
			if games[0].BackdropURL != want {
				t.Fatalf("backdrop = %q, want %q", games[0].BackdropURL, want)
			}
		})
	}
}

func TestReleaseIsAsExactAsKnown(t *testing.T) {
	const at = `"first_release_date": 1806451200, "release_dates": `
	for _, tc := range []struct {
		name, fields string
		want         catalog.Precision
	}{
		{"day", at + `[{"date": 1806451200, "date_format": 0}]`, catalog.PrecisionDay},
		{"month", at + `[{"date": 1806451200, "date_format": 1}]`, catalog.PrecisionMonth},
		{"quarter", at + `[{"date": 1806451200, "date_format": 3}]`, catalog.PrecisionQuarter},
		{"year", at + `[{"date": 1806451200, "date_format": 2}]`, catalog.PrecisionYear},
		{"the most exact of several platforms", at + `[{"date": 1806451200, "date_format": 2}, {"date": 1806451200, "date_format": 0}]`, catalog.PrecisionDay},
		{"other dates do not count", at + `[{"date": 1900000000, "date_format": 0}, {"date": 1806451200, "date_format": 1}]`, catalog.PrecisionMonth},
		{"unknown format", at + `[{"date": 1806451200}]`, catalog.PrecisionYear},
		{"to be determined", at + `[{"date": 1806451200, "date_format": 7}]`, ""},
		{"no date", `"release_dates": [{"date_format": 7}]`, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, client := newFakeIGDB(t, respond(http.StatusOK, `[{"id": 1, "name": "Game", `+tc.fields+`}]`))
			games, err := client.Games(t.Context(), []string{"1"})
			if err != nil || len(games) != 1 {
				t.Fatalf("games = %+v, %v", games, err)
			}
			var want *catalog.Release
			if tc.want != "" {
				want = &catalog.Release{Date: time.Date(2027, 3, 31, 0, 0, 0, 0, time.UTC), Precision: tc.want}
				if tc.name == "unknown format" {
					want.Date = time.Date(2027, 12, 31, 0, 0, 0, 0, time.UTC)
				}
			}
			if !reflect.DeepEqual(games[0].Release, want) {
				t.Fatalf("release = %+v, want %+v", games[0].Release, want)
			}
		})
	}
}

func TestGamesRequestsDetailsByExternalID(t *testing.T) {
	_, client := newFakeIGDB(t, func(w http.ResponseWriter, r *http.Request) {
		want := `fields ` + gameFields + `; where id = (1942,7346); limit 2;`
		if body := readBody(t, r); body != want {
			t.Errorf("query = %q, want %q", body, want)
		}
		_, _ = io.WriteString(w, `[{"id": 1942, "name": "The Witcher 3: Wild Hunt"}]`)
	})
	games, err := client.Games(t.Context(), []string{"1942", "7346"})
	if err != nil || len(games) != 1 || games[0].ExternalID != "1942" {
		t.Fatalf("unexpected details: %+v, %v", games, err)
	}
}

func TestUpdatedAtChecksGamesInOneLightRequest(t *testing.T) {
	_, client := newFakeIGDB(t, func(w http.ResponseWriter, r *http.Request) {
		want := `fields updated_at,release_dates.updated_at; where id = (1942,7346,9); limit 3;`
		if body := readBody(t, r); body != want {
			t.Errorf("query = %q, want %q", body, want)
		}
		_, _ = io.WriteString(w, `[{"id": 1942, "updated_at": 1764374400}, {"id": 7346, "updated_at": 1600000000, "release_dates": [{"id": 1, "updated_at": 1700000000}, {"id": 2}]}]`)
	})
	updated, err := client.UpdatedAt(t.Context(), []string{"1942", "7346", "9"})
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]time.Time{"1942": time.Unix(1764374400, 0).UTC(), "7346": time.Unix(1700000000, 0).UTC()}
	if !reflect.DeepEqual(updated, want) {
		t.Fatalf("updated = %v, want %v", updated, want)
	}
	if _, err := client.UpdatedAt(t.Context(), []string{"x"}); !errors.Is(err, ErrRejected) {
		t.Fatalf("invalid ID accepted: %v", err)
	}
}

func TestGamesMapProviderUpdateTime(t *testing.T) {
	_, client := newFakeIGDB(t, respond(http.StatusOK, `[{"id": 1942, "name": "The Witcher 3", "updated_at": 1764374400}, {"id": 2, "name": "Never updated"}]`))
	games, err := client.Games(t.Context(), []string{"1942", "2"})
	if err != nil || len(games) != 2 {
		t.Fatalf("games = %+v, %v", games, err)
	}
	if !games[0].SourceUpdatedAt.Equal(time.Unix(1764374400, 0)) || !games[1].SourceUpdatedAt.IsZero() {
		t.Fatalf("update times = %v, %v", games[0].SourceUpdatedAt, games[1].SourceUpdatedAt)
	}
}

func TestGamesMapKindsAndParents(t *testing.T) {
	// Shapes taken from live IGDB responses for The Witcher 3 and Resident Evil 2.
	_, client := newFakeIGDB(t, respond(http.StatusOK, `[
		{"id": 1942, "name": "The Witcher 3: Wild Hunt", "game_type": 0},
		{"id": 22439, "name": "The Witcher 3: Wild Hunt - Game of the Year Edition", "version_parent": 1942, "game_type": 3},
		{"id": 13166, "name": "The Witcher 3: Wild Hunt - Blood and Wine", "parent_game": 1942, "game_type": 2},
		{"id": 230102, "name": "The Witcher 3: Wild Hunt - Free Next-Gen Update", "parent_game": 1942, "game_type": 14},
		{"id": 141472, "name": "The Witcher 3: Wild Hunt + Dark Souls III", "game_type": 3},
		{"id": 19686, "name": "Resident Evil 2", "parent_game": 880, "game_type": 8},
		{"id": 146147, "name": "Collector's Edition", "parent_game": 122611, "version_parent": 146146, "game_type": 9},
		{"id": 5, "name": "Unknown type", "game_type": 99, "parent_game": 5},
		{"id": 6, "name": "No type"}
	]`))
	games, err := client.Games(t.Context(), []string{"1942"})
	if err != nil {
		t.Fatal(err)
	}
	want := []struct {
		kind   catalog.Kind
		parent string
	}{
		{catalog.KindGame, ""},
		{catalog.KindEdition, "1942"},
		{catalog.KindExpansion, "1942"},
		{catalog.KindUpdate, "1942"},
		{catalog.KindBundle, ""},
		{catalog.KindRemake, "880"},
		{catalog.KindEdition, "146146"},
		{catalog.KindGame, ""},
		{catalog.KindGame, ""},
	}
	if len(games) != len(want) {
		t.Fatalf("mapped %d games, want %d", len(games), len(want))
	}
	for i, game := range games {
		if game.Kind != want[i].kind || game.ParentExternalID != want[i].parent {
			t.Errorf("%s: kind %q parent %q, want %q %q", game.Title, game.Kind, game.ParentExternalID, want[i].kind, want[i].parent)
		}
	}
}

func TestSearchTranslatesKindFilters(t *testing.T) {
	for _, tc := range []struct {
		name   string
		filter catalog.SearchFilter
		where  string
	}{
		{"no filter", catalog.SearchFilter{}, ""},
		{"parents", catalog.SearchFilter{Parents: true}, " where (version_parent = null & parent_game = null);"},
		{"expansions", catalog.SearchFilter{Kinds: []catalog.Kind{catalog.KindExpansion, catalog.KindStandaloneExpansion}},
			" where (version_parent = null & game_type = (2,4));"},
		{"editions and parents", catalog.SearchFilter{Parents: true, Kinds: []catalog.Kind{catalog.KindEdition, catalog.KindBundle}},
			" where (version_parent = null & parent_game = null) | version_parent != null | (version_parent = null & game_type = (3));"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, client := newFakeIGDB(t, func(w http.ResponseWriter, r *http.Request) {
				want := `search "witcher 3"; fields ` + gameFields + `;` + tc.where + ` limit 5;`
				if body := readBody(t, r); body != want {
					t.Errorf("query = %q, want %q", body, want)
				}
				_, _ = io.WriteString(w, `[]`)
			})
			if _, err := client.Search(t.Context(), "witcher 3", tc.filter, 5); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestChildrenRequestsAllChildrenOfParentsInOneQuery(t *testing.T) {
	fake, client := newFakeIGDB(t, func(w http.ResponseWriter, r *http.Request) {
		want := `fields ` + gameFields + `; where parent_game = (1942,880) | version_parent = (1942,880); sort id asc; limit 500;`
		if body := readBody(t, r); body != want {
			t.Errorf("query = %q, want %q", body, want)
		}
		_, _ = io.WriteString(w, `[{"id": 12503, "name": "Hearts of Stone", "parent_game": 1942, "game_type": 2}]`)
	})
	children, err := client.Children(t.Context(), []string{"1942", "880"})
	if err != nil || len(children) != 1 || children[0].ParentExternalID != "1942" || children[0].Kind != catalog.KindExpansion {
		t.Fatalf("children = %+v, %v", children, err)
	}
	if fake.gameCalls.Load() != 1 {
		t.Fatalf("game calls = %d, want 1", fake.gameCalls.Load())
	}
}

func TestInvalidRequestsAreRejectedWithoutCallingIGDB(t *testing.T) {
	fake, client := newFakeIGDB(t, respond(http.StatusOK, `[]`))
	tooMany := make([]string, maxResultLimit+1)
	for i := range tooMany {
		tooMany[i] = fmt.Sprint(i + 1)
	}
	for _, tc := range []struct {
		name string
		call func() error
	}{
		{"empty query", func() error { _, err := client.Search(t.Context(), " \n\t", catalog.SearchFilter{}, 10); return err }},
		{"zero limit", func() error { _, err := client.Search(t.Context(), "zelda", catalog.SearchFilter{}, 0); return err }},
		{"limit above IGDB maximum", func() error {
			_, err := client.Search(t.Context(), "zelda", catalog.SearchFilter{}, maxResultLimit+1)
			return err
		}},
		{"unsupported kind", func() error {
			_, err := client.Search(t.Context(), "zelda", catalog.SearchFilter{Kinds: []catalog.Kind{"sequel"}}, 10)
			return err
		}},
		{"no IDs", func() error { _, err := client.Games(t.Context(), nil); return err }},
		{"no parent IDs", func() error { _, err := client.Children(t.Context(), nil); return err }},
		{"too many parent IDs", func() error { _, err := client.Children(t.Context(), tooMany); return err }},
		{"parent ID injection", func() error { _, err := client.Children(t.Context(), []string{"1) | id > (0"}); return err }},
		{"too many IDs", func() error { _, err := client.Games(t.Context(), tooMany); return err }},
		{"zero ID", func() error { _, err := client.Games(t.Context(), []string{"0"}); return err }},
		{"negative ID", func() error { _, err := client.Games(t.Context(), []string{"-1"}); return err }},
		{"leading zero", func() error { _, err := client.Games(t.Context(), []string{"01"}); return err }},
		{"query injection", func() error { _, err := client.Games(t.Context(), []string{"1); fields *"}); return err }},
		{"empty ID", func() error { _, err := client.Games(t.Context(), []string{""}); return err }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if err := tc.call(); !errors.Is(err, ErrRejected) {
				t.Fatalf("expected rejected request, got %v", err)
			}
		})
	}
	if fake.tokenCalls.Load() != 0 || fake.gameCalls.Load() != 0 {
		t.Fatal("invalid requests reached IGDB")
	}
}

func TestAccessTokenIsCached(t *testing.T) {
	fake, client := newFakeIGDB(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = fmt.Fprintf(w, `[{"id": 1, "name": %q}]`, strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
	})
	for range 3 {
		games, err := client.Search(t.Context(), "zelda", catalog.SearchFilter{}, 1)
		if err != nil {
			t.Fatal(err)
		}
		if games[0].Title != issuedToken(1) {
			t.Fatal("cached token was not reused")
		}
	}
	if fake.tokenCalls.Load() != 1 {
		t.Fatalf("token calls = %d, want 1", fake.tokenCalls.Load())
	}
}

func TestRejectedTokenIsRenewedOnce(t *testing.T) {
	t.Run("renewed token succeeds", func(t *testing.T) {
		fake, client := newFakeIGDB(t, func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Authorization") == "Bearer "+issuedToken(1) {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			_, _ = io.WriteString(w, `[]`)
		})
		if _, err := client.Search(t.Context(), "zelda", catalog.SearchFilter{}, 1); err != nil {
			t.Fatal(err)
		}
		if fake.tokenCalls.Load() != 2 || fake.gameCalls.Load() != 2 {
			t.Fatalf("token calls = %d, game calls = %d", fake.tokenCalls.Load(), fake.gameCalls.Load())
		}
	})
	t.Run("persistent rejection stops after one renewal", func(t *testing.T) {
		fake, client := newFakeIGDB(t, respond(http.StatusUnauthorized, ""))
		_, err := client.Search(t.Context(), "zelda", catalog.SearchFilter{}, 1)
		if !errors.Is(err, ErrCredentials) || fake.tokenCalls.Load() != 2 || fake.gameCalls.Load() != 2 {
			t.Fatalf("err = %v, token calls = %d, game calls = %d", err, fake.tokenCalls.Load(), fake.gameCalls.Load())
		}
		assertNoSecrets(t, err, fake)
	})
}

func TestTransientFailuresAreRetriedWithinBounds(t *testing.T) {
	ok := respond(http.StatusOK, `[]`)
	for _, tc := range []struct {
		name     string
		handler  http.HandlerFunc
		calls    int32
		expected error
	}{
		{"service unavailable then success", sequence(respond(http.StatusServiceUnavailable, ""), ok), 2, nil},
		{"rate limited then success", sequence(respond(http.StatusTooManyRequests, ""), ok), 2, nil},
		{"two server errors then success", sequence(respond(http.StatusInternalServerError, ""), respond(http.StatusBadGateway, ""), ok), 3, nil},
		{"persistent server errors", respond(http.StatusServiceUnavailable, ""), maxAttempts, ErrUnavailable},
		{"persistent rate limit", respond(http.StatusTooManyRequests, ""), maxAttempts, ErrUnavailable},
		{"bad request is not retried", respond(http.StatusBadRequest, `{"title":"Syntax Error"}`), 1, ErrRejected},
		{"forbidden is not retried", respond(http.StatusForbidden, ""), 1, ErrCredentials},
		{"malformed JSON remains recoverable by the worker", respond(http.StatusOK, `{"not":"a list"}`), 1, ErrUnavailable},
		{"null is not a missing game", respond(http.StatusOK, `null`), 1, ErrUnavailable},
		{"invalid entries are not missing games", respond(http.StatusOK, `[{"id":1}]`), 1, ErrUnavailable},
		{"oversized response remains recoverable", respond(http.StatusOK, "["+strings.Repeat(" ", maxResponseBytes)+"]"), maxAttempts, ErrUnavailable},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fake, client := newFakeIGDB(t, tc.handler)
			_, err := client.Search(t.Context(), "zelda", catalog.SearchFilter{}, 1)
			if tc.expected == nil && err != nil || tc.expected != nil && !errors.Is(err, tc.expected) {
				t.Fatalf("err = %v, want %v", err, tc.expected)
			}
			if errors.Is(err, ErrCredentials) != errors.Is(tc.expected, ErrCredentials) {
				t.Fatalf("credential classification = %v, want %v: %v", errors.Is(err, ErrCredentials), errors.Is(tc.expected, ErrCredentials), err)
			}
			if fake.gameCalls.Load() != tc.calls {
				t.Fatalf("game calls = %d, want %d", fake.gameCalls.Load(), tc.calls)
			}
			if err != nil {
				assertNoSecrets(t, err, fake)
			}
		})
	}
}

func TestProviderCallsAreLoggedWithDurationAndOutcomeButNoQuery(t *testing.T) {
	for _, tc := range []struct {
		name     string
		handler  http.HandlerFunc
		level    string
		outcome  string
		attempts float64
		status   float64
	}{
		{"retried success", sequence(respond(http.StatusServiceUnavailable, ""), respond(http.StatusOK, `[]`)), "INFO", "ok", 2, 200},
		{"persistent outage", respond(http.StatusServiceUnavailable, ""), "WARN", "unavailable", maxAttempts, 503},
		{"rejected credentials", respond(http.StatusForbidden, ""), "WARN", "credentials", 1, 403},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fake, client := newFakeIGDB(t, tc.handler)
			var logs bytes.Buffer
			client.logger = slog.New(slog.NewJSONHandler(&logs, nil))
			_, _ = client.Search(t.Context(), "secret search text", catalog.SearchFilter{}, 1)
			var entry map[string]any
			if err := json.Unmarshal(logs.Bytes(), &entry); err != nil {
				t.Fatalf("want exactly one JSON log entry, got %q: %v", logs.String(), err)
			}
			for field, want := range map[string]any{
				"msg": "provider call", "level": tc.level, "provider": "igdb", "endpoint": "/games", "operation": "search",
				"outcome": tc.outcome, "attempts": tc.attempts, "httpAttempts": tc.attempts, "status": tc.status,
			} {
				if entry[field] != want {
					t.Fatalf("provider log entry has %s = %v, want %v: %v", field, entry[field], want, entry)
				}
			}
			assertDurations(t, entry, "durationMs", "admissionWaitMs", "httpDurationMs")
			for _, private := range []string{"secret search text", fake.clientSecret, issuedToken(1)} {
				if strings.Contains(logs.String(), private) {
					t.Fatalf("provider log leaks %q: %s", private, logs.String())
				}
			}
		})
	}
}

func assertDurations(t *testing.T, entry map[string]any, fields ...string) {
	t.Helper()
	for _, field := range fields {
		if value, ok := entry[field].(float64); !ok || value < 0 {
			t.Fatalf("provider log entry has invalid %s: %v", field, entry)
		}
	}
}

func TestAttemptTimeoutIsRetriedThenReportedUnavailable(t *testing.T) {
	fake, client := newFakeIGDB(t, func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-time.After(time.Second):
		}
	})
	client.timeout = 20 * time.Millisecond
	_, err := client.Search(t.Context(), "zelda", catalog.SearchFilter{}, 1)
	if !errors.Is(err, ErrUnavailable) || !strings.Contains(err.Error(), "timed out") || fake.gameCalls.Load() != maxAttempts {
		t.Fatalf("err = %v, game calls = %d", err, fake.gameCalls.Load())
	}
	assertNoSecrets(t, err, fake)
}

func TestCanceledContextStopsWithoutRetry(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	fake, client := newFakeIGDB(t, func(w http.ResponseWriter, _ *http.Request) {
		cancel()
		w.WriteHeader(http.StatusServiceUnavailable)
	})
	if _, err := client.Search(ctx, "zelda", catalog.SearchFilter{}, 1); !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v, want context.Canceled", err)
	}
	if fake.gameCalls.Load() != 1 {
		t.Fatalf("game calls = %d, want 1", fake.gameCalls.Load())
	}
	if _, err := client.Search(ctx, "zelda", catalog.SearchFilter{}, 1); !errors.Is(err, context.Canceled) || fake.gameCalls.Load() != 1 {
		t.Fatalf("canceled context reached IGDB: %v", err)
	}
}

func TestTokenEndpointFailures(t *testing.T) {
	for _, tc := range []struct {
		name       string
		status     int
		body       string
		tokenCalls int32
		expected   error
	}{
		{"invalid credentials", http.StatusForbidden, `{"message":"invalid client secret"}`, 1, ErrCredentials},
		{"invalid grant", http.StatusBadRequest, `{"message":"invalid client"}`, 1, ErrCredentials},
		{"unauthorized", http.StatusUnauthorized, "", 1, ErrCredentials},
		{"token service unavailable", http.StatusServiceUnavailable, "", maxAttempts, ErrUnavailable},
		{"malformed token", http.StatusOK, `{"access_token":"","expires_in":3600}`, maxAttempts, ErrUnavailable},
		{"oversized token response", http.StatusOK, strings.Repeat(" ", maxResponseBytes+1), maxAttempts, ErrUnavailable},
		{"unexpected token endpoint status", http.StatusNotFound, "", 1, ErrRejected},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fake, client := newFakeIGDB(t, respond(http.StatusOK, `[]`))
			fake.tokenStatus, fake.tokenBody = tc.status, tc.body
			_, err := client.Search(t.Context(), "zelda", catalog.SearchFilter{}, 1)
			if errors.Is(err, ErrCredentials) != errors.Is(tc.expected, ErrCredentials) {
				t.Fatalf("credential classification = %v, want %v: %v", errors.Is(err, ErrCredentials), errors.Is(tc.expected, ErrCredentials), err)
			}
			if !errors.Is(err, tc.expected) || fake.tokenCalls.Load() != tc.tokenCalls || fake.gameCalls.Load() != 0 {
				t.Fatalf("err = %v, token calls = %d, game calls = %d", err, fake.tokenCalls.Load(), fake.gameCalls.Load())
			}
			assertNoSecrets(t, err, fake)
		})
	}
}

func TestOpenRequestsAreBounded(t *testing.T) {
	var active, peak atomic.Int32
	_, client := newFakeIGDB(t, func(w http.ResponseWriter, _ *http.Request) {
		current := active.Add(1)
		defer active.Add(-1)
		for {
			observed := peak.Load()
			if current <= observed || peak.CompareAndSwap(observed, current) {
				break
			}
		}
		time.Sleep(20 * time.Millisecond)
		_, _ = io.WriteString(w, `[]`)
	})
	client.open = make(chan struct{}, 2)
	var wg sync.WaitGroup
	for range 6 {
		wg.Go(func() {
			if _, err := client.Search(t.Context(), "zelda", catalog.SearchFilter{}, 1); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if peak.Load() != 2 {
		t.Fatalf("peak open requests = %d, want 2", peak.Load())
	}
}

func TestRequestsAreSpacedByRateLimit(t *testing.T) {
	_, client := newFakeIGDB(t, respond(http.StatusOK, `[]`))
	client.rate.SetLimit(rate.Every(25 * time.Millisecond))
	started := time.Now()
	for range 4 {
		if _, err := client.Search(t.Context(), "zelda", catalog.SearchFilter{}, 1); err != nil {
			t.Fatal(err)
		}
	}
	if elapsed := time.Since(started); elapsed < 75*time.Millisecond {
		t.Fatalf("four requests took %v, want at least three intervals", elapsed)
	}
}

func TestRetryDelayHonorsBoundedRetryAfter(t *testing.T) {
	for _, tc := range []struct {
		header string
		want   time.Duration
	}{
		{"2", 2 * time.Second},
		{"30", maxRetryAfter},
		{"", 0},
		{"soon", 0},
		{"-1", 0},
	} {
		t.Run(tc.header, func(t *testing.T) {
			if got := parseRetryAfter(tc.header); got != tc.want {
				t.Fatalf("parseRetryAfter(%q) = %v, want %v", tc.header, got, tc.want)
			}
		})
	}
	client := &Client{retryDelay: 100 * time.Millisecond}
	if got := client.backoff(1, 2*time.Second); got != 2*time.Second {
		t.Fatalf("Retry-After was not honored: %v", got)
	}
	for attempt, base := range map[int]time.Duration{1: 100 * time.Millisecond, 2: 200 * time.Millisecond} {
		if got := client.backoff(attempt, 0); got < base || got > base+base/2 {
			t.Fatalf("backoff(%d) = %v, want between %v and %v", attempt, got, base, base+base/2)
		}
	}
}
