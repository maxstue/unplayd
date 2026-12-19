// Package httpapi contains the HTTP boundary, independent of process startup.
package httpapi

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/catalog"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	semconv "go.opentelemetry.io/otel/semconv/v1.37.0"
	"go.opentelemetry.io/otel/trace"
)

// Catalog answers the catalog routes.
type Catalog interface {
	Search(ctx context.Context, request catalog.SearchRequest) (catalog.SearchPage, error)
	Suggestions(ctx context.Context, text string) ([]catalog.SearchHit, error)
	Detail(ctx context.Context, id string) (catalog.Detail, error)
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
// IDs and one structured log entry per request.
//
// GET /health/live answers as long as the process serves HTTP. GET
// /health/ready additionally requires ready to succeed and answers 503
// otherwise.
func NewHandler(games Catalog, ready Readiness, logger *slog.Logger) http.Handler {
	api := api{games: games, logger: logger}
	mux := http.NewServeMux()
	handle := func(pattern string, handler http.HandlerFunc) { mux.Handle(pattern, named(handler)) }
	handle("GET /health/live", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "service": serviceName})
	})
	handle("GET /health/ready", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), readinessTimeout)
		defer cancel()
		if err := ready(ctx); err != nil {
			logger.WarnContext(r.Context(), "readiness check failed", "check", "database")
			writeJSON(w, http.StatusServiceUnavailable, map[string]any{
				"status": "unavailable", "service": serviceName, "checks": map[string]string{"database": "unavailable"}})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"status": "ok", "service": serviceName, "checks": map[string]string{"database": "ok"}})
	})
	handle("GET /games", api.search)
	handle("GET /games/suggestions", api.suggestions)
	handle("GET /games/{gameId}", api.detail)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, r, http.StatusNotFound, "not_found", "Not found")
	})
	traced := withTimeout(withRequestID(withLogging(logger, mux)))
	return otelhttp.NewHandler(traced, "http.server", otelhttp.WithFilter(func(r *http.Request) bool { return !isHealth(r) }))
}

// named names the request span after the matched route, such as
// "GET /games/{gameId}", so traces group by route instead of by URL.
func named(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		span := trace.SpanFromContext(r.Context())
		span.SetName(r.Pattern)
		span.SetAttributes(semconv.HTTPRoute(strings.TrimPrefix(r.Pattern, r.Method+" ")))
		next.ServeHTTP(w, r)
	})
}
