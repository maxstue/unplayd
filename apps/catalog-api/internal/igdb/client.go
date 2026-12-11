package igdb

import (
	"container/list"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/maxstue/unplayd/apps/catalog-api/internal/catalog"
)

const (
	source           = "igdb"
	defaultAPIURL    = "https://api.igdb.com/v4"
	defaultTokenURL  = "https://id.twitch.tv/oauth2/token"
	coverURLPrefix   = "https://images.igdb.com/igdb/image/upload/t_cover_big/"
	gameFields       = "name,cover.image_id,platforms.name,game_type,parent_game,version_parent,updated_at"
	maxResultLimit   = 500
	maxAttempts      = 3
	maxRetryAfter    = 5 * time.Second
	maxResponseBytes = 1 << 20
	// IGDB allows four requests per second and eight open requests per client.
	requestInterval = 250 * time.Millisecond
	maxOpenRequests = 8
	// Tokens are renewed this long before Twitch reports their expiry.
	tokenRenewalMargin = time.Minute
	// providerCallMessage is the log message of every IGDB call.
	providerCallMessage = "provider call"
)

var (
	// ErrUnavailable marks transient IGDB failures that persisted through all retries.
	ErrUnavailable = errors.New("igdb unavailable")
	// ErrRejected marks requests IGDB refused permanently, including rejected credentials.
	ErrRejected    = errors.New("igdb rejected the request")
	ErrCredentials = fmt.Errorf("%w: credentials rejected", ErrRejected)

	imageIDPattern = regexp.MustCompile(`^[a-z0-9]{1,64}$`)

	// gameTypes maps IGDB game type IDs to catalog kinds. Editions are not a
	// game type; IGDB marks them with version_parent instead.
	gameTypes = map[int64]catalog.Kind{
		0: catalog.KindGame, 1: catalog.KindDLC, 2: catalog.KindExpansion, 3: catalog.KindBundle,
		4: catalog.KindStandaloneExpansion, 5: catalog.KindMod, 6: catalog.KindEpisode, 7: catalog.KindSeason,
		8: catalog.KindRemake, 9: catalog.KindRemaster, 10: catalog.KindExpandedGame, 11: catalog.KindPort,
		12: catalog.KindFork, 13: catalog.KindPack, 14: catalog.KindUpdate,
	}
)

// Client calls IGDB with cached app tokens, client-side rate limits and
// bounded retries for transient failures.
type Client struct {
	config     Config
	http       *http.Client
	apiURL     string
	tokenURL   string
	timeout    time.Duration
	retryDelay time.Duration
	rate       *limiter
	now        func() time.Time
	logger     *slog.Logger

	// tokenLock is a context-aware mutex guarding token and tokenExpiry.
	tokenLock   chan struct{}
	token       string
	tokenExpiry time.Time
}

// NewClient returns a client for enabled IGDB configuration.
func NewClient(config Config) (*Client, error) {
	if !config.Enabled() {
		return nil, errors.New("IGDB integration is not configured")
	}
	return &Client{
		config:     config,
		http:       &http.Client{},
		apiURL:     defaultAPIURL,
		tokenURL:   defaultTokenURL,
		timeout:    5 * time.Second,
		retryDelay: 250 * time.Millisecond,
		rate:       &limiter{interval: requestInterval, maxOpen: maxOpenRequests},
		now:        time.Now,
		logger:     slog.Default(),
		tokenLock:  make(chan struct{}, 1),
	}, nil
}

// Search returns games of every kind whose title matches query, narrowed by filter.
func (c *Client) Search(ctx context.Context, query string, filter catalog.SearchFilter, limit int) ([]catalog.SourceGame, error) {
	query = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, strings.TrimSpace(query))
	if query == "" || limit < 1 || limit > maxResultLimit {
		return nil, fmt.Errorf("%w: search requires a query and a limit between 1 and %d", ErrRejected, maxResultLimit)
	}
	escaped := strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(query)
	where, err := filterCondition(filter)
	if err != nil {
		return nil, err
	}
	return c.games(ctx, "search", fmt.Sprintf(`search "%s"; fields %s;%s limit %d;`, escaped, gameFields, where, limit))
}

