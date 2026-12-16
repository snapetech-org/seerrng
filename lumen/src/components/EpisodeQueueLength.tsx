import { useLumenLocale } from '../i18n';

export const canSetEpisodeQueue = (permissions?: number) =>
  ((permissions ?? 0) & (2 | 8)) !== 0;

export function EpisodeQueueLength({
  label,
  defaultEpisodeCount,
  draft,
  setDraft,
  busy = false,
}: {
  label: string;
  defaultEpisodeCount: number;
  draft: number;
  setDraft: (count: number) => void;
  busy?: boolean;
}) {
  const { t } = useLumenLocale();
  return (
    <label className="sel">
      <span className="lbl">{label}</span>
      <select
        aria-label={label}
        value={draft}
        disabled={busy}
        onChange={(event) => setDraft(Number(event.target.value))}
      >
        <option value={-1}>
          {t(
            'lumen.requests.episodeQueue.defaultOption',
            'Account default ({count})',
            {
              count:
                defaultEpisodeCount ||
                t('lumen.requests.episodeQueue.off', 'off'),
            }
          )}
        </option>
        <option value={0}>{t('lumen.requests.episodeQueue.off', 'Off')}</option>
        {[1, 2, 3, 4, 5].map((count) => (
          <option key={count} value={count}>
            {count === 1
              ? t('lumen.requests.episodeQueue.oneEpisode', '1 episode')
              : t(
                  'lumen.requests.episodeQueue.multipleEpisodes',
                  '{count} episodes',
                  { count }
                )}
          </option>
        ))}
      </select>
    </label>
  );
}
