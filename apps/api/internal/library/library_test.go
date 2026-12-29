package library_test

import (
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/maxstue/unplayd/apps/api/internal/db/dbtest"
	"github.com/maxstue/unplayd/apps/api/internal/library"
)

type fixture struct {
	db    *pgxpool.Pool
	store *library.Store
	user  string
	other string
}

func newFixture(t *testing.T) *fixture {
	db := dbtest.Open(t)
	f := &fixture{db: db, store: library.NewStore(db)}
	f.user = f.scalar(t, `INSERT INTO users (clerk_id) VALUES ('user_a') RETURNING id::text`)
	f.other = f.scalar(t, `INSERT INTO users (clerk_id) VALUES ('user_b') RETURNING id::text`)
	return f
}

func (f *fixture) scalar(t *testing.T, query string, args ...any) string {
	t.Helper()
	var value string
	if err := f.db.QueryRow(t.Context(), query, args...).Scan(&value); err != nil {
		t.Fatal(err)
	}
	return value
}

func (f *fixture) count(t *testing.T, query string, args ...any) int {
	t.Helper()
	var value int
	if err := f.db.QueryRow(t.Context(), query, args...).Scan(&value); err != nil {
		t.Fatal(err)
	}
	return value
}

func (f *fixture) exec(t *testing.T, query string, args ...any) {
	t.Helper()
	if _, err := f.db.Exec(t.Context(), query, args...); err != nil {
		t.Fatal(err)
	}
}

// game inserts a catalog game on the given platforms and returns its ID.
func (f *fixture) game(t *testing.T, title string, active bool, platforms ...string) string {
	t.Helper()
	id := f.scalar(t, `INSERT INTO games (title, kind, is_active) VALUES ($1, 'game', $2) RETURNING id::text`, title, active)
	for _, platform := range platforms {
		f.exec(t, `INSERT INTO game_platforms (game_id, platform_id) VALUES ($1, $2)`, id, platform)
	}
	return id
}

func (f *fixture) platform(t *testing.T, name string) string {
	return f.scalar(t, `INSERT INTO platforms (name) VALUES ($1) RETURNING id::text`, name)
}

func ptr[T any](value T) *T { return &value }

func assertIs(t *testing.T, err, target error) {
	t.Helper()
	if !errors.Is(err, target) {
		t.Fatalf("err = %v, want %v", err, target)
	}
}

