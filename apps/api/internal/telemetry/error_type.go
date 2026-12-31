package telemetry

import (
	"errors"
	"fmt"
	"log/slog"

	"github.com/jackc/pgx/v5/pgconn"
)

// ErrorType describes a failure using its Go type or PostgreSQL's diagnostic code.
func ErrorType(err error) slog.Attr {
	if pg, ok := errors.AsType[*pgconn.PgError](err); ok {
		return slog.String("sqlState", pg.SQLState())
	}
	for cause := errors.Unwrap(err); cause != nil; cause = errors.Unwrap(err) {
		err = cause
	}
	return slog.String("errorType", fmt.Sprintf("%T", err))
}
