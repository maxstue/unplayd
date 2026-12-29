package igdb

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/maxstue/unplayd/apps/api/internal/catalog"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"golang.org/x/oauth2"
	"golang.org/x/oauth2/clientcredentials"
	"golang.org/x/time/rate"
)

const (
	source          = "igdb"
	defaultAPIURL   = "https://api.igdb.com/v4"
	defaultTokenURL = "https://id.twitch.tv/oauth2/token"
	gamesPath       = "/games"
	coverURLPrefix  = "https://images.igdb.com/igdb/image/upload/t_cover_big/"
	// Backdrops fill the width of a page.
	backdropURLPrefix = "https://images.igdb.com/igdb/image/upload/t_1080p/"
	gameFields        = "name,cover.image_id,platforms.name,game_type,parent_game,version_parent,updated_at," +
		"artworks.image_id,artworks.width,artworks.height,artworks.alpha_channel," +
		"screenshots.image_id,screenshots.width,screenshots.height," +
		"first_release_date,release_dates.date,release_dates.date_format,release_dates.updated_at"
	// minBackdropWidth keeps small images from being blown up across the page.
	minBackdropWidth = 1000
	maxResultLimit   = 500
	maxAttempts      = 3
	maxRetryAfter    = 5 * time.Second
	// A response holds up to maxResultLimit games with all their images.
	maxResponseBytes = 8 << 20
	// IGDB allows four requests per second and eight open requests per client.
	requestsPerSecond = 4
	maxOpenRequests   = 8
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
	clientID   string
	http       *http.Client
	apiURL     string
	timeout    time.Duration
	retryDelay time.Duration
	rate       *rate.Limiter
	open       chan struct{}
	logger     *slog.Logger

	credentials clientcredentials.Config
	tokenClient *http.Client
	// mu guards tokens, which caches the app token until shortly before expiry.
	mu     sync.Mutex
	tokens oauth2.TokenSource
}