func must[T any](t *testing.T) func(T, error) T {
	return func(value T, err error) T {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
}

func TestAddTracksActiveGamesIdempotently(t *testing.T) {
	f := newFixture(t)
	pc := f.platform(t, "PC")
	switchPlatform := f.platform(t, "Switch")
	game := f.game(t, "Hades", true, pc)

	entry, created, err := f.store.Add(t.Context(), f.user, library.AddRequest{GameID: strings.ToUpper(game), Ownership: "owned", PlatformID: ptr(pc)})
	if err != nil || !created {
		t.Fatalf("created = %v, err = %v", created, err)
	}
	if entry.Game.ID != game || entry.Game.Title != "Hades" || entry.Platform == nil || entry.Platform.Name != "PC" ||
		entry.Status != "backlog" || entry.Favorite || entry.Rating != nil || entry.Note != nil {
		t.Fatalf("entry = %+v", entry)
	}
	again, created, err := f.store.Add(t.Context(), f.user, library.AddRequest{GameID: game, Ownership: "owned", PlatformID: ptr(strings.ToUpper(pc))})
	if err != nil || created || again.ID != entry.ID {
		t.Fatalf("repeat: created = %v, err = %v", created, err)
	}
	for name, request := range map[string]library.AddRequest{
		"other ownership": {GameID: game, Ownership: "wishlist", PlatformID: ptr(pc)},
		"other platform":  {GameID: game, Ownership: "owned", PlatformID: ptr(switchPlatform)},
		"no platform":     {GameID: game, Ownership: "owned"},
	} {
		t.Run(name, func(t *testing.T) {
			_, _, err := f.store.Add(t.Context(), f.user, request)
			assertIs(t, err, library.ErrConflict)
		})
	}
	// The other user tracks the same game independently.
	foreign, created, err := f.store.Add(t.Context(), f.other, library.AddRequest{GameID: game, Ownership: "wishlist"})
	if err != nil || !created || foreign.ID == entry.ID {
		t.Fatalf("foreign: created = %v, err = %v", created, err)
	}
	// Existing entries stay readable when the game becomes inactive.
	f.exec(t, `UPDATE games SET is_active = false WHERE id = $1`, game)
	if again, _, err := f.store.Add(t.Context(), f.user, library.AddRequest{GameID: game, Ownership: "owned", PlatformID: ptr(pc)}); err != nil || again.Game.IsActive {
		t.Fatalf("inactive existing entry: %+v, %v", again, err)
	}
}

func TestAddRejectsInvalidRequestsWithoutPartialEntries(t *testing.T) {
	f := newFixture(t)
	pc := f.platform(t, "PC")
	game := f.game(t, "Celeste", true)
	inactive := f.game(t, "Gone", false)
	for name, request := range map[string]library.AddRequest{
		"malformed game":      {GameID: "bad", Ownership: "owned"},
		"malformed platform":  {GameID: game, Ownership: "owned", PlatformID: ptr("bad")},
		"unknown ownership":   {GameID: game, Ownership: "borrowed"},
		"unknown game":        {GameID: "00000000-0000-4000-8000-000000000000", Ownership: "owned"},
		"inactive game":       {GameID: inactive, Ownership: "owned"},
		"platform of no game": {GameID: game, Ownership: "owned", PlatformID: ptr(pc)},
		"unknown platform":    {GameID: game, Ownership: "owned", PlatformID: ptr("00000000-0000-4000-8000-000000000000")},
	} {
		t.Run(name, func(t *testing.T) {
			_, _, err := f.store.Add(t.Context(), f.user, request)
			assertIs(t, err, library.ErrInvalid)
		})
	}
	if n := f.count(t, `SELECT count(*) FROM library_entries`); n != 0 {
		t.Fatalf("entries = %d", n)
	}
}

func TestConcurrentAddsCreateOneEntry(t *testing.T) {
	f := newFixture(t)
	game := f.game(t, "Hollow Knight", true)
	var created sync.Map
	var wg sync.WaitGroup
	for index := range 8 {
		wg.Go(func() {
			entry, isNew, err := f.store.Add(t.Context(), f.user, library.AddRequest{GameID: game, Ownership: "owned"})
			if err != nil {
				t.Error(err)
				return
			}
			created.Store(index, [2]any{entry.ID, isNew})
		})
	}
	wg.Wait()
	ids, news := map[any]bool{}, 0
	created.Range(func(_, value any) bool {
		pair := value.([2]any)
		ids[pair[0]] = true
		if pair[1].(bool) {
			news++
		}
		return true
	})
	if len(ids) != 1 || news != 1 {
		t.Fatalf("ids = %v, created = %d", ids, news)
	}
}

func TestUpdateChangesPersonalValuesOnly(t *testing.T) {
	f := newFixture(t)
	pc := f.platform(t, "PC")
	game := f.game(t, "Outer Wilds", true, pc)
	added := must[library.Entry](t)(func() (library.Entry, error) {
		entry, _, err := f.store.Add(t.Context(), f.user, library.AddRequest{GameID: game, Ownership: "owned", PlatformID: ptr(pc)})
		return entry, err
	}())

	note := "Bosskampf <script>alert(1)</script> & \"Endgegner\"\nZweite Zeile 🎮"
	entry := must[library.Entry](t)(f.store.Update(t.Context(), f.user, game, library.Patch{
		Status: library.To("playing"), Favorite: library.To(true), Rating: library.To(7), Note: library.To(note),
	}))
	if entry.ID != added.ID || entry.Status != "playing" || !entry.Favorite || *entry.Rating != 7 || *entry.Note != note ||
		entry.Ownership != "owned" || entry.Platform.ID != pc || !entry.UpdatedAt.After(added.UpdatedAt) {
		t.Fatalf("entry = %+v", entry)
	}
	unchanged := must[library.Entry](t)(f.store.Update(t.Context(), f.user, game, library.Patch{Rating: library.To(7)}))
	if !unchanged.UpdatedAt.Equal(entry.UpdatedAt) {
		t.Fatal("a patch without changes moved updatedAt")
	}
	longest := strings.Repeat("🎮", library.MaxNoteLength)
	entry = must[library.Entry](t)(f.store.Update(t.Context(), f.user, game, library.Patch{Note: library.To(longest)}))
	if *entry.Note != longest || *entry.Rating != 7 || entry.Status != "playing" {
		t.Fatalf("longest note changed other values: %+v", entry)
	}
	entry = must[library.Entry](t)(f.store.Update(t.Context(), f.user, game, library.Patch{
		Favorite: library.To(false), Rating: library.Change[int]{Set: true}, Note: library.Change[string]{Set: true},
	}))
	if entry.Favorite || entry.Rating != nil || entry.Note != nil || entry.Status != "playing" {
		t.Fatalf("removal: %+v", entry)
	}
	for name, patch := range map[string]library.Patch{
		"empty":          {},
		"unknown status": {Status: library.To("finished")},
		"null status":    {Status: library.Change[string]{Set: true}},
		"null favorite":  {Favorite: library.Change[bool]{Set: true}},
		"rating 0":       {Rating: library.To(0)},
		"rating 11":      {Rating: library.To(11)},
		"empty note":     {Note: library.To("")},
		"note too long":  {Note: library.To(longest + "x")},
		"note with NUL":  {Note: library.To("a\x00b")},
		"invalid UTF-8":  {Note: library.To("\xff")},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := f.store.Update(t.Context(), f.user, game, patch)
			assertIs(t, err, library.ErrInvalid)
		})
	}
	_, err := f.store.Update(t.Context(), f.user, "bad", library.Patch{Rating: library.To(5)})
	assertIs(t, err, library.ErrInvalid)
}

