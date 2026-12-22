// Package config reads the process configuration from the environment.
package config

import (
	"errors"
	"net/url"
	"slices"
	"strconv"
)

// Config is the complete process configuration.
type Config struct {
	// Port is the HTTP listen port.
	Port string
	// DatabaseURL is a PostgreSQL URL including credentials.
	DatabaseURL string
	// IGDBClientID and IGDBClientSecret are Twitch application credentials.
	// Both empty disables the IGDB integration.
	IGDBClientID     string
	IGDBClientSecret string
	// ClerkIssuer is the Clerk Frontend API origin that issues session
	// tokens and serves their signing keys.
	ClerkIssuer string
	// ClerkAuthorizedParty is the web app's origin, the tokens' azp claim.
	ClerkAuthorizedParty string
}

// IGDBEnabled reports whether IGDB credentials are configured.
func (c Config) IGDBEnabled() bool { return c.IGDBClientID != "" }

// Load reads the configuration with getenv and fails on missing or invalid
// values. Errors name the variable, never its value.
func Load(getenv func(string) string) (Config, error) {
	c := Config{
		Port:                 getenv("PORT"),
		DatabaseURL:          getenv("DATABASE_URL"),
		IGDBClientID:         getenv("IGDB_CLIENT_ID"),
		IGDBClientSecret:     getenv("IGDB_CLIENT_SECRET"),
		ClerkIssuer:          getenv("CLERK_ISSUER"),
		ClerkAuthorizedParty: getenv("CLERK_AUTHORIZED_PARTY"),
	}
	if c.Port == "" {
		c.Port = "8445"
	}
	var errs []error
	if port, err := strconv.Atoi(c.Port); err != nil || port < 1 || port > 65535 {
		errs = append(errs, errors.New("PORT must be between 1 and 65535"))
	}
	if c.DatabaseURL == "" {
		errs = append(errs, errors.New("DATABASE_URL is required"))
	}
	if (c.IGDBClientID == "") != (c.IGDBClientSecret == "") {
		errs = append(errs, errors.New("IGDB_CLIENT_ID and IGDB_CLIENT_SECRET must be set together"))
	}
	if !isOrigin(c.ClerkIssuer, "https") {
		errs = append(errs, errors.New("CLERK_ISSUER must be an https origin"))
	}
	if !isOrigin(c.ClerkAuthorizedParty, "https", "http") {
		errs = append(errs, errors.New("CLERK_AUTHORIZED_PARTY must be an http(s) origin"))
	}
	return c, errors.Join(errs...)
}

// isOrigin reports whether value is scheme://host[:port] without a path.
func isOrigin(value string, schemes ...string) bool {
	u, err := url.Parse(value)
	return err == nil && slices.Contains(schemes, u.Scheme) && u.Host != "" && u.Path == "" &&
		u.User == nil && u.RawQuery == "" && u.Fragment == ""
}
