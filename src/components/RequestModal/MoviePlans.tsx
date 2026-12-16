import Button from '@app/components/Common/Button';
import FollowButton from '@app/components/Following/FollowButton';
import { planning } from '@app/utils/planningMessages';
import type { MovieDetails } from '@server/models/Movie';
import { useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

export type Trade = {
  id: number;
  tmdbId: number;
  updatedAt: string;
  is4k: boolean;
};
export function TradeChoice({
  trade,
  chosen,
  onChange,
}: {
  trade: Trade;
  chosen: boolean;
  onChange: () => void;
}) {
  const { data } = useSWR<MovieDetails>('/api/v1/movie/' + trade.tmdbId);
  if (!data?.title) return null;
  return (
    <label>
      <input type="radio" checked={chosen} onChange={onChange} /> Withdraw{' '}
      {data.title} · {trade.is4k ? '4K' : 'HD'} · request #{trade.id} · 1 movie
      credit
    </label>
  );
}

export function MoviePlan({
  person,
  movie,
  quality,
  apply,
}: {
  person: number;
  movie: number;
  quality: boolean;
  apply?: () => void;
}) {
  const intl = useIntl();
  const key = 'movie-deadline/' + person + '/' + movie;
  const blank = { deadline: '', must: '', upgrade: true };
  const [plan, setPlan] = useState(blank);
  const [saved, setSaved] = useState('');
  const [error, fail] = useState(false);
  const [now, tick] = useState(Date.now());
  useEffect(() => {
    try {
      const stored = localStorage.getItem(key);
      if (stored) {
        const prior = JSON.parse(stored);
        if (
          typeof prior?.deadline === 'string' &&
          typeof prior.must === 'string' &&
          typeof prior.upgrade === 'boolean'
        ) {
          setPlan(prior);
          setSaved(prior.deadline);
        }
      }
    } catch {
      fail(true);
    }
    const timer = setInterval(() => tick(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [key]);
  function save(clear = false) {
    try {
      if (clear) {
        localStorage.removeItem(key);
        setPlan(blank);
        setSaved('');
      } else {
        localStorage.setItem(key, JSON.stringify(plan));
        setSaved(plan.deadline);
      }
      fail(false);
    } catch {
      fail(true);
    }
  }
  const due = !!saved && new Date(saved).getTime() <= now;
  return (
    <details className="app-card-sub card-layout">
      <summary>
        {due
          ? intl.formatMessage(planning.reviewFallback)
          : saved
            ? intl.formatMessage(planning.fallback) +
              new Date(saved).toLocaleString()
            : intl.formatMessage(planning.planFallback)}
      </summary>
      <p className="card-body-text">
        Your requirements stay in this browser. After saving, you can also add
        the date to Following on your account. No request or upgrade runs
        automatically.
      </p>
      <label>
        Review by{' '}
        <input
          className="input input-lite"
          type="datetime-local"
          value={plan.deadline}
          onChange={(e) => setPlan({ ...plan, deadline: e.target.value })}
        />
      </label>
      <label>
        Keep these requirements{' '}
        <input
          maxLength={240}
          placeholder="English captions, original audio"
          className="input input-lite"
          value={plan.must}
          onChange={(e) => setPlan({ ...plan, must: e.target.value })}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={plan.upgrade}
          onChange={(e) => setPlan({ ...plan, upgrade: e.target.checked })}
        />{' '}
        I still want the 4K version later
      </label>
      <div className="app-action-row">
        <Button
          type="button"
          buttonSize="sm"
          disabled={!Number.isFinite(Date.parse(plan.deadline))}
          onClick={() => save()}
        >
          Save reminder
        </Button>
        {saved && (
          <Button type="button" buttonSize="sm" onClick={() => save(true)}>
            Clear reminder
          </Button>
        )}
      </div>
      {saved &&
        saved === plan.deadline &&
        !due &&
        Number.isFinite(Date.parse(saved)) && (
          <div>
            <FollowButton
              label="Remind me in Following"
              input={{
                kind: 'movie-review',
                subjectKey: 'movie:' + movie + ':' + Date.parse(saved),
                subjectLabel:
                  'Movie #' +
                  movie +
                  ' · HD review ' +
                  new Date(saved).toLocaleString(),
                conditions: { ref: { tmdbId: movie } },
              }}
            />
            <p className="card-body-text">
              Following checks periodically. Manage or remove server reminders
              separately in Following.
            </p>
          </div>
        )}
      {due && (
        <p role="status">
          Confirm {plan.must || intl.formatMessage(planning.requirements)} on
          the HD version.{' '}
          {plan.upgrade
            ? intl.formatMessage(planning.keepUpgrade)
            : intl.formatMessage(planning.reviewPending)}
        </p>
      )}
      {due && quality && apply && (
        <Button type="button" buttonSize="sm" onClick={apply}>
          Review HD settings
        </Button>
      )}
      {error && <p role="alert">Could not save on this device.</p>}
    </details>
  );
}
