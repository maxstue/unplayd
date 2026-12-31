package httpapi

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/auth"
	"github.com/maxstue/unplayd/apps/api/internal/requestid"
	"github.com/maxstue/unplayd/apps/api/internal/telemetry"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"
)

// requestTimeout bounds each request, including catalog and provider calls.
const requestTimeout = 3 * time.Second

var requestIDPattern = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)

// isHealth reports whether r is a health probe, which is neither traced nor logged at info level.
func isHealth(r *http.Request) bool {
	return r.Method == http.MethodGet && (r.URL.Path == "/health/live" || r.URL.Path == "/health/ready")
}

// sharedListPrefix starts the paths of shared lists. The rest is the secret of a list's link.
const sharedListPrefix = "/shared-lists/"

// isPublic reports whether r is a read of a shared list without a token. A
// token that is sent anyway must be valid.
func isPublic(r *http.Request) bool {
	return r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, sharedListPrefix) && len(r.Header.Values("Authorization")) == 0
}

// loggedPath is the request path without the secret of a shared list's link.
func loggedPath(r *http.Request) string {
	if strings.HasPrefix(r.URL.Path, sharedListPrefix) {
		return sharedListPrefix + "{shareId}"
	}
	return r.URL.Path
}

// withTimeout limits the request context to requestTimeout. A shorter
// deadline set by the caller is kept.
func withTimeout(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), requestTimeout)
		defer cancel()
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// withRequestID adopts a valid X-Request-ID or generates a new one, stores it
// in the request context for logs and errors, and returns it to the caller.
func withRequestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := r.Header.Get("X-Request-ID")
		if !requestIDPattern.MatchString(id) {
			id = rand.Text()
		}
		w.Header().Set("X-Request-ID", id)
		trace.SpanFromContext(r.Context()).SetAttributes(attribute.String("request.id", id))
		next.ServeHTTP(w, r.WithContext(requestid.With(r.Context(), id)))
	})
}

// withLogging writes one entry per request, such as "GET /library 200". Health probes log at debug
// level. Query strings are left out because they can carry user input.
func withLogging(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		recorder := &statusRecorder{ResponseWriter: w}
		defer func() {
			level := slog.LevelInfo
			if isHealth(r) {
				level = slog.LevelDebug
			}
			message := fmt.Sprintf("%s %s %d", r.Method, loggedPath(r), recorder.code())
			logger.Log(r.Context(), level, message, "method", r.Method, "path", loggedPath(r),
				"status", recorder.code(), "durationMs", time.Since(started).Milliseconds())
		}()
		next.ServeHTTP(recorder, r)
	})
}

// withRecovery logs a panicking request as an error and answers 500. Once the
// response has started, it aborts the connection instead.
func withRecovery(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		recorder := &statusRecorder{ResponseWriter: w}
		defer func() {
			reason := recover()
			if reason == nil {
				return
			}
			if reason == http.ErrAbortHandler {
				panic(reason)
			}
			// Logging here keeps the panicking frames in the reported stack trace.
			logger.ErrorContext(r.Context(), "request panicked", "panicType", fmt.Sprintf("%T", reason))
			if recorder.status != 0 {
				panic(http.ErrAbortHandler)
			}
			writeError(w, r, http.StatusInternalServerError, "internal_error", "Internal error.")
		}()
		next.ServeHTTP(recorder, r)
	})
}

// statusRecorder remembers the response status for the request log.
type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(status int) {
	if r.status == 0 {
		r.status = status
	}
	r.ResponseWriter.WriteHeader(status)
}

func (r *statusRecorder) Write(data []byte) (int, error) {
	if r.status == 0 {
		r.status = http.StatusOK
	}
	return r.ResponseWriter.Write(data)
}

func (r *statusRecorder) code() int {
	if r.status == 0 {
		return http.StatusOK
	}
	return r.status
}

// maxAuthorizationLength bounds the Authorization header; Clerk session
// tokens are far shorter.
const maxAuthorizationLength = 8192

// withNoStore keeps responses, which are personal, out of shared caches.
func withNoStore(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

// withAuth requires exactly one "Authorization: Bearer <token>" header with
// a valid session token on every route except the health probes and shared
// lists, and stores the user in the request context. Tokens are never logged or echoed.
func withAuth(authenticate Authenticate, logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if isHealth(r) || isPublic(r) {
			next.ServeHTTP(w, r)
			return
		}
		token, ok := bearerToken(r.Header.Values("Authorization"))
		if !ok {
			writeError(w, r, http.StatusUnauthorized, "unauthorized", "Unauthorized")
			return
		}
		user, err := authenticate(r.Context(), token)
		switch {
		case errors.Is(err, auth.ErrDeleted) && r.Method == http.MethodDelete && r.URL.Path == "/me":
			// Already done, so the web app can retry a half-finished deletion.
			w.WriteHeader(http.StatusNoContent)
			return
		case errors.Is(err, auth.ErrUnauthorized):
			logger.DebugContext(r.Context(), "session token rejected")
			writeError(w, r, http.StatusUnauthorized, "unauthorized", "Unauthorized")
			return
		case err != nil:
			logger.ErrorContext(r.Context(), "user resolution failed", telemetry.ErrorType(err))
			writeError(w, r, http.StatusServiceUnavailable, "unavailable", "Service unavailable")
			return
		}
		next.ServeHTTP(w, r.WithContext(auth.WithUser(r.Context(), user)))
	})
}

func bearerToken(values []string) (string, bool) {
	if len(values) != 1 || len(values[0]) > maxAuthorizationLength {
		return "", false
	}
	scheme, token, ok := strings.Cut(values[0], " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") || token == "" || strings.ContainsAny(token, " \t") {
		return "", false
	}
	return token, true
}
