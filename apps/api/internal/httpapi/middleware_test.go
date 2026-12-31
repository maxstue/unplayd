package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/catalog"
	"github.com/maxstue/unplayd/apps/api/internal/requestid"
	"go.opentelemetry.io/otel"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/metric/metricdata"
)

func TestRequestIDIsValidatedAndReturned(t *testing.T) {
	for _, tc := range []struct {
		name, id string
		preserve bool
	}{
		{"valid", "trace_123-ABC", true},
		{"maximum length", strings.Repeat("a", 64), true},
		{"missing", "", false},
		{"invalid characters", "invalid request id", false},
		{"too long", strings.Repeat("a", 65), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/health/live", nil)
			r.Header.Set("X-Request-ID", tc.id)
			response := httptest.NewRecorder()
			newTestHandler(&fakeCatalog{}).ServeHTTP(response, r)
			id := response.Header().Get("X-Request-ID")
			if !requestIDPattern.MatchString(id) {
				t.Fatalf("invalid response request ID: %q", id)
			}
			if tc.preserve && id != tc.id {
				t.Fatalf("valid request ID changed: %q", id)
			}
			if !tc.preserve && id == tc.id {
				t.Fatalf("invalid request ID was reused")
			}
		})
	}
}

func TestCatalogRequestsHaveABoundedDeadline(t *testing.T) {
	games := &fakeCatalog{}
	before := time.Now()
	serve(newTestHandler(games), http.MethodGet, "/games?query=halo", "")
	if games.deadline.IsZero() || games.deadline.After(before.Add(3*time.Second+100*time.Millisecond)) {
		t.Fatalf("request deadline=%v, want at most three seconds", games.deadline)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer cancel()
	request := httptest.NewRequest(http.MethodGet, "/games?query=halo", nil).WithContext(ctx)
	request.Header.Set("Authorization", "Bearer "+testToken)
	newTestHandler(games).ServeHTTP(httptest.NewRecorder(), request)
	expected, _ := ctx.Deadline()
	if !games.deadline.Equal(expected) {
		t.Fatal("shorter caller deadline was not preserved")
	}
}

func TestRequestLogsCarryRequestIDWithoutCredentials(t *testing.T) {
	var logs bytes.Buffer
	logger := slog.New(requestid.LogHandler{Handler: slog.NewJSONHandler(&logs, nil)})
	deps := testDependencies(&fakeCatalog{err: errors.New("database down")})
	deps.Logger = logger
	handler := NewHandler(deps)
	req := httptest.NewRequest(http.MethodGet, "/games?query=zelda", nil)
	req.Header.Set("Authorization", "Bearer "+testToken)
	req.Header.Set("X-Request-ID", "log_trace-42")
	handler.ServeHTTP(httptest.NewRecorder(), req)
	var entries []map[string]any
	for line := range strings.Lines(logs.String()) {
		var entry map[string]any
		if err := json.Unmarshal([]byte(line), &entry); err != nil {
			t.Fatal(err)
		}
		entries = append(entries, entry)
	}
	if len(entries) != 2 {
		t.Fatalf("log entries = %v, want failure and completion", entries)
	}
	for _, entry := range entries {
		if entry["requestId"] != "log_trace-42" {
			t.Fatalf("log entry without request ID: %v", entry)
		}
	}
	if entries[0]["errorType"] != "*errors.errorString" || entries[1]["status"] != float64(500) || entries[1]["path"] != "/games" || entries[1]["msg"] != "GET /games 500" {
		t.Fatalf("log entries = %v", entries)
	}
	if strings.Contains(logs.String(), testToken) || strings.Contains(logs.String(), "zelda") || strings.Contains(logs.String(), "database down") {
		t.Fatal("logs contain credentials, query strings, or raw error details")
	}
}

type panickingCatalog struct{ fakeCatalog }

func (panickingCatalog) Detail(context.Context, string) (catalog.Detail, error) {
	panic("nil map write")
}

func TestPanicsAreLoggedAndAnsweredWithoutDetails(t *testing.T) {
	var logs bytes.Buffer
	deps := testDependencies(&panickingCatalog{})
	deps.Logger = slog.New(slog.NewJSONHandler(&logs, nil))
	response := serve(NewHandler(deps), http.MethodGet, "/games/"+testUser.ID, "")
	assertError(t, response, http.StatusInternalServerError, "internal_error")
	if strings.Contains(response.Body.String(), "nil map write") {
		t.Fatal("response leaks the panic")
	}
	if !strings.Contains(logs.String(), `"level":"ERROR","msg":"request panicked","panicType":"string"`) || strings.Contains(logs.String(), "nil map write") {
		t.Fatalf("logs = %s", logs.String())
	}
}

func TestRequestMetricsGroupByRoute(t *testing.T) {
	previous := otel.GetMeterProvider()
	defer otel.SetMeterProvider(previous)
	reader := sdkmetric.NewManualReader()
	otel.SetMeterProvider(sdkmetric.NewMeterProvider(sdkmetric.WithReader(reader)))
	serve(newTestHandler(&fakeCatalog{}), http.MethodGet, "/games/"+testUser.ID, "")

	var collected metricdata.ResourceMetrics
	if err := reader.Collect(t.Context(), &collected); err != nil {
		t.Fatal(err)
	}
	for _, scope := range collected.ScopeMetrics {
		for _, metric := range scope.Metrics {
			if metric.Name != "http.server.request.duration" {
				continue
			}
			points := metric.Data.(metricdata.Histogram[float64]).DataPoints
			route, _ := points[0].Attributes.Value("http.route")
			if len(points) != 1 || route.AsString() != "/games/{gameId}" {
				t.Fatalf("data points = %v, want one for the route", points)
			}
			return
		}
	}
	t.Fatal("no request duration recorded")
}
