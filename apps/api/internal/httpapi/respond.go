package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/maxstue/unplayd/apps/api/internal/catalog"
	"github.com/maxstue/unplayd/apps/api/internal/library"
	"github.com/maxstue/unplayd/apps/api/internal/requestid"
	"github.com/maxstue/unplayd/apps/api/internal/telemetry"
	"go.opentelemetry.io/otel/trace"
)

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

// writeError writes the contract's error envelope with a safe public message.
func writeError(w http.ResponseWriter, r *http.Request, status int, code, message string) {
	writeJSON(w, status, map[string]any{"error": map[string]string{
		"code": code, "message": message, "requestId": requestid.From(r.Context()),
	}})
}

// fail translates catalog and library errors into the contract's error responses.
func (a api) fail(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, catalog.ErrRefreshPending):
		w.Header().Set("Retry-After", "1")
		writeError(w, r, http.StatusServiceUnavailable, "unavailable", "Search results are still loading.")
	case errors.Is(err, catalog.ErrUnavailable):
		a.logger.WarnContext(r.Context(), "catalog request unavailable", telemetry.ErrorType(err))
		writeError(w, r, http.StatusServiceUnavailable, "unavailable", "The game provider is unavailable. Try again later.")
	case errors.Is(err, catalog.ErrInvalidRequest):
		writeError(w, r, http.StatusBadRequest, "invalid_request", publicMessage(err, catalog.ErrInvalidRequest))
	case errors.Is(err, library.ErrInvalid):
		writeError(w, r, http.StatusBadRequest, "invalid_request", publicMessage(err, library.ErrInvalid))
	case errors.Is(err, catalog.ErrNotFound):
		writeError(w, r, http.StatusNotFound, "not_found", "Game not found.")
	case errors.Is(err, library.ErrNotFound):
		writeError(w, r, http.StatusNotFound, "not_found", "The game is not in your library.")
	case errors.Is(err, library.ErrListNotFound):
		writeError(w, r, http.StatusNotFound, "not_found", "List not found.")
	case errors.Is(err, library.ErrConflict):
		writeError(w, r, http.StatusConflict, "conflict", publicMessage(err, library.ErrConflict))
	case errors.Is(err, context.DeadlineExceeded):
		a.logger.WarnContext(r.Context(), "request deadline exceeded")
		writeError(w, r, http.StatusServiceUnavailable, "unavailable", "The request timed out.")
	case errors.Is(err, context.Canceled) && r.Context().Err() != nil:
		a.logger.InfoContext(r.Context(), "request canceled by the caller")
		writeError(w, r, http.StatusServiceUnavailable, "unavailable", "The request was canceled.")
	default:
		trace.SpanFromContext(r.Context()).RecordError(err, trace.WithStackTrace(true))
		a.logger.ErrorContext(r.Context(), "request failed", telemetry.ErrorType(err), "status", http.StatusInternalServerError)
		writeError(w, r, http.StatusInternalServerError, "internal_error", "Internal error.")
	}
}

// publicMessage turns "<sentinel>: detail" into the sentence "Detail.".
func publicMessage(err, sentinel error) string {
	message := strings.TrimPrefix(err.Error(), sentinel.Error()+": ")
	return strings.ToUpper(message[:1]) + message[1:] + "."
}
