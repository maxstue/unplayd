package telemetry

import (
	"net/http"
	"net/http/httptest"
	"os"
	"sync/atomic"
	"testing"

	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
)

func TestMetricsAreExportedOnlyWhenThereIsSomethingNew(t *testing.T) {
	var exports atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { exports.Add(1) }))
	defer server.Close()
	t.Setenv("OTEL_EXPORTER_OTLP_ENDPOINT", server.URL)
	t.Setenv("OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE", "delta")
	reader, err := newMetricReader(t.Context(), os.Getenv)
	if err != nil {
		t.Fatal(err)
	}
	provider := sdkmetric.NewMeterProvider(sdkmetric.WithReader(reader), sdkmetric.WithView(withoutBodySizes))
	defer func() { _ = provider.Shutdown(t.Context()) }()
	meter := provider.Meter("test")
	duration, err := meter.Float64Histogram("http.server.request.duration")
	if err != nil {
		t.Fatal(err)
	}
	size, err := meter.Int64Histogram("http.server.request.body.size")
	if err != nil {
		t.Fatal(err)
	}
	flush := func(want int32) {
		t.Helper()
		if err := provider.ForceFlush(t.Context()); err != nil {
			t.Fatal(err)
		}
		if got := exports.Load(); got != want {
			t.Fatalf("exports = %d, want %d", got, want)
		}
	}
	size.Record(t.Context(), 1)
	flush(0)
	duration.Record(t.Context(), 0.1)
	flush(1)
	flush(1)
}

func TestMetricsCanBeTurnedOff(t *testing.T) {
	reader, err := newMetricReader(t.Context(), func(string) string { return "none" })
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := reader.(*sdkmetric.ManualReader); !ok {
		t.Fatalf("reader = %T, want one that never exports", reader)
	}
}
