import { useState } from 'react';
import type { RequestOptions, SeriesRequestOptions } from '../api';
import { useLumenLocale } from '../i18n';
import { ConfirmSheet } from './ConfirmSheet';
import { AdvancedOptions } from './detail';
import { useQueueStart, type QueueSeries } from './useQueueStart';

export function DetailRequestOptions({
  title,
  kind,
  series,
  is4k,
  allow4k,
  queue,
  fixedOptions,
  onClose,
  onSubmit,
}: {
  title: string;
  kind: 'movie' | 'tv';
  series?: { id: number; tvdbId?: number | null };
  is4k: boolean;
  allow4k?: boolean;
  queue?: QueueSeries;
  fixedOptions?: RequestOptions;
  onClose: () => void;
  onSubmit: (options: SeriesRequestOptions) => void;
}) {
  const { t } = useLumenLocale();
  const [options, setOptions] = useState<RequestOptions>({});
  const [ready, setReady] = useState(false);

  const selected = fixedOptions ?? options;
  const start = useQueueStart(queue, selected.userId, is4k || !!selected.is4k);
  const blocked = (!fixedOptions && !ready) || start.blocked;
  return (
    <ConfirmSheet
      title={t('lumen.quickRequest.title', undefined, { title })}
      body={
        fixedOptions
          ? t('lumen.requests.episodeQueue.title', 'Episode Queue')
          : t('lumen.quickRequest.chooseDestination')
      }
      confirm={t('lumen.movie.action.request', 'Request')}
      cancel={t('lumen.movie.policy.cancel', 'Cancel')}
      confirmDisabled={blocked}
      onClose={onClose}
      onConfirm={() => {
        if (blocked) return;
        onSubmit({
          ...selected,
          is4k: is4k || !!selected.is4k,
          ...(start.override !== undefined && {
            watchAheadEpisodeCount: start.override,
          }),
          ...(start.start && {
            tvdbId: queue?.tvdbId ?? undefined,
            seasonRequests: [start.start],
          }),
        });
      }}
    >
      {start.controls}
      {!fixedOptions && (
        <AdvancedOptions
          kind={kind}
          series={series}
          is4k={is4k}
          allow4k={allow4k}
          onChange={setOptions}
          onReady={setReady}
          inline
        />
      )}
    </ConfirmSheet>
  );
}
