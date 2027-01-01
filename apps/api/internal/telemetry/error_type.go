package telemetry

import (
	"errors"
	"fmt"
	"log/slog"
	"net"
	"regexp"

	"github.com/jackc/pgx/v5/pgconn"
)

var schemaName = regexp.MustCompile(`^[a-z_][a-z0-9_]{0,62}$`)

// ErrorType describes a failure using its Go type or PostgreSQL's diagnostic code.
func ErrorType(err error) slog.Attr {
	if pg, ok := errors.AsType[*pgconn.PgError](err); ok {
		attrs := []slog.Attr{slog.String("sqlState", pg.SQLState())}
		if schemaName.MatchString(pg.ConstraintName) {
			attrs = append(attrs, slog.String("constraint", pg.ConstraintName))
		}
		if schemaName.MatchString(pg.TableName) {
			attrs = append(attrs, slog.String("table", pg.TableName))
		}
		return slog.GroupAttrs("", attrs...)
	}
	if op, ok := errors.AsType[*net.OpError](err); ok {
		attrs := []slog.Attr{slog.String("errorType", "*net.OpError"), slog.Bool("timeout", op.Timeout())}
		switch op.Op {
		case "dial", "read", "write", "connect":
			attrs = append(attrs, slog.String("operation", op.Op))
		}
		return slog.GroupAttrs("", attrs...)
	}
	for cause := errors.Unwrap(err); cause != nil; cause = errors.Unwrap(err) {
		err = cause
	}
	return slog.String("errorType", fmt.Sprintf("%T", err))
}
