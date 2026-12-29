package library

import (
	"context"
	"errors"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/maxstue/unplayd/apps/api/internal/library/librarydb"
	"go.opentelemetry.io/otel/attribute"
)

const (
	// MaxEvents bounds a timeline; older events are left out.
	MaxEvents = 1000
	// MaxEventNoteLength is the limit of an event's note in characters.
	MaxEventNoteLength = 500
)

// Event is one moment in the story of a library game.
type Event struct {
	ID   string
	Game Game
	// Kind is "played" for a logged evening, otherwise the status the game got.
	Kind string
	Note *string
	// Rating is the entry's current rating.
	Rating     *int
	OccurredAt time.Time
}

// EventFilter selects events. Zero values mean no filter; From is inclusive,
// To is not.
type EventFilter struct {
	GameID string
	From   *time.Time
	To     *time.Time
}

// Events returns the user's latest events matching filter, newest first.
func (s *Store) Events(ctx context.Context, userID string, filter EventFilter) ([]Event, error) {
	params := librarydb.ListEventsParams{UserID: userID, FromTime: filter.From, ToTime: filter.To, RowLimit: MaxEvents}
	if filter.GameID != "" {
		id, err := canonicalID("gameId", filter.GameID)
		if err != nil {
			return nil, err
		}
		params.GameID = &id
	}
	rows, err := s.q.ListEvents(ctx, params)
	if err != nil {
		return nil, err
	}
	events := make([]Event, len(rows))
	for index, row := range rows {
		events[index] = newEvent(row)
	}
	return events, nil
}

// LogPlayed records that the user played a tracked game, optionally with a
// note. Without a time it was now; a later time is invalid.
func (s *Store) LogPlayed(ctx context.Context, userID, gameID string, note *string, occurredAt *time.Time) (Event, error) {
	gameID, err := canonicalID("gameId", gameID)
	if err != nil {
		return Event{}, err
	}
	if note != nil && (!validNote(*note) || utf8.RuneCountInString(*note) > MaxEventNoteLength) {
		return Event{}, invalid("note must contain 1 to %d characters", MaxEventNoteLength)
	}
	if occurredAt != nil && occurredAt.After(time.Now()) {
		return Event{}, invalid("occurredAt must not be in the future")
	}
	row, err := s.q.LogPlayed(ctx, librarydb.LogPlayedParams{UserID: userID, GameID: gameID, Note: note, OccurredAt: occurredAt})
	if errors.Is(err, pgx.ErrNoRows) {
		return Event{}, ErrNotFound
	}
	if err != nil {
		return Event{}, err
	}
	count(ctx, eveningsLogged, attribute.Bool("note", note != nil))
	return newEvent(librarydb.ListEventsRow(row)), nil
}

// DeleteEvent removes one of the user's events. The game's status stays as it
// is. Removing an unknown event succeeds.
func (s *Store) DeleteEvent(ctx context.Context, userID, eventID string) error {
	eventID, err := canonicalID("eventId", eventID)
	if err != nil {
		return err
	}
	return s.q.DeleteEvent(ctx, librarydb.DeleteEventParams{UserID: userID, ID: eventID})
}

func newEvent(row librarydb.ListEventsRow) Event {
	event := Event{
		ID: row.ID, Kind: row.Kind, Note: row.Note, OccurredAt: row.OccurredAt,
		Game: Game{ID: row.GameID, Title: row.GameTitle, Kind: row.GameKind, CoverURL: row.GameCoverUrl, IsActive: row.GameIsActive,
			Release: newRelease(row.GameReleaseDate, row.GameReleasePrecision)},
	}
	if row.Rating != nil {
		rating := int(*row.Rating)
		event.Rating = &rating
	}
	return event
}
