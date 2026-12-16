import { useState } from 'react';
import { code, merge, receive, send, unlocked } from './reactionExchange';

export default function BuddyRead({ scope, suggested = '', count = 0 }) {
  const key = 'buddy-read/' + scope;
  const [state, update] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? {};
    } catch {
      return {};
    }
  });
  const [raw, setRaw] = useState('');
  const [message, setMessage] = useState('');
  const [out, setOut] = useState('');
  const book = code(state.edition || '');
  const progress = state.through || 0;
  const notes = state.notes || [];
  const open = unlocked(notes, progress);
  function save(changes) {
    const next = { ...state, ...changes };
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setMessage('');
    } catch {
      setMessage('Local storage is full. Changes are temporary.');
    }
    update(next);
    setOut('');
  }
  function share() {
    try {
      setOut(
        send(
          book,
          notes.filter((n) => n.mine)
        )
      );
    } catch {
      setMessage('Too many notes for one exchange.');
    }
  }
  return (
    <details>
      <summary>
        Buddy read · {notes.length - open.length} reactions waiting
      </summary>
      <p>
        Agree on an edition and chapter numbering. Use the same ISBN or a shared
        reading code in both apps. Your progress stays in this browser.
      </p>
      <label>
        Edition or code{' '}
        <input
          disabled={notes.length > 0}
          maxLength={80}
          value={state.edition || ''}
          placeholder={suggested || 'ISBN or code'}
          onChange={(e) => save({ edition: e.target.value, through: 0 })}
        />
      </label>
      <label>
        Last finished chapter{' '}
        <input
          type="number"
          min={0}
          max={count || 100000}
          value={progress}
          onChange={(e) =>
            save({
              through: Math.min(
                count || 100000,
                Math.max(0, Math.floor(Number(e.target.value) || 0))
              ),
            })
          }
        />
      </label>
      {count > 0 && <span> of {count}</span>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const name = String(data.get('name') || '').trim();
          const text = String(data.get('text') || '').trim();
          const chapter = Number(data.get('chapter'));
          if (
            !book ||
            !name ||
            !text ||
            !Number.isSafeInteger(chapter) ||
            chapter < 1 ||
            chapter > progress
          )
            return;
          if (notes.filter((n) => n.mine).length >= 100) {
            setMessage(
              'The 100-reaction limit for this exchange has been reached.'
            );
            return;
          }
          try {
            save({
              notes: merge(notes, [{ chapter, name, text, mine: true }]),
            });
            e.currentTarget.elements.namedItem('text').value = '';
          } catch {
            setMessage('This reading group is full.');
          }
        }}
      >
        <label>
          Nickname <input name="name" maxLength={40} required />
        </label>
        <label>
          Reveal after chapter{' '}
          <input
            key={progress}
            name="chapter"
            type="number"
            min={1}
            max={progress}
            defaultValue={progress || 1}
            required
          />
        </label>
        <label>
          Reaction <textarea name="text" maxLength={500} required />
        </label>
        <button type="submit" disabled={!book || !progress}>
          Add reaction
        </button>
      </form>
      <ol>
        {open.map((note, i) => (
          <li key={i}>
            Chapter {note.chapter} · {note.name} · {note.text}
          </li>
        ))}
      </ol>
      <p>
        Exchange these codes with your buddy. They hide spoilers in the app.
        Anyone with the code can decode it.
      </p>
      <button
        type="button"
        disabled={!notes.some((n) => n.mine)}
        onClick={share}
      >
        Share only my reactions
      </button>
      {out && (
        <textarea
          aria-label="My reaction code"
          readOnly
          value={out}
          onFocus={(e) => e.target.select()}
        />
      )}
      <label>
        Friend’s reaction code{' '}
        <textarea
          maxLength={100000}
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
        />
      </label>
      <button
        type="button"
        disabled={!book || !raw}
        onClick={() => {
          try {
            const incoming = receive(raw, book);
            if (count && incoming.some((n) => n.chapter > count)) throw Error();
            save({ notes: merge(notes, incoming) });
            setRaw('');
          } catch {
            setMessage(
              'Check the reading code, chapter numbering and reaction data.'
            );
          }
        }}
      >
        Open reached chapters
      </button>
      {notes.length > 0 && (
        <button
          type="button"
          onClick={() => {
            if (
              window.confirm(
                'Remove this book’s reactions and progress from this browser?'
              )
            ) {
              save({ notes: [], through: 0 });
              setRaw('');
            }
          }}
        >
          Reset buddy read
        </button>
      )}
      <p role="status">{message}</p>
    </details>
  );
}
