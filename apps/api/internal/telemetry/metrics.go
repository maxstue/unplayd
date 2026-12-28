package telemetry

import (
	"context"

	"go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/metric/metricdata"
)

// withoutBodySizes drops the body size metrics of otelhttp, which nobody looks at.
var withoutBodySizes = sdkmetric.NewView(
	sdkmetric.Instrument{Name: "http.*.body.size"},
	sdkmetric.Stream{Aggregation: sdkmetric.AggregationDrop{}},
)

// newMetricReader exports metrics once a minute over OTLP/HTTP, whatever OTEL_EXPORTER_OTLP_PROTOCOL says, or never with OTEL_METRICS_EXPORTER=none.
func newMetricReader(ctx context.Context, getenv func(string) string) (sdkmetric.Reader, error) {
	if getenv("OTEL_METRICS_EXPORTER") == "none" {
		return sdkmetric.NewManualReader(), nil
	}
	exporter, err := otlpmetrichttp.New(ctx)
	if err != nil {
		return nil, err
	}
	return sdkmetric.NewPeriodicReader(quietExporter{exporter}), nil
}

// quietExporter sends nothing when there is nothing to report. With delta temporality that is
// every minute without requests, so the export never keeps an idle service from sleeping.
type quietExporter struct{ sdkmetric.Exporter }

func (e quietExporter) Export(ctx context.Context, metrics *metricdata.ResourceMetrics) error {
	if len(metrics.ScopeMetrics) == 0 {
		return nil
	}
	return e.Exporter.Export(ctx, metrics)
}
