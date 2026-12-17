import Button from '@app/components/Common/Button';
import CachedImage from '@app/components/Common/CachedImage';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import PageTitle from '@app/components/Common/PageTitle';
import ReaderGroupingAction from '@app/components/Common/ReaderGroupingAction';
import BulkRequestModal from '@app/components/RequestModal/BulkRequestModal';
import TitleCard from '@app/components/TitleCard';
import { Permission, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import ErrorPage from '@app/pages/_error';
import { encodeApiPathSegment } from '@app/utils/apiPath';
import defineMessages from '@app/utils/defineMessages';
import { mediaListRefreshInterval } from '@app/utils/refreshIntervalHelper';
import { getSafeHttpsHref } from '@app/utils/safeUrl';
import { ArrowDownTrayIcon } from '@heroicons/react/24/solid';
import { MediaStatus } from '@server/constants/media';
import type {
  AuthorDetails as AuthorDetailsType,
  BookResult,
} from '@server/models/Book';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useMemo, useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.AuthorDetails', {
  born: 'Born',
  died: 'Died',
  bibliography: 'Bibliography',
  series: 'Series',
  books: 'books',
  requestbibliography: 'Request Bibliography',
});

const AuthorDetails = () => {
  const intl = useIntl();
  const router = useRouter();
  const { hasPermission } = useUser();
  const authorId = router.query.authorId as string | undefined;
  const [showBulkRequestModal, setShowBulkRequestModal] = useState(false);
  const sawDownload = useRef(false);
  const [cursor, setCursor] = useState<{ id?: string; offsets: number[] }>({
    offsets: [],
  });
  const offsets = cursor.id === authorId ? cursor.offsets : [];
  const offset = offsets.at(-1) ?? 0;
  const path = authorId
    ? `/api/v1/author/${encodeApiPathSegment(authorId)}`
    : null;
  const first = useSWR<AuthorDetailsType>(
    path,

    {
      refreshInterval: (latest) =>
        mediaListRefreshInterval(
          (latest?.works ?? []).map((work) => work.mediaInfo),
          sawDownload,
          15000
        ),
    }
  );

  const later = useSWR<AuthorDetailsType>(
    offset && path ? `${path}?limit=20&offset=${offset}` : null,
    {
      refreshInterval: (latest) =>
        mediaListRefreshInterval(
          (latest?.works ?? []).map((work) => work.mediaInfo),
          sawDownload,
          15000
        ),
    }
  );
  const { data, error } = offset ? later : first;
  const bibliography = first.data;
  const bulkItems = useMemo(
    () =>
      (bibliography?.works ?? []).map((work) => ({
        id: work.id,
        title: work.title,
        year: work.firstPublishYear,
        image: work.posterPath,
        artist: bibliography?.name,
        isbn13: work.isbn13,
        editionId: work.editionId,
        authorId: bibliography?.id,
        mediaInfo: work.mediaInfo,
      })),
    [bibliography]
  );
  const seriesGroups = useMemo(() => {
    const groups = new Map<
      string,
      { id: string; title: string; works: BookResult[] }
    >();
    for (const work of data?.works ?? []) {
      for (const series of work.series ?? []) {
        const group = groups.get(series.id) ?? {
          id: series.id,
          title: series.title,
          works: [],
        };
        group.works.push(work);
        groups.set(series.id, group);
      }
    }
    return [...groups.values()].sort((a, b) => a.title.localeCompare(b.title));
  }, [data?.works]);

  if (!data && !error) {
    return <LoadingSpinner />;
  }

  if (!data) {
    return <ErrorPage statusCode={404} />;
  }

  return (
    <>
      <PageTitle title={data.name} />
      {showBulkRequestModal && (
        <BulkRequestModal
          show={showBulkRequestModal}
          mediaType="book"
          authorId={data.id}
          title={data.name}
          initialItems={bulkItems}
          initialTotalItems={bibliography?.pagination.totalItems}
          onCancel={() => setShowBulkRequestModal(false)}
          onComplete={() => {
            void first.mutate();
            if (offset) void later.mutate();
          }}
        />
      )}
      <div className="relative z-10 mt-4 mb-10 flex flex-col items-center gap-6 text-gray-300 lg:flex-row lg:items-start">
        {data.posterPath && (
          <div className="relative h-36 w-36 flex-shrink-0 overflow-hidden rounded-full ring-1 ring-gray-700 lg:h-44 lg:w-44">
            <CachedImage
              type="book"
              src={data.posterPath}
              alt=""
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              fill
            />
          </div>
        )}
        <div className="min-w-0 text-center lg:text-start">
          <h1 className="page-title break-words">{data.name}</h1>
          <div className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-2 text-sm lg:justify-start">
            {data.links?.map((link) => (
              <a
                key={link.url}
                href={getSafeHttpsHref(link.url)}
                target="_blank"
                rel="noopener noreferrer"
              >
                {link.name}
              </a>
            ))}
            {data.birthDate && (
              <span>
                {intl.formatMessage(messages.born)}: {data.birthDate}
              </span>
            )}
            {data.deathDate && (
              <span>
                {intl.formatMessage(messages.died)}: {data.deathDate}
              </span>
            )}
          </div>
          {data.biography && (
            <p className="mt-4 max-w-4xl text-sm leading-6 whitespace-pre-line lg:text-base">
              {data.biography}
            </p>
          )}
          {hasPermission([Permission.REQUEST, Permission.REQUEST_BOOK], {
            type: 'or',
          }) && (
            <div className="mt-5">
              <Button
                buttonType="primary"
                onClick={() => setShowBulkRequestModal(true)}
              >
                <ArrowDownTrayIcon />
                <span>{intl.formatMessage(messages.requestbibliography)}</span>
              </Button>
            </div>
          )}
          <div className="mt-5">
            <ReaderGroupingAction
              target={{ type: 'author', id: data.id, name: data.name }}
            />
          </div>
        </div>
      </div>
      <section>
        {seriesGroups.length > 0 && (
          <>
            <div className="slider-header">
              <div className="page-heading">
                {intl.formatMessage(messages.series)}
                <span className="ms-2 text-sm text-gray-400">
                  ({seriesGroups.length})
                </span>
              </div>
            </div>
            <ul className="cards-vertical">
              {seriesGroups.map((series) => (
                <li key={`series-${series.id}`}>
                  <Link
                    href={`/series/${encodeApiPathSegment(series.id)}`}
                    className="rounded bg-gray-700 px-2 py-1 text-indigo-200 hover:bg-gray-600"
                    data-testid="author-series-link"
                  >
                    {series.title}
                  </Link>
                  <span className="ms-2 text-sm text-gray-400">
                    {series.works.length} {intl.formatMessage(messages.books)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="slider-header">
          <div className="page-heading">
            {intl.formatMessage(messages.bibliography)}
            <span className="ms-2 text-sm text-gray-400">
              ({data.pagination.totalItems}
              {data.pagination.partial ? '+' : ''})
            </span>
          </div>
        </div>
        <ul className="cards-vertical">
          {data.works.map((work) => (
            <li key={`work-${work.id}`}>
              <TitleCard
                id={work.id}
                title={work.title}
                year={work.firstPublishYear?.toString()}
                image={work.posterPath}
                mediaType="book"
                artist={data.name}
                status={work.mediaInfo?.status ?? MediaStatus.UNKNOWN}
                inProgress={(work.mediaInfo?.downloadStatus ?? []).length > 0}
                canExpand
              />
            </li>
          ))}
        </ul>
        {(offset > 0 || data.works.length < data.pagination.totalItems) && (
          <div className="app-action-row">
            <Button
              disabled={!offset}
              onClick={() =>
                setCursor({ id: authorId, offsets: offsets.slice(0, -1) })
              }
            >
              {intl.formatMessage(globalMessages.previous)}
            </Button>
            <Button
              disabled={
                !data.works.length ||
                offset + data.works.length >= data.pagination.totalItems
              }
              onClick={() =>
                setCursor({
                  id: authorId,
                  offsets: [...offsets, offset + data.works.length],
                })
              }
            >
              {intl.formatMessage(globalMessages.next)}
            </Button>
          </div>
        )}
      </section>
    </>
  );
};

export default AuthorDetails;
