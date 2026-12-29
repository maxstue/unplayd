package library_test

import (
	"fmt"
	"strings"
	"testing"

	"github.com/maxstue/unplayd/apps/api/internal/library"
)

// titles returns the games of the user's list in order.
func (f *fixture) titles(t *testing.T, listID string) string {
	t.Helper()
	list := must[library.List](t)(f.store.GameList(t.Context(), f.user, listID))
	titles := make([]string, len(list.Items))
	for index, item := range list.Items {
		titles[index] = item.Game.Title
	}
	return strings.Join(titles, " ")
}

func TestListsKeepTheirGamesInTheUsersOrder(t *testing.T) {
	f := newFixture(t)
	games := map[string]string{}
	for _, title := range []string{"A", "B", "C", "D"} {
		games[title] = f.game(t, title, true)
	}
	list := must[library.List](t)(f.store.CreateList(t.Context(), f.user, library.NewList{Name: "Top", Ranked: true, GameID: ptr(games["A"])}))
	if list.Name != "Top" || !list.Ranked || list.Description != nil || list.ShareID != nil || len(list.Items) != 1 {
		t.Fatalf("list = %+v", list)
	}
	// Adding a game again keeps its place.
	for _, title := range []string{"B", "C", "D", "A"} {
		if err := f.store.AddToList(t.Context(), f.user, list.ID, strings.ToUpper(games[title])); err != nil {
			t.Fatal(err)
		}
	}
	for _, step := range []struct {
		game     string
		position int
		want     string
	}{
		{"D", 1, "D A B C"}, {"D", 3, "A B D C"}, {"A", 4, "B D C A"}, {"C", 2, "B C D A"}, {"B", 400, "C D A B"}, {"D", 2, "C D A B"},
	} {
		if err := f.store.UpdateListItem(t.Context(), f.user, list.ID, games[step.game], library.ListItemPatch{Position: library.To(step.position)}); err != nil {
			t.Fatal(err)
		}
		if got := f.titles(t, list.ID); got != step.want {
			t.Fatalf("%s to %d: %s, want %s", step.game, step.position, got, step.want)
		}
	}
	// Removing twice succeeds, and a game added again comes last.
	for range 2 {
		if err := f.store.RemoveFromList(t.Context(), f.user, list.ID, games["D"]); err != nil {
			t.Fatal(err)
		}
	}
	if err := f.store.AddToList(t.Context(), f.user, list.ID, games["D"]); err != nil {
		t.Fatal(err)
	}
	if got := f.titles(t, list.ID); got != "C A B D" {
		t.Fatalf("after adding again: %s", got)
	}
	if err := f.store.UpdateListItem(t.Context(), f.user, list.ID, games["C"], library.ListItemPatch{Note: library.To("Best")}); err != nil {
		t.Fatal(err)
	}
	if first := must[library.List](t)(f.store.GameList(t.Context(), f.user, list.ID)).Items[0]; first.Note == nil || *first.Note != "Best" {
		t.Fatalf("first = %+v", first)
	}
}

func TestListSummariesCountTheUsersProgress(t *testing.T) {
	f := newFixture(t)
	done, open := f.game(t, "Done", true), f.game(t, "Open", true)
	f.exec(t, `UPDATE games SET cover_url = 'https://images.example/' || title`)
	for _, user := range []string{f.user, f.other} {
		must[library.Entry](t)(f.store.Update(t.Context(), user, done, library.Patch{Status: library.To("completed")}))
	}
	must[library.Entry](t)(f.store.Update(t.Context(), f.other, open, library.Patch{Status: library.To("completed")}))
	list := must[library.List](t)(f.store.CreateList(t.Context(), f.user, library.NewList{Name: "Mine", GameID: &done}))
	if err := f.store.AddToList(t.Context(), f.user, list.ID, open); err != nil {
		t.Fatal(err)
	}
	must[library.List](t)(f.store.CreateList(t.Context(), f.user, library.NewList{Name: "Empty"}))
	lists := must[[]library.ListSummary](t)(f.store.Lists(t.Context(), f.user, open))
	if len(lists) != 2 || lists[0].Name != "Empty" || lists[0].Games != 0 || lists[0].HasGame || len(lists[0].CoverURLs) != 0 {
		t.Fatalf("lists = %+v", lists)
	}
	if mine := lists[1]; mine.Games != 2 || mine.Completed != 1 || !mine.HasGame || fmt.Sprint(mine.CoverURLs) != "[https://images.example/Done https://images.example/Open]" {
		t.Fatalf("mine = %+v", mine)
	}
	if others := must[[]library.ListSummary](t)(f.store.Lists(t.Context(), f.other, "")); len(others) != 0 {
		t.Fatalf("another user's lists = %+v", others)
	}
}

func TestListsBelongToTheirOwner(t *testing.T) {
	f := newFixture(t)
	game := f.game(t, "Hades", true)
	list := must[library.List](t)(f.store.CreateList(t.Context(), f.user, library.NewList{Name: "Mine", GameID: &game}))
	_, err := f.store.GameList(t.Context(), f.other, list.ID)
	assertIs(t, err, library.ErrListNotFound)
	_, err = f.store.UpdateList(t.Context(), f.other, list.ID, library.ListPatch{Shared: library.To(true)})
	assertIs(t, err, library.ErrListNotFound)
	assertIs(t, f.store.AddToList(t.Context(), f.other, list.ID, game), library.ErrListNotFound)
	assertIs(t, f.store.RemoveFromList(t.Context(), f.other, list.ID, game), library.ErrListNotFound)
	assertIs(t, f.store.UpdateListItem(t.Context(), f.other, list.ID, game, library.ListItemPatch{Position: library.To(1)}), library.ErrListNotFound)
	if err := f.store.DeleteList(t.Context(), f.other, list.ID); err != nil {
		t.Fatal(err)
	}
	if got := f.titles(t, list.ID); got != "Hades" {
		t.Fatalf("list = %s", got)
	}
	f.exec(t, `DELETE FROM users WHERE id = $1`, f.user)
	if left := f.count(t, `SELECT count(*) FROM game_list_items`); left != 0 {
		t.Fatalf("items after user deletion = %d", left)
	}
}

