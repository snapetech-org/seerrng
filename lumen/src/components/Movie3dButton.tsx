import { useState } from 'react';
import { api } from '../api';
import { friendlyError } from '../errors';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import { useToast } from './toast';

type Movie3dState = {
  enabled: boolean;
  status: 'none' | 'requested' | 'downloading' | 'available';
  canRequest: boolean;
};

/**
 * A 3D copy is a separate file from a separate library, asked for one movie
 * at a time. It's sent at once, and its status never changes the 2D/4K one.
 */
export default function Movie3dButton({
  movieId,
  enabled,
}: {
  movieId: number;
  enabled: boolean;
}) {
  const { t } = useLumenLocale();
  const toast = useToast();
  const { data, refresh } = useApi<Movie3dState>(
    enabled ? `/movie/${movieId}/3d` : null
  );
  const [busy, setBusy] = useState(false);
  if (!enabled || !data?.enabled) return null;

  if (data.status !== 'none') {
    const label =
      data.status === 'available'
        ? t('lumen.movie.3d.available', '3D in library')
        : data.status === 'downloading'
          ? t('lumen.movie.3d.downloading', '3D downloading')
          : t('lumen.movie.3d.requested', '3D requested');
    return (
      <button className="btn btn-quiet" type="button" disabled>
        <Icon name={data.status === 'available' ? 'check' : 'clock'} />
        {label}
      </button>
    );
  }
  if (!data.canRequest) return null;

  const send = async () => {
    setBusy(true);
    try {
      await api<Movie3dState>(`/movie/${movieId}/3d`, { method: 'POST' });
      toast(t('lumen.movie.3d.sent', '3D request sent'));
      refresh();
    } catch (error) {
      toast(
        friendlyError(error, 'Request failed', (id, fallback) =>
          t(id, fallback)
        )
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      className="btn btn-quiet"
      type="button"
      disabled={busy}
      onClick={send}
      data-testid="request-3d"
    >
      <Icon name="plus" />
      {t('lumen.movie.3d.request', 'Request in 3D')}
    </button>
  );
}