// filterCondition translates filter into an Apicalypse where clause, or "" for
// no filter. Parents are games without version_parent and parent_game.
func filterCondition(filter catalog.SearchFilter) (string, error) {
	var conditions, types []string
	if filter.Parents {
		conditions = append(conditions, "(version_parent = null & parent_game = null)")
	}
	for _, kind := range filter.Kinds {
		if kind == catalog.KindEdition {
			conditions = append(conditions, "version_parent != null")
			continue
		}
		id, ok := gameTypeID(kind)
		if !ok {
			return "", fmt.Errorf("%w: unsupported kind %q", ErrRejected, kind)
		}
		types = append(types, strconv.FormatInt(id, 10))
	}
	if len(types) > 0 {
		conditions = append(conditions, fmt.Sprintf("(version_parent = null & game_type = (%s))", strings.Join(types, ",")))
	}
	if len(conditions) == 0 {
		return "", nil
	}
	return " where " + strings.Join(conditions, " | ") + ";", nil
}

func gameTypeID(kind catalog.Kind) (int64, bool) {
	for id, candidate := range gameTypes {
		if candidate == kind {
			return id, true
		}
	}
	return 0, false
}

// Games returns details for the given IGDB game IDs. Unknown IDs are omitted.
func (c *Client) Games(ctx context.Context, externalIDs []string) ([]catalog.SourceGame, error) {
	if err := validateIDs(externalIDs); err != nil {
		return nil, err
	}
	return c.games(ctx, "details", fmt.Sprintf(`fields %s; where id = (%s); limit %d;`, gameFields, strings.Join(externalIDs, ","), len(externalIDs)))
}

// Children returns editions, add-ons and other games whose direct parent is one
// of parentIDs, up to IGDB's per-request limit, in one request.
func (c *Client) Children(ctx context.Context, parentIDs []string) ([]catalog.SourceGame, error) {
	if err := validateIDs(parentIDs); err != nil {
		return nil, err
	}
	ids := strings.Join(parentIDs, ",")
	return c.games(ctx, "children", fmt.Sprintf(`fields %s; where parent_game = (%s) | version_parent = (%s); sort id asc; limit %d;`,
		gameFields, ids, ids, maxResultLimit))
}

// UpdatedAt returns when IGDB last changed each of the given games, in one
// request that loads no other fields. Unknown IDs are omitted.
func (c *Client) UpdatedAt(ctx context.Context, externalIDs []string) (map[string]time.Time, error) {
	if err := validateIDs(externalIDs); err != nil {
		return nil, err
	}
	body, err := c.post(ctx, c.apiURL+"/games", "updated_at", fmt.Sprintf(`fields updated_at; where id = (%s); limit %d;`,
		strings.Join(externalIDs, ","), len(externalIDs)))
	if err != nil {
		return nil, err
	}
	var found []struct {
		ID        int64 `json:"id"`
		UpdatedAt int64 `json:"updated_at"`
	}
	if err := json.Unmarshal(body, &found); err != nil || found == nil {
		return nil, fmt.Errorf("%w: malformed games response", ErrUnavailable)
	}
	updated := make(map[string]time.Time, len(found))
	for _, game := range found {
		if game.ID > 0 {
			updated[strconv.FormatInt(game.ID, 10)] = time.Unix(game.UpdatedAt, 0).UTC()
		}
	}
	return updated, nil
}

func validateIDs(ids []string) error {
	if len(ids) < 1 || len(ids) > maxResultLimit {
		return fmt.Errorf("%w: requests require 1 to %d IDs", ErrRejected, maxResultLimit)
	}
	for _, id := range ids {
		if value, err := strconv.ParseUint(id, 10, 63); err != nil || value == 0 || strconv.FormatUint(value, 10) != id {
			return fmt.Errorf("%w: IGDB IDs must be positive integers", ErrRejected)
		}
	}
	return nil
}

type igdbGame struct {
	ID            int64  `json:"id"`
	Name          string `json:"name"`
	GameType      *int64 `json:"game_type"`
	ParentGame    int64  `json:"parent_game"`
	VersionParent int64  `json:"version_parent"`
	UpdatedAt     int64  `json:"updated_at"`
	Cover         *struct {
		ImageID string `json:"image_id"`
	} `json:"cover"`
	Platforms []struct {
		ID   int64  `json:"id"`
		Name string `json:"name"`
	} `json:"platforms"`
}

