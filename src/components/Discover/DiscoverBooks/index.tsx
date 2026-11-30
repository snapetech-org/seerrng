import InlineBookSeriesResults from '@app/components/BookSeriesSearch/InlineResults';
import ApiMessageText from '@app/components/Common/ApiMessageText';
import Button from '@app/components/Common/Button';
import CardTextVisibilityToggle from '@app/components/Common/CardTextVisibilityToggle';
import Header from '@app/components/Common/Header';
import ListView from '@app/components/Common/ListView';
import PageTitle from '@app/components/Common/PageTitle';
import RelatedTools from '@app/components/Common/RelatedTools';
import BookFormatTabs, {
  type BookDiscoveryFormat,
} from '@app/components/Discover/BookFormatTabs';
import ReadMeABookSearch from '@app/components/Discover/DiscoverBooks/ReadMeABookSearch';
import {
  FilterResetButton,
  getFilterToggleButtonClass,
} from '@app/components/Discover/FilterPanel/CompactFilterSelect';
import LibraryFilterFields from '@app/components/Discover/FilterPanel/LibraryFilterFields';
import { bookSortOptions } from '@app/components/Discover/FilterPanel/libraryFilterUtils';
import PinnedFilterSection from '@app/components/Discover/PinnedFilterSection';
import { BookShelves } from '@app/components/Persius/BookShelves';
import {
  AvailabilitySegments,
  libraryView,
} from '@app/components/Persius/CatalogControls';
import persiusMessages from '@app/components/Persius/messages';
import { OptionalDisclosure } from '@app/components/Persius/Primitives';
import usePersius from '@app/components/Persius/usePersius';
import useApiRateLimit from '@app/hooks/useApiRateLimit';
import useDebouncedState from '@app/hooks/useDebouncedState';
import useDiscover from '@app/hooks/useDiscover';
import useDiscoverScrollRestoration from '@app/hooks/useDiscoverScrollRestoration';
import { useSearchActivityReporter } from '@app/hooks/useSearchActivity';
import useSettings from '@app/hooks/useSettings';
import { useBatchUpdateQueryParams } from '@app/hooks/useUpdateQueryParams';
import { Permission, useUser } from '@app/hooks/useUser';
import { isRateLimitError } from '@app/utils/apiRateLimit';
import defineMessages from '@app/utils/defineMessages';
import { parseQueryFromPath } from '@app/utils/routeQuery';
import {
  getUserServiceAvailability,
  isOptionalCatalogPathEnabled,
} from '@app/utils/serviceAvailability';
import { BarsArrowDownIcon, BarsArrowUpIcon } from '@heroicons/react/24/solid';
import type { BookResult } from '@server/models/Book';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Discover.DiscoverBooks', {
  books: 'Books',
  searchSeries: 'Search Book Series',
  noBooks: 'No individual books found.',
  audiobooks: 'Audiobooks',
  mediaFilters: 'Media Filters',
  filters: 'Filters',
  sortBy: 'Sort By',
  clearFilters: 'Clear Filters',
  recommended: 'Recommended',
  trending: 'Trending',
  rating: 'Rating',
  editions: 'Most Editions',
  date: 'First Published',
  random: 'Random',
  unavailable: 'Book discovery is unavailable right now.',
  libraryUnavailable: 'Book Library Unavailable',
  unavailableHint: 'The book catalogue could not be loaded. Try again.',
  rateLimited: 'Book Browsing Paused',
  rateLimitedHint:
    'Too many requests. Try again in {seconds, plural, one {# second} other {# seconds}}.',
  rateLimitReleased: 'Requests can resume. Try again to continue browsing.',
  retry: 'Try Again',
  retrying: 'Trying Again…',
});

interface DiscoverBooksProps {
  format?: BookDiscoveryFormat;
  titleOverride?: string;
  mediaFilters?: ReactNode;
  showFormatTabs?: boolean;
  defaultSortBy?: 'ranked' | 'trending';
}