func TestUpdateChangesOwnershipAndPlatform(t *testing.T) {
	f := newFixture(t)
	pc := f.platform(t, "PC")
	ps := f.platform(t, "PS5")
	foreign := f.platform(t, "Switch")
	game := f.game(t, "Hades II", true, pc, ps)
	if _, err := f.store.Update(t.Context(), f.user, game, library.Patch{Rating: library.To(8)}); err != nil {
		t.Fatal(err)
	}

	bought := must[library.Entry](t)(f.store.Update(t.Context(), f.user, game, library.Patch{
		Ownership: library.To("owned"), PlatformID: library.To(strings.ToUpper(pc)),
	}))
	if bought.Ownership != "owned" || bought.Platform == nil || bought.Platform.ID != pc || *bought.Rating != 8 || bought.StatusChangedAt != nil {
		t.Fatalf("bought = %+v", bought)
	}
	for name, patch := range map[string]library.Patch{
		"unknown ownership":        {Ownership: library.To("borrowed")},
		"null ownership":           {Ownership: library.Change[string]{Set: true}},
		"malformed platform":       {PlatformID: library.To("bad")},
		"platform of another game": {PlatformID: library.To(foreign)},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := f.store.Update(t.Context(), f.user, game, patch)
			assertIs(t, err, library.ErrInvalid)
		})
	}
	// The catalog may drop a platform or the whole game; the entry stays editable.
	f.exec(t, `DELETE FROM game_platforms WHERE game_id = $1 AND platform_id = $2`, game, pc)
	f.exec(t, `UPDATE games SET is_active = false WHERE id = $1`, game)
	kept := must[library.Entry](t)(f.store.Update(t.Context(), f.user, game, library.Patch{
		Ownership: library.To("subscription"), PlatformID: library.To(pc),
	}))
	if kept.Ownership != "subscription" || kept.Platform == nil || kept.Platform.ID != pc {
		t.Fatalf("kept = %+v", kept)
	}
	moved := must[library.Entry](t)(f.store.Update(t.Context(), f.user, game, library.Patch{PlatformID: library.To(ps)}))
	if moved.Platform == nil || moved.Platform.ID != ps || moved.Ownership != "subscription" {
		t.Fatalf("moved = %+v", moved)
	}
	cleared := must[library.Entry](t)(f.store.Update(t.Context(), f.user, game, library.Patch{PlatformID: library.Change[string]{Set: true}}))
	if cleared.Platform != nil {
		t.Fatalf("cleared = %+v", cleared)
	}

	// A rejected platform must not leave a new entry behind.
	untracked := f.game(t, "Tunic", true, pc)
	_, err := f.store.Update(t.Context(), f.user, untracked, library.Patch{PlatformID: library.To(foreign)})
	assertIs(t, err, library.ErrInvalid)
	_, err = f.store.Get(t.Context(), f.user, untracked)
	assertIs(t, err, library.ErrNotFound)
}

