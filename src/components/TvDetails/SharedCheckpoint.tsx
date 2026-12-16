import { planning, type PlanningCopy } from '@app/utils/planningMessages';
import { useCallback, useEffect, useRef, useState } from 'react';

type State =
  | { status: 'none' }
  | {
      status: 'pending' | 'paired';
      revision: string;
      season: number;
      episode: number;
      code?: string;
    };
type Action =
  | { action: 'invite' }
  | { action: 'join'; code: string }
  | { action: 'leave'; revision: string }
  | { action: 'checkpoint'; season: number; episode: number; revision: string };
export type PairClient = (path: string, body?: Action) => Promise<State>;

export function useSharedCheckpoint(
  key: string,
  series: number,
  client?: PairClient
) {
  const [info, setInfo] = useState<{ key: string; data: State }>();
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const generation = useRef({ count: 0 });
  const writing = useRef(false);
  const current = info?.key === key ? info.data : undefined;
  const run = useCallback(
    async (action?: Action) => {
      if (!client || writing.current) return;
      const token = ++generation.current.count;
      if (action) {
        writing.current = true;
        setBusy(true);
      }
      try {
        const data = await client('/together/' + series, action);
        if (generation.current.count !== token) return;
        setInfo((previous) => {
          if (
            data.status === 'pending' &&
            previous?.key === key &&
            previous.data.status === 'pending' &&
            previous.data.revision === data.revision
          )
            return previous;
          return { key, data };
        });
        setProblem('');
      } catch {
        if (generation.current.count === token)
          setProblem(
            action
              ? 'Could not save. Check your code or refresh for the latest checkpoint.'
              : 'Shared checkpoint unavailable. Refresh to try again.'
          );
      } finally {
        if (generation.current.count === token && action) {
          writing.current = false;
          setBusy(false);
        }
      }
    },
    [key, series, client]
  );
  useEffect(() => {
    writing.current = false;
    setBusy(false);
    setProblem('');
    if (!client) return;
    const update = () => {
      if (!document.hidden) void run();
    };
    void run();
    window.addEventListener('focus', update);
    const active = generation.current;
    const timer = window.setInterval(update, 60000);
    return () => {
      active.count++;
      window.removeEventListener('focus', update);
      window.clearInterval(timer);
    };
  }, [run, client]);
  const label =
    current?.status === 'paired'
      ? current.episode
        ? 'S' + current.season + ' E' + current.episode
        : 'Not started'
      : undefined;
  return { enabled: !!client, run, current, busy, problem, label };
}

export default function SharedCheckpoint({
  pair,
  copy,
  lumen,
}: {
  pair: ReturnType<typeof useSharedCheckpoint>;
  copy: PlanningCopy;
  lumen: boolean;
}) {
  const { enabled, run, current, busy, problem, label } = pair;
  if (!enabled) return null;
  const button = lumen ? 'btn btn-quiet' : 'button';
  const field = lumen ? 'sel' : 'input input-lite';
  const refresh = (
    <button
      type="button"
      className={button}
      disabled={busy}
      onClick={() => void run()}
    >
      Refresh
    </button>
  );
  if (!current)
    return (
      <p role="status">
        {problem || copy(planning.checkingCheckpoint)} {problem && refresh}
      </p>
    );
  return (
    <section>
      <h4>Share this show with one person</h4>
      {current.status === 'none' && (
        <>
          <p>
            Use a one-time code on this show in another account on this server.
            Both of you get a reminder before playing here. Only the checkpoint
            you enter together is shared.
          </p>
          <button
            className={button}
            type="button"
            disabled={busy}
            onClick={() => void run({ action: 'invite' })}
          >
            Invite a watch partner
          </button>
          <form
            className={lumen ? 'toolbar' : 'app-action-row'}
            onSubmit={(e) => {
              e.preventDefault();
              const code = String(
                new FormData(e.currentTarget).get('code') || ''
              ).trim();
              void run({ action: 'join', code });
            }}
          >
            <label>
              Invitation code{' '}
              <input
                className={field}
                name="code"
                autoComplete="off"
                required
                maxLength={40}
              />
            </label>
            <button className={button} type="submit" disabled={busy}>
              Join and share checkpoint
            </button>
          </form>
        </>
      )}
      {current.status === 'pending' && (
        <>
          <p>
            Waiting for your partner. The first account to enter this code on
            the same series can join within 24 hours.
          </p>
          {current.code ? (
            <label>
              Copy this code now{' '}
              <input
                className={field}
                readOnly
                value={current.code}
                onFocus={(e) => e.currentTarget.select()}
              />
            </label>
          ) : (
            <p>To get a new code, cancel this invitation and start another.</p>
          )}
        </>
      )}
      {current.status === 'paired' && (
        <>
          <p role="status">
            Last watched together · {label}. Either of you can change this.
            Enter episode 0 to reset.
          </p>
          <form
            key={current.revision}
            className={lumen ? 'toolbar' : 'app-action-row'}
            onSubmit={(e) => {
              e.preventDefault();
              const d = new FormData(e.currentTarget);
              void run({
                action: 'checkpoint',
                revision: current.revision,
                season: Number(d.get('season')),
                episode: Number(d.get('episode')),
              });
            }}
          >
            <label>
              Season{' '}
              <input
                className={field}
                type="number"
                name="season"
                min={0}
                max={9999}
                required
                defaultValue={current.season}
              />
            </label>
            <label>
              Episode{' '}
              <input
                className={field}
                type="number"
                name="episode"
                min={0}
                max={99999}
                required
                defaultValue={current.episode}
              />
            </label>
            <button type="submit" className={button} disabled={busy}>
              Update for both of us
            </button>
          </form>
        </>
      )}
      {current.status !== 'none' && (
        <button
          disabled={busy}
          className={button}
          type="button"
          onClick={() => {
            if (
              current.status === 'pending' ||
              window.confirm('Remove this shared checkpoint for both accounts?')
            )
              void run({ action: 'leave', revision: current.revision });
          }}
        >
          {current.status === 'pending'
            ? copy(planning.cancelInvite)
            : copy(planning.stopSharing)}
        </button>
      )}
      {refresh}
      {problem && <p role="alert">{problem}</p>}
    </section>
  );
}
