import FollowButton from '@app/components/Following/FollowButton';
import { useState } from 'react';

export default function EpisodeAlert({
  tv,
  seasons,
  fourK,
}: {
  tv: number;
  seasons: { seasonNumber: number; episodeCount: number }[];
  fourK: boolean;
}) {
  const [season, setSeason] = useState(seasons[0]?.seasonNumber);
  const [quality, setQuality] = useState('either');
  const [range, setRange] = useState(false);
  const [start, setStart] = useState('1');
  const [end, setEnd] = useState('1');
  const count = seasons.find((s) => s.seasonNumber === season)?.episodeCount;
  if (!count) return null;
  const first = range ? Number(start) : 0;
  const last = range ? Number(end) : 0;
  const valid =
    !range ||
    (Number.isSafeInteger(first) &&
      Number.isSafeInteger(last) &&
      first >= 1 &&
      last >= first &&
      last <= count &&
      last - first < 2000);
  const label =
    'Season ' +
    season +
    (range ? ' · Episodes ' + first + '–' + last : ' · All listed episodes') +
    (quality === 'either' ? '' : ' · ' + quality.toUpperCase());
  return (
    <details className="app-card-sub card-layout">
      <summary>Let me know when I can watch a whole season</summary>
      <p className="card-body-text">
        Get one update in Following when your linked media server shows every
        chosen episode to your account. All listed episodes uses the current
        season list, which may grow while a show airs.
      </p>
      <div className="app-action-row">
        <label>
          Season{' '}
          <select
            className="input input-lite"
            value={season}
            onChange={(e) => {
              setSeason(Number(e.target.value));
              setStart('1');
              setEnd('1');
            }}
          >
            {seasons.map((s) => (
              <option key={s.seasonNumber} value={s.seasonNumber}>
                {s.seasonNumber} · {s.episodeCount} episodes
              </option>
            ))}
          </select>
        </label>
        <label>
          Quality{' '}
          <select
            className="input input-lite"
            value={quality}
            onChange={(e) => setQuality(e.target.value)}
          >
            <option value="either">Any available copy</option>
            <option value="hd">HD</option>
            {fourK && <option value="4k">4K</option>}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={range}
            onChange={(e) => setRange(e.target.checked)}
          />{' '}
          Choose a range
        </label>
        {range && (
          <>
            <label>
              From episode{' '}
              <input
                className="input input-lite"
                type="number"
                min={1}
                max={count}
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            </label>
            <label>
              Through episode{' '}
              <input
                className="input input-lite"
                type="number"
                min={1}
                max={count}
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
            </label>
          </>
        )}
        {valid ? (
          <FollowButton
            label="Notify me when ready"
            input={{
              kind: 'episode-ready',
              subjectKey: ['tv', tv, season, first, last, quality].join(':'),
              subjectLabel: label + ' · Series #' + tv,
              conditions: { ref: { tmdbId: tv } },
            }}
          />
        ) : (
          <p role="alert">Choose a valid range within this season.</p>
        )}
      </div>
    </details>
  );
}
