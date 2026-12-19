// Package telemetry sets up logging and OpenTelemetry for the process.
package telemetry

import (
	"context"
	"errors"
	"io"
	"log/slog"

	"github.com/maxstue/unplayd/apps/api/internal/requestid"
	"go.opentelemetry.io/contrib/bridges/otelslog"
	"go.opentelemetry.io/contrib/exporters/autoexport"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/log/global"
	"go.opentelemetry.io/otel/propagation"
	sdklog "go.opentelemetry.io/otel/sdk/log"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
)

// Setup installs the global tracer, meter and logger providers and returns
// a logger that writes JSON to stdout and, when exporting, OTLP log records
// correlated with the active trace.
//
// Export is configured by the standard OTEL_* variables. It is off unless
// OTEL_EXPORTER_OTLP_ENDPOINT is set, and OTEL_SDK_DISABLED=true turns it off
// regardless. shutdown flushes pending telemetry.
func Setup(ctx context.Context, stdout io.Writer, getenv func(string) string) (logger *slog.Logger, shutdown func(context.Context) error, err error) {
	console := slog.NewJSONHandler(stdout, nil)
	if getenv("OTEL_SDK_DISABLED") == "true" || getenv("OTEL_EXPORTER_OTLP_ENDPOINT") == "" {
		return slog.New(requestid.LogHandler{Handler: console}), func(context.Context) error { return nil }, nil
	}
	// The resource reads OTEL_SERVICE_NAME and OTEL_RESOURCE_ATTRIBUTES.
	res, err := resource.New(ctx, resource.WithFromEnv(), resource.WithTelemetrySDK())
	if err != nil {
		return nil, nil, err
	}
	spans, err := autoexport.NewSpanExporter(ctx)
	if err != nil {
		return nil, nil, err
	}
	metrics, err := autoexport.NewMetricReader(ctx)
	if err != nil {
		return nil, nil, errors.Join(err, spans.Shutdown(ctx))
	}
	logs, err := autoexport.NewLogExporter(ctx)
	if err != nil {
		return nil, nil, errors.Join(err, spans.Shutdown(ctx), metrics.Shutdown(ctx))
	}
	tracerProvider := sdktrace.NewTracerProvider(sdktrace.WithBatcher(spans), sdktrace.WithResource(res))
	meterProvider := sdkmetric.NewMeterProvider(sdkmetric.WithReader(metrics), sdkmetric.WithResource(res))
	loggerProvider := sdklog.NewLoggerProvider(sdklog.WithProcessor(sdklog.NewBatchProcessor(logs)), sdklog.WithResource(res))
	otel.SetTracerProvider(tracerProvider)
	otel.SetMeterProvider(meterProvider)
	otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(propagation.TraceContext{}, propagation.Baggage{}))
	global.SetLoggerProvider(loggerProvider)

	exported := otelslog.NewHandler("github.com/maxstue/unplayd/apps/api", otelslog.WithLoggerProvider(loggerProvider))
	logger = slog.New(requestid.LogHandler{Handler: slog.NewMultiHandler(console, exported)})
	shutdown = func(ctx context.Context) error {
		return errors.Join(tracerProvider.Shutdown(ctx), meterProvider.Shutdown(ctx), loggerProvider.Shutdown(ctx))
	}
	return logger, shutdown, nil
}
