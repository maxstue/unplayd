package telemetry

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/requestid"
	"github.com/posthog/posthog-go"
	"go.opentelemetry.io/otel/attribute"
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
// Reports hold the message, the stack trace and the request and trace IDs.
// Log attributes are available through the log export.
func newErrorTracker(key, host string, deployment []attribute.KeyValue) (slog.Handler, func() error, error) {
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
		posthog.WithPropertiesFn(func(ctx context.Context, record slog.Record) posthog.Properties {
			props := errorProperties(ctx, record)
			for _, attr := range deployment {
				props.Set(string(attr.Key), attr.Value.AsString())
			}
			return props
		}),
	)
	return handler, client.Close, nil
}

func errorProperties(ctx context.Context, record slog.Record) posthog.Properties {
	properties := posthog.NewProperties().Set("$process_person_profile", false).Set("service", errorSource)
	if id := requestid.From(ctx); id != "" {
		properties.Set("requestId", id)
	}
	if span := trace.SpanContextFromContext(ctx); span.HasTraceID() {
		properties.Set("traceId", span.TraceID().String())
	}
	record.Attrs(func(attr slog.Attr) bool {
		fields := []slog.Attr{attr}
		if attr.Key == "" && attr.Value.Kind() == slog.KindGroup {
			fields = attr.Value.Group()
		}
		for _, field := range fields {
			switch field.Key {
			case "errorType", "panicType", "sqlState", "constraint", "table", "operation", "timeout", "status":
				properties.Set(field.Key, field.Value.Any())
			}
		}
		return true
	})
	return properties
}

// errorDescription uses the service's fixed log message. Request and trace IDs link it to the logs.
type errorDescription struct{}

func (errorDescription) ExtractDescription(record slog.Record) string {
	return record.Message
}
