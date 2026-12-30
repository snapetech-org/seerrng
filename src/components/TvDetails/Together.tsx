import {
  defaultCopy,
  planning,
  type PlanningCopy,
} from '@app/utils/planningMessages';
import { useCallback, useEffect, useState, type MouseEvent } from 'react';

import SharedCheckpoint, {
  useSharedCheckpoint,
  type PairClient,
} from './SharedCheckpoint';
type Pact = { name: string; through: string };
export function useTogether(
  person: number | undefined,
  tv: number,
  client?: PairClient
) {
  const key = JSON.stringify(['together-v1', person, tv]);
  const pair = useSharedCheckpoint(key, tv, person && tv ? client : undefined);
  const [record, store] = useState<{ key: string; value: Pact | null }>();
  const [error, fail] = useState(false);
  const load = useCallback(() => {
    try {
      const p = JSON.parse(localStorage.getItem(key) ?? 'null');
      return typeof p?.name === 'string' && typeof p?.through === 'string'
        ? { name: p.name.slice(0, 60), through: p.through.slice(0, 100) }
        : null;
    } catch {
      return undefined;
    }
  }, [key]);
  useEffect(() => {
    const sync = () => {
      const p = load();
      store({ key, value: p ?? null });
      fail(p === undefined);
    };
    sync();
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [key, load]);
  const pact = record?.key === key ? record.value : null;
  function save(value: Pact | null) {
    if (!person || !tv) return;
    try {
      if (value) localStorage.setItem(key, JSON.stringify(value));
      else localStorage.removeItem(key);
      fail(false);
    } catch {
      fail(true);
    }
    store({ key, value });
  }
  function warn(event: MouseEvent) {
    if (!person || !tv) return;
    if (event.type === 'auxclick' && event.button !== 1) return;
    const saved = pair.label
      ? { name: 'your watch partner', through: pair.label }
      : error
        ? pact
        : (load() ?? pact);
    if (!saved) return;
    const question =
      'Saved for you and ' +
      saved.name +
      '. ' +
      (saved.through ? 'Last watched together · ' + saved.through + '. ' : '') +
      'Ready to watch together or continue anyway?';
    if (!window.confirm(question)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
  return {
    pair,
    pact,
    save,
    warn,
    error,
    identity: key,
    enabled: !!person && !!tv,
  };
}
export default function Together({
  plan,
  copy = defaultCopy,
  lumen = false,
}: {
  plan: ReturnType<typeof useTogether>;
  copy?: PlanningCopy;
  lumen?: boolean;
}) {
  const { pact, error, enabled, save } = plan;
  if (!enabled) return null;
  const field = lumen ? 'sel' : 'input input-lite';
  return (
    <details className={lumen ? 'adv plan-card' : 'app-card-sub card-layout'}>
      <summary>
        {plan.pair.label
          ? copy(planning.saved) + plan.pair.label
          : pact
            ? copy(planning.saved) + pact.name
            : copy(planning.saveTogether)}
      </summary>
      <SharedCheckpoint copy={copy} pair={plan.pair} lumen={lumen} />
      {plan.pair.enabled && <h4>Private reminder on this device</h4>}
      <p>
        Get a warning before starting this show here. Each person can set their
        own reminder in this browser.
      </p>
      <form
        key={JSON.stringify(pact)}
        className={lumen ? 'toolbar' : 'app-action-row'}
        onSubmit={(e) => {
          e.preventDefault();
          const d = new FormData(e.currentTarget);
          save({
            name: String(d.get('name') || '').trim() || 'my watch partner',
            through: String(d.get('through') || '').trim(),
          });
        }}
      >
        <label>
          Watching with{' '}
          <input
            className={field}
            name="name"
            maxLength={60}
            defaultValue={pact?.name}
            placeholder="My watch partner"
          />
        </label>
        <label>
          Finished together{' '}
          <input
            className={field}
            name="through"
            maxLength={100}
            defaultValue={pact?.through}
            placeholder="Season 2, episode 3"
          />
        </label>
        <button
          className={lumen ? 'btn btn-primary' : 'button button-primary'}
          type="submit"
        >
          {pact ? copy(planning.updateCheckpoint) : copy(planning.saveReminder)}
        </button>
        {pact && (
          <button
            className={lumen ? 'btn btn-quiet' : 'button'}
            type="button"
            onClick={() => save(null)}
          >
            Stop reminders
          </button>
        )}
      </form>
      {error && (
        <p role="alert">
          Storage unavailable. Changes last until you leave this page.
        </p>
      )}
    </details>
  );
}
