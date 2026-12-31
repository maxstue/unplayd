package catalog

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/maxstue/unplayd/apps/api/internal/telemetry"
	"golang.org/x/sync/singleflight"
)

// SearchPolicy controls when searches and charts consult the provider.
type SearchPolicy struct {
	// FreshFor is how long a provider answer stays current.
	FreshFor time.Duration
	// Wait bounds how long a request waits for a provider refresh before it
	// is answered from stored games. The refresh continues in the background.
	Wait time.Duration
	// RefreshTimeout bounds a provider refresh including storage.
	RefreshTimeout time.Duration
	// Cooldown suspends provider refreshes after a failed refresh.
	Cooldown time.Duration
	// MaxConcurrentRefreshes bounds distinct provider refreshes, including work
	// continuing after the originating request returns. Zero uses the default.
	MaxConcurrentRefreshes int
}

// DefaultSearchPolicy refreshes a search and the charts once a day and keeps requests within
// the service clients' 3-second budget.
func DefaultSearchPolicy() SearchPolicy {
	return SearchPolicy{FreshFor: 24 * time.Hour, Wait: 2 * time.Second, RefreshTimeout: 20 * time.Second, Cooldown: 30 * time.Second, MaxConcurrentRefreshes: 8}
}

var (
	// ErrRefreshPending marks a refresh that outlasted the wait and is still running.
	ErrRefreshPending  = errors.New("provider refresh still running")
	errCoolingDown     = errors.New("provider refreshes are suspended after a failure")
	errRefreshCapacity = errors.New("provider refresh capacity reached")
)

// Service answers catalog reads from stored games. Searches and charts that the provider
// has not answered within the freshness period are refreshed first; details
// never contact the provider, so stored games stay readable during provider
// outages. They queue a background check of the read games instead, as do library
// reads through QueueChecks.
type Service struct {
	store    *Store
	importer *Importer
	policy   SearchPolicy
	logger   *slog.Logger
	now      func() time.Time

	// refreshes shares one provider refresh between requests for the same search or the charts.
	refreshes singleflight.Group
	// slots bounds distinct running refreshes.
	slots chan struct{}
	// running tracks requests' refreshes until they finish, including after
	// the requests returned.
	running sync.WaitGroup

	mu           sync.Mutex
	stopped      bool
	coolingUntil time.Time
	// chartsCoolUntil is separate, so failing charts never suspend searches.
	chartsCoolUntil time.Time
	// cancels holds the cancel functions of running refreshes; Stop calls them.
	cancels map[int]context.CancelFunc
	nextID  int
}

// NewService returns a catalog service. A nil importer answers every search
// from stored games only.
func NewService(store *Store, importer *Importer, policy SearchPolicy, logger *slog.Logger) *Service {
	if policy.MaxConcurrentRefreshes <= 0 {
		policy.MaxConcurrentRefreshes = DefaultSearchPolicy().MaxConcurrentRefreshes
	}
	return &Service{
		store: store, importer: importer, policy: policy, logger: logger, now: time.Now,
		slots: make(chan struct{}, policy.MaxConcurrentRefreshes), cancels: map[int]context.CancelFunc{},
	}
}

// Search returns one page of stored games matching the request. Only first
// pages refresh stale searches. When the refresh fails and no stored game
// matches, Search reports ErrUnavailable instead of an empty page.
func (s *Service) Search(ctx context.Context, request SearchRequest) (SearchPage, error) {
	query, err := newLocalQuery(request)
	if err != nil {
		return SearchPage{}, err
	}
	var providerErr error
	if query.after == nil {
		if providerErr, err = s.refreshSearch(ctx, query); err != nil {
			return SearchPage{}, err
		}
	}
	hits, next, err := s.store.search(ctx, query)
	if err != nil {
		return SearchPage{}, err
	}
	if providerErr != nil {
		if len(hits) == 0 {
			return SearchPage{}, fmt.Errorf("%w: %w", ErrUnavailable, providerErr)
		}
		s.logger.WarnContext(ctx, "search answered from stored games without provider refresh", telemetry.ErrorType(providerErr))
	}
	page := SearchPage{Hits: hits, RefreshPending: errors.Is(providerErr, ErrRefreshPending)}
	if next != nil {
		page.NextCursor = next.encode()
	}
	return page, nil
}

// Suggestions returns up to five matches from the stored catalog.
func (s *Service) Suggestions(ctx context.Context, text string) ([]SearchHit, error) {
	query, err := newLocalQuery(SearchRequest{Query: text, Limit: 5})
	if err != nil {
		return nil, err
	}
	hits, _, err := s.store.search(ctx, query)
	return hits, err
}

