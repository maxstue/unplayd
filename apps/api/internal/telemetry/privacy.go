package telemetry

import (
	"context"
	"regexp"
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

// Keep source locations only. Go stack headers and function arguments can include runtime data.
var sourceLocation = regexp.MustCompile(`(?m)^\s*(?:[^\n]*/)?([a-zA-Z0-9_.-]+[.]go:[0-9]+)(?: |$)`)

func publicAttributes(attributes []attribute.KeyValue) []attribute.KeyValue {
	cleaned := make([]attribute.KeyValue, 0, len(attributes))
	for _, attr := range attributes {
		switch attr.Key {
		case "url.query", "user_agent.original", "client.address", "network.peer.address", "exception.message":
			continue
		case "exception.stacktrace":
			var frames []string
			for _, match := range sourceLocation.FindAllStringSubmatch(attr.Value.AsString(), 32) {
				frames = append(frames, match[1])
			}
			if len(frames) == 0 {
				continue
			}
			attr = attr.Key.String(strings.Join(frames, "\n"))
		case "url.full":
			address, _, _ := strings.Cut(attr.Value.AsString(), "?")
			if i := strings.Index(address, "/shared-lists/"); i >= 0 {
				address = address[:i] + "/shared-lists/{shareId}"
			}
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
