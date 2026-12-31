package catalog

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/maxstue/unplayd/apps/api/internal/catalog/catalogdb"
	"github.com/maxstue/unplayd/apps/api/internal/telemetry"
)

// Chart is one of the provider's lists of notable games.
type Chart string

const (
	// ChartRecent holds the most awaited games released lately, latest first.
	ChartRecent Chart = "recent"
	// ChartUpcoming holds the most awaited games with a fixed release day soon, next first.
	ChartUpcoming Chart = "upcoming"
	// ChartPlayed holds the games most people play right now.
	ChartPlayed Chart = "played"
)

const (
	// maxChartGames is how many games of a chart are stored.
	maxChartGames = 120
	// topChartGames is how many games Charts returns of each chart: enough for
	// an overview once those a user already has are left out.
	topChartGames = 24
)

// chartsKey identifies the chart refresh among the provider refreshes. Search
// keys always contain a separator, so it never collides with one.
const chartsKey = "charts"

var charts = []Chart{ChartRecent, ChartUpcoming, ChartPlayed}

// SourceChartGame is a chart entry as reported by an external provider.
type SourceChartGame struct {
	SourceGame
	// ReleasedAt is the day of the first release, or zero when unknown.
	ReleasedAt time.Time
}

// ChartGame is a stored game of a chart.
type ChartGame struct {
	Game Game
	// ReleasedAt is nil when the release day is unknown.
	ReleasedAt *time.Time
}

// Charts holds the stored charts in provider order.
type Charts struct {
	Games          map[Chart][]ChartGame
	RefreshPending bool
}

// ChartRequest describes a page of one chart. An empty Cursor means the first page.
type ChartRequest struct {
	Chart  Chart
	Limit  int
	Cursor string
}

// position returns where the page starts, or an error for an invalid request.
func (r ChartRequest) position() (int32, error) {
	if !slices.Contains(charts, r.Chart) {
		return 0, fmt.Errorf("%w: unknown chart", ErrInvalidRequest)
	}
	if err := validateLimit(r.Limit); err != nil {
		return 0, err
	}
	if r.Cursor == "" {
		return 0, nil
	}
	position, err := strconv.ParseInt(r.Cursor, 10, 32)
	if err != nil || position < 1 {
		return 0, fmt.Errorf("%w: cursor does not belong to a chart", ErrInvalidRequest)
	}
	return int32(position), nil
}

// ChartPage is one page of a chart. NextCursor is empty on the last page.
type ChartPage struct {
	Games          []ChartGame
	NextCursor     string
	RefreshPending bool
}

// Charts returns the top of the stored charts, refreshed first when they are stale.
func (s *Service) Charts(ctx context.Context) (Charts, error) {
	pending, err := s.refreshCharts(ctx)
	if err != nil {
		return Charts{}, err
	}
	games, err := s.store.topCharts(ctx)
	return Charts{Games: games, RefreshPending: pending}, err
}

// ChartPage returns one page of a chart. Only first pages refresh stale charts.
// A refresh between two pages may move games, so a later page can repeat one.
func (s *Service) ChartPage(ctx context.Context, request ChartRequest) (ChartPage, error) {
	from, err := request.position()
	if err != nil {
		return ChartPage{}, err
	}
	pending := false
	if from == 0 {
		if pending, err = s.refreshCharts(ctx); err != nil {
			return ChartPage{}, err
		}
	}
	page, err := s.store.chartPage(ctx, request.Chart, from, request.Limit)
	page.RefreshPending = pending
	return page, err
}

// refreshCharts brings stale charts up to date and reports whether that is
// still running. A provider failure never fails the read: the charts are an
// extra, so callers get what is stored, which may be nothing.
func (s *Service) refreshCharts(ctx context.Context) (pending bool, err error) {
	providerErr, err := s.refresh(ctx, providerRefresh{
		key: chartsKey, cooldown: &s.chartsCoolUntil, isFresh: s.store.chartsAreFresh, fetch: s.fetchCharts,
	})
	if err != nil {
		return false, err
	}
	pending = errors.Is(providerErr, ErrRefreshPending)
	if providerErr != nil && !pending {
		s.logger.WarnContext(ctx, "charts answered without provider refresh", telemetry.ErrorType(providerErr))
	}
	return pending, nil
}

