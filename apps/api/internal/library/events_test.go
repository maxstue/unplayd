package library_test

import (
	"encoding/base64"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/library"
)

func (f *fixture) add(t *testing.T, user, game string) {
	t.Helper()
	if _, _, err := f.store.Add(t.Context(), user, library.AddRequest{GameID: game, Ownership: "owned"}); err != nil {
		t.Fatal(err)
	}
}

func (f *fixture) update(t *testing.T, game string, patch library.Patch) library.Entry {
	t.Helper()
	entry, err := f.store.Update(t.Context(), f.user, game, patch)
	if err != nil {
		t.Fatal(err)
	}
	return entry
}

func (f *fixture) events(t *testing.T, user string, filter library.EventFilter) []library.Event {
	t.Helper()
	events, err := f.store.Events(t.Context(), user, filter)
	if err != nil {
		t.Fatal(err)
	}
	return events
}

func TestOnlyStatusChangesBecomeEvents(t *testing.T) {
	f := newFixture(t)
	game := f.game(t, "Hades", true)
	f.add(t, f.user, game)
	if entry := f.update(t, game, library.Patch{Rating: library.To(9), Status: library.To("backlog")}); entry.StatusChangedAt != nil {
		t.Fatalf("status changed at %v without a change", entry.StatusChangedAt)
	}
	started := f.update(t, game, library.Patch{Status: library.To("playing")})
	if started.StatusChangedAt == nil {
		t.Fatal("status change has no time")
	}
	noted := f.update(t, game, library.Patch{Status: library.To("playing"), Note: library.To("Boons!")})
	if !noted.StatusChangedAt.Equal(*started.StatusChangedAt) {
		t.Fatal("a note moved the status change")
	}
	events := f.events(t, f.user, library.EventFilter{})
	if len(events) != 1 || events[0].Kind != "playing" || events[0].Game.Title != "Hades" || *events[0].Rating != 9 {
		t.Fatalf("events = %+v", events)
	}
}

