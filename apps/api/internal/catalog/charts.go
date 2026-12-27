package catalog

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/maxstue/unplayd/apps/api/internal/catalog/catalogdb"
)

// Chart is one of the provider's lists of notable games.
type Chart string

const (
	// ChartRecent holds the most awaited games released lately.
	ChartRecent Chart = "recent"
	// ChartUpcoming holds the most awaited games with a fixed release day soon.
	ChartUpcoming Chart = "upcoming"
	// ChartPlayed holds the games most people play right now.
	ChartPlayed Chart = "played"
)

// maxChartGames leaves enough games once those a user already has are left out.
const maxChartGames = 24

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

// Charts returns the stored charts, refreshed first when they are stale. A
// provider failure never fails the read: the charts are an extra, so callers
// get what is stored, which may be nothing.
func (s *Service) Charts(ctx context.Context) (Charts, error) {
	providerErr, err := s.refresh(ctx, providerRefresh{
		key: chartsKey, cooldown: &s.chartsCoolUntil, isFresh: s.store.chartsAreFresh, fetch: s.fetchCharts,
	})
	if err != nil {
		return Charts{}, err
	}
	pending := errors.Is(providerErr, ErrRefreshPending)
	if providerErr != nil && !pending {
		s.logger.WarnContext(ctx, "charts answered without provider refresh", "error", providerErr.Error())
	}
	games, err := s.store.charts(ctx)
	return Charts{Games: games, RefreshPending: pending}, err
}

// fetchCharts stores the provider's current charts. A chart that fails keeps
// its stored games; only the failure of every chart is an error.
func (s *Service) fetchCharts(ctx context.Context) error {
	var failures []error
	for _, chart := range charts {
		if err := s.fetchChart(ctx, chart); err != nil {
			failures = append(failures, fmt.Errorf("chart %s: %w", chart, err))
		}
	}
	err := errors.Join(failures...)
	if err != nil && len(failures) < len(charts) {
		s.logger.WarnContext(ctx, "chart not refreshed", "error", err.Error())
		return nil
	}
	return err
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
	return s.q.ChartsAreFresh(ctx, maxAge.Seconds())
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
		return nil
	})
}

func (s *Store) charts(ctx context.Context) (map[Chart][]ChartGame, error) {
	result := map[Chart][]ChartGame{}
	err := s.inTx(ctx, readOnly, func(_ pgx.Tx, q *catalogdb.Queries) error {
		rows, err := q.ChartGames(ctx)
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