func TestUpdateAddsUntrackedGamesToTheWishlist(t *testing.T) {
	f := newFixture(t)
	game := f.game(t, "Tunic", true)
	inactive := f.game(t, "Gone", false)

	_, err := f.store.Update(t.Context(), f.user, game, library.Patch{Rating: library.Change[int]{Set: true}, Favorite: library.To(false)})
	assertIs(t, err, library.ErrNotFound)
	rated := must[library.Entry](t)(f.store.Update(t.Context(), f.user, game, library.Patch{Rating: library.To(8)}))
	if rated.Ownership != "wishlist" || rated.Status != "backlog" || rated.Platform != nil || *rated.Rating != 8 || rated.Favorite {
		t.Fatalf("rated = %+v", rated)
	}
	// The other user's patch creates their own entry and leaves this one alone.
	foreign := must[library.Entry](t)(f.store.Update(t.Context(), f.other, game, library.Patch{Note: library.To("Meine Notiz")}))
	if foreign.ID == rated.ID || foreign.Rating != nil {
		t.Fatalf("foreign = %+v", foreign)
	}
	if own := must[library.Entry](t)(f.store.Get(t.Context(), f.user, game)); own.Note != nil || *own.Rating != 8 {
		t.Fatalf("own = %+v", own)
	}
	for _, id := range []string{inactive, "00000000-0000-4000-8000-000000000000"} {
		_, err := f.store.Update(t.Context(), f.user, id, library.Patch{Favorite: library.To(true)})
		assertIs(t, err, library.ErrInvalid)
	}
	if n := f.count(t, `SELECT count(*) FROM library_entries`); n != 2 {
		t.Fatalf("entries = %d", n)
	}
}

func TestWishlistTakesThePlaceOfAStatus(t *testing.T) {
	f := newFixture(t)
	game := f.game(t, "Tunic", true)
	wish := library.Patch{Ownership: library.To("wishlist")}
	for _, step := range []struct {
		name              string
		patch             library.Patch
		ownership, status string
	}{
		{"a status adds the game as owned", library.Patch{Status: library.To("playing")}, "owned", "playing"},
		{"the wishlist drops the status", wish, "wishlist", "backlog"},
		{"the backlog takes it off the wishlist", library.Patch{Status: library.To("backlog")}, "owned", "backlog"},
		{"back on the wishlist", wish, "wishlist", "backlog"},
		{"other values leave it there", library.Patch{Favorite: library.To(true)}, "wishlist", "backlog"},
	} {
		entry := must[library.Entry](t)(f.store.Update(t.Context(), f.user, game, step.patch))
		if entry.Ownership != step.ownership || entry.Status != step.status {
			t.Fatalf("%s: %s, %s", step.name, entry.Ownership, entry.Status)
		}
	}
	if n := f.count(t, `SELECT count(*) FROM library_events`); n != 1 {
		t.Fatalf("events = %d, want only the start", n)
	}
	overview := must[library.Overview](t)(f.store.Overview(t.Context(), f.user))
	if overview.Total != 1 || overview.Wishlist != 1 || overview.Statuses["backlog"] != 0 {
		t.Fatalf("overview = %+v", overview)
	}
	if page := must[library.Page](t)(f.store.List(t.Context(), f.user, library.Filter{Status: "backlog", Limit: 10})); len(page.Entries) != 0 {
		t.Fatalf("backlog = %+v", page.Entries)
	}
	for status, played := range map[string]int{"playing": 0, "paused": 1, "completed": 1, "dropped": 1, "backlog": 0} {
		must[library.Entry](t)(f.store.Update(t.Context(), f.user, game, library.Patch{Status: library.To(status)}))
		if page := must[library.Page](t)(f.store.List(t.Context(), f.user, library.Filter{Status: "played", Limit: 10})); len(page.Entries) != played {
			t.Fatalf("%s: %d played, want %d", status, len(page.Entries), played)
		}
	}
	_, err := f.store.Update(t.Context(), f.user, game, library.Patch{Ownership: library.To("wishlist"), Status: library.To("playing")})
	assertIs(t, err, library.ErrInvalid)
}