func (c *Client) games(ctx context.Context, operation, query string) ([]catalog.SourceGame, error) {
	body, err := c.post(ctx, c.apiURL+"/games", operation, query)
	if err != nil {
		return nil, err
	}
	var found []igdbGame
	if err := json.Unmarshal(body, &found); err != nil || found == nil {
		return nil, fmt.Errorf("%w: malformed games response", ErrUnavailable)
	}
	games := make([]catalog.SourceGame, 0, len(found))
	for _, game := range found {
		mapped, ok := mapGame(game)
		if ok {
			games = append(games, mapped)
		}
	}
	if len(found) > 0 && len(games) == 0 {
		return nil, fmt.Errorf("%w: invalid games in provider response", ErrUnavailable)
	}
	return games, nil
}

// mapGame skips entries the catalog cannot store and drops invalid optional data.
// version_parent takes precedence over parent_game and marks an edition, even
// when IGDB types the edition as a bundle. Unknown game types count as games.
func mapGame(game igdbGame) (catalog.SourceGame, bool) {
	title := strings.TrimSpace(game.Name)
	if game.ID <= 0 || title == "" {
		return catalog.SourceGame{}, false
	}
	mapped := catalog.SourceGame{
		Source: source, ExternalID: strconv.FormatInt(game.ID, 10), Title: title,
		Kind: catalog.KindGame, Platforms: []catalog.SourcePlatform{},
	}
	if game.GameType != nil {
		if kind, ok := gameTypes[*game.GameType]; ok {
			mapped.Kind = kind
		}
	}
	parent := game.ParentGame
	if game.VersionParent > 0 && game.VersionParent != game.ID {
		parent, mapped.Kind = game.VersionParent, catalog.KindEdition
	}
	if parent > 0 && parent != game.ID {
		mapped.ParentExternalID = strconv.FormatInt(parent, 10)
	}
	mapped.SourceUpdatedAt = unixTime(game.UpdatedAt)
	if game.Cover != nil && imageIDPattern.MatchString(game.Cover.ImageID) {
		mapped.CoverURL = coverURLPrefix + game.Cover.ImageID + ".jpg"
	}
	for _, platform := range game.Platforms {
		if name := strings.TrimSpace(platform.Name); platform.ID > 0 && name != "" {
			mapped.Platforms = append(mapped.Platforms, catalog.SourcePlatform{ExternalID: strconv.FormatInt(platform.ID, 10), Name: name})
		}
	}
	return mapped, true
}

// unixTime converts an IGDB timestamp; missing values become the zero time.
func unixTime(seconds int64) time.Time {
	if seconds <= 0 {
		return time.Time{}
	}
	return time.Unix(seconds, 0).UTC()
}

// post sends an Apicalypse query and writes one log entry per call with its
// duration, attempts, last HTTP status and outcome. The query is left out
// because it carries user search text.
func (c *Client) post(ctx context.Context, endpoint, operation, query string) ([]byte, error) {
	started := time.Now()
	call := providerCall{}
	body, err := c.postWithRetries(ctx, endpoint, query, &call)
	logger := c.logger
	if logger == nil {
		logger = slog.Default()
	}
	attrs := []any{"provider", source, "endpoint", strings.TrimPrefix(endpoint, c.apiURL),
		"operation", operation, "attempts", call.attempts, "httpAttempts", call.httpAttempts,
		"status", call.status, "durationMs", time.Since(started).Milliseconds(),
		"backgroundRefresh", catalog.IsBackgroundRefresh(ctx),
		"rateLimitWaitMs", call.rateLimitWait.Milliseconds(), "httpDurationMs", call.httpDuration.Milliseconds()}
	switch {
	case err == nil:
		logger.InfoContext(ctx, providerCallMessage, append(attrs, "outcome", "ok")...)
	case ctx.Err() != nil:
		logger.InfoContext(ctx, providerCallMessage, append(attrs, "outcome", "cancelled")...)
	default:
		logger.WarnContext(ctx, providerCallMessage, append(attrs, "outcome", callOutcome(err), "error", err.Error())...)
	}
	return body, err
}

