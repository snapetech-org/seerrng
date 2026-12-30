import {
  defaultCopy,
  planning,
  type PlanningCopy,
} from '@app/utils/planningMessages';
import { useState, type ReactNode } from 'react';
import { nonce, reveal, seal, shelf, type Pick, type Shelf } from './pick-swap';
type Entry = { title: string; status: string };
type Props<T extends Entry> = {
  games: T[];
  open: (entry: T) => ReactNode;
  copy?: PlanningCopy;
  lumen?: boolean;
};

export default function PickSwap<T extends Entry>(props: Props<T>) {
  const [round, reset] = useState(0);
  return (
    <details
      className={props.lumen ? 'adv game-tools' : 'app-card-main card-layout'}
    >
      <summary>Swap secret picks</summary>
      <Swap key={round} {...props} />
      <button
        type="button"
        className={props.lumen ? 'chip' : 'button'}
        onClick={() => reset(round + 1)}
      >
        Start over
      </button>
    </details>
  );
}
function Swap<T extends Entry>({
  games,
  open,
  lumen,
  copy = defaultCopy,
}: Props<T>) {
  const field = lumen ? 'cfg-input' : 'input input-lite';
  const button = lumen ? 'chip' : 'button button-primary';
  const options = games.filter(
    (g) =>
      ['backlog', 'paused'].includes(g.status) &&
      g.title.trim() &&
      g.title.length <= 200
  );
  const [list, mark] = useState<string[]>([]);
  const [mine, start] = useState<Shelf>();
  const [other, pair] = useState<Shelf>();
  const [locked, lock] = useState<{ pick: Pick; digest: string }>();
  const [digest, commit] = useState('');
  const [answer, show] = useState('');
  const [raw, edit] = useState('');
  const [error, report] = useState('');
  const [busy, wait] = useState(false);
  const [index, pick] = useState(0);
  async function step() {
    if (!mine || busy) return;
    wait(true);
    try {
      if (!other) {
        const value = shelf(raw);
        if (value.session === mine.session) throw Error();
        pair(value);
      } else if (!locked) {
        const p = {
          from: mine.session,
          to: other.session,
          index,
          salt: nonce(),
        };
        lock({ pick: p, digest: await seal(p, other) });
      } else if (!digest) {
        if (!/^[a-f0-9]{64}$/.test(raw.trim()) || raw.trim() === locked.digest)
          throw Error();
        commit(raw.trim());
      } else show(await reveal(raw, digest, mine, other));
      report('');
      edit('');
    } catch {
      report(
        !globalThis.crypto?.subtle
          ? copy(planning.lockHttps)
          : copy(planning.checkCode)
      );
    } finally {
      wait(false);
    }
  }
  const message = !mine
    ? ''
    : !other
      ? JSON.stringify(mine)
      : !locked
        ? ''
        : !digest
          ? locked.digest
          : JSON.stringify(locked.pick);
  const winner = options.find((g) => g.title === answer);
  return (
    <div>
      <p>
        Your friend can use My Games here or Game Night in QuestarrNG. Keep both
        tabs open and trade three codes in order. Only selected titles and round
        codes are shared. Use HTTPS or localhost.
      </p>
      {!mine ? (
        <>
          <fieldset>
            <legend>
              Choose up to 100 backlog or paused titles from the games loaded
              here · {list.length} selected
            </legend>
            {Array.from(new Set([...options.map((g) => g.title), ...list])).map(
              (t) => (
                <label key={t}>
                  <input
                    type="checkbox"
                    checked={list.includes(t)}
                    disabled={list.length >= 100 && !list.includes(t)}
                    onChange={(e) =>
                      mark(
                        e.target.checked
                          ? [...list, t]
                          : list.filter((x) => x !== t)
                      )
                    }
                  />{' '}
                  {t}
                </label>
              )
            )}
          </fieldset>
          {!options.length && !list.length && (
            <p>Load a page with backlog or paused games first.</p>
          )}
          <button
            type="button"
            className={button}
            disabled={!list.length}
            onClick={() => {
              if (!globalThis.crypto?.subtle) {
                report(copy(planning.swapHttps));
                return;
              }
              const candidate = { session: nonce(), games: list };
              if (JSON.stringify(candidate).length > 30000) {
                report(copy(planning.shorterList));
                return;
              }
              report('');
              start(candidate);
            }}
          >
            Prepare my shortlist
          </button>
        </>
      ) : answer && other && locked ? (
        <div role="status">
          <p>
            You play {answer}. They play {other.games[locked.pick.index]}.
          </p>
          {winner && open(winner)}
        </div>
      ) : (
        <>
          {message && (
            <label>
              {!other
                ? copy(planning.sendShortlist)
                : !digest
                  ? copy(planning.sendPick)
                  : copy(planning.sendCode)}
              <textarea
                className={field}
                readOnly
                value={message}
                onFocus={(e) => e.target.select()}
              />
            </label>
          )}
          {other && !locked ? (
            <label>
              Pick their next game{' '}
              <select
                className={field}
                onChange={(e) => pick(+e.target.value)}
                value={index}
              >
                {other.games.map((g, i) => (
                  <option value={i} key={g}>
                    {g}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              Paste their{' '}
              {!other
                ? copy(planning.shortlist)
                : !digest
                  ? copy(planning.sealedPick)
                  : copy(planning.revealCode)}
              <textarea
                className={field}
                maxLength={30000}
                value={raw}
                onChange={(e) => edit(e.target.value)}
              />
            </label>
          )}
          <button
            type="button"
            className={button}
            disabled={busy || ((!other || !!locked) && !raw)}
            onClick={() => void step()}
          >
            {!other
              ? copy(planning.openList)
              : !locked
                ? copy(planning.lockPick)
                : !digest
                  ? copy(planning.acceptPick)
                  : copy(planning.revealGames)}
          </button>
        </>
      )}
      <p role="status">{error}</p>
    </div>
  );
}
