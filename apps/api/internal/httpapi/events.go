package httpapi

import (
	"net/http"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/library"
)

type libraryEventDTO struct {
	ID         string         `json:"id"`
	Game       libraryGameDTO `json:"game"`
	Kind       string         `json:"kind"`
	Note       *string        `json:"note"`
	Rating     *int           `json:"rating"`
	OccurredAt time.Time      `json:"occurredAt"`
}

type logPlayedDTO struct {
	GameID     string     `json:"gameId"`
	Note       *string    `json:"note"`
	OccurredAt *time.Time `json:"occurredAt"`
}

func (a api) libraryEvents(w http.ResponseWriter, r *http.Request) {
	filter, message := parseEventFilter(r.URL.RawQuery)
	if message != "" {
		writeError(w, r, http.StatusBadRequest, "invalid_request", message)
		return
	}
	events, err := a.library.Events(r.Context(), currentUser(r).ID, filter)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	items := make([]libraryEventDTO, len(events))
	for index, event := range events {
		items[index] = newLibraryEventDTO(event)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func parseEventFilter(rawQuery string) (library.EventFilter, string) {
	values, message := singleValues(rawQuery, "gameId", "from", "to")
	if message != "" {
		return library.EventFilter{}, message
	}
	if values.Has("gameId") && values.Get("gameId") == "" {
		return library.EventFilter{}, "gameId must not be empty."
	}
	filter := library.EventFilter{GameID: values.Get("gameId")}
	for name, target := range map[string]**time.Time{"from": &filter.From, "to": &filter.To} {
		if !values.Has(name) {
			continue
		}
		at, err := time.Parse(time.RFC3339, values.Get(name))
		if err != nil {
			return library.EventFilter{}, name + " must be an RFC 3339 date-time."
		}
		*target = &at
	}
	return filter, ""
}

func (a api) logPlayed(w http.ResponseWriter, r *http.Request) {
	var body logPlayedDTO
	if message := decodeJSON(r, &body); message != "" {
		writeError(w, r, http.StatusBadRequest, "invalid_request", message)
		return
	}
	event, err := a.library.LogPlayed(r.Context(), currentUser(r).ID, body.GameID, body.Note, body.OccurredAt)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, newLibraryEventDTO(event))
}

func (a api) deleteLibraryEvent(w http.ResponseWriter, r *http.Request) {
	if err := a.library.DeleteEvent(r.Context(), currentUser(r).ID, r.PathValue("eventId")); err != nil {
		a.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func newLibraryEventDTO(event library.Event) libraryEventDTO {
	return libraryEventDTO{
		ID: event.ID, Game: newLibraryGameDTO(event.Game), Kind: event.Kind, Note: event.Note, Rating: event.Rating, OccurredAt: event.OccurredAt,
	}
}
