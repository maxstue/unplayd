package httpapi

import (
	"net/http"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/library"
)

type listInfoDTO struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Description *string   `json:"description"`
	Ranked      bool      `json:"ranked"`
	ShareID     *string   `json:"shareId"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

type listSummaryDTO struct {
	listInfoDTO
	Games     int      `json:"games"`
	Completed int      `json:"completed"`
	CoverURLs []string `json:"coverUrls"`
	HasGame   bool     `json:"hasGame"`
	HasNote   bool     `json:"hasNote"`
}

type listDTO struct {
	listInfoDTO
	Items []listItemDTO `json:"items"`
}

type listItemDTO struct {
	Game libraryGameDTO `json:"game"`
	Note *string        `json:"note"`
	// LibraryEntry is the reader's own entry, never the owner's.
	LibraryEntry *libraryEntryDTO `json:"libraryEntry"`
}

// sharedListDTO tells nothing about the owner.
type sharedListDTO struct {
	Name        string  `json:"name"`
	Description *string `json:"description"`
	Ranked      bool    `json:"ranked"`
	// OwnListID is only set for the owner.
	OwnListID *string       `json:"ownListId"`
	Items     []listItemDTO `json:"items"`
}

type createListDTO struct {
	Name        string  `json:"name"`
	Description *string `json:"description"`
	Ranked      bool    `json:"ranked"`
	GameID      *string `json:"gameId"`
}

type patchListDTO struct {
	Name        nullable[string] `json:"name"`
	Description nullable[string] `json:"description"`
	Ranked      nullable[bool]   `json:"ranked"`
	Shared      nullable[bool]   `json:"shared"`
}

type patchListItemDTO struct {
	Note     nullable[string] `json:"note"`
	Position nullable[int]    `json:"position"`
}

func (a api) lists(w http.ResponseWriter, r *http.Request) {
	values, message := singleValues(r.URL.RawQuery, "gameId")
	if message == "" && values.Has("gameId") && values.Get("gameId") == "" {
		message = "gameId must not be empty."
	}
	if message != "" {
		writeError(w, r, http.StatusBadRequest, "invalid_request", message)
		return
	}
	lists, err := a.library.Lists(r.Context(), currentUser(r).ID, values.Get("gameId"))
	if err != nil {
		a.fail(w, r, err)
		return
	}
	items := make([]listSummaryDTO, len(lists))
	for index, list := range lists {
		items[index] = listSummaryDTO{listInfoDTO(list.ListInfo), list.Games, list.Completed, list.CoverURLs, list.HasGame, list.HasNote}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (a api) createList(w http.ResponseWriter, r *http.Request) {
	var body createListDTO
	if message := decodeJSON(r, &body); message != "" {
		writeError(w, r, http.StatusBadRequest, "invalid_request", message)
		return
	}
	list, err := a.library.CreateList(r.Context(), currentUser(r).ID, library.NewList(body))
	a.writeList(w, r, http.StatusCreated, list, err)
}

func (a api) list(w http.ResponseWriter, r *http.Request) {
	list, err := a.library.GameList(r.Context(), currentUser(r).ID, r.PathValue("listId"))
	if err == nil {
		a.games.QueueChecks(r.Context(), listedGameIDs(list)...)
	}
	a.writeList(w, r, http.StatusOK, list, err)
}

func (a api) updateList(w http.ResponseWriter, r *http.Request) {
	var body patchListDTO
	if message := decodeJSON(r, &body); message != "" {
		writeError(w, r, http.StatusBadRequest, "invalid_request", message)
		return
	}
	list, err := a.library.UpdateList(r.Context(), currentUser(r).ID, r.PathValue("listId"), library.ListPatch{
		Name: body.Name.Change, Description: body.Description.Change, Ranked: body.Ranked.Change, Shared: body.Shared.Change,
	})
	a.writeList(w, r, http.StatusOK, list, err)
}

func (a api) writeList(w http.ResponseWriter, r *http.Request, status int, list library.List, err error) {
	if err != nil {
		a.fail(w, r, err)
		return
	}
	items, err := a.listItems(r, list)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	writeJSON(w, status, listDTO{listInfoDTO(list.ListInfo), items})
}

// sharedList answers everyone who knows the link, signed in or not.
func (a api) sharedList(w http.ResponseWriter, r *http.Request) {
	list, err := a.library.SharedList(r.Context(), r.PathValue("shareId"))
	if err != nil {
		a.fail(w, r, err)
		return
	}
	items, err := a.listItems(r, list)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	body := sharedListDTO{Name: list.Name, Description: list.Description, Ranked: list.Ranked, Items: items}
	if currentUser(r).ID == list.UserID {
		body.OwnListID = &list.ID
	}
	writeJSON(w, http.StatusOK, body)
}

func listedGameIDs(list library.List) []string {
	ids := make([]string, len(list.Items))
	for index, item := range list.Items {
		ids[index] = item.Game.ID
	}
	return ids
}

// listItems adds the reader's library entries to the games of a list. Readers
// without an account have none.
func (a api) listItems(r *http.Request, list library.List) ([]listItemDTO, error) {
	entries := map[string]library.Entry{}
	if user := currentUser(r); user.ID != "" {
		var err error
		if entries, err = a.library.ForGames(r.Context(), user.ID, listedGameIDs(list)); err != nil {
			return nil, err
		}
	}
	items := make([]listItemDTO, len(list.Items))
	for index, item := range list.Items {
		items[index] = listItemDTO{Game: newLibraryGameDTO(item.Game), Note: item.Note, LibraryEntry: embeddedEntry(entries, item.Game.ID)}
	}
	return items, nil
}

func (a api) deleteList(w http.ResponseWriter, r *http.Request) {
	a.noContent(w, r, a.library.DeleteList(r.Context(), currentUser(r).ID, r.PathValue("listId")))
}

func (a api) addToList(w http.ResponseWriter, r *http.Request) {
	a.noContent(w, r, a.library.AddToList(r.Context(), currentUser(r).ID, r.PathValue("listId"), r.PathValue("gameId")))
}

func (a api) updateListItem(w http.ResponseWriter, r *http.Request) {
	var body patchListItemDTO
	if message := decodeJSON(r, &body); message != "" {
		writeError(w, r, http.StatusBadRequest, "invalid_request", message)
		return
	}
	a.noContent(w, r, a.library.UpdateListItem(r.Context(), currentUser(r).ID, r.PathValue("listId"), r.PathValue("gameId"),
		library.ListItemPatch{Note: body.Note.Change, Position: body.Position.Change}))
}

func (a api) removeFromList(w http.ResponseWriter, r *http.Request) {
	a.noContent(w, r, a.library.RemoveFromList(r.Context(), currentUser(r).ID, r.PathValue("listId"), r.PathValue("gameId")))
}

// noContent answers a write that returns nothing.
func (a api) noContent(w http.ResponseWriter, r *http.Request, err error) {
	if err != nil {
		a.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
