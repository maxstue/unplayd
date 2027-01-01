package telemetry

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/maxstue/unplayd/apps/api/internal/requestid"
	"go.opentelemetry.io/otel/trace"
)

type report struct {
	Event      string `json:"event"`
	Properties struct {
		RequestID  string `json:"requestId"`
		TraceID    string `json:"traceId"`
		Profile    *bool  `json:"$process_person_profile"`
		Exceptions []struct {
			Type, Value string
			Stacktrace  struct {
				Frames []struct {
					Function string `json:"function"`
				} `json:"frames"`
			} `json:"stacktrace"`
		} `json:"$exception_list"`
	} `json:"properties"`
}

func TestErrorLogsAreReportedToPostHog(t *testing.T) {
	var mu sync.Mutex
	var bodies []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var reader io.Reader = r.Body
		if r.Header.Get("Content-Encoding") == "gzip" {
			reader, _ = gzip.NewReader(r.Body)
		}
		body, _ := io.ReadAll(reader)
		mu.Lock()
		defer mu.Unlock()
		bodies = append(bodies, string(body))
		_, _ = w.Write([]byte(`{"status":1}`))
	}))
	defer server.Close()

	var stdout bytes.Buffer
	env := map[string]string{"POSTHOG_PROJECT_TOKEN": "phc_test", "POSTHOG_HOST": server.URL, "RAILWAY_GIT_COMMIT_SHA": "testcommit"}
	logger, shutdown, err := Setup(t.Context(), &stdout, func(name string) string { return env[name] })
	if err != nil {
		t.Fatal(err)
	}
	logger.WarnContext(t.Context(), "only logged")
	ctx := trace.ContextWithSpanContext(requestid.With(context.Background(), "request-1"),
		trace.NewSpanContext(trace.SpanContextConfig{TraceID: trace.TraceID{1}, SpanID: trace.SpanID{1}}))
	logger.ErrorContext(ctx, "request failed", ErrorType(&pgconn.PgError{Code: "23505", ConstraintName: "games_unique", Detail: "private text"}), "error", "private text", "query", "private text")
	if err := shutdown(t.Context()); err != nil {
		t.Fatal(err)
	}

	if logs := stdout.String(); !strings.Contains(logs, "only logged") || !strings.Contains(logs, "private text") || !strings.Contains(logs, `"traceId":"01`) {
		t.Fatalf("stdout = %s", logs)
	}
	if len(bodies) != 1 {
		t.Fatalf("requests = %d, want 1", len(bodies))
	}
	if !strings.Contains(bodies[0], "games_unique") || !strings.Contains(bodies[0], "testcommit") {
		t.Fatal("missing error metadata")
	}
	if strings.Contains(bodies[0], "private text") {
		t.Fatal("report contains a log attribute")
	}
	var batch struct {
		Batch []report `json:"batch"`
	}
	if err := json.Unmarshal([]byte(bodies[0]), &batch); err != nil {
		t.Fatal(err)
	}
	if len(batch.Batch) != 1 || batch.Batch[0].Event != "$exception" {
		t.Fatalf("batch = %s", bodies[0])
	}
	got := batch.Batch[0].Properties
	if got.RequestID != "request-1" || got.TraceID != (trace.TraceID{1}).String() || got.Profile == nil || *got.Profile {
		t.Fatalf("properties = %+v", got)
	}
	exception := got.Exceptions[0]
	if exception.Type != "request failed" || exception.Value != "request failed" {
		t.Fatalf("exception = %+v", exception)
	}
	frames := exception.Stacktrace.Frames
	if len(frames) == 0 || !strings.Contains(frames[len(frames)-1].Function, "TestErrorLogsAreReportedToPostHog") {
		t.Fatalf("frames = %+v, want the logging call last", frames)
	}
}

func TestSetupWithoutConfigurationOnlyLogs(t *testing.T) {
	var stdout bytes.Buffer
	logger, shutdown, err := Setup(t.Context(), &stdout, func(string) string { return "" })
	if err != nil {
		t.Fatal(err)
	}
	logger.Log(t.Context(), slog.LevelError, "request failed")
	if err := shutdown(t.Context()); err != nil || !strings.Contains(stdout.String(), "request failed") {
		t.Fatalf("shutdown = %v, stdout = %s", err, stdout.String())
	}
}
