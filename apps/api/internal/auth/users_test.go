package auth_test

import (
	"sync"
	"testing"

	"github.com/maxstue/unplayd/apps/api/internal/auth"
	"github.com/maxstue/unplayd/apps/api/internal/db/dbtest"
)

func TestUsersAreCreatedOnceAndResolvedByClerkID(t *testing.T) {
	pool := dbtest.Open(t)
	users := auth.NewUsers(pool)
	ids := make([]string, 8)
	var wg sync.WaitGroup
	for index := range ids {
		wg.Go(func() {
			user, err := users.Resolve(t.Context(), "user_concurrent")
			if err != nil {
				t.Error(err)
			}
			ids[index] = user.ID
		})
	}
	wg.Wait()
	for _, id := range ids {
		if id == "" || id != ids[0] {
			t.Fatalf("ids = %v, want one user", ids)
		}
	}
	other, err := users.Resolve(t.Context(), "user_other")
	if err != nil || other.ID == ids[0] || other.ClerkID != "user_other" {
		t.Fatalf("other = %+v, err = %v", other, err)
	}
	var count int
	if err := pool.QueryRow(t.Context(), `SELECT count(*) FROM users`).Scan(&count); err != nil || count != 2 {
		t.Fatalf("users = %d, err = %v", count, err)
	}
}

func TestAuthenticatorRejectsTokensBeforeTouchingUsers(t *testing.T) {
	authenticate := auth.Authenticator(auth.NewVerifierWithKeys(nil, "https://clerk.example.com", "http://localhost"), nil)
	if _, err := authenticate(t.Context(), "not.a.jwt"); err == nil {
		t.Fatal("garbage token accepted")
	}
}
