package httpapi

import (
	"bytes"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const unknownID = "00000000-0000-4000-8000-000000000000"

func TestListRoutesThroughPostgreSQL(t *testing.T) {
	f := newRouteFixture(t)
	games := decode[gamePageDTO](t, f.get("/games?query=witcher")).Items
	first, second := games[0].Game.ID, games[1].Game.ID
	created := f.send(f.token, http.MethodPost, "/lists", `{"name":"Top 10","ranked":true,"gameId":"`+first+`"}`)
	assertEqual(t, "create status", created.Code, http.StatusCreated)
	created.Code = http.StatusOK
	list := decode[listDTO](t, created)
	path := "/lists/" + list.ID
	assertEqual(t, "add status", f.send(f.token, http.MethodPut, path+"/games/"+second, "").Code, http.StatusNoContent)
	assertEqual(t, "move status", f.send(f.token, http.MethodPatch, path+"/games/"+second, `{"position":1,"note":"Klassiker"}`).Code, http.StatusNoContent)
	f.send(f.token, http.MethodPatch, "/library/"+second, `{"status":"completed","note":"private"}`)

	list = decode[listDTO](t, f.get(path))
	if len(list.Items) != 2 || list.Items[0].Game.ID != second || *list.Items[0].Note != "Klassiker" ||
		list.Items[0].LibraryEntry.Status != "completed" || list.Items[1].LibraryEntry != nil {
		t.Fatalf("list = %+v", list)
	}
	summaries := decode[map[string][]listSummaryDTO](t, f.get("/lists?gameId="+first))["items"]
	if noted := decode[map[string][]listSummaryDTO](t, f.get("/lists?gameId="+second))["items"]; !noted[0].HasNote || summaries[0].HasNote {
		t.Fatalf("notes = %+v, %+v", noted, summaries)
	}
	if len(summaries) != 1 || summaries[0].Games != 2 || summaries[0].Completed != 1 || !summaries[0].HasGame || summaries[0].CoverURLs == nil {
		t.Fatalf("summaries = %+v", summaries)
	}
	f.testSharedList(t, path, first)

	assertEqual(t, "remove status", f.send(f.token, http.MethodDelete, path+"/games/"+first, "").Code, http.StatusNoContent)
	assertEqual(t, "games left", len(decode[listDTO](t, f.get(path)).Items), 1)
	assertEqual(t, "delete status", f.send(f.token, http.MethodDelete, path, "").Code, http.StatusNoContent)
	assertError(t, f.get(path), http.StatusNotFound, "not_found")
	for _, request := range [][3]string{
		{http.MethodGet, "/lists?gameId=", ""},
		{http.MethodGet, "/lists?sort=name", ""},
		{http.MethodGet, "/lists/x", ""},
		{http.MethodPost, "/lists", `{"name":""}`},
		{http.MethodPost, "/lists", `{"name":"A","shareId":"x"}`},
		{http.MethodPatch, path, `{"name":null}`},
		{http.MethodPatch, path, `{"shared":null}`},
		{http.MethodPatch, path, `[]`},
		{http.MethodPut, path + "/games/x", ""},
		{http.MethodPatch, path + "/games/" + first, `{"position":"first"}`},
		{http.MethodGet, "/shared-lists/x", ""},
	} {
		assertError(t, f.send(f.token, request[0], request[1], request[2]), http.StatusBadRequest, "invalid_request")
	}
}

// testSharedList reads the list as its owner, as another user and without an account.
func (f *routeFixture) testSharedList(t *testing.T, path, game string) {
	other := f.clerk.SessionToken(t, "user_second")
	assertError(t, f.send(other, http.MethodGet, path, ""), http.StatusNotFound, "not_found")
	shareID := *decode[listDTO](t, f.send(f.token, http.MethodPatch, path, `{"shared":true}`)).ShareID
	f.send(other, http.MethodPatch, "/library/"+game, `{"status":"playing"}`)

	anonymous := f.send("", http.MethodGet, "/shared-lists/"+shareID, "")
	if strings.Contains(anonymous.Body.String(), "private") || strings.Contains(anonymous.Body.String(), path[len("/lists/"):]) {
		t.Fatalf("the shared list tells about its owner: %s", anonymous.Body)
	}
	visitor := decode[sharedListDTO](t, anonymous)
	if visitor.Name != "Top 10" || !visitor.Ranked || visitor.OwnListID != nil || len(visitor.Items) != 2 || visitor.Items[0].LibraryEntry != nil {
		t.Fatalf("visitor = %+v", visitor)
	}
	reader := decode[sharedListDTO](t, f.send(other, http.MethodGet, "/shared-lists/"+shareID, ""))
	if reader.OwnListID != nil || reader.Items[0].LibraryEntry != nil || reader.Items[1].LibraryEntry.Status != "playing" {
		t.Fatalf("reader = %+v", reader)
	}
	if owner := decode[sharedListDTO](t, f.get("/shared-lists/"+shareID)); owner.OwnListID == nil || path != "/lists/"+*owner.OwnListID {
		t.Fatalf("owner = %+v", owner)
	}
	assertError(t, f.send("forged.token.value", http.MethodGet, "/shared-lists/"+shareID, ""), http.StatusUnauthorized, "unauthorized")
	f.send(f.token, http.MethodPatch, path, `{"shared":false}`)
	assertError(t, f.send("", http.MethodGet, "/shared-lists/"+shareID, ""), http.StatusNotFound, "not_found")
}

func TestOnlyReadingASharedListNeedsNoToken(t *testing.T) {
	var logged bytes.Buffer
	deps := testDependencies(&fakeCatalog{})
	deps.Logger = slog.New(slog.NewJSONHandler(&logged, nil))
	handler := NewHandler(deps)
	response := serveAs(handler, "", http.MethodGet, "/shared-lists/"+unknownID, "")
	assertEqual(t, "status", response.Code, http.StatusOK)
	assertEqual(t, "cache", response.Header().Get("Cache-Control"), "no-store")
	if strings.Contains(logged.String(), unknownID) || !strings.Contains(logged.String(), "/shared-lists/{shareId}") {
		t.Fatalf("log = %s", &logged)
	}
	for _, route := range [][2]string{
		{http.MethodDelete, "/shared-lists/" + unknownID}, {http.MethodGet, "/shared-lists"}, {http.MethodGet, "/lists"},
		{http.MethodGet, "/lists/" + unknownID}, {http.MethodPost, "/lists"},
	} {
		assertError(t, serveAs(handler, "", route[0], route[1], ""), http.StatusUnauthorized, "unauthorized")
	}
	request := httptest.NewRequest(http.MethodGet, "/shared-lists/"+unknownID, nil)
	request.Header.Set("Authorization", "")
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	assertError(t, response, http.StatusUnauthorized, "unauthorized")
}
