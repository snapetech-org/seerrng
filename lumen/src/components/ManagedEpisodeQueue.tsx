import { useRef, useState } from 'react';
import { api } from '../api';
import { friendlyError } from '../errors';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { ConfirmSheet } from './ConfirmSheet';
import { ServiceNote } from './extra';
import { SettingRow } from './SettingRow';

export default function ManagedEpisodeQueue({
  id,
  name,
}: {
  id: number;
  name: string;
}) {
  const { t } = useLumenLocale();
  const path = `/user/${id}/settings/episode-queue`;
  const queue = useApi<{ defaultEpisodeCount: number }>(path, {
    keepDuringRefresh: true,
  });
  const [draft, setDraft] = useState<number>();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const working = useRef(false);
  const count = draft ?? queue.data?.defaultEpisodeCount;

  async function save() {
    if (working.current || count === undefined) return;
    working.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(path, {
        method: 'POST',
        body: JSON.stringify({ defaultEpisodeCount: count }),
      });
      setNotice(
        t('lumen.managedEpisodeQueue.saved', 'Episode Queue default saved.')
      );
      setDraft(undefined);
      queue.reload();
    } catch (failure) {
      setError(
        friendlyError(
          failure,
          t(
            'lumen.managedEpisodeQueue.saveFailure',
            'Could not save the Episode Queue default.'
          ),
          t
        )
      );
    } finally {
      working.current = false;
      setBusy(false);
      setConfirm(false);
    }
  }

  return (
    <div>
      <ServiceNote
        error={queue.error}
        what={t('lumen.managedEpisodeQueue.title', 'Episode Queue default')}
        retry={queue.reload}
      />
      {!queue.data && !queue.error && (
        <p className="note" role="status">
          {t('lumen.managedEpisodeQueue.loading', 'Loading Episode Queue…')}
        </p>
      )}
      {error && (
        <p className="note" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="note" role="status">
          {notice}
        </p>
      )}
      {queue.data && (
        <div>
          <div className="setlist">
            <SettingRow
              field
              registryId="you-tv-episode-queue"
              label={t(
                'lumen.managedEpisodeQueue.episodesAhead',
                'Episodes Ahead'
              )}
            >
              {(controlId) => (
                <select
                  id={controlId}
                  className="cfg-select"
                  value={count}
                  disabled={busy}
                  onChange={(event) => {
                    setDraft(Number(event.target.value));
                    setNotice('');
                  }}
                >
                  <option value={0}>
                    {t('lumen.managedEpisodeQueue.off', 'Off')}
                  </option>
                  {[1, 2, 3, 4, 5].map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              )}
            </SettingRow>
          </div>
          <div className="toolbar">
            <button
              className="btn btn-tonal btn-sm"
              disabled={busy || count === queue.data.defaultEpisodeCount}
              onClick={() => setConfirm(true)}
            >
              {t('lumen.managedEpisodeQueue.saveDefault', 'Save Default')}
            </button>
          </div>
        </div>
      )}
      {confirm && (
        <ConfirmSheet
          title={t(
            'lumen.managedEpisodeQueue.confirmTitle',
            'Save Episode Queue default for {name}?',
            { name }
          )}
          body={t(
            'lumen.managedEpisodeQueue.confirmBody',
            'This applies to existing and future interactive TV requests. Episodes already requested stay in place.'
          )}
          confirm={t('lumen.managedEpisodeQueue.saveDefault', 'Save Default')}
          cancel={t('lumen.managedEpisodeQueue.goBack', 'Go Back')}
          busy={busy}
          onConfirm={() => void save()}
          onClose={() => {
            if (!working.current) setConfirm(false);
          }}
        />
      )}
    </div>
  );
}
