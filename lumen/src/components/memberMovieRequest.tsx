import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLumenLocale } from '../i18n';
import { ConfirmSheet } from './ConfirmSheet';
import { canManageRequests } from './detail';
import { useToast } from './toast';

const UNDO_MS = 10_000;

// AUTO_APPROVE | AUTO_APPROVE_MOVIE (or _TV), or their 4K versions
export const videoAutoApproved = (
  permissions: number | undefined,
  kind: 'movie' | 'tv',
  is4k = false
) =>
  typeof permissions === 'number' &&
  Number.isSafeInteger(permissions) &&
  permissions >= 0 &&
  (permissions &
    (is4k
      ? 32768 | (kind === 'tv' ? 131072 : 65536)
      : 128 | (kind === 'tv' ? 512 : 256))) !==
    0;
export const movieAutoApproved = (permissions?: number, is4k = false) =>
  videoAutoApproved(permissions, 'movie', is4k);

/**
 * A member's one-tap movie (or series) request, with a way back. SeerrNG lets members
 * delete their own request only while it waits for approval, so:
 * - a request that waits for approval gets a "Requested · Undo" toast for 10 s;
 * - with automatic approval the download starts at once and can't be taken
 *   back, so the member confirms first instead.
 * Request managers keep the plain one-tap request.
 */
function seriesConfirmTitle(
  t: (
    key: string,
    fallback: string,
    values?: Record<string, string | number>
  ) => string,
  title: string,
  selection?: { selected: number[]; total: number }
): string {
  if (!selection) {
    return t('lumen.request.confirmMovieTitle', 'Request {title}?', {
      title,
    });
  }
  const selected = Array.from(new Set(selection.selected)).sort(
    (a, b) => a - b
  );
  const nums = selected.filter((n) => n > 0).sort((a, b) => a - b);
  if (selected.includes(0)) {
    return nums.length
      ? t(
          'lumen.request.confirmSpecialsAndSeasonsTitle',
          'Request Specials and Seasons {seasons} of {title}?',
          { seasons: nums.join(', '), title }
        )
      : t(
          'lumen.request.confirmSpecialsTitle',
          'Request Specials of {title}?',
          { title }
        );
  }
  if (nums.length === 1) {
    return t(
      'lumen.request.confirmSeasonTitle',
      'Request Season {season} of {title}?',
      { season: nums[0], title }
    );
  }
  if (
    nums.length > 1 &&
    selection.total > 0 &&
    nums.length === selection.total
  ) {
    return t(
      'lumen.request.confirmAllSeasonsTitle',
      'Request all {count} seasons of {title}?',
      { count: selection.total, title }
    );
  }
  if (
    nums.length > 1 &&
    nums.every((n, i) => i === 0 || n === nums[i - 1] + 1)
  ) {
    return t(
      'lumen.request.confirmSeasonRangeTitle',
      'Request Seasons {start}-{end} of {title}?',
      { start: nums[0], end: nums[nums.length - 1], title }
    );
  }
  if (nums.length > 1) {
    return t(
      'lumen.request.confirmSeasonsListTitle',
      'Request Seasons {seasons} of {title}?',
      { seasons: nums.join(', '), title }
    );
  }
  return t('lumen.request.confirmMovieTitle', 'Request {title}?', {
    title,
  });
}

export function useMemberMovieRequest(kind: 'movie' | 'tv' = 'movie') {
  const { user } = useAuth();
  const { t } = useLumenLocale();
  const toast = useToast();
  const member = !!user && !canManageRequests(user.permissions);
  const [ask, setAsk] = useState<{
    title: string;
    seriesSelection?: { selected: number[]; total: number };
    go: () => void;
  }>();
  return {
    /** runs `go` at once (and returns its promise), or after the member
     * confirms when the request can't be undone */
    confirm(
      title: string,
      go: () => Promise<void> | void,
      is4k = false,
      seriesSelection?: { selected: number[]; total: number }
    ): Promise<void> | void {
      if (member && videoAutoApproved(user?.permissions, kind, is4k)) {
        setAsk({ title, seriesSelection, go: () => void go() });
        return;
      }
      return go();
    },
    /** the request's toast; members get Undo while the request still waits */
    requested(
      message: string,
      request: { id?: number; status?: number } | undefined,
      undone?: () => void,
      is4k = false
    ) {
      const waiting =
        request?.status !== undefined
          ? request.status === 1
          : !videoAutoApproved(user?.permissions, kind, is4k);
      if (!member || !waiting || !request?.id) {
        toast(message);
        return;
      }
      const id = request.id;
      toast(message, {
        duration: UNDO_MS,
        action: {
          label: t('lumen.request.undo', 'Undo'),
          run: () => {
            api(`/request/${id}`, { method: 'DELETE' })
              .then(() => {
                toast(t('lumen.request.undone', 'Request cancelled.'));
                undone?.();
              })
              .catch(() =>
                toast(
                  t(
                    'lumen.request.undoFailed',
                    'Couldn’t cancel it here. You can cancel it in Requests.'
                  )
                )
              );
          },
        },
      });
    },
    sheet: ask ? (
      <ConfirmSheet
        title={seriesConfirmTitle(t, ask.title, ask.seriesSelection)}
        body={t(
          'lumen.request.confirmMovieBody',
          'It starts downloading right away.'
        )}
        confirm={t('lumen.common.request', 'Request')}
        cancel={t('lumen.request.notNow', 'Not now')}
        onClose={() => setAsk(undefined)}
        onConfirm={() => {
          const go = ask.go;
          setAsk(undefined);
          go();
        }}
      />
    ) : null,
  };
}