func TestSharingOpensAListUntilItStops(t *testing.T) {
	f := newFixture(t)
	list := must[library.List](t)(f.store.CreateList(t.Context(), f.user, library.NewList{Name: "Mine", Description: ptr("For friends")}))
	share := func(shared bool) *string {
		return must[library.List](t)(f.store.UpdateList(t.Context(), f.user, list.ID, library.ListPatch{Shared: library.To(shared)})).ShareID
	}
	first := share(true)
	if first == nil || *first == list.ID || *share(true) != *first {
		t.Fatalf("share ID = %v", first)
	}
	// Other changes keep the link.
	renamed := must[library.List](t)(f.store.UpdateList(t.Context(), f.user, list.ID, library.ListPatch{Name: library.To("Ours"), Description: library.Change[string]{Set: true}}))
	if renamed.Name != "Ours" || renamed.Description != nil || *renamed.ShareID != *first {
		t.Fatalf("renamed = %+v", renamed)
	}
	if shared := must[library.List](t)(f.store.SharedList(t.Context(), *first)); shared.ID != list.ID || shared.UserID != f.user {
		t.Fatalf("shared = %+v", shared)
	}
	if share(false) != nil {
		t.Fatal("list is still shared")
	}
	_, err := f.store.SharedList(t.Context(), *first)
	assertIs(t, err, library.ErrListNotFound)
	if second := share(true); *second == *first {
		t.Fatal("the old link works again")
	}
	_, err = f.store.SharedList(t.Context(), *first)
	assertIs(t, err, library.ErrListNotFound)
	_, err = f.store.SharedList(t.Context(), list.ID)
	assertIs(t, err, library.ErrListNotFound)
}

func TestListLimitsAndValidation(t *testing.T) {
	f := newFixture(t)
	game, inactive := f.game(t, "Active", true), f.game(t, "Inactive", false)
	for name, request := range map[string]library.NewList{
		"no name":           {},
		"blank name":        {Name: "  "},
		"long name":         {Name: strings.Repeat("ä", library.MaxListNameLength+1)},
		"empty description": {Name: "Fine", Description: ptr("")},
		"unknown game":      {Name: "Fine", GameID: ptr("00000000-0000-4000-8000-000000000000")},
		"inactive game":     {Name: "Fine", GameID: &inactive},
		"bad game":          {Name: "Fine", GameID: ptr("x")},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := f.store.CreateList(t.Context(), f.user, request)
			assertIs(t, err, library.ErrInvalid)
		})
	}
	if lists := f.count(t, `SELECT count(*) FROM game_lists`); lists != 0 {
		t.Fatalf("lists after failures = %d", lists)
	}
	list := must[library.List](t)(f.store.CreateList(t.Context(), f.user, library.NewList{Name: strings.Repeat("ä", library.MaxListNameLength), GameID: &game}))
	_, err := f.store.UpdateList(t.Context(), f.user, list.ID, library.ListPatch{})
	assertIs(t, err, library.ErrInvalid)
	for name, patch := range map[string]library.ListItemPatch{
		"empty":         {},
		"empty note":    {Note: library.To("")},
		"long note":     {Note: library.To(strings.Repeat("a", library.MaxListNoteLength+1))},
		"no position":   {Position: library.Change[int]{Set: true}},
		"position zero": {Position: library.To(0)},
		"far position":  {Position: library.To(library.MaxListGames + 1)},
	} {
		t.Run(name, func(t *testing.T) {
			assertIs(t, f.store.UpdateListItem(t.Context(), f.user, list.ID, game, patch), library.ErrInvalid)
		})
	}
	assertIs(t, f.store.UpdateListItem(t.Context(), f.user, list.ID, inactive, library.ListItemPatch{Position: library.To(1)}), library.ErrListNotFound)

	f.exec(t, `INSERT INTO games (title, kind) SELECT 'Filler', 'game' FROM generate_series(2, $1::integer)`, library.MaxListGames)
	f.exec(t, `INSERT INTO game_list_items (list_id, game_id, position) SELECT $1, id, 5 FROM games WHERE title = 'Filler'`, list.ID)
	assertIs(t, f.store.AddToList(t.Context(), f.user, list.ID, f.game(t, "One too many", true)), library.ErrInvalid)
	if err := f.store.AddToList(t.Context(), f.user, list.ID, game); err != nil {
		t.Fatalf("a game that is already on a full list: %v", err)
	}
	f.exec(t, `INSERT INTO game_lists (user_id, name) SELECT $1, 'Filler' FROM generate_series(2, $2::integer)`, f.user, library.MaxLists)
	_, err = f.store.CreateList(t.Context(), f.user, library.NewList{Name: "One too many"})
	assertIs(t, err, library.ErrInvalid)
	must[library.List](t)(f.store.CreateList(t.Context(), f.other, library.NewList{Name: "Another user"}))
}