func TestConcurrentUpdatesKeepEveryValue(t *testing.T) {
	f := newFixture(t)
	game := f.game(t, "Disco Elysium", true)
	var wg sync.WaitGroup
	for index := range 8 {
		wg.Go(func() {
			patch := library.Patch{Rating: library.To(index + 1)}
			if index%2 == 1 {
				patch = library.Patch{Note: library.To("Notiz")}
			}
			if _, err := f.store.Update(t.Context(), f.user, game, patch); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	entry := must[library.Entry](t)(f.store.Get(t.Context(), f.user, game))
	if entry.Rating == nil || entry.Note == nil || f.count(t, `SELECT count(*) FROM library_entries`) != 1 {
		t.Fatalf("entry = %+v", entry)
	}
	// Updates racing with removal either win or recreate the entry; nothing breaks.
	for range 10 {
		var wg sync.WaitGroup
		wg.Go(func() {
			if _, err := f.store.Update(t.Context(), f.user, game, library.Patch{Favorite: library.To(true)}); err != nil {
				t.Error(err)
			}
		})
		wg.Go(func() {
			if err := f.store.Delete(t.Context(), f.user, game); err != nil {
				t.Error(err)
			}
		})
		wg.Wait()
	}
}

func TestDeleteIsIdempotentAndScopedToTheUser(t *testing.T) {
	f := newFixture(t)
	game := f.game(t, "Inside", true)
	for _, user := range []string{f.user, f.other} {
		if _, _, err := f.store.Add(t.Context(), user, library.AddRequest{GameID: game, Ownership: "owned"}); err != nil {
			t.Fatal(err)
		}
	}
	for range 2 {
		if err := f.store.Delete(t.Context(), f.user, game); err != nil {
			t.Fatal(err)
		}
	}
	_, err := f.store.Get(t.Context(), f.user, game)
	assertIs(t, err, library.ErrNotFound)
	if _, err := f.store.Get(t.Context(), f.other, game); err != nil {
		t.Fatal(err)
	}
	assertIs(t, f.store.Delete(t.Context(), f.user, "bad"), library.ErrInvalid)
}

// listAllGameIDs follows the cursors of filter and returns every listed game ID.
func listAllGameIDs(t *testing.T, f *fixture, filter library.Filter) []string {
	t.Helper()
	var ids []string
	for {
		page := must[library.Page](t)(f.store.List(t.Context(), f.user, filter))
		for _, entry := range page.Entries {
			ids = append(ids, entry.Game.ID)
		}
		if page.NextCursor == "" {
			return ids
		}
		filter.Cursor = page.NextCursor
	}
}

func TestListPagesStablyThroughFilteredEntries(t *testing.T) {
	f := newFixture(t)
	pc := f.platform(t, "PC")
	var games []string
	for index := range 5 {
		game := f.game(t, "Game", true, pc)
		games = append(games, game)
		ownership := []string{"owned", "subscription"}[index%2]
		if _, _, err := f.store.Add(t.Context(), f.user, library.AddRequest{GameID: game, Ownership: ownership, PlatformID: ptr(pc)}); err != nil {
			t.Fatal(err)
		}
	}
	foreign := f.game(t, "Foreign", true)
	if _, _, err := f.store.Add(t.Context(), f.other, library.AddRequest{GameID: foreign, Ownership: "wishlist"}); err != nil {
		t.Fatal(err)
	}
	// Equal timestamps exercise the ID tie-breaker.
	f.exec(t, `UPDATE library_entries SET created_at = '2026-01-01T00:00:00Z'`)

	seen := listAllGameIDs(t, f, library.Filter{Limit: 2})
	slices.Sort(seen)
	if want := slices.Sorted(slices.Values(games)); !slices.Equal(seen, want) {
		t.Fatalf("seen = %v, want %v", seen, want)
	}

	if _, err := f.store.Update(t.Context(), f.user, games[0], library.Patch{Status: library.To("playing"), Favorite: library.To(true)}); err != nil {
		t.Fatal(err)
	}
	filtered := must[library.Page](t)(f.store.List(t.Context(), f.user, library.Filter{
		Status: "playing", Ownership: "owned", PlatformID: strings.ToUpper(pc), FavoritesOnly: true, Limit: 20,
	}))
	if len(filtered.Entries) != 1 || filtered.Entries[0].Game.ID != games[0] || filtered.NextCursor != "" {
		t.Fatalf("filtered = %+v", filtered)
	}
	empty := must[library.Page](t)(f.store.List(t.Context(), f.user, library.Filter{PlatformID: "00000000-0000-4000-8000-000000000000", Limit: 20}))
	if len(empty.Entries) != 0 || empty.NextCursor != "" {
		t.Fatalf("empty = %+v", empty)
	}
	first := must[library.Page](t)(f.store.List(t.Context(), f.user, library.Filter{Limit: 1}))
	for name, filter := range map[string]library.Filter{
		"cursor of other filter": {Status: "playing", Limit: 1, Cursor: first.NextCursor},
		"cursor of no favorites": {FavoritesOnly: true, Limit: 1, Cursor: first.NextCursor},
		"garbage cursor":         {Limit: 1, Cursor: "bad"},
		"oversized cursor":       {Limit: 1, Cursor: strings.Repeat("a", 600)},
		"limit 0":                {Limit: 0},
		"limit 51":               {Limit: 51},
		"unknown status":         {Status: "finished", Limit: 1},
		"unknown ownership":      {Ownership: "borrowed", Limit: 1},
		"malformed platform":     {PlatformID: "bad", Limit: 1},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := f.store.List(t.Context(), f.user, filter)
			assertIs(t, err, library.ErrInvalid)
		})
	}
	other := must[library.Page](t)(f.store.List(t.Context(), f.other, library.Filter{Limit: 20}))
	if len(other.Entries) != 1 || other.Entries[0].Game.ID != foreign {
		t.Fatalf("other = %+v", other)
	}
}

func TestListSearchesTitles(t *testing.T) {
	f := newFixture(t)
	ids := map[string]string{}
	for title, ownership := range map[string]string{
		"The Witcher 3: Wild Hunt": "owned", "The Witcher 2": "subscription", "Wild Hearts": "wishlist", "100% Orange_Juice": "owned",
	} {
		ids[title] = f.game(t, title, true)
		if _, _, err := f.store.Add(t.Context(), f.user, library.AddRequest{GameID: ids[title], Ownership: ownership}); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct {
		name   string
		filter library.Filter
		want   []string
	}{
		{"any case", library.Filter{Query: "wITCHER"}, []string{"The Witcher 3: Wild Hunt", "The Witcher 2"}},
		{"every word in any order", library.Filter{Query: "hunt witcher"}, []string{"The Witcher 3: Wild Hunt"}},
		{"with other filters", library.Filter{Query: "wild", Ownership: "wishlist"}, []string{"Wild Hearts"}},
		{"percent is literal", library.Filter{Query: "0%"}, []string{"100% Orange_Juice"}},
		{"underscore is literal", library.Filter{Query: "e_j"}, []string{"100% Orange_Juice"}},
		{"no match", library.Filter{Query: "zelda"}, nil},
		{"playable leaves out the wishlist", library.Filter{PlayableOnly: true}, []string{"The Witcher 3: Wild Hunt", "The Witcher 2", "100% Orange_Juice"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			// One entry per page also continues every search with its cursor.
			tc.filter.Limit = 1
			got := listAllGameIDs(t, f, tc.filter)
			var want []string
			for _, title := range tc.want {
				want = append(want, ids[title])
			}
			slices.Sort(got)
			slices.Sort(want)
			if !slices.Equal(got, want) {
				t.Fatalf("got = %v, want %v", got, want)
			}
		})
	}
	longest := strings.Repeat("🎮", library.MaxQueryLength)
	if page := must[library.Page](t)(f.store.List(t.Context(), f.user, library.Filter{Query: longest, Limit: 1})); len(page.Entries) != 0 {
		t.Fatalf("page = %+v", page)
	}
	searched := must[library.Page](t)(f.store.List(t.Context(), f.user, library.Filter{Query: "witcher", Limit: 1}))
	for name, filter := range map[string]library.Filter{
		"query too long":           {Query: longest + "x", Limit: 1},
		"query with NUL":           {Query: "a\x00b", Limit: 1},
		"cursor of another query":  {Query: "wild", Limit: 1, Cursor: searched.NextCursor},
		"cursor without the query": {Limit: 1, Cursor: searched.NextCursor},
		"cursor of all ownerships": {Query: "witcher", PlayableOnly: true, Limit: 1, Cursor: searched.NextCursor},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := f.store.List(t.Context(), f.user, filter)
			assertIs(t, err, library.ErrInvalid)
		})
	}
}

