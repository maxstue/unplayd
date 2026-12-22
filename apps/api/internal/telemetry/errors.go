package telemetry

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/requestid"
	"github.com/posthog/posthog-go"
	"go.opentelemetry.io/otel/trace"
)

const (
	// defaultPostHogHost is PostHog's EU region.
	defaultPostHogHost = "https://eu.i.posthog.com"
	// errorSource identifies the service instead of a user: events carry no personal data.
	errorSource = "api"
	// loggingFrames is the number of stack frames between the capture and the logging call.
	loggingFrames = 7
)

// newErrorTracker returns a log handler that reports records from level Error
// to PostHog error tracking, and a function that flushes pending reports.
//
// Reports hold the message, its "error" attribute, the stack trace and the
// request and trace IDs. Other attributes stay in the logs.
func newErrorTracker(key, host string) (slog.Handler, func() error, error) {
	if host == "" {
		host = defaultPostHogHost
	}
	client, err := posthog.NewWithConfig(key, posthog.Config{Endpoint: host, ShutdownTimeout: 3 * time.Second})
	if err != nil {
		return nil, nil, fmt.Errorf("posthog: %w", err)
	}
	handler := posthog.NewSlogCaptureHandler(slog.DiscardHandler, client,
		posthog.WithMinCaptureLevel(slog.LevelError),
		posthog.WithSkip(loggingFrames),
		posthog.WithDistinctIDFn(func(context.Context, slog.Record) string { return errorSource }),
		posthog.WithDescriptionExtractor(errorDescription{}),
		posthog.WithPropertiesFn(errorProperties),
	)
	return handler, client.Close, nil
}

func errorProperties(ctx context.Context, _ slog.Record) posthog.Properties {
	properties := posthog.NewProperties().Set("$process_person_profile", false).Set("service", errorSource)
	if id := requestid.From(ctx); id != "" {
		properties.Set("requestId", id)
	}
	if span := trace.SpanContextFromContext(ctx); span.HasTraceID() {
		properties.Set("traceId", span.TraceID().String())
	}
	return properties
}

// errorDescription describes a report by the record's "error" attribute, which
// this service logs as text.
type errorDescription struct{}

func (errorDescription) ExtractDescription(record slog.Record) string {
	description := record.Message
	record.Attrs(func(attr slog.Attr) bool {
		if attr.Key != "error" {
			return true
		}
		description = attr.Value.String()
		return false
	})
	return description
}
