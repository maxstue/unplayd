package auth_test

import (
	"crypto/rand"
	"crypto/rsa"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/maxstue/unplayd/apps/api/internal/auth"
	"github.com/maxstue/unplayd/apps/api/internal/auth/authtest"
)

func TestVerifierAcceptsActiveClerkSessions(t *testing.T) {
	clerk := authtest.New(t)
	for name, change := range map[string]func(jwt.MapClaims){
		"v1 token without status": func(jwt.MapClaims) {},
		"v2 active session":       func(c jwt.MapClaims) { c["sts"] = "active" },
		"audience is ignored":     func(c jwt.MapClaims) { c["aud"] = "something" },
		"clock skew within leeway": func(c jwt.MapClaims) {
			c["nbf"] = time.Now().Add(3 * time.Second).Unix()
			c["iat"] = time.Now().Add(3 * time.Second).Unix()
		},
	} {
		t.Run(name, func(t *testing.T) {
			claims := authtest.Claims("user_2abc")
			change(claims)
			subject, err := clerk.Verifier().Verify(clerk.Token(t, claims))
			if err != nil || subject != "user_2abc" {
				t.Fatalf("subject = %q, err = %v", subject, err)
			}
		})
	}
}

func TestVerifierRejectsEverythingElse(t *testing.T) {
	clerk := authtest.New(t)
	other := authtest.New(t)
	valid := clerk.SessionToken(t, "user_2abc")
	parts := strings.Split(valid, ".")
	tampered := parts[0] + "." + parts[1] + "." + flip(parts[2])
	hmac, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, authtest.Claims("user_2abc")).SignedString([]byte("secret"))
	none, _ := jwt.NewWithClaims(jwt.SigningMethodNone, authtest.Claims("user_2abc")).SignedString(jwt.UnsafeAllowNoneSignatureType)
	key, _ := rsa.GenerateKey(rand.Reader, 2048)
	unknownKey := jwt.NewWithClaims(jwt.SigningMethodRS256, authtest.Claims("user_2abc"))
	unknownKey.Header["kid"] = "other"
	unknownKeyToken, _ := unknownKey.SignedString(key)

	tokens := map[string]string{
		"empty":              "",
		"garbage":            "not.a.jwt",
		"tampered signature": tampered,
		"other signing key":  other.SessionToken(t, "user_2abc"),
		"unknown key id":     unknownKeyToken,
		"HS256":              hmac,
		"alg none":           none,
	}
	for name, change := range map[string]func(jwt.MapClaims){
		"wrong issuer":             func(c jwt.MapClaims) { c["iss"] = "https://evil.example.com" },
		"wrong authorized party":   func(c jwt.MapClaims) { c["azp"] = "https://evil.example.com" },
		"missing authorized party": func(c jwt.MapClaims) { delete(c, "azp") },
		"expired":                  func(c jwt.MapClaims) { c["exp"] = time.Now().Add(-time.Minute).Unix() },
		"missing expiry":           func(c jwt.MapClaims) { delete(c, "exp") },
		"not yet valid":            func(c jwt.MapClaims) { c["nbf"] = time.Now().Add(time.Minute).Unix() },
		"missing nbf":              func(c jwt.MapClaims) { delete(c, "nbf") },
		"missing iat":              func(c jwt.MapClaims) { delete(c, "iat") },
		"issued in the future":     func(c jwt.MapClaims) { c["iat"] = time.Now().Add(time.Minute).Unix() },
		"subject not a user":       func(c jwt.MapClaims) { c["sub"] = "org_2abc" },
		"missing session":          func(c jwt.MapClaims) { delete(c, "sid") },
		"malformed session":        func(c jwt.MapClaims) { c["sid"] = "sess-1" },
		"pending session":          func(c jwt.MapClaims) { c["sts"] = "pending" },
	} {
		claims := authtest.Claims("user_2abc")
		change(claims)
		tokens[name] = clerk.Token(t, claims)
	}
	for name, token := range tokens {
		t.Run(name, func(t *testing.T) {
			subject, err := clerk.Verifier().Verify(token)
			if !errors.Is(err, auth.ErrUnauthorized) || subject != "" {
				t.Fatalf("subject = %q, err = %v", subject, err)
			}
		})
	}
}

func flip(signature string) string {
	if signature[0] == 'A' {
		return "B" + signature[1:]
	}
	return "A" + signature[1:]
}