func TestOverviewPlatformsAndLookupsCoverOnlyOwnEntries(t *testing.T) {
	f := newFixture(t)
	empty := must[library.Overview](t)(f.store.Overview(t.Context(), f.user))
	if empty.Total != 0 || len(empty.Statuses) != 5 {
		t.Fatalf("empty = %+v", empty)
	}
	none := must[library.Stats](t)(f.store.Stats(t.Context(), f.user))
	if len(none.Ownership) != 3 || none.Ratings != [10]int{} || len(none.Platforms) != 0 {
		t.Fatalf("none = %+v", none)
	}
	pc := f.platform(t, "PC")
	ps := f.platform(t, "PlayStation 5")
	f.exec(t, `INSERT INTO games (title, kind) SELECT 'Game ' || i, 'game' FROM generate_series(1, 125) i`)
	f.exec(t, `INSERT INTO library_entries (user_id, game_id, platform_id, ownership, status)
		SELECT $1, id, CASE WHEN row_number() OVER () = 1 THEN $3::uuid ELSE $2::uuid END, 'owned',
		       CASE WHEN row_number() OVER () % 2 = 0 THEN 'playing' ELSE 'backlog' END
		FROM games`, f.user, pc, ps)
	foreign := f.game(t, "Foreign", true)
	f.exec(t, `INSERT INTO library_entries (user_id, game_id, ownership, status) VALUES ($1, $2, 'owned', 'completed')`, f.other, foreign)

	overview := must[library.Overview](t)(f.store.Overview(t.Context(), f.user))
	if overview.Total != 125 || overview.Statuses["backlog"] != 63 || overview.Statuses["playing"] != 62 || overview.Statuses["completed"] != 0 {
		t.Fatalf("overview = %+v", overview)
	}
	f.exec(t, `UPDATE library_entries SET rating = 10, ownership = 'wishlist' WHERE platform_id = $1`, ps)
	f.exec(t, `UPDATE library_entries SET rating = 1 WHERE user_id = $1`, f.other)
	stats := must[library.Stats](t)(f.store.Stats(t.Context(), f.user))
	if stats.Ratings != [10]int{9: 1} || stats.Ownership["owned"] != 124 || stats.Ownership["wishlist"] != 1 || stats.Ownership["subscription"] != 0 {
		t.Fatalf("stats = %+v", stats)
	}
	if len(stats.Platforms) != 2 || stats.Platforms[0].Name != "PC" || stats.Platforms[0].Games != 124 || stats.Platforms[1].Games != 1 {
		t.Fatalf("stats platforms = %+v", stats.Platforms)
	}
	platforms := must[[]library.Platform](t)(f.store.Platforms(t.Context(), f.user))
	if len(platforms) != 2 || platforms[0].Name != "PC" || platforms[1].Name != "PlayStation 5" {
		t.Fatalf("platforms = %+v", platforms)
	}
	tracked := f.scalar(t, `SELECT game_id::text FROM library_entries WHERE user_id = $1 LIMIT 1`, f.user)
	entries := must[map[string]library.Entry](t)(f.store.ForGames(t.Context(), f.user, []string{tracked, foreign}))
	if len(entries) != 1 || entries[tracked].Game.ID != tracked {
		t.Fatalf("entries = %+v", entries)
	}
}

