package config

import (
	"strings"
	"testing"
)

func env(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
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
	} {
		t.Run(name, func(t *testing.T) {
			_, err := Load(env(values))
			if err == nil || strings.Contains(err.Error(), "secret-id") {
				t.Fatalf("err = %v", err)
			}
		})
	}
}
