package telemetry

import (
	"context"
	"strings"

	"go.opentelemetry.io/otel/attribute"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
)

// privateSpanExporter removes query strings, user agents and error text from spans before export.
type privateSpanExporter struct{ sdktrace.SpanExporter }

func (e privateSpanExporter) ExportSpans(ctx context.Context, spans []sdktrace.ReadOnlySpan) error {
	cleaned := make([]sdktrace.ReadOnlySpan, len(spans))
	for i, span := range spans {
		cleaned[i] = privateSpan{span}
	}
	return e.SpanExporter.ExportSpans(ctx, cleaned)
}

type privateSpan struct{ sdktrace.ReadOnlySpan }

func (s privateSpan) Attributes() []attribute.KeyValue {
	return publicAttributes(s.ReadOnlySpan.Attributes())
}

func (s privateSpan) Events() []sdktrace.Event {
	events := s.ReadOnlySpan.Events()
	cleaned := make([]sdktrace.Event, len(events))
	for i, event := range events {
		event.Attributes = publicAttributes(event.Attributes)
		cleaned[i] = event
	}
	return cleaned
}

// Status keeps the code; instrumentation puts error messages into the description.
func (s privateSpan) Status() sdktrace.Status {
	return sdktrace.Status{Code: s.ReadOnlySpan.Status().Code}
}

func publicAttributes(attributes []attribute.KeyValue) []attribute.KeyValue {
	cleaned := make([]attribute.KeyValue, 0, len(attributes))
	for _, attr := range attributes {
		switch attr.Key {
		case "url.query", "user_agent.original", "client.address", "network.peer.address", "exception.message", "exception.stacktrace":
			continue
		case "url.full":
			address, _, _ := strings.Cut(attr.Value.AsString(), "?")
			attr = attr.Key.String(address)
		case "url.path":
			// The rest of the path is the secret of a shared list's link.
			if strings.HasPrefix(attr.Value.AsString(), "/shared-lists/") {
				attr = attr.Key.String("/shared-lists/{shareId}")
			}
		}
		cleaned = append(cleaned, attr)
	}
	return cleaned
}