func TestNextGameDrawsFromTheOwnBacklog(t *testing.T) {
	f := newFixture(t)
	if entry := must[*library.Entry](t)(f.store.NextGame(t.Context(), f.user, "", "")); entry != nil {
		t.Fatalf("empty library drew %+v", entry)
	}
	pc := f.platform(t, "PC")
	ps := f.platform(t, "PS5")
	add := func(user, platform, status string) string {
		game := f.game(t, "Game", true)
		f.exec(t, `INSERT INTO library_entries (user_id, game_id, platform_id, ownership, status) VALUES ($1, $2, $3, 'owned', $4)`,
			user, game, platform, status)
		return game
	}
	only := add(f.user, pc, "backlog")
	other := add(f.user, ps, "backlog")
	playing := add(f.user, pc, "playing")
	add(f.other, pc, "backlog")
	// Nobody can play a game that is only on the wishlist.
	wished := add(f.user, pc, "backlog")
	f.exec(t, `UPDATE library_entries SET ownership = 'wishlist' WHERE game_id = $1`, wished)
	before := f.scalar(t, `SELECT string_agg(row(e.*)::text, ',' ORDER BY id) FROM library_entries e`)

	drawn := map[string]bool{}
	for range 50 {
		entry := must[*library.Entry](t)(f.store.NextGame(t.Context(), f.user, "", ""))
		drawn[entry.Game.ID] = true
	}
	if len(drawn) != 2 || !drawn[only] || !drawn[other] {
		t.Fatalf("drawn = %v, want both backlog games", drawn)
	}
	for _, tc := range []struct {
		name, platform, exclude, want string
	}{
		{"exclusion picks the alternative", "", other, only},
		{"exclusion picks the alternative reversed", "", only, other},
		{"excluding a non-candidate changes nothing", pc, playing, only},
		{"a sole candidate stays drawable", pc, only, only},
		{"platform filter", ps, "", other},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for range 10 {
				entry := must[*library.Entry](t)(f.store.NextGame(t.Context(), f.user, tc.platform, tc.exclude))
				if entry == nil || entry.Game.ID != tc.want || entry.Status != "backlog" {
					t.Fatalf("entry = %+v, want %s", entry, tc.want)
				}
			}
		})
	}
	if entry := must[*library.Entry](t)(f.store.NextGame(t.Context(), f.user, "00000000-0000-4000-8000-000000000000", "")); entry != nil {
		t.Fatalf("unknown platform drew %+v", entry)
	}
	_, err := f.store.NextGame(t.Context(), f.user, "bad", "")
	assertIs(t, err, library.ErrInvalid)
	if f.scalar(t, `SELECT string_agg(row(e.*)::text, ',' ORDER BY id) FROM library_entries e`) != before {
		t.Fatal("drawing changed library entries")
	}
}