// Detail returns a stored game, including inactive ones, with its active children.
func (s *Service) Detail(ctx context.Context, id string) (Detail, error) {
	id, err := canonicalID(id)
	if err != nil {
		return Detail{}, err
	}
	detail, err := s.store.Detail(ctx, id)
	if err == nil {
		s.QueueChecks(ctx, detail.Game.ID)
	}
	return detail, err
}

// QueueChecks asks the refresh worker to check games that were just read. The
// read itself never waits for the provider and never fails because of this.
// A refreshed child also refreshes its parent and siblings.
func (s *Service) QueueChecks(ctx context.Context, ids ...string) {
	if s.importer == nil || len(ids) == 0 {
		return
	}
	if err := s.store.queueChecks(ctx, ids); err != nil {
		s.logger.WarnContext(ctx, "refresh check not queued", telemetry.ErrorType(err))
	}
}

// Stop prevents new refreshes and cancels running ones.
func (s *Service) Stop() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.stopped = true
	for _, cancel := range s.cancels {
		cancel()
	}
}

// Wait blocks until running refreshes have finished.
func (s *Service) Wait() { s.running.Wait() }

// providerRefresh is work that brings stored provider data up to date.
type providerRefresh struct {
	// key identifies the refresh; requests for the same key share it.
	key string
	// cooldown is when refreshes of this sort may run again after a failure.
	// Service.mu guards it.
	cooldown *time.Time
	isFresh  func(ctx context.Context, maxAge time.Duration) (bool, error)
	fetch    func(ctx context.Context) error
}

// refreshSearch brings a stale search up to date.
func (s *Service) refreshSearch(ctx context.Context, query localQuery) (providerErr, err error) {
	return s.refresh(ctx, s.searchRefresh(query))
}

func (s *Service) searchRefresh(query localQuery) providerRefresh {
	return providerRefresh{
		key: query.key, cooldown: &s.coolingUntil,
		isFresh: func(ctx context.Context, maxAge time.Duration) (bool, error) {
			return s.store.searchIsFresh(ctx, query.key, maxAge)
		},
		fetch: func(ctx context.Context) error { return s.fetch(ctx, query) },
	}
}

// refresh does the work unless the stored data is fresh. It returns
// providerErr when the provider could not answer in time and err for storage
// failures. A refresh that outlasts the wait keeps running in the background,
// bounded by RefreshTimeout, so a later request finds its result.
func (s *Service) refresh(ctx context.Context, work providerRefresh) (providerErr, err error) {
	if s.importer == nil {
		return nil, nil
	}
	fresh, err := work.isFresh(ctx, s.policy.FreshFor)
	if err != nil || fresh {
		return nil, err
	}
	// Count this request's interest before returning, so Wait also covers a
	// refresh that outlives the request.
	s.mu.Lock()
	if s.stopped {
		s.mu.Unlock()
		return context.Canceled, nil
	}
	s.running.Add(1)
	s.mu.Unlock()
	result := s.refreshes.DoChan(work.key, func() (any, error) { return nil, s.run(ctx, work) })
	shared := make(chan singleflight.Result, 1)
	go func() {
		defer s.running.Done()
		shared <- <-result
	}()
	timer := time.NewTimer(s.policy.Wait)
	defer timer.Stop()
	select {
	case r := <-shared:
		return r.Err, nil
	case <-timer.C:
		return ErrRefreshPending, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// run performs one refresh unless the service stopped, refreshes cool down
// after a failure or every slot is taken. It outlives the request that
// started it but keeps its trace and log context.
func (s *Service) run(ctx context.Context, work providerRefresh) error {
	s.mu.Lock()
	switch {
	case s.stopped:
		s.mu.Unlock()
		return context.Canceled
	case s.now().Before(*work.cooldown):
		s.mu.Unlock()
		return errCoolingDown
	}
	select {
	case s.slots <- struct{}{}:
	default:
		s.mu.Unlock()
		return errRefreshCapacity
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), s.policy.RefreshTimeout)
	id := s.nextID
	s.nextID++
	s.cancels[id] = cancel
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.cancels, id)
		s.mu.Unlock()
		cancel()
		<-s.slots
	}()

	err := work.fetch(ctx)
	if err == nil {
		return nil
	}
	s.mu.Lock()
	stopped := s.stopped
	if !stopped {
		*work.cooldown = s.now().Add(s.policy.Cooldown)
	}
	s.mu.Unlock()
	if !stopped {
		s.logger.WarnContext(ctx, "provider refresh failed", telemetry.ErrorType(err), "cooldown", s.policy.Cooldown.String())
	}
	return err
}

// fetch stores the provider's matches for query and records the search.
func (s *Service) fetch(ctx context.Context, query localQuery) error {
	matches, err := s.importer.fetch(ctx, query.text, query.filter, maxSearchLimit)
	if err != nil {
		return err
	}
	ids := make([]string, len(matches))
	for index, game := range matches {
		ids[index] = game.ID
	}
	return s.store.recordSearch(ctx, query.key, ids)
}
