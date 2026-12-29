package library

import (
	"context"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/metric"
)

// Counters of what users do with their library. They tell neither who did it nor with which game.
var (
	nextGameDraws  = counter("unplayd.next_game.draws", "Draws of the next game")
	gamesAdded     = counter("unplayd.library.games_added", "Games added to a library")
	statusChanges  = counter("unplayd.library.status_changes", "Status changes by new status")
	eveningsLogged = counter("unplayd.library.evenings_logged", "Evenings logged in the diary")
	listsCreated   = counter("unplayd.lists.created", "Lists created")
	listsShared    = counter("unplayd.lists.shared", "Lists opened to everyone with their link")
)

// counter returns an instrument that counts once a global meter provider is set.
func counter(name, description string) metric.Int64Counter {
	// The error only reports an invalid name; the instrument then counts nothing.
	instrument, _ := otel.Meter("github.com/maxstue/unplayd/apps/api/internal/library").
		Int64Counter(name, metric.WithDescription(description))
	return instrument
}

func count(ctx context.Context, instrument metric.Int64Counter, attributes ...attribute.KeyValue) {
	instrument.Add(ctx, 1, metric.WithAttributes(attributes...))
}
