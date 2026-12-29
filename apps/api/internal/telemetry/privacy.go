package telemetry

import (
	"context"
	"log/slog"
	"strings"

	"go.opentelemetry.io/otel/attribute"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
)

// Exports leave the process, so they carry no text that can hold user input: no query strings, no
// error messages, no request headers. The full text stays in the JSON logs on stdout, which share
// the request and trace IDs with the exports.

// privateSpanExporter removes private values from spans before it passes them on.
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
		case "url.query", "user_agent.original", "exception.message", "exception.stacktrace":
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

// privateLogHandler drops the attributes that hold error messages.
type privateLogHandler struct{ slog.Handler }

func (h privateLogHandler) Handle(ctx context.Context, record slog.Record) error {
	cleaned := slog.NewRecord(record.Time, record.Level, record.Message, record.PC)
	record.Attrs(func(attr slog.Attr) bool {
		if !holdsErrorText(attr) {
			cleaned.AddAttrs(attr)
		}
		return true
	})
	return h.Handler.Handle(ctx, cleaned)
}

func (h privateLogHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	cleaned := make([]slog.Attr, 0, len(attrs))
	for _, attr := range attrs {
		if !holdsErrorText(attr) {
			cleaned = append(cleaned, attr)
		}
	}
	return privateLogHandler{h.Handler.WithAttrs(cleaned)}
}

func (h privateLogHandler) WithGroup(name string) slog.Handler {
	return privateLogHandler{h.Handler.WithGroup(name)}
}

func holdsErrorText(attr slog.Attr) bool {
	return attr.Key == "error" || attr.Key == "reason"
}