func TestLoggedEveningsBelongToTheUserAndLeaveWithTheEntry(t *testing.T) {
	f := newFixture(t)
	game, second := f.game(t, "Hades", true), f.game(t, "Tunic", true)
	f.add(t, f.user, game)
	f.add(t, f.user, second)
	note := "Second room in Elysium."
	logged, err := f.store.LogPlayed(t.Context(), f.user, game, &note, nil)
	if err != nil || logged.Kind != "played" || *logged.Note != note {
		t.Fatalf("logged = %+v, %v", logged, err)
	}
	if _, err := f.store.LogPlayed(t.Context(), f.user, second, nil, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := f.store.LogPlayed(t.Context(), f.other, game, nil, nil); !errors.Is(err, library.ErrNotFound) {
		t.Fatalf("untracked game = %v", err)
	}
	for _, invalid := range []string{"", strings.Repeat("ä", library.MaxEventNoteLength+1)} {
		if _, err := f.store.LogPlayed(t.Context(), f.user, game, &invalid, nil); !errors.Is(err, library.ErrInvalid) {
			t.Fatalf("note of %d bytes = %v", len(invalid), err)
		}
	}
	if events := f.events(t, f.other, library.EventFilter{}); len(events) != 0 {
		t.Fatalf("foreign events = %+v", events)
	}
	// Another user's delete removes nothing.
	if err := f.store.DeleteEvent(t.Context(), f.other, logged.ID); err != nil {
		t.Fatal(err)
	}
	if events := f.events(t, f.user, library.EventFilter{GameID: game}); len(events) != 1 {
		t.Fatalf("events of the game = %+v", events)
	}
	if err := f.store.DeleteEvent(t.Context(), f.user, logged.ID); err != nil {
		t.Fatal(err)
	}
	if err := f.store.Delete(t.Context(), f.user, second); err != nil {
		t.Fatal(err)
	}
	if events := f.events(t, f.user, library.EventFilter{}); len(events) != 0 {
		t.Fatalf("left events = %+v", events)
	}
}

func TestAPlayedDayCanBeLoggedLaterButNotAhead(t *testing.T) {
	f := newFixture(t)
	game := f.game(t, "Hades", true)
	f.add(t, f.user, game)
	yesterday := time.Now().Add(-24 * time.Hour).Truncate(time.Second)
	logged, err := f.store.LogPlayed(t.Context(), f.user, game, nil, &yesterday)
	if err != nil || !logged.OccurredAt.Equal(yesterday) {
		t.Fatalf("logged = %+v, %v", logged, err)
	}
	tomorrow := time.Now().Add(24 * time.Hour)
	if _, err := f.store.LogPlayed(t.Context(), f.user, game, nil, &tomorrow); !errors.Is(err, library.ErrInvalid) {
		t.Fatalf("future day = %v", err)
	}
}

func TestEventsAreLimitedToATimeRangeNewestFirst(t *testing.T) {
	f := newFixture(t)
	game := f.game(t, "Hades", true)
	f.add(t, f.user, game)
	at := func(value string) time.Time {
		parsed, err := time.Parse(time.RFC3339, value)
		if err != nil {
			t.Fatal(err)
		}
		return parsed
	}
	from, to := at("2026-01-01T00:00:00Z"), at("2027-01-01T00:00:00Z")
	for _, occurred := range []time.Time{from.Add(-time.Second), from, to.Add(-time.Second), to} {
		f.exec(t, `INSERT INTO library_events (user_id, game_id, kind, occurred_at) VALUES ($1, $2, 'played', $3)`, f.user, game, occurred)
	}
	events := f.events(t, f.user, library.EventFilter{From: &from, To: &to})
	if len(events) != 2 || !events[0].OccurredAt.Equal(to.Add(-time.Second)) || !events[1].OccurredAt.Equal(from) {
		t.Fatalf("events = %+v", events)
	}
}

func TestListSortsAndPagesInEveryOrder(t *testing.T) {
	f := newFixture(t)
	var games []string
	for index, title := range []string{"celeste", "Animal Well", "Balatro", "Dave the Diver"} {
		game := f.game(t, title, true)
		games = append(games, game)
		f.add(t, f.user, game)
		f.exec(t, `UPDATE library_entries SET created_at = now() - make_interval(days => $2) WHERE game_id = $1`, game, 10-index)
	}
	// Only two entries have a recorded change; the others come last.
	f.exec(t, `UPDATE library_entries SET status_changed_at = now() WHERE game_id = $1`, games[2])
	f.exec(t, `UPDATE library_entries SET status_changed_at = now() - interval '1 day' WHERE game_id = $1`, games[0])
	for sort, want := range map[string][]string{
		"":       {games[3], games[2], games[1], games[0]},
		"newest": {games[3], games[2], games[1], games[0]},
		"oldest": games,
		"title":  {games[1], games[2], games[0], games[3]},
	} {
		if got := listAllGameIDs(t, f, library.Filter{Sort: sort, Limit: 1}); !slices.Equal(got, want) {
			t.Errorf("sort %q = %v, want %v", sort, got, want)
		}
	}
	changed := listAllGameIDs(t, f, library.Filter{Sort: "status_changed", Limit: 1})
	if len(changed) != 4 || changed[0] != games[2] || changed[1] != games[0] {
		t.Errorf("sort by status change = %v", changed)
	}
	page, err := f.store.List(t.Context(), f.user, library.Filter{Sort: "title", Limit: 1})
	if err != nil {
		t.Fatal(err)
	}
	forged := base64.RawURLEncoding.EncodeToString([]byte(`{"title":"\u0000","id":"` + games[0] + `","sort":"title"}`))
	if _, err := f.store.List(t.Context(), f.user, library.Filter{Sort: "title", Limit: 1, Cursor: forged}); !errors.Is(err, library.ErrInvalid) {
		t.Errorf("forged title cursor = %v", err)
	}
	for _, sort := range []string{"oldest", "unknown"} {
		if _, err := f.store.List(t.Context(), f.user, library.Filter{Sort: sort, Limit: 1, Cursor: page.NextCursor}); !errors.Is(err, library.ErrInvalid) {
			t.Errorf("title cursor with sort %q = %v", sort, err)
		}
	}
}
