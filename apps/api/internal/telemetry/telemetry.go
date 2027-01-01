// Package telemetry sets up logging, OpenTelemetry and error tracking for the process.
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
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/log/global"
	"go.opentelemetry.io/otel/propagation"
	sdklog "go.opentelemetry.io/otel/sdk/log"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
)

// Setup returns a logger that writes JSON to stdout and to the configured
// exports, and a function that flushes them:
//
//   - OpenTelemetry, configured by the standard OTEL_* variables, receives logs
//     correlated with the active trace, and traces and metrics through the global
//     providers. It is off unless OTEL_EXPORTER_OTLP_ENDPOINT is set, and
//     OTEL_SDK_DISABLED=true turns it off regardless.
//   - PostHog error tracking receives error logs. It is off unless POSTHOG_PROJECT_TOKEN
//     is set; POSTHOG_HOST replaces the EU region.
//
// The application logs structured failure details. Span exports strip query strings and error text.
func Setup(ctx context.Context, stdout io.Writer, getenv func(string) string) (logger *slog.Logger, shutdown func(context.Context) error, err error) {
	deployment := map[string]string{"service.version": getenv("RAILWAY_GIT_COMMIT_SHA"), "deployment.environment.name": getenv("RAILWAY_ENVIRONMENT_NAME")}
	var stdoutHandler slog.Handler = slog.NewJSONHandler(stdout, nil)
	var attrs []attribute.KeyValue
	for key, value := range deployment {
		if value != "" {
			attrs = append(attrs, attribute.String(key, value))
			stdoutHandler = stdoutHandler.WithAttrs([]slog.Attr{slog.String(key, value)})
		}
	}
	handlers := []slog.Handler{stdoutHandler}
	var stops []func(context.Context) error
	shutdown = func(ctx context.Context) error {
		var errs []error
		for _, stop := range stops {
			errs = append(errs, stop(ctx))
		}
		return errors.Join(errs...)
	}
	if getenv("OTEL_SDK_DISABLED") != "true" && getenv("OTEL_EXPORTER_OTLP_ENDPOINT") != "" {
		exported, stop, err := newExporter(ctx, getenv, attrs)
		if err != nil {
			return nil, nil, err
		}
		handlers, stops = append(handlers, exported), append(stops, stop)
	}
	if key := getenv("POSTHOG_PROJECT_TOKEN"); key != "" {
		tracker, stop, err := newErrorTracker(key, getenv("POSTHOG_HOST"), attrs)
		if err != nil {
			return nil, nil, errors.Join(err, shutdown(ctx))
		}
		handlers = append(handlers, tracker)
		stops = append(stops, func(context.Context) error { return stop() })
	}
	return slog.New(requestid.LogHandler{Handler: slog.NewMultiHandler(handlers...)}), shutdown, nil
}

// newExporter installs the global tracer, meter and logger providers. It returns
// a log handler that exports OTLP records and a function that flushes all three.
func newExporter(ctx context.Context, getenv func(string) string, attrs []attribute.KeyValue) (slog.Handler, func(context.Context) error, error) {
	// The resource reads OTEL_SERVICE_NAME and OTEL_RESOURCE_ATTRIBUTES.
	res, err := resource.New(ctx, resource.WithAttributes(attrs...), resource.WithFromEnv(), resource.WithTelemetrySDK())
	if err != nil {
		return nil, nil, err
	}
	spans, err := autoexport.NewSpanExporter(ctx)
	if err != nil {
		return nil, nil, err
	}
	metrics, err := newMetricReader(ctx, getenv)
	if err != nil {
		return nil, nil, errors.Join(err, spans.Shutdown(ctx))
	}
	logs, err := autoexport.NewLogExporter(ctx)
	if err != nil {
		return nil, nil, errors.Join(err, spans.Shutdown(ctx), metrics.Shutdown(ctx))
	}
	tracerProvider := sdktrace.NewTracerProvider(sdktrace.WithBatcher(privateSpanExporter{spans}), sdktrace.WithResource(res))
	meterProvider := sdkmetric.NewMeterProvider(sdkmetric.WithReader(metrics), sdkmetric.WithResource(res), sdkmetric.WithView(withoutBodySizes))
	loggerProvider := sdklog.NewLoggerProvider(sdklog.WithProcessor(sdklog.NewBatchProcessor(logs)), sdklog.WithResource(res))
	otel.SetTracerProvider(tracerProvider)
	otel.SetMeterProvider(meterProvider)
	otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(propagation.TraceContext{}, propagation.Baggage{}))
	global.SetLoggerProvider(loggerProvider)

	exported := otelslog.NewHandler("github.com/maxstue/unplayd/apps/api", otelslog.WithLoggerProvider(loggerProvider))
	shutdown := func(ctx context.Context) error {
		return errors.Join(tracerProvider.Shutdown(ctx), meterProvider.Shutdown(ctx), loggerProvider.Shutdown(ctx))
	}
	return exported, shutdown, nil
}
