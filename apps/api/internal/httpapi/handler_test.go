package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/auth"
	"github.com/maxstue/unplayd/apps/api/internal/catalog"
	"github.com/maxstue/unplayd/apps/api/internal/library"
)

func TestLivenessReturnsServiceIdentity(t *testing.T) {
	response := httptest.NewRecorder()
	newTestHandler(&fakeCatalog{}).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/health/live", nil))
	if response.Code != http.StatusOK || response.Header().Get("Content-Type") != "application/json" {
		t.Fatalf("unexpected response: %d %v", response.Code, response.Header())
	}
	var body map[string]string
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body["status"] != "ok" || body["service"] != "api" {
		t.Fatalf("unexpected health payload: %v", body)
	}
}

func TestReadinessReflectsTheDatabaseWithoutServiceToken(t *testing.T) {
	for _, tc := range []struct {
		name     string
		err      error
		code     int
		status   string
		database string
	}{
		{"database reachable", nil, http.StatusOK, "ok", "ok"},
		{"database unreachable", errors.New("dial tcp 10.0.0.1:5432: connection refused"), http.StatusServiceUnavailable, "unavailable", "unavailable"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var deadline time.Time
			deps := testDependencies(&fakeCatalog{})
			deps.Ready = func(ctx context.Context) error {
				deadline, _ = ctx.Deadline()
				return tc.err
			}
			handler := NewHandler(deps)
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/health/ready", nil))
			if response.Code != tc.code {
				t.Fatalf("status = %d, want %d", response.Code, tc.code)
			}
			if deadline.IsZero() || time.Until(deadline) > readinessTimeout {
				t.Fatalf("readiness check is not bounded by %v", readinessTimeout)
			}
			var body struct {
				Status, Service string
				Checks          map[string]string
			}
			if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if body.Status != tc.status || body.Service != "api" || body.Checks["database"] != tc.database {
				t.Fatalf("unexpected readiness payload: %s", response.Body)
			}
			if strings.Contains(response.Body.String(), "10.0.0.1") {
				t.Fatal("readiness payload leaks database details")
			}
		})
	}
}

// fakeCatalog records the requests it receives and answers with fixed results.
type fakeCatalog struct {
	search     catalog.SearchRequest
	suggestion string
	detailID   string
	calls      int
	page       catalog.SearchPage
	detail     catalog.Detail
	charts     catalog.Charts
	chart      catalog.ChartRequest
	chartPage  catalog.ChartPage
	err        error
	deadline   time.Time
}

func (f *fakeCatalog) Search(ctx context.Context, request catalog.SearchRequest) (catalog.SearchPage, error) {
	f.calls++
	f.deadline, _ = ctx.Deadline()
	f.search = request
	return f.page, f.err
}

func (f *fakeCatalog) Suggestions(_ context.Context, text string) ([]catalog.SearchHit, error) {
	f.calls++
	f.suggestion = text
	return f.page.Hits, f.err
}

func (f *fakeCatalog) Detail(_ context.Context, id string) (catalog.Detail, error) {
	f.calls++
	f.detailID = id
	return f.detail, f.err
}

func (f *fakeCatalog) Charts(context.Context) (catalog.Charts, error) {
	f.calls++
	return f.charts, f.err
}

func (f *fakeCatalog) ChartPage(_ context.Context, request catalog.ChartRequest) (catalog.ChartPage, error) {
	f.calls++
	f.chart = request
	return f.chartPage, f.err
}

func (*fakeCatalog) QueueChecks(context.Context, ...string) {}

// testToken is the only token the test authenticator accepts.
const testToken = "test-token"

var testUser = auth.User{ID: "11111111-1111-4111-8111-111111111111", ClerkID: "user_test"}

// fakeLibrary tracks no games.
type fakeLibrary struct{ Library }

// SharedList knows one list without games, whatever the ID.
func (fakeLibrary) SharedList(context.Context, string) (library.List, error) {
	return library.List{ListInfo: library.ListInfo{Name: "Top 10"}}, nil
}

func (fakeLibrary) ForGames(context.Context, string, []string) (map[string]library.Entry, error) {
	return map[string]library.Entry{}, nil
}

func testDependencies(games Catalog) Dependencies {
	return Dependencies{
		Catalog: games, Library: fakeLibrary{}, Ready: func(context.Context) error { return nil }, Logger: slog.New(slog.DiscardHandler),
		Authenticate: func(_ context.Context, token string) (auth.User, error) {
			if token != testToken {
				return auth.User{}, auth.ErrUnauthorized
			}
			return testUser, nil
		},
	}
}

func newTestHandler(games Catalog) http.Handler { return NewHandler(testDependencies(games)) }

// serve sends an authenticated request.
func serve(handler http.Handler, method, target, body string) *httptest.ResponseRecorder {
	return serveAs(handler, testToken, method, target, body)
}

func serveAs(handler http.Handler, token, method, target, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	req.Header.Set("X-Request-ID", "games_test-1")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, req)
	return response
}

func assertError(t *testing.T, response *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	if response.Code != status {
		t.Fatalf("status = %d, want %d: %s", response.Code, status, response.Body)
	}
	var body struct {
		Error struct{ Code, Message, RequestID string }
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Error.Code != code || body.Error.Message == "" || body.Error.RequestID != response.Header().Get("X-Request-ID") {
		t.Fatalf("error envelope = %+v, want code %s", body.Error, code)
	}
}

func decode[T any](t *testing.T, response *httptest.ResponseRecorder) T {
	t.Helper()
	if response.Code != http.StatusOK || response.Header().Get("Content-Type") != "application/json" {
		t.Fatalf("status = %d: %s", response.Code, response.Body)
	}
	var body T
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	return body
}
