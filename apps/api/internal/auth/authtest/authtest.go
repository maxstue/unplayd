// Package authtest issues Clerk-like session tokens for tests.
package authtest

import (
	"crypto/rand"
	"crypto/rsa"
	"errors"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/maxstue/unplayd/apps/api/internal/auth"
)

const (
	// Issuer and AuthorizedParty are the values Verifier expects.
	Issuer          = "https://clerk.example.com"
	AuthorizedParty = "http://localhost:8444"
	keyID           = "test-key"
)

// Clerk signs session tokens with a fresh RSA key.
type Clerk struct {
	key *rsa.PrivateKey
}

// New returns a token issuer with its own key.
func New(t testing.TB) *Clerk {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	return &Clerk{key: key}
}

// Verifier accepts tokens from c with Issuer and AuthorizedParty.
func (c *Clerk) Verifier() *auth.Verifier {
	return auth.NewVerifierWithKeys(func(token *jwt.Token) (any, error) {
		if token.Header["kid"] != keyID {
			return nil, errors.New("unknown key")
		}
		return &c.key.PublicKey, nil
	}, Issuer, AuthorizedParty)
}

// Claims returns valid session claims for the Clerk user subject.
func Claims(subject string) jwt.MapClaims {
	now := time.Now()
	return jwt.MapClaims{
		"iss": Issuer, "sub": subject, "azp": AuthorizedParty, "sid": "sess_" + rand.Text(),
		"iat": now.Add(-time.Minute).Unix(), "nbf": now.Add(-time.Minute).Unix(), "exp": now.Add(time.Hour).Unix(),
	}
}

// Token signs claims with c's key.
func (c *Clerk) Token(t testing.TB, claims jwt.MapClaims) string {
	token := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	token.Header["kid"] = keyID
	signed, err := token.SignedString(c.key)
	if err != nil {
		t.Fatal(err)
	}
	return signed
}

// SessionToken returns a valid session token for the Clerk user subject.
func (c *Clerk) SessionToken(t testing.TB, subject string) string {
	return c.Token(t, Claims(subject))
}