// providerCall collects what post logs about a call.
type providerCall struct {
	attempts      int
	httpAttempts  int
	rateLimitWait time.Duration
	httpDuration  time.Duration
	// status is the last HTTP status IGDB answered with, 0 without any answer.
	status int
}

// callOutcome classifies a failed provider call for logs.
func callOutcome(err error) string {
	switch {
	case errors.Is(err, ErrCredentials):
		return "credentials"
	case errors.Is(err, ErrRejected):
		return "rejected"
	default:
		return "unavailable"
	}
}

// postWithRetries sends an Apicalypse query, retrying transient failures and
// renewing a rejected token once. Cancellation of ctx stops immediately.
func (c *Client) postWithRetries(ctx context.Context, endpoint, query string, call *providerCall) ([]byte, error) {
	renewed := false
	for attempt := 1; ; attempt++ {
		call.attempts++
		token, err := c.accessToken(ctx)
		var body []byte
		var status int
		var retryAfter time.Duration
		if err == nil {
			status, body, retryAfter, err = c.send(ctx, endpoint, query, token, call)
		}
		if status != 0 {
			call.status = status
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		switch {
		case errors.Is(err, ErrRejected):
			return nil, err
		case err == nil && status == http.StatusOK:
			return body, nil
		case err == nil && status == http.StatusUnauthorized && !renewed:
			c.invalidate(token)
			renewed = true
			attempt--
			continue
		case err == nil && (status == http.StatusUnauthorized || status == http.StatusForbidden):
			return nil, ErrCredentials
		case err == nil && status != http.StatusTooManyRequests && status < http.StatusInternalServerError:
			return nil, fmt.Errorf("%w: status %d", ErrRejected, status)
		}
		if attempt == maxAttempts {
			if err == nil {
				err = fmt.Errorf("status %d", status)
			}
			return nil, fmt.Errorf("%w after %d attempts: %v", ErrUnavailable, attempt, err)
		}
		if err := sleep(ctx, c.backoff(attempt, retryAfter)); err != nil {
			return nil, err
		}
	}
}

func (c *Client) send(ctx context.Context, endpoint, query, token string, call *providerCall) (int, []byte, time.Duration, error) {
	waitStarted := time.Now()
	err := c.rate.acquire(ctx, catalog.IsBackgroundRefresh(ctx))
	call.rateLimitWait += time.Since(waitStarted)
	if err != nil {
		return 0, nil, 0, err
	}
	defer c.rate.release()
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(query))
	if err != nil {
		return 0, nil, 0, fmt.Errorf("%w: invalid request", ErrRejected)
	}
	request.Header.Set("Client-ID", c.config.clientID)
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("Accept", "application/json")
	request.Header.Set("Content-Type", "text/plain")
	call.httpAttempts++
	httpStarted := time.Now()
	status, body, header, err := c.do(request)
	call.httpDuration += time.Since(httpStarted)
	if err != nil {
		return 0, nil, 0, err
	}
	return status, body, parseRetryAfter(header.Get("Retry-After")), nil
}

type tokenResponse struct {
	AccessToken string `json:"access_token"`
	ExpiresIn   int64  `json:"expires_in"`
}

// accessToken returns a cached app token or obtains one via the client credentials grant.
func (c *Client) accessToken(ctx context.Context) (string, error) {
	if err := acquire(ctx, c.tokenLock); err != nil {
		return "", err
	}
	defer func() { <-c.tokenLock }()
	if c.token != "" && c.now().Before(c.tokenExpiry) {
		return c.token, nil
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()
	// Credentials travel in the form body so they never appear in URLs or URL errors.
	form := url.Values{"client_id": {c.config.clientID}, "client_secret": {c.config.clientSecret}, "grant_type": {"client_credentials"}}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, c.tokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return "", fmt.Errorf("%w: invalid token request", ErrRejected)
	}
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	request.Header.Set("Accept", "application/json")
	status, body, _, err := c.do(request)
	switch {
	case err != nil:
		return "", fmt.Errorf("token request: %w", err)
	case status == http.StatusTooManyRequests || status >= http.StatusInternalServerError:
		return "", fmt.Errorf("token request status %d", status)
	case status == http.StatusBadRequest || status == http.StatusUnauthorized || status == http.StatusForbidden:
		return "", fmt.Errorf("%w: token request status %d", ErrCredentials, status)
	case status != http.StatusOK:
		return "", fmt.Errorf("%w: token request status %d", ErrRejected, status)
	}
	var token tokenResponse
	if err := json.Unmarshal(body, &token); err != nil || !validCredential(token.AccessToken) || token.ExpiresIn <= 0 {
		return "", fmt.Errorf("%w: malformed token response", ErrUnavailable)
	}
	lifetime := time.Duration(token.ExpiresIn) * time.Second
	if lifetime > 2*tokenRenewalMargin {
		lifetime -= tokenRenewalMargin
	} else {
		lifetime /= 2
	}
	c.token, c.tokenExpiry = token.AccessToken, c.now().Add(lifetime)
	return c.token, nil
}