// fetchCharts stores the provider's current answer for every stale chart. A
// chart that fails keeps its stored games and is tried again after the cooldown.
func (s *Service) fetchCharts(ctx context.Context) error {
	fresh, err := s.store.freshCharts(ctx, s.policy.FreshFor)
	if err != nil {
		return err
	}
	var failures []error
	for _, chart := range charts {
		if slices.Contains(fresh, string(chart)) {
			continue
		}
		if err := s.fetchChart(ctx, chart); err != nil {
			failures = append(failures, fmt.Errorf("chart %s: %w", chart, err))
		}
	}
	return errors.Join(failures...)
}

func (s *Service) fetchChart(ctx context.Context, chart Chart) error {
	found, err := s.importer.source.Chart(ctx, chart, s.now(), maxChartGames)
	if err != nil {
		return err
	}
	games := make([]SourceGame, len(found))
	for index, game := range found {
		games[index] = game.SourceGame
	}
	stored, err := s.importer.save(ctx, games)
	if err != nil {
		return err
	}
	return s.store.replaceChart(ctx, chart, stored, found)
}

func (s *Store) chartsAreFresh(ctx context.Context, maxAge time.Duration) (bool, error) {
	fresh, err := s.freshCharts(ctx, maxAge)
	return len(fresh) == len(charts), err
}

func (s *Store) freshCharts(ctx context.Context, maxAge time.Duration) ([]string, error) {
	return s.q.FreshCharts(ctx, maxAge.Seconds())
}

// replaceChart stores games as the chart; found holds their release days.
func (s *Store) replaceChart(ctx context.Context, chart Chart, games []Game, found []SourceChartGame) error {
	return s.inTx(ctx, pgx.TxOptions{}, func(_ pgx.Tx, q *catalogdb.Queries) error {
		if err := q.LockCharts(ctx); err != nil {
			return err
		}
		if err := q.ClearChart(ctx, string(chart)); err != nil {
			return err
		}
		for index, game := range games {
			if err := q.AddChartGame(ctx, catalogdb.AddChartGameParams{
				Chart: string(chart), Position: int32(index), GameID: game.ID, ReleasedAt: knownTime(found[index].ReleasedAt),
			}); err != nil {
				return err
			}
		}
		return q.RecordChartRefresh(ctx, string(chart))
	})
}

func (s *Store) topCharts(ctx context.Context) (map[Chart][]ChartGame, error) {
	result := map[Chart][]ChartGame{}
	err := s.inTx(ctx, readOnly, func(_ pgx.Tx, q *catalogdb.Queries) error {
		rows, err := q.TopChartGames(ctx, topChartGames)
		if err != nil {
			return err
		}
		ids := make([]string, len(rows))
		for index, row := range rows {
			ids[index] = row.GameID
		}
		// The rows only hold stored games, so the result lines up with them.
		games, err := loadGames(ctx, q, ids)
		if err != nil {
			return err
		}
		for index, row := range rows {
			result[Chart(row.Chart)] = append(result[Chart(row.Chart)], ChartGame{Game: games[index], ReleasedAt: row.ReleasedAt})
		}
		return nil
	})
	return result, err
}

func (s *Store) chartPage(ctx context.Context, chart Chart, from int32, limit int) (ChartPage, error) {
	page := ChartPage{Games: []ChartGame{}}
	err := s.inTx(ctx, readOnly, func(_ pgx.Tx, q *catalogdb.Queries) error {
		// One row more than the page tells whether and where the next one starts.
		rows, err := q.ChartPage(ctx, catalogdb.ChartPageParams{Chart: string(chart), FromPosition: from, PageLimit: int32(limit + 1)})
		if err != nil {
			return err
		}
		if len(rows) > limit {
			page.NextCursor = strconv.Itoa(int(rows[limit].Position))
			rows = rows[:limit]
		}
		ids := make([]string, len(rows))
		for index, row := range rows {
			ids[index] = row.GameID
		}
		games, err := loadGames(ctx, q, ids)
		if err != nil {
			return err
		}
		for index, row := range rows {
			page.Games = append(page.Games, ChartGame{Game: games[index], ReleasedAt: row.ReleasedAt})
		}
		return nil
	})
	return page, err
}