func TestReleaseOrderStartsWithWhatComesNext(t *testing.T) {
	f := newFixture(t)
	add := func(user, title, ownership string, date, precision any) {
		id := f.game(t, title, true)
		f.exec(t, `UPDATE games SET release_date = current_date + $2::int, release_precision = $3 WHERE id = $1`, id, date, precision)
		if _, _, err := f.store.Add(t.Context(), user, library.AddRequest{GameID: id, Ownership: ownership}); err != nil {
			t.Fatal(err)
		}
	}
	add(f.user, "unknown", "wishlist", nil, nil)
	add(f.user, "some year", "wishlist", 20, "year")
	add(f.user, "out long ago", "wishlist", -900, "year")
	add(f.user, "out today", "wishlist", 0, "day")
	add(f.user, "until today", "wishlist", 0, "month")
	add(f.user, "later", "wishlist", 90, "quarter")
	add(f.user, "tomorrow", "wishlist", 1, "day")
	add(f.user, "owned", "owned", 1, "day")
	add(f.other, "of someone else", "wishlist", 1, "day")

	var titles []string
	filter := library.Filter{Ownership: "wishlist", Sort: "release", Limit: 1}
	for {
		page := must[library.Page](t)(f.store.List(t.Context(), f.user, filter))
		titles = append(titles, page.Entries[0].Game.Title)
		if page.NextCursor == "" {
			break
		}
		filter.Cursor = page.NextCursor
	}
	want := []string{"until today", "tomorrow", "later", "out today", "out long ago", "some year", "unknown"}
	if !slices.Equal(titles, want) {
		t.Fatalf("order = %v, want %v", titles, want)
	}
	for state, count := range map[string]int{"upcoming": 3, "released": 2, "undated": 2} {
		page := must[library.Page](t)(f.store.List(t.Context(), f.user, library.Filter{Ownership: "wishlist", ReleaseState: state, Limit: 10}))
		if len(page.Entries) != count {
			t.Fatalf("%s = %d entries, want %d", state, len(page.Entries), count)
		}
	}
	_, err := f.store.List(t.Context(), f.user, library.Filter{ReleaseState: "soon", Limit: 10})
	assertIs(t, err, library.ErrInvalid)
	if overview := must[library.Overview](t)(f.store.Overview(t.Context(), f.user)); overview.Total != 8 || overview.Wishlist != 7 {
		t.Fatalf("overview = %+v", overview)
	}
}