func (c *Client) invalidate(token string) {
	c.tokenLock <- struct{}{}
	defer func() { <-c.tokenLock }()
	if c.token == token {
		c.token = ""
	}
}

// do executes request and reads a bounded body. Transport errors are reported
// without the request URL or headers.
func (c *Client) do(request *http.Request) (int, []byte, http.Header, error) {
	response, err := c.http.Do(request)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return 0, nil, nil, errors.New("request timed out")
		}
		return 0, nil, nil, errors.New("request failed")
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, maxResponseBytes+1))
	if err != nil {
		return 0, nil, nil, errors.New("reading response failed")
	}
	if len(body) > maxResponseBytes {
		return 0, nil, nil, fmt.Errorf("%w: response exceeds %d bytes", ErrUnavailable, maxResponseBytes)
	}
	return response.StatusCode, body, response.Header, nil
}

func (c *Client) backoff(attempt int, retryAfter time.Duration) time.Duration {
	if retryAfter > 0 {
		return min(retryAfter, maxRetryAfter)
	}
	delay := c.retryDelay << (attempt - 1)
	return delay + rand.N(delay/2+1)
}

func parseRetryAfter(value string) time.Duration {
	seconds, err := strconv.Atoi(value)
	if err != nil || seconds <= 0 {
		return 0
	}
	return min(time.Duration(seconds)*time.Second, maxRetryAfter)
}

func acquire(ctx context.Context, slots chan struct{}) error {
	select {
	case slots <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func sleep(ctx context.Context, delay time.Duration) error {
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-timer.C:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// limiter shares the request rate and open-request limit across all calls.
// Foreground calls take the next available slot before background refreshes.
type limiter struct {
	mu         sync.Mutex
	next       time.Time
	interval   time.Duration
	maxOpen    int
	open       int
	foreground list.List
	background list.List
	changed    chan struct{}
}

func (l *limiter) acquire(ctx context.Context, background bool) error {
	l.mu.Lock()
	queue := &l.foreground
	if background {
		queue = &l.background
	}
	waiter := queue.PushBack(nil)
	for {
		if err := ctx.Err(); err != nil {
			queue.Remove(waiter)
			l.notify()
			l.mu.Unlock()
			return err
		}
		var timer *time.Timer
		var ready <-chan time.Time
		if l.open < l.maxOpen && queue.Front() == waiter && (!background || l.foreground.Len() == 0) {
			now := time.Now()
			if !now.Before(l.next) {
				queue.Remove(waiter)
				l.open++
				l.next = now.Add(l.interval)
				l.notify()
				l.mu.Unlock()
				return nil
			}
			timer = time.NewTimer(l.next.Sub(now))
			ready = timer.C
		}
		if l.changed == nil {
			l.changed = make(chan struct{})
		}
		changed := l.changed
		l.mu.Unlock()
		select {
		case <-ctx.Done():
		case <-changed:
		case <-ready:
		}
		if timer != nil {
			timer.Stop()
		}
		l.mu.Lock()
	}
}

func (l *limiter) release() {
	l.mu.Lock()
	l.open--
	l.notify()
	l.mu.Unlock()
}

// notify wakes waiters to recheck their position and capacity. The caller holds mu.
func (l *limiter) notify() {
	if l.changed != nil {
		close(l.changed)
		l.changed = nil
	}
}
