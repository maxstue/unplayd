package auth

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/maxstue/unplayd/apps/api/internal/auth/authdb"
)

// ErrDeleted marks a still valid token of a recently deleted account. It wraps ErrUnauthorized.
var ErrDeleted = fmt.Errorf("%w: account deleted", ErrUnauthorized)

// User is the local account of a Clerk user.
type User struct {
	ID      string
	ClerkID string
}

// Users maps Clerk user IDs to local users and creates them on first sight.
type Users struct {
	q *authdb.Queries
}

// NewUsers returns the user store on pool.
func NewUsers(pool *pgxpool.Pool) *Users { return &Users{q: authdb.New(pool)} }

// Resolve returns the local user for clerkID, creating it if needed. Known
// users cost one read; only the first request of a new user writes.
// Recently deleted accounts fail with ErrDeleted.
func (u *Users) Resolve(ctx context.Context, clerkID string) (User, error) {
	id, err := u.q.UserIDByClerkID(ctx, clerkID)
	if errors.Is(err, pgx.ErrNoRows) {
		id, err = u.q.InsertUser(ctx, clerkID)
		if errors.Is(err, pgx.ErrNoRows) {
			return User{}, ErrDeleted
		}
	}
	if err != nil {
		return User{}, err
	}
	return User{ID: id, ClerkID: clerkID}, nil
}

// Delete removes the user with id and all their data, and keeps Resolve from
// creating them again while old session tokens are valid. Unknown users are no error.
func (u *Users) Delete(ctx context.Context, id string) error {
	if err := u.q.PurgeDeletedUsers(ctx); err != nil {
		return err
	}
	return u.q.DeleteUser(ctx, id)
}

type contextKey struct{}

// WithUser stores user in ctx.
func WithUser(ctx context.Context, user User) context.Context {
	return context.WithValue(ctx, contextKey{}, user)
}

// FromContext returns the authenticated user stored by WithUser.
func FromContext(ctx context.Context) (User, bool) {
	user, ok := ctx.Value(contextKey{}).(User)
	return user, ok
}

// Authenticator verifies a session token and resolves its local user. Token
// failures wrap ErrUnauthorized; other errors are storage failures.
func Authenticator(verifier *Verifier, users *Users) func(ctx context.Context, token string) (User, error) {
	return func(ctx context.Context, token string) (User, error) {
		clerkID, err := verifier.Verify(token)
		if err != nil {
			return User{}, err
		}
		return users.Resolve(ctx, clerkID)
	}
}
