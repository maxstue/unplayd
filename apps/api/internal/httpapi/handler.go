// Package httpapi contains the HTTP boundary, independent of process startup.
package httpapi

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/auth"
	"github.com/maxstue/unplayd/apps/api/internal/catalog"
	"github.com/maxstue/unplayd/apps/api/internal/library"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	semconv "go.opentelemetry.io/otel/semconv/v1.37.0"
	"go.opentelemetry.io/otel/trace"
)

// Catalog answers the catalog routes.
type Catalog interface {
	Search(ctx context.Context, request catalog.SearchRequest) (catalog.SearchPage, error)
	Suggestions(ctx context.Context, text string) ([]catalog.SearchHit, error)
	Detail(ctx context.Context, id string) (catalog.Detail, error)
	Charts(ctx context.Context) (catalog.Charts, error)
	ChartPage(ctx context.Context, request catalog.ChartRequest) (catalog.ChartPage, error)
	// QueueChecks schedules a background refresh of games read outside the catalog.
	QueueChecks(ctx context.Context, ids ...string)
}

// Library answers the library routes for the authenticated user.
type Library interface {
	Get(ctx context.Context, userID, gameID string) (library.Entry, error)
	Add(ctx context.Context, userID string, request library.AddRequest) (library.Entry, bool, error)
	Update(ctx context.Context, userID, gameID string, patch library.Patch) (library.Entry, error)
	Delete(ctx context.Context, userID, gameID string) error
	List(ctx context.Context, userID string, filter library.Filter) (library.Page, error)
	ForGames(ctx context.Context, userID string, gameIDs []string) (map[string]library.Entry, error)
	Overview(ctx context.Context, userID string) (library.Overview, error)
	Stats(ctx context.Context, userID string) (library.Stats, error)
	Platforms(ctx context.Context, userID string) ([]library.Platform, error)
	NextGame(ctx context.Context, userID, platformID, excludeGameID string) (*library.Entry, error)
	Events(ctx context.Context, userID string, filter library.EventFilter) ([]library.Event, error)
	LogPlayed(ctx context.Context, userID, gameID string, note *string, occurredAt *time.Time) (library.Event, error)
	DeleteEvent(ctx context.Context, userID, eventID string) error
	Lists(ctx context.Context, userID, gameID string) ([]library.ListSummary, error)
	GameList(ctx context.Context, userID, listID string) (library.List, error)
	SharedList(ctx context.Context, shareID string) (library.List, error)
	CreateList(ctx context.Context, userID string, request library.NewList) (library.List, error)
	UpdateList(ctx context.Context, userID, listID string, patch library.ListPatch) (library.List, error)
	DeleteList(ctx context.Context, userID, listID string) error
	AddToList(ctx context.Context, userID, listID, gameID string) error
	UpdateListItem(ctx context.Context, userID, listID, gameID string, patch library.ListItemPatch) error
	RemoveFromList(ctx context.Context, userID, listID, gameID string) error
}

// Authenticate verifies a bearer token and returns its user. Token failures
// wrap auth.ErrUnauthorized.
type Authenticate func(ctx context.Context, token string) (auth.User, error)

// DeleteUser removes a user and all their data.
type DeleteUser func(ctx context.Context, userID string) error

// Dependencies are the services behind the routes.
type Dependencies struct {
	Catalog      Catalog
	Library      Library
	Authenticate Authenticate
	DeleteUser   DeleteUser
	Ready        Readiness
	Logger       *slog.Logger
}

// serviceName identifies this service in health responses.
const serviceName = "api"

// readinessTimeout bounds the database check of the readiness probe.
const readinessTimeout = time.Second

// Readiness reports whether the dependencies the service needs to answer
// requests are reachable. Only the catalog database counts: IGDB outages leave
// stored games available, so they never make the service unready.
type Readiness func(ctx context.Context) error

// NewHandler returns the routes with tracing, validated request correlation
// IDs and one structured log entry per request. Every route except the
// health probes requires a Clerk session token; a shared list can also be read
// without one.
//
// GET /health/live answers as long as the process serves HTTP. GET
// /health/ready additionally requires Ready to succeed and answers 503
// otherwise.
func NewHandler(deps Dependencies) http.Handler {
	logger := deps.Logger
	api := api{games: deps.Catalog, library: deps.Library, deleteUser: deps.DeleteUser, logger: logger}
	mux := http.NewServeMux()
	handle := func(pattern string, handler http.HandlerFunc) { mux.Handle(pattern, named(handler)) }
	handle("GET /health/live", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "service": serviceName})
	})
	handle("GET /health/ready", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), readinessTimeout)
		defer cancel()
		if err := deps.Ready(ctx); err != nil {
			logger.WarnContext(r.Context(), "readiness check failed", "check", "database")
			writeJSON(w, http.StatusServiceUnavailable, map[string]any{
				"status": "unavailable", "service": serviceName, "checks": map[string]string{"database": "unavailable"}})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"status": "ok", "service": serviceName, "checks": map[string]string{"database": "ok"}})
	})
	handle("GET /me", api.me)
	handle("DELETE /me", api.deleteMe)
	handle("GET /games", api.search)
	handle("GET /games/suggestions", api.suggestions)
	handle("GET /games/charts", api.charts)
	handle("GET /games/charts/{chart}", api.chartPage)
	handle("GET /games/{gameId}", api.detail)
	handle("GET /library", api.listLibrary)
	handle("POST /library", api.addToLibrary)
	handle("GET /library/overview", api.libraryOverview)
	handle("GET /library/stats", api.libraryStats)
	handle("GET /library/platforms", api.libraryPlatforms)
	handle("GET /library/next-game", api.nextGame)
	handle("GET /library/events", api.libraryEvents)
	handle("POST /library/events", api.logPlayed)
	handle("DELETE /library/events/{eventId}", api.deleteLibraryEvent)
	handle("GET /library/{gameId}", api.libraryEntry)
	handle("PATCH /library/{gameId}", api.updateLibraryEntry)
	handle("DELETE /library/{gameId}", api.removeFromLibrary)
	handle("GET /lists", api.lists)
	handle("POST /lists", api.createList)
	handle("GET /lists/{listId}", api.list)
	handle("PATCH /lists/{listId}", api.updateList)
	handle("DELETE /lists/{listId}", api.deleteList)
	handle("PUT /lists/{listId}/games/{gameId}", api.addToList)
	handle("PATCH /lists/{listId}/games/{gameId}", api.updateListItem)
	handle("DELETE /lists/{listId}/games/{gameId}", api.removeFromList)
	handle("GET /shared-lists/{shareId}", api.sharedList)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, r, http.StatusNotFound, "not_found", "Not found")
	})
	traced := withTimeout(withRequestID(withLogging(logger, withRecovery(logger, withNoStore(withAuth(deps.Authenticate, logger, mux))))))
	return otelhttp.NewHandler(traced, "http.server", otelhttp.WithFilter(func(r *http.Request) bool { return !isHealth(r) }))
}

// named names the request span after the matched route, such as
// "GET /games/{gameId}", so traces and metrics group by route instead of by URL.
func named(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		span := trace.SpanFromContext(r.Context())
		span.SetName(r.Pattern)
		route := semconv.HTTPRoute(strings.TrimPrefix(r.Pattern, r.Method+" "))
		span.SetAttributes(route)
		// The outer otelhttp handler cannot see the matched route, so its metrics get it from here.
		if labeler, ok := otelhttp.LabelerFromContext(r.Context()); ok {
			labeler.Add(route)
		}
		next.ServeHTTP(w, r)
	})
}