const DiscoverBooks = ({
  format = 'ebook',
  titleOverride,
  mediaFilters,
  showFormatTabs = true,
  defaultSortBy = 'ranked',
}: DiscoverBooksProps) => {
  const intl = useIntl();
  const persius = usePersius();
  const retryRemaining = useApiRateLimit();
  const router = useRouter();
  const { currentSettings } = useSettings();
  const { user, hasPermission } = useUser();
  const serviceAvailability = getUserServiceAvailability(
    currentSettings,
    user?.settings?.enabledMediaCategories,
    hasPermission(Permission.ADMIN)
  );
  const [currentPath, setCurrentPath] = useState<string>();
  useEffect(() => {
    const syncCurrentPath = () => {
      setCurrentPath(`${window.location.pathname}${window.location.search}`);
    };

    syncCurrentPath();
    router.events.on('routeChangeComplete', syncCurrentPath);

    return () => {
      router.events.off('routeChangeComplete', syncCurrentPath);
    };
  }, [router.events]);
  const routeQuery = currentPath
    ? parseQueryFromPath(currentPath)
    : router.query;
  const isRouteReady = currentPath !== undefined;
  const update = useBatchUpdateQueryParams(routeQuery);
  const query = typeof routeQuery.search === 'string' ? routeQuery.search : '';
  const authorQuery =
    typeof routeQuery.author === 'string' ? routeQuery.author : '';
  const [author, debouncedAuthor, setAuthor] = useDebouncedState(authorQuery);
  const routedAuthorRef = useRef(authorQuery.trim());
  useEffect(() => {
    const routedAuthor = authorQuery.trim();
    if (routedAuthor !== routedAuthorRef.current) {
      routedAuthorRef.current = routedAuthor;
      setAuthor(authorQuery);
    }
  }, [authorQuery, setAuthor]);
  const routedFormat =
    routeQuery.format === 'all' ||
    routeQuery.format === 'ebook' ||
    routeQuery.format === 'audiobook'
      ? routeQuery.format
      : undefined;
  const ebookEnabled = isOptionalCatalogPathEnabled(
    '/discover/books',
    serviceAvailability
  );
  const audiobookEnabled = isOptionalCatalogPathEnabled(
    '/discover/audiobooks',
    serviceAvailability
  );
  const availableFormats: BookDiscoveryFormat[] = [
    ...(ebookEnabled && audiobookEnabled ? ['all' as const] : []),
    ...(ebookEnabled ? ['ebook' as const] : []),
    ...(audiobookEnabled ? ['audiobook' as const] : []),
  ];
  const requestedFormat = routedFormat ?? format;
  const activeFormat =
    requestedFormat === 'all' && !(ebookEnabled && audiobookEnabled)
      ? ebookEnabled
        ? 'ebook'
        : 'audiobook'
      : requestedFormat === 'ebook' && !ebookEnabled && audiobookEnabled
        ? 'audiobook'
        : requestedFormat === 'audiobook' && !audiobookEnabled && ebookEnabled
          ? 'ebook'
          : requestedFormat;
  const hasEnabledBookFormat = ebookEnabled || audiobookEnabled;

  useEffect(() => {
    if (
      !currentPath ||
      !hasEnabledBookFormat ||
      activeFormat === requestedFormat
    ) {
      return;
    }

    const target = new URL(currentPath, window.location.origin);
    if (router.pathname === '/discover/trending') {
      target.searchParams.set(
        'mediaType',
        activeFormat === 'audiobook' ? 'audiobook' : 'book'
      );
    } else {
      target.pathname =
        activeFormat === 'audiobook'
          ? '/discover/audiobooks'
          : '/discover/books';
      if (activeFormat === 'ebook') {
        target.searchParams.set('format', 'ebook');
      } else {
        target.searchParams.delete('format');
      }
    }

    void router.replace(`${target.pathname}${target.search}${target.hash}`);
  }, [
    activeFormat,
    currentPath,
    hasEnabledBookFormat,
    requestedFormat,
    router,
  ]);
  const [search, debouncedSearch, setSearch] = useDebouncedState(query);
  const routedSearchRef = useRef(query.trim());
  const editedSearchRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const routedSearch = query.trim();
    if (routedSearch !== routedSearchRef.current) {
      routedSearchRef.current = routedSearch;
      setSearch(query);
    }
  }, [query, setSearch]);
  const subject =
    typeof routeQuery.subject === 'string' ? routeQuery.subject : '';
  const firstPublishYear =
    typeof routeQuery.firstPublishYear === 'string'
      ? routeQuery.firstPublishYear
      : '';
  const language =
    typeof routeQuery.language === 'string' ? routeQuery.language : '';
  const minRating =
    typeof routeQuery.minRating === 'string' ? routeQuery.minRating : '';
  const sortBy =
    typeof routeQuery.sortBy === 'string' &&
    bookSortOptions.has(routeQuery.sortBy)
      ? routeQuery.sortBy
      : defaultSortBy;
  const view = libraryView(routeQuery.libraryView);
  const useOwnedLibrary = persius && view === 'available';
  const discover = useDiscover<BookResult>(
    useOwnedLibrary ? '/api/v1/book/library' : '/api/v1/discover/books',
    useOwnedLibrary
      ? { format: activeFormat }
      : {
          query,
          author: authorQuery,
          narrator:
            activeFormat === 'audiobook' &&
            typeof routeQuery.narrator === 'string'
              ? routeQuery.narrator
              : undefined,
          subject,
          firstPublishYear,
          language,
          minRating,
          sortBy,
          format: activeFormat === 'all' ? undefined : activeFormat,
          // Bump the cached contract because all-format discovery now returns
          // format-tagged results from both Open Library and Bookshelf catalogs.
          responseVersion: 3,
        },
    {
      enabled: isRouteReady && hasEnabledBookFormat,
      hideAvailable: !persius,
      availabilityView: useOwnedLibrary ? 'all' : persius ? view : undefined,
      availabilityBookFormat: activeFormat,
      randomizeOrder:
        !useOwnedLibrary &&
        ((!persius && (sortBy === 'ranked' || sortBy === 'ranked.asc')) ||
          sortBy === 'random'),
      showErrorToast: false,
      hideErrorWithResults: false,
      shouldRetryOnError: false,
      autoScanFilteredPages: false,
    }
  );
  useSearchActivityReporter(
    Boolean(search.trim()) &&
      isRouteReady &&
      (search.trim() !== query.trim() ||
        discover.isLoadingInitialData ||
        discover.isValidating),
    'books-keyword'
  );
  useDiscoverScrollRestoration({
    mediaType: 'book',
    itemCount: discover.titles.length,
    shuffleSeed: discover.shuffleSeed,
    isLoading:
      !isRouteReady ||
      discover.isLoadingInitialData ||
      discover.isLoadingMore ||
      discover.isValidating,
    isReachingEnd: discover.isReachingEnd || Boolean(discover.error),
    fetchMore: discover.fetchMore,
    autoLoadPages: false,
  });
  const setParam = (values: Record<string, string | undefined>) =>
    update({ ...values, page: undefined });
  useEffect(() => {
    // Restoring a URL updates the input too, but must never clear the URL.
    if (!isRouteReady || editedSearchRef.current !== debouncedSearch) return;
    editedSearchRef.current = undefined;
    const nextSearch = debouncedSearch.trim();

    if (nextSearch !== routedSearchRef.current) {
      routedSearchRef.current = nextSearch;
      update(
        { search: nextSearch || undefined, page: undefined },
        { shallow: true, scroll: false }
      );
    }
  }, [debouncedSearch, update]);
  useEffect(() => {
    const nextAuthor = debouncedAuthor.trim();
    if (nextAuthor !== routedAuthorRef.current) {
      routedAuthorRef.current = nextAuthor;
      update(
        { author: nextAuthor || undefined, page: undefined },
        { shallow: true, scroll: false }
      );
    }
  }, [debouncedAuthor, update]);
  useSearchActivityReporter(
    Boolean(author.trim()) &&
      isRouteReady &&
      (author.trim() !== authorQuery.trim() ||
        discover.isLoadingInitialData ||
        discover.isValidating),
    'books-author'
  );
  const title =
    titleOverride ??
    intl.formatMessage(
      router.pathname === '/discover/audiobooks'
        ? messages.audiobooks
        : messages.books
    );
  const hasActiveFilters = Boolean(
    query ||
    authorQuery ||
    subject ||
    firstPublishYear ||
    language ||
    minRating ||
    sortBy !== defaultSortBy
  );
  const providerMessage = (
    discover.error as { response?: { data?: { message?: string } } } | undefined
  )?.response?.data?.message;
  const rateLimited = isRateLimitError(discover.error);
  const bookFilters = (
    <OptionalDisclosure
      enabled={persius}
      className="persius-catalog-more"
      panelClassName="persius-filter-expanded"
      label={intl.formatMessage(persiusMessages.filters)}
    >
      <RelatedTools tools={['share', 'bookRecommendations', 'following']} />
      {activeFormat === 'audiobook' && <ReadMeABookSearch />}
      {mediaFilters}
      {!persius && showFormatTabs && (
        <PinnedFilterSection
          mediaType="book"
          section="mediaFilters"
          label={intl.formatMessage(messages.mediaFilters)}
        >
          <BookFormatTabs
            format={activeFormat}
            availableFormats={availableFormats}
            query={routeQuery}
            currentPath={currentPath}
          />
        </PinnedFilterSection>
      )}
      <PinnedFilterSection
        mediaType="book"
        section="filters"
        label={intl.formatMessage(messages.filters)}
      >
        <div className="app-filter-row">
          <FilterResetButton
            label={intl.formatMessage(messages.clearFilters)}
            selected={!hasActiveFilters}
            onClick={() => {
              setSearch('');
              setAuthor('');
              setParam({
                narrator: undefined,
                libraryView: undefined,
                search: undefined,
                author: undefined,
                subject: undefined,
                firstPublishYear: undefined,
                language: undefined,
                minRating: undefined,
                sortBy: undefined,
              });
            }}
          />
          <CardTextVisibilityToggle mediaType="book" />
          <LibraryFilterFields
            mediaType="book"
            audiobook={activeFormat === 'audiobook'}
            search={search}
            onSearchChange={setSearch}
            onSearchSubmit={() => {
              const nextSearch = search.trim();
              routedSearchRef.current = nextSearch;
              update(
                { search: nextSearch || undefined, page: undefined },
                { shallow: true, scroll: false }
              );
            }}
            author={author}
            onAuthorChange={setAuthor}
            onAuthorSubmit={() => {
              const nextAuthor = author.trim();
              routedAuthorRef.current = nextAuthor;
              update(
                { author: nextAuthor || undefined, page: undefined },
                { shallow: true, scroll: false }
              );
            }}
            firstPublishYear={firstPublishYear}
            subject={subject}
            minRating={minRating}
            language={language}
            setParam={setParam}
          />
        </div>
      </PinnedFilterSection>
      <PinnedFilterSection
        mediaType="book"
        section="sortBy"
        label={intl.formatMessage(messages.sortBy)}
      >
        <div className="app-filter-row">
          <button
            className={getFilterToggleButtonClass(
              sortBy === 'ranked' || sortBy === 'ranked.asc'
            )}
            onClick={() =>
              setParam({
                sortBy: sortBy === 'ranked' ? 'ranked.asc' : 'ranked',
              })
            }
          >
            {intl.formatMessage(messages.recommended)}
            {sortBy === 'ranked.asc' ? (
              <BarsArrowUpIcon className="app-action-icon" />
            ) : (
              <BarsArrowDownIcon className="app-action-icon" />
            )}
          </button>
          <button
            className={getFilterToggleButtonClass(sortBy === 'trending')}
            onClick={() => setParam({ sortBy: 'trending' })}
          >
            {intl.formatMessage(messages.trending)}
          </button>
          <button
            className={getFilterToggleButtonClass(
              sortBy === 'rating' ||
                sortBy === 'rating.desc' ||
                sortBy === 'rating.asc'
            )}
            onClick={() =>
              setParam({
                sortBy:
                  sortBy === 'rating' || sortBy === 'rating.desc'
                    ? 'rating.asc'
                    : 'rating.desc',
              })
            }
          >
            {intl.formatMessage(messages.rating)}
            {sortBy === 'rating.asc' ? (
              <BarsArrowUpIcon className="app-action-icon" />
            ) : (
              <BarsArrowDownIcon className="app-action-icon" />
            )}
          </button>
          <button
            className={getFilterToggleButtonClass(
              sortBy === 'editions' || sortBy === 'editions.asc'
            )}
            onClick={() =>
              setParam({
                sortBy: sortBy === 'editions' ? 'editions.asc' : 'editions',
              })
            }
          >
            {intl.formatMessage(messages.editions)}
            {sortBy === 'editions.asc' ? (
              <BarsArrowUpIcon className="app-action-icon" />
            ) : (
              <BarsArrowDownIcon className="app-action-icon" />
            )}
          </button>
          <button
            className={getFilterToggleButtonClass(
              sortBy === 'newest' || sortBy === 'oldest'
            )}
            onClick={() =>
              setParam({ sortBy: sortBy === 'newest' ? 'oldest' : 'newest' })
            }
          >
            {intl.formatMessage(messages.date)}
            {sortBy === 'oldest' ? (
              <BarsArrowUpIcon className="app-action-icon" />
            ) : (
              <BarsArrowDownIcon className="app-action-icon" />
            )}
          </button>
          <button
            className={getFilterToggleButtonClass(sortBy === 'random')}
            onClick={() =>
              sortBy === 'random'
                ? discover.mutate?.()
                : setParam({ sortBy: 'random' })
            }
          >
            {intl.formatMessage(messages.random)}
            <BarsArrowDownIcon className="app-action-icon" />
          </button>
        </div>
      </PinnedFilterSection>
    </OptionalDisclosure>
  );
  return (
    <>
      <PageTitle title={title} />
      <div className="app-filter-section-gap">
        <Header>{persius ? intl.formatMessage(messages.books) : title}</Header>
        {persius && showFormatTabs && (
          <BookFormatTabs
            format={activeFormat}
            availableFormats={availableFormats}
            query={routeQuery}
            currentPath={currentPath}
          />
        )}
        {!persius && bookFilters}
      </div>
      {persius && (
        <>
          <BookShelves
            books={discover.titles}
            audiobook={activeFormat === 'audiobook'}
          />
          <section className="persius-section">
            <div className="persius-section-header">
              <h2 className="page-heading">
                {intl.formatMessage(
                  useOwnedLibrary
                    ? persiusMessages.inLibrary
                    : activeFormat === 'audiobook'
                      ? persiusMessages.popularAudio
                      : persiusMessages.allEbooks
                )}
              </h2>
            </div>
            <div className="persius-filter-row persius-book-controls">
              {useOwnedLibrary ? (
                <CardTextVisibilityToggle mediaType="book" />
              ) : (
                bookFilters
              )}
              <AvailabilitySegments
                value={view}
                onChange={(value) =>
                  setParam({ libraryView: value === 'all' ? undefined : value })
                }
              />
              {!useOwnedLibrary && (
                <label className="persius-sort">
                  {intl.formatMessage(persiusMessages.sort)}
                  <select
                    value={sortBy}
                    onChange={(event) =>
                      setParam({ sortBy: event.target.value })
                    }
                  >
                    <option value="ranked">
                      {intl.formatMessage(persiusMessages.popular)}
                    </option>
                    <option value="trending">
                      {intl.formatMessage(messages.trending)}
                    </option>
                    <option value="newest">
                      {intl.formatMessage(messages.date)}
                    </option>
                    <option value="rating.desc">
                      {intl.formatMessage(messages.rating)}
                    </option>
                    {!['ranked', 'trending', 'newest', 'rating.desc'].includes(
                      sortBy
                    ) && <option value={sortBy}>{sortBy}</option>}
                  </select>
                </label>
              )}
              <span className="persius-filter-count">
                {intl.formatMessage(persiusMessages.loadedTitles, {
                  count: discover.titles.length,
                })}
              </span>
            </div>
          </section>
        </>
      )}
      {isRouteReady && !useOwnedLibrary && query.trim().length >= 2 && (
        <Link
          href={{
            pathname: '/book-series',
            query: {
              query: query.trim(),
              ...(activeFormat === 'all' ? {} : { format: activeFormat }),
            },
          }}
          className="mt-4 inline-flex text-sm text-indigo-300 hover:underline"
        >
          {intl.formatMessage(messages.searchSeries)}
        </Link>
      )}
      {isRouteReady && !useOwnedLibrary && (
        <InlineBookSeriesResults
          query={query}
          format={activeFormat === 'all' ? undefined : activeFormat}
        />
      )}
      {discover.error && (
        <div className="page-error-message" role="alert">
          <div>
            <p className="card-title">
              {
                <ApiMessageText>
                  {rateLimited
                    ? intl.formatMessage(messages.rateLimited)
                    : (providerMessage ??
                      intl.formatMessage(
                        useOwnedLibrary
                          ? messages.libraryUnavailable
                          : messages.unavailable
                      ))}
                </ApiMessageText>
              }
            </p>
            <p className="page-error-message-detail">
              {intl.formatMessage(
                rateLimited
                  ? retryRemaining > 0
                    ? messages.rateLimitedHint
                    : messages.rateLimitReleased
                  : messages.unavailableHint,
                { seconds: retryRemaining }
              )}
            </p>
          </div>
          <Button
            buttonType="warning"
            buttonSize="sm"
            disabled={discover.isValidating || retryRemaining > 0}
            onClick={() => discover.mutate?.()}
          >
            {intl.formatMessage(
              discover.isValidating ? messages.retrying : messages.retry
            )}
          </Button>
        </div>
      )}
      {(!discover.error || discover.titles.length > 0) && (
        <ListView
          items={discover.titles}
          emptyMessage={intl.formatMessage(messages.noBooks)}
          preferredBookFormat={
            activeFormat === 'audiobook' ? 'audiobook' : 'ebook'
          }
          showAllBookFormats={activeFormat === 'all'}
          isEmpty={isRouteReady && discover.isEmpty}
          isLoading={
            !isRouteReady ||
            discover.isLoadingInitialData ||
            (discover.isLoadingMore && discover.titles.length > 0)
          }
          isReachingEnd={discover.isReachingEnd}
          onScrollBottom={discover.fetchMore}
          pagination="manual"
          paginationDisabled={Boolean(discover.error) || retryRemaining > 0}
        />
      )}
    </>
  );
};
export default DiscoverBooks;
