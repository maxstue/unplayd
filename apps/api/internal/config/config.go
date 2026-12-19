// Package config reads the process configuration from the environment.
package config

import (
	"errors"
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
}

// IGDBEnabled reports whether IGDB credentials are configured.
func (c Config) IGDBEnabled() bool { return c.IGDBClientID != "" }

// Load reads the configuration with getenv and fails on missing or invalid
// values. Errors name the variable, never its value.
func Load(getenv func(string) string) (Config, error) {
	c := Config{
		Port:             getenv("PORT"),
		DatabaseURL:      getenv("DATABASE_URL"),
		IGDBClientID:     getenv("IGDB_CLIENT_ID"),
		IGDBClientSecret: getenv("IGDB_CLIENT_SECRET"),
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
	return c, errors.Join(errs...)
}
