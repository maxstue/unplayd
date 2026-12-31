package telemetry

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/maxstue/unplayd/apps/api/internal/requestid"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/trace"
)

func TestTelemetryExportFiltersSpansAndKeepsLogDetails(t *testing.T) {
	var mu sync.Mutex
	exports := map[string]string{}
	server := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		defer mu.Unlock()
		exports[r.URL.Path] += string(body)
	}))
	defer server.Close()
	t.Setenv("OTEL_EXPORTER_OTLP_ENDPOINT", server.URL)
	t.Setenv("OTEL_EXPORTER_OTLP_PROTOCOL", "http/protobuf")

	var stdout bytes.Buffer
	logger, shutdown, err := Setup(t.Context(), &stdout, os.Getenv)
	if err != nil {
		t.Fatal(err)
	}
	upstream := httptest.NewServer(http.NotFoundHandler())
	defer upstream.Close()
	client := http.Client{Transport: otelhttp.NewTransport(http.DefaultTransport)}
	handler := otelhttp.NewHandler(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		ctx := requestid.With(r.Context(), "request-1")
		span := trace.SpanFromContext(ctx)
		span.RecordError(errors.New("private message"))
		span.SetStatus(codes.Error, "private status")
		logger.WarnContext(ctx, "call failed", ErrorType(&pgconn.PgError{Code: "23505", Detail: "private database value"}), "status", 503)
		call, err := http.NewRequestWithContext(ctx, http.MethodGet, upstream.URL+"/outgoing?q=private", nil)
		if err != nil {
			t.Error(err)
			return
		}
		response, err := client.Do(call)
		if err != nil {
			t.Error(err)
			return
		}
		_ = response.Body.Close()
	}), "http.server")
	request := httptest.NewRequest(http.MethodGet, "/games?query=private", nil)
	request.RemoteAddr = "192.0.2.15:8080"
	request.Header.Set("X-Forwarded-For", "192.0.2.16")
	request.Header.Set("User-Agent", "private agent")
	request.Header.Set("Authorization", "Bearer private-token")
	handler.ServeHTTP(httptest.NewRecorder(), request)
	if err := shutdown(t.Context()); err != nil {
		t.Fatal(err)
	}

	for path, want := range map[string][]string{
		"/v1/traces":  {"/games", "/outgoing", "exception"},
		"/v1/metrics": {"http.server.request.duration", "http.client.request.duration"},
	} {
		body := exports[path]
		for _, text := range want {
			if !strings.Contains(body, text) {
				t.Errorf("%s misses %q", path, text)
			}
		}
		if strings.Contains(body, "private") || strings.Contains(body, "192.0.2.") {
			t.Errorf("%s holds private text: %q", path, body)
		}
	}
	for destination, body := range map[string]string{"stdout": stdout.String(), "/v1/logs": exports["/v1/logs"]} {
		if strings.Contains(body, "private database value") {
			t.Errorf("%s holds raw database details", destination)
		}
		for _, text := range []string{"call failed", "request-1", "status", "sqlState", "23505"} {
			if !strings.Contains(body, text) {
				t.Errorf("%s misses %q", destination, text)
			}
		}
	}
}

func TestSpansHideTheSecretOfASharedList(t *testing.T) {
	for path, want := range map[string]string{
		"/shared-lists/00000000-0000-4000-8000-000000000000": "/shared-lists/{shareId}",
		"/library/next-game": "/library/next-game",
	} {
		if got := publicAttributes([]attribute.KeyValue{attribute.String("url.path", path)})[0].Value.AsString(); got != want {
			t.Errorf("url.path = %s, want %s", got, want)
		}
	}
}
