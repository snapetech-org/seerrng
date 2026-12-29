import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  issue,
  moviePick,
  readPick,
  type PickForTonight,
  type SharedCopy,
} from './eveningRules';
import { mountPad } from './pass-pad';

type Session = {
  title: string;
  status: string;
  id: number;
  memberCount: number;
};
type Props = {
  shared: SharedCopy[];
  read: <T>(path: string) => Promise<T>;
  action: (text: string, click: () => void, disabled?: boolean) => ReactNode;
  lumen?: boolean;
};
export default function Evening({ shared, read, action, lumen }: Props) {
  const [people, setPeople] = useState(2),
    [minutes, setMinutes] = useState(90);
  const [raw, setRaw] = useState(''),
    [note, setNote] = useState('');
  const [picks, setPicks] = useState<PickForTonight[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]),
    [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<number>();
  const [index, setIndex] = useState(-1),
    [round, setRound] = useState(0);
  const [vote, setVote] = useState<number[]>([]),
    [pool, setPool] = useState<number[]>([]);
  const [hidden, setHidden] = useState(false);
  const active = index >= 0;
  const fitting = picks
    .map((p, i) => (issue(p, people, minutes, shared) ? -1 : i))
    .filter((i) => i >= 0);
  function add() {
    try {
      const pick = readPick(raw);
      setPicks([...picks, pick]);
      setRaw('');
      setNote('');
    } catch {
      setNote(
        'Paste a single game night pick from QuestarrNG, ROMarrNG or Pipstead.'
      );
    }
  }
  async function load(s?: Session) {
    setNote('');
    setBusy(true);
    try {
      if (!s) {
        const result = await read<{ sessions: Session[] }>('/watch-sessions');
        const eligible = result.sessions.filter(
          (x) => x.status === 'active' && x.memberCount === people
        );
        setSessions(eligible);
        if (!eligible.length) setNote('No active movie ballot of this size.');
      } else {
        const result = await read<{
          matches: { title: string; id: number; runtime?: number }[];
          hasMore: boolean;
        }>('/watch-sessions/' + s.id + '/matches?take=20');
        const films = result.matches
          .map((m) => moviePick(m, s.memberCount))
          .filter((p): p is PickForTonight => !!p);
        setPicks((prev) => [
          ...prev.filter((p) => p.kind !== 'movie'),
          ...films,
        ]);
        setSelected(s.id);
        setNote(
          films.length +
            ' unanimous movie picks with runtime on the first page. Check access before playing.'
        );
      }
    } catch {
      setNote('Could not load your ballots. Try again.');
    } finally {
      setBusy(false);
    }
  }
  function next() {
    const common = pool.filter((i) => vote.includes(i));
    setVote([]);
    setPool(common);
    setHidden(true);
    if (round === people) {
      setRound(0);
      setIndex(-1);
      setHidden(false);
      setPicks(picks.filter((_, i) => common.includes(i)).slice(0, 3));
      setNote(
        common.length
          ? 'Everyone agreed on these picks.'
          : 'No unanimous match. Start a fresh round.'
      );
    } else setRound(round + 1);
  }
  const row = lumen ? 'toolbar' : 'app-action-row';
  const field = lumen ? 'cfg-input' : 'input input-lite';
  return (
    <details className={lumen ? 'adv game-tools' : 'app-card-main card-layout'}>
      <summary className={lumen ? '' : 'card-title'}>
        Tonight · Games and movies
      </summary>
      {active ? (
        <div className={row}>
          {hidden ? (
            action('Start vote ' + round + ' of ' + people, () =>
              setHidden(false)
            )
          ) : (
            <>
              <p>
                Person {round} of {people} · Choose everything you’d enjoy. Only
                unanimous picks survive.
              </p>
              {fitting.map((i) => (
                <label key={i}>
                  <input
                    type="checkbox"
                    checked={vote.includes(i)}
                    onChange={(e) =>
                      setVote(
                        e.target.checked
                          ? [...vote, i]
                          : vote.filter((x) => x !== i)
                      )
                    }
                  />
                  {picks[i].title}
                </label>
              ))}
              {action('Finish my vote', next)}
            </>
          )}
          {action('Cancel ballot', () => {
            setIndex(-1);
            setVote([]);
            setPool([]);
          })}
        </div>
      ) : (
        <>
          <p className={lumen ? '' : 'card-body-text'}>
            Use one screen and pass it around. Picks stay on this page. Online
            games also need matching owners in the visible household list.
            Confirm guest versions and access separately.
          </p>
          <div className={row}>
            <label>
              People
              <input
                className={field}
                type="number"
                min={1}
                max={99}
                value={people}
                onChange={(e) => {
                  setPeople(Number(e.target.value));
                  setSessions([]);
                  setSelected(undefined);
                  setPicks(picks.filter((p) => p.kind !== 'movie'));
                }}
              />
            </label>
            <label>
              Minutes
              <input
                className={field}
                type="number"
                min={1}
                max={1440}
                value={minutes}
                onChange={(e) => setMinutes(Number(e.target.value))}
              />
            </label>
            {action('Find my movie ballots', () => void load(), busy)}
            {sessions.map((s) => (
              <span key={s.id}>
                {action(
                  (selected === s.id ? 'Refresh ' : 'Add ') + s.title,
                  () => void load(s),
                  busy
                )}
              </span>
            ))}
          </div>
          <div className={row}>
            <label>
              Game night pick
              <input
                className={field}
                value={raw}
                maxLength={4096}
                placeholder="Paste a copied pick"
                onChange={(e) => setRaw(e.target.value)}
              />
            </label>
            {action('Add game', add, !raw.trim() || picks.length >= 50 || busy)}
          </div>
          {picks.map((p, i) => (
            <div key={i} className={row}>
              <span>
                {p.title} · {p.mode} · {p.minutes + p.setup} min{' '}
                {p.build ? '· ' + p.build : ''}{' '}
                {issue(p, people, minutes, shared)}
              </span>
              {p.kind === 'retro' && (
                <Scoreboard
                  key={p.title + p.build}
                  title={p.title}
                  revision={p.build ?? ''}
                />
              )}
              {action(
                'Remove',
                () => setPicks(picks.filter((_, k) => i !== k)),
                busy
              )}
            </div>
          ))}
          {action(
            'Start pass-around ballot',
            () => {
              setPool(fitting);
              setRound(1);
              setIndex(0);
              setHidden(false);
              setVote([]);
              setNote('');
            },
            !fitting.length || busy
          )}
        </>
      )}
      <p role="status">{note}</p>
    </details>
  );
}

function Scoreboard({ title, revision }: { title: string; revision: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) mountPad(ref.current, title, revision);
  }, [title, revision]);
  return (
    <details>
      <summary>Pass the pad</summary>
      <div ref={ref} />
    </details>
  );
}