// NewClient returns a client for the given Twitch application credentials.
func NewClient(clientID, clientSecret string) *Client {
	transport := otelhttp.NewTransport(http.DefaultTransport)
	return &Client{
		clientID:   clientID,
		http:       &http.Client{Transport: transport},
		apiURL:     defaultAPIURL,
		timeout:    5 * time.Second,
		retryDelay: 250 * time.Millisecond,
		rate:       rate.NewLimiter(requestsPerSecond, 1),
		open:       make(chan struct{}, maxOpenRequests),
		logger:     slog.Default(),
		credentials: clientcredentials.Config{
			ClientID: clientID, ClientSecret: clientSecret, TokenURL: defaultTokenURL,
			// Credentials travel in the form body so they never appear in URLs or URL errors.
			AuthStyle: oauth2.AuthStyleInParams,
		},
		tokenClient: &http.Client{Transport: transport, Timeout: 5 * time.Second},
	}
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

// UpdatedAt returns when IGDB last changed each of the given games or one of
// their release dates, in one light request. Unknown IDs are omitted.
func (c *Client) UpdatedAt(ctx context.Context, externalIDs []string) (map[string]time.Time, error) {
	if err := validateIDs(externalIDs); err != nil {
		return nil, err
	}
	body, err := c.post(ctx, c.apiURL+gamesPath, "updated_at", fmt.Sprintf(`fields updated_at,release_dates.updated_at; where id = (%s); limit %d;`,
		strings.Join(externalIDs, ","), len(externalIDs)))
	if err != nil {
		return nil, err
	}
	var found []igdbGame
	if err := json.Unmarshal(body, &found); err != nil || found == nil {
		return nil, fmt.Errorf("%w: malformed games response", ErrUnavailable)
	}
	updated := make(map[string]time.Time, len(found))
	for _, game := range found {
		if game.ID > 0 {
			updated[strconv.FormatInt(game.ID, 10)] = game.changedAt()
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

const (
	// recentWindow and upcomingWindow bound how far releases may be from today.
	// The contract and chartLabels in the web app name both.
	recentWindow   = 60 * 24 * time.Hour
	upcomingWindow = 120 * 24 * time.Hour
	// playingType is the popularity type "Playing": how many people play a game now.
	playingType = 3
	// eroticTheme marks games the charts leave out.
	eroticTheme = 42
	// chartFields adds what charts need to judge a game.
	chartFields = gameFields + ",themes"
	// chartConditions select complete, separately playable games: main games,
	// standalone expansions, remakes, remasters and expanded games.
	chartConditions = "version_parent = null & game_type = (0,4,8,9,10) & cover != null"
	// chartSpares are extra games requested because some are left out afterwards.
	chartSpares = 3
)

// chartGame is a game with the fields only charts read.
type chartGame struct {
	igdbGame
	Themes []int64 `json:"themes"`
}

// releaseDay returns the first release, or zero unless IGDB knows its exact day.
func (g chartGame) releaseDay() time.Time {
	if release := g.release(); release != nil && release.Precision == catalog.PrecisionDay {
		return unixTime(g.FirstReleaseDate)
	}
	return time.Time{}
}

// Chart returns up to limit games of a chart. Release charts hold the
// games most people awaited, only those with an exact release day, sorted by
// that day: the latest first for recent and the next first for upcoming ones.
func (c *Client) Chart(ctx context.Context, chart catalog.Chart, now time.Time, limit int) ([]catalog.SourceChartGame, error) {
	if limit < 1 || limit*chartSpares > maxResultLimit {
		return nil, fmt.Errorf("%w: charts hold 1 to %d games", ErrRejected, maxResultLimit/chartSpares)
	}
	switch chart {
	case catalog.ChartRecent:
		games, err := c.releases(ctx, now.Add(-recentWindow), now, limit)
		slices.SortStableFunc(games, func(a, b catalog.SourceChartGame) int { return b.ReleasedAt.Compare(a.ReleasedAt) })
		return games, err
	case catalog.ChartUpcoming:
		games, err := c.releases(ctx, now, now.Add(upcomingWindow), limit)
		slices.SortStableFunc(games, func(a, b catalog.SourceChartGame) int { return a.ReleasedAt.Compare(b.ReleasedAt) })
		return games, err
	case catalog.ChartPlayed:
		return c.mostPlayed(ctx, limit)
	}
	return nil, fmt.Errorf("%w: unsupported chart %q", ErrRejected, chart)
}

// releases returns the most awaited games released after from and until to,
// the most awaited first.
func (c *Client) releases(ctx context.Context, from, to time.Time, limit int) ([]catalog.SourceChartGame, error) {
	games, err := c.chartGames(ctx, fmt.Sprintf(
		"fields %s; where first_release_date > %d & first_release_date <= %d & hypes > 0 & %s; sort hypes desc; limit %d;",
		chartFields, from.Unix(), to.Unix(), chartConditions, limit*chartSpares))
	if err != nil {
		return nil, err
	}
	games = slices.DeleteFunc(games, func(game catalog.SourceChartGame) bool { return game.ReleasedAt.IsZero() })
	return games[:min(limit, len(games))], nil
}

// mostPlayed returns the games most people play now. IGDB ranks them apart
// from their data, so this takes two requests.
func (c *Client) mostPlayed(ctx context.Context, limit int) ([]catalog.SourceChartGame, error) {
	body, err := c.post(ctx, c.apiURL+"/popularity_primitives", "popularity", fmt.Sprintf(
		"fields game_id; where popularity_type = %d; sort value desc; limit %d;", playingType, limit*chartSpares))
	if err != nil {
		return nil, err
	}
	var ranked []struct {
		GameID int64 `json:"game_id"`
	}
	if err := json.Unmarshal(body, &ranked); err != nil || ranked == nil {
		return nil, fmt.Errorf("%w: malformed popularity response", ErrUnavailable)
	}
	ids := make([]string, 0, len(ranked))
	for _, entry := range ranked {
		if id := strconv.FormatInt(entry.GameID, 10); entry.GameID > 0 && !slices.Contains(ids, id) {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return nil, nil
	}
	games, err := c.chartGames(ctx, fmt.Sprintf("fields %s; where id = (%s) & %s; limit %d;",
		chartFields, strings.Join(ids, ","), chartConditions, len(ids)))
	if err != nil {
		return nil, err
	}
	slices.SortStableFunc(games, func(a, b catalog.SourceChartGame) int {
		return slices.Index(ids, a.ExternalID) - slices.Index(ids, b.ExternalID)
	})
	return games[:min(limit, len(games))], nil
}

// chartGames loads games for a chart and drops those no chart shows.
func (c *Client) chartGames(ctx context.Context, query string) ([]catalog.SourceChartGame, error) {
	body, err := c.post(ctx, c.apiURL+gamesPath, "chart", query)
	if err != nil {
		return nil, err
	}
	var found []chartGame
	if err := json.Unmarshal(body, &found); err != nil || found == nil {
		return nil, fmt.Errorf("%w: malformed games response", ErrUnavailable)
	}
	games := make([]catalog.SourceChartGame, 0, len(found))
	for _, game := range found {
		if mapped, ok := mapGame(game.igdbGame); ok && !slices.Contains(game.Themes, eroticTheme) {
			games = append(games, catalog.SourceChartGame{SourceGame: mapped, ReleasedAt: game.releaseDay()})
		}
	}
	return games, nil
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
	Artworks    []igdbImage `json:"artworks"`
	Screenshots []igdbImage `json:"screenshots"`

	FirstReleaseDate int64         `json:"first_release_date"`
	ReleaseDates     []igdbRelease `json:"release_dates"`
}

type igdbRelease struct {
	Date       int64  `json:"date"`
	DateFormat *int64 `json:"date_format"`
	UpdatedAt  int64  `json:"updated_at"`
}

// precisions are the IGDB date formats from the most to the least exact: a day,
// a month, one of the four quarters and a year. IGDB stores vaguer dates as the
// last day of their period.
var precisions = []struct {
	formats   []int64
	precision catalog.Precision
}{
	{[]int64{0}, catalog.PrecisionDay},
	{[]int64{1}, catalog.PrecisionMonth},
	{[]int64{3, 4, 5, 6}, catalog.PrecisionQuarter},
	{[]int64{2}, catalog.PrecisionYear},
}

// toBeDetermined is the date format of releases without any date.
const toBeDetermined = 7

// release returns the first release as exactly as IGDB knows it, or nil. Only
// the year counts for a date whose format is missing.
func (g igdbGame) release() *catalog.Release {
	if g.FirstReleaseDate <= 0 {
		return nil
	}
	var formats []int64
	for _, release := range g.ReleaseDates {
		if release.Date == g.FirstReleaseDate && release.DateFormat != nil {
			formats = append(formats, *release.DateFormat)
		}
	}
	date := unixTime(g.FirstReleaseDate).Truncate(24 * time.Hour)
	for _, known := range precisions {
		if slices.ContainsFunc(formats, func(format int64) bool { return slices.Contains(known.formats, format) }) {
			return &catalog.Release{Date: date, Precision: known.precision}
		}
	}
	if slices.Contains(formats, toBeDetermined) {
		return nil
	}
	return &catalog.Release{Date: time.Date(date.Year(), time.December, 31, 0, 0, 0, 0, time.UTC), Precision: catalog.PrecisionYear}
}

// changedAt returns when the game or one of its release dates last changed, or
// the zero time. A moved release may leave the game's own update time alone.
func (g igdbGame) changedAt() time.Time {
	latest := g.UpdatedAt
	for _, release := range g.ReleaseDates {
		latest = max(latest, release.UpdatedAt)
	}
	return unixTime(latest)
}

type igdbImage struct {
	ImageID      string `json:"image_id"`
	Width        int    `json:"width"`
	Height       int    `json:"height"`
	AlphaChannel bool   `json:"alpha_channel"`
}

// backdropURL returns the first artwork that can fill a wide page, else the
// first such screenshot, or "". Transparent artworks are mostly logos.
func (g igdbGame) backdropURL() string {
	for _, image := range slices.Concat(g.Artworks, g.Screenshots) {
		wide := image.Width >= minBackdropWidth && image.Width*2 >= image.Height*3
		if wide && !image.AlphaChannel && imageIDPattern.MatchString(image.ImageID) {
			return backdropURLPrefix + image.ImageID + ".jpg"
		}
	}
	return ""
}

func (c *Client) games(ctx context.Context, operation, query string) ([]catalog.SourceGame, error) {
	body, err := c.post(ctx, c.apiURL+gamesPath, operation, query)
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
	mapped.SourceUpdatedAt = game.changedAt()
	if game.Cover != nil && imageIDPattern.MatchString(game.Cover.ImageID) {
		mapped.CoverURL = coverURLPrefix + game.Cover.ImageID + ".jpg"
	}
	mapped.BackdropURL = game.backdropURL()
	mapped.Release = game.release()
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
		"admissionWaitMs", call.admissionWait.Milliseconds(), "httpDurationMs", call.httpDuration.Milliseconds()}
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
	admissionWait time.Duration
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
	err := c.admit(ctx)
	call.admissionWait += time.Since(waitStarted)
	if err != nil {
		return 0, nil, 0, err
	}
	defer func() { <-c.open }()
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(query))
	if err != nil {
		return 0, nil, 0, fmt.Errorf("%w: invalid request", ErrRejected)
	}
	request.Header.Set("Client-ID", c.clientID)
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

// newTokenSource returns a caching source for the app token. It deliberately
// has no request context: the source and its token outlive single requests.
func (c *Client) newTokenSource() oauth2.TokenSource {
	return c.credentials.TokenSource(context.WithValue(context.Background(), oauth2.HTTPClient, c.tokenClient))
}

// accessToken returns the cached app token or obtains one via the client
// credentials grant.
func (c *Client) accessToken(ctx context.Context) (string, error) {
	c.mu.Lock()
	if c.tokens == nil {
		c.tokens = c.newTokenSource()
	}
	tokens := c.tokens
	c.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return "", err
	}
	token, err := tokens.Token()
	var retrieve *oauth2.RetrieveError
	switch {
	case errors.As(err, &retrieve) && retrieve.Response != nil:
		status := retrieve.Response.StatusCode
		switch {
		case status == http.StatusTooManyRequests || status >= http.StatusInternalServerError:
			return "", fmt.Errorf("token request status %d", status)
		case status == http.StatusBadRequest || status == http.StatusUnauthorized || status == http.StatusForbidden:
			return "", fmt.Errorf("%w: token request status %d", ErrCredentials, status)
		}
		return "", fmt.Errorf("%w: token request status %d", ErrRejected, status)
	case err != nil:
		// Transport errors and malformed responses are transient; their text may echo the token URL.
		return "", errors.New("token request failed")
	case token.AccessToken == "":
		return "", errors.New("token response without access token")
	}
	return token.AccessToken, nil
}

// invalidate drops the cached token after IGDB rejected it, unless another
// call already did.
func (c *Client) invalidate(token string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.tokens == nil {
		return
	}
	if current, err := c.tokens.Token(); err != nil || current.AccessToken == token {
		c.tokens = nil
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

// admit waits for an open-request slot and the request rate. Waiting for
// the rate holds the slot, so at most maxOpenRequests calls wait at once.
func (c *Client) admit(ctx context.Context) error {
	select {
	case c.open <- struct{}{}:
	case <-ctx.Done():
		return ctx.Err()
	}
	if err := c.rate.Wait(ctx); err != nil {
		<-c.open
		return err
	}
	return nil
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
