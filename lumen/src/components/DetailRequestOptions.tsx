import { useState } from 'react';
import type { RequestOptions } from '../api';
import { useLumenLocale } from '../i18n';
import { ConfirmSheet } from './ConfirmSheet';
import { AdvancedOptions } from './detail';

export function DetailRequestOptions({
  title,
  kind,
  series,
  is4k,
  allow4k,
  onClose,
  onSubmit,
}: {
  title: string;
  kind: 'movie' | 'tv';
  series?: { id: number; tvdbId?: number | null };
  is4k: boolean;
  allow4k?: boolean;
  onClose: () => void;
  onSubmit: (options: RequestOptions) => void;
}) {
  const { t } = useLumenLocale();
  const [options, setOptions] = useState<RequestOptions>({});
  const [ready, setReady] = useState(false);

  return (
    <ConfirmSheet
      title={t('lumen.quickRequest.title', undefined, { title })}
      body={t('lumen.quickRequest.chooseDestination')}
      confirm={t('lumen.movie.action.request', 'Request')}
      cancel={t('lumen.movie.policy.cancel', 'Cancel')}
      confirmDisabled={!ready}
      onClose={onClose}
      onConfirm={() => onSubmit({ ...options, is4k: is4k || !!options.is4k })}
    >
      <AdvancedOptions
        kind={kind}
        series={series}
        is4k={is4k}
        allow4k={allow4k}
        onChange={setOptions}
        onReady={setReady}
        inline
      />
    </ConfirmSheet>
  );
}
