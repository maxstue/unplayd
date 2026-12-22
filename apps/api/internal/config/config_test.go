package config

import (
	"strings"
	"testing"
)

// env returns getenv over values plus valid required Clerk settings.
func env(values map[string]string) func(string) string {
	return func(key string) string {
		if value, ok := values[key]; ok {
			return value
		}
		return map[string]string{"CLERK_ISSUER": "https://clerk.example.com", "CLERK_AUTHORIZED_PARTY": "http://localhost:8444"}[key]
	}
}

func TestLoadAppliesDefaultsAndReadsIGDBCredentials(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://app:pw@db/unplayd"}))
	if err != nil || cfg.Port != "8445" || cfg.IGDBEnabled() {
		t.Fatalf("cfg = %+v, err = %v", cfg, err)
	}
	cfg, err = Load(env(map[string]string{
		"DATABASE_URL": "postgres://app:pw@db/unplayd", "PORT": "9000",
		"IGDB_CLIENT_ID": "id", "IGDB_CLIENT_SECRET": "secret",
	}))
	if err != nil || cfg.Port != "9000" || !cfg.IGDBEnabled() {
		t.Fatalf("cfg = %+v, err = %v", cfg, err)
	}
}

func TestLoadRejectsInvalidValuesWithoutEchoingThem(t *testing.T) {
	for name, values := range map[string]map[string]string{
		"missing database":  {},
		"port not a number": {"DATABASE_URL": "postgres://db", "PORT": "http"},
		"port out of range": {"DATABASE_URL": "postgres://db", "PORT": "70000"},
		"partial IGDB":      {"DATABASE_URL": "postgres://db", "IGDB_CLIENT_ID": "secret-id"},
		"missing issuer":    {"DATABASE_URL": "postgres://db", "CLERK_ISSUER": ""},
		"http issuer":       {"DATABASE_URL": "postgres://db", "CLERK_ISSUER": "http://clerk.example.com"},
		"issuer with path":  {"DATABASE_URL": "postgres://db", "CLERK_ISSUER": "https://clerk.example.com/x"},
		"missing party":     {"DATABASE_URL": "postgres://db", "CLERK_AUTHORIZED_PARTY": ""},
		"party with query":  {"DATABASE_URL": "postgres://db", "CLERK_AUTHORIZED_PARTY": "https://app.example.com?x=1"},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := Load(env(values))
			if err == nil || strings.Contains(err.Error(), "secret-id") {
				t.Fatalf("err = %v", err)
			}
		})
	}
}
