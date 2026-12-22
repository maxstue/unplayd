// Package auth verifies Clerk session tokens and maps Clerk users to local users.
package auth

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"time"

	"github.com/MicahParks/keyfunc/v3"
	"github.com/golang-jwt/jwt/v5"
)

// ErrUnauthorized marks a missing, malformed or rejected session token.
var ErrUnauthorized = errors.New("unauthorized")

// leeway tolerates clock skew between Clerk and this service.
const leeway = 5 * time.Second

var (
	subjectPattern = regexp.MustCompile(`^user_[a-zA-Z0-9]+$`)
	sessionPattern = regexp.MustCompile(`^sess_[a-zA-Z0-9]+$`)
)

// Verifier checks Clerk session JWTs: RS256 signature from the issuer's
// JWKS, issuer, authorized party (the web app's origin), expiry, and that the
// token belongs to an active session.
type Verifier struct {
	keys   jwt.Keyfunc
	parser *jwt.Parser
	party  string
}

// claims are the Clerk session token claims the API relies on.
type claims struct {
	jwt.RegisteredClaims
	AuthorizedParty string `json:"azp"`
	SessionID       string `json:"sid"`
	// SessionStatus is set by Clerk session tokens v2; "pending" sessions
	// have not finished sign-in tasks and must not reach the API.
	SessionStatus string `json:"sts"`
}

// NewVerifier fetches and refreshes the signing keys from the issuer's JWKS
// endpoint in the background until ctx ends.
func NewVerifier(ctx context.Context, issuer, authorizedParty string) (*Verifier, error) {
	keys, err := keyfunc.NewDefaultCtx(ctx, []string{issuer + "/.well-known/jwks.json"})
	if err != nil {
		return nil, fmt.Errorf("load Clerk signing keys: %w", err)
	}
	return NewVerifierWithKeys(keys.Keyfunc, issuer, authorizedParty), nil
}

// NewVerifierWithKeys returns a verifier that takes signing keys from keys.
func NewVerifierWithKeys(keys jwt.Keyfunc, issuer, authorizedParty string) *Verifier {
	return &Verifier{
		keys:  keys,
		party: authorizedParty,
		parser: jwt.NewParser(
			jwt.WithValidMethods([]string{jwt.SigningMethodRS256.Alg()}),
			jwt.WithIssuer(issuer),
			jwt.WithExpirationRequired(),
			jwt.WithIssuedAt(),
			jwt.WithLeeway(leeway),
		),
	}
}

// Verify returns the Clerk user ID of a valid session token. Every failure
// wraps ErrUnauthorized; details are for logs only.
func (v *Verifier) Verify(token string) (string, error) {
	var c claims
	if _, err := v.parser.ParseWithClaims(token, &c, v.keys); err != nil {
		return "", fmt.Errorf("%w: %w", ErrUnauthorized, err)
	}
	switch {
	case c.NotBefore == nil || c.IssuedAt == nil:
		return "", fmt.Errorf("%w: nbf and iat are required", ErrUnauthorized)
	case c.AuthorizedParty != v.party:
		return "", fmt.Errorf("%w: unexpected authorized party", ErrUnauthorized)
	case !subjectPattern.MatchString(c.Subject):
		return "", fmt.Errorf("%w: subject is not a Clerk user", ErrUnauthorized)
	case !sessionPattern.MatchString(c.SessionID):
		return "", fmt.Errorf("%w: not a session token", ErrUnauthorized)
	case c.SessionStatus != "" && c.SessionStatus != "active":
		return "", fmt.Errorf("%w: session is not active", ErrUnauthorized)
	}
	return c.Subject, nil
}
