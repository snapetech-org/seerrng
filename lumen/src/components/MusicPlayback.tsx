import type { MusicServiceSummary } from '../api';
import { useAuth } from '../auth';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import {
  allowedMusicPlayers,
  asMusicPlayer,
  aurralBaseUrl,
  AVAILABLE_MUSIC_PLAYERS,
  isAndroid,
  openPlayer,
  playLink,
  previewKey,
  stopPreview,
  storedMusicPlayer,
  togglePreview,
  usePreview,
  usePreviewStatus,
  type MusicPlayer,
  type PlayableTrack,
  type PlayTarget,
} from '../musicPlayback';
import { useExperience, usePrefs } from '../settings';
import { Cover } from './cards';
import { canRequestMusic } from './detail';
import { SettingRow } from './SettingRow';

// Where Play goes for this person. The picker offers the apps the admin allows (Lumen
// settings), Aurral only with an Aurral service and Hearth only on Android phones; a saved
// choice that is no longer offered falls back to the admin's default, then the first app.
// With no app offered, Play has nowhere to go and songs keep their previews.
export function useMusicPlayer() {
  const { user } = useAuth();
  const { prefs, set, adminConfig, locked } = usePrefs();
  // the music apps are part of music access: without it there is nothing to play in
  const musicAccess = canRequestMusic(user?.permissions);
  const services = useApi<MusicServiceSummary[]>(
    user && musicAccess ? '/service/music' : null
  );
  const aurralBase = aurralBaseUrl(services.data);
  const offered = allowedMusicPlayers(adminConfig.musicPlayers).filter(
    (value) =>
      AVAILABLE_MUSIC_PLAYERS.includes(value) &&
      (value !== 'aurral' || !services.data || Boolean(aurralBase)) &&
      (value !== 'hearth' || isAndroid())
  );
  const chosen = asMusicPlayer(prefs.musicPlayer);
  const adminDefault = asMusicPlayer(adminConfig.defaults?.musicPlayer);
  const player: MusicPlayer | null = !musicAccess
    ? null
    : chosen && offered.includes(chosen)
      ? chosen
      : adminDefault && offered.includes(adminDefault)
        ? adminDefault
        : (offered[0] ?? null);
  const linkFor = (target: PlayTarget) =>
    player ? playLink(player, target, aurralBase) : null;
  return {
    player,
    offered,
    locked: locked.has('musicPlayer'),
    previews: prefs.musicPreviews,
    aurralBase,
    linkFor,
    play: (target: PlayTarget) => {
      const url = linkFor(target);
      if (url) openPlayer(url);
    },
    setPlayer: (value: MusicPlayer) =>
      set('musicPlayer', storedMusicPlayer(value)),
    setPreviews: (value: boolean) => set('musicPreviews', value),
  };
}

export const playerName = (
  player: MusicPlayer,
  t: ReturnType<typeof useLumenLocale>['t']
) =>
  player === 'plex'
    ? 'Plex'
    : player === 'hearth'
      ? t('lumen.music.player.hearth', 'Hearth app')
      : 'Aurral';

// "When you press Play" on the You page: the music app and the 30-second previews.
export function MusicPlayerSettings() {
  const { t } = useLumenLocale();
  const experience = useExperience();
  const showPlayer = experience.isSettingVisible('you-music-player');
  const showPreviews = experience.isSettingVisible('you-music-previews');
  const {
    player,
    offered,
    locked,
    previews,
    setPlayer,
    setPreviews,
    aurralBase,
  } = useMusicPlayer();
  const help: Record<MusicPlayer, string> = {
    aurral: aurralBase
      ? t(
          'lumen.music.player.aurralHelp',
          'Opens the song or album in Aurral. Every Play reuses one Aurral tab, so music keeps playing while you browse.'
        )
      : t(
          'lumen.music.player.aurralMissing',
          'Aurral has no web address in SeerrNG yet.'
        ),
    plex: t(
      'lumen.music.player.plexHelp',
      'Searches for it in Plex, in the same reused tab.'
    ),
    hearth: t(
      'lumen.music.player.hearthHelp',
      'Opens it in the Hearth app on this phone.'
    ),
  };
  return (
    <>
      {showPlayer && offered.length > 0 && (
        <div
          id="music-player"
          className="setlist play-picker"
          role="radiogroup"
          aria-label={t('lumen.music.musicApp', 'Music app')}
        >
          {offered.map((value) => (
            <SettingRow
              key={value}
              registryId="you-music-player"
              label={playerName(value, t)}
              help={
                locked
                  ? t('lumen.me.setByAdmin', 'Set by your admin')
                  : help[value]
              }
              details={help[value]}
            >
              {(inputId) => (
                <input
                  id={inputId}
                  type="radio"
                  name="music-player"
                  value={value}
                  checked={player === value}
                  disabled={locked}
                  onChange={() => void setPlayer(value)}
                />
              )}
            </SettingRow>
          ))}
        </div>
      )}
      {showPreviews && (
        <div className="setlist">
          <SettingRow
            id="music-previews"
            registryId="you-music-previews"
            label={t('lumen.music.previews', '30-second previews')}
            helpKey="lumen.music.previewsHelp"
            help="Hear songs you don’t have yet before you get them."
          >
            {(inputId) => (
              <input
                id={inputId}
                type="checkbox"
                checked={previews}
                onChange={(event) => {
                  if (!event.target.checked) stopPreview();
                  void setPreviews(event.target.checked);
                }}
              />
            )}
          </SettingRow>
        </div>
      )}
    </>
  );
}

export function PreviewButton({
  track,
  cover,
}: {
  track: PlayableTrack;
  cover?: string | null;
}) {
  const { t } = useLumenLocale();
  const status = usePreviewStatus(previewKey(track));
  const playing = status === 'playing';
  const loading = status === 'loading';
  const missing = status === 'missing';
  const label = playing
    ? t('lumen.music.pausePreview', 'Pause preview of {title}', {
        title: track.title,
      })
    : t('lumen.music.playPreview', 'Preview {title}', { title: track.title });
  return (
    <button
      type="button"
      className={playing ? 'btn-icon preview-btn on' : 'btn-icon preview-btn'}
      aria-label={label}
      title={
        missing
          ? t('lumen.music.noPreview', 'No preview for this song')
          : t('lumen.music.preview30', '30-second preview')
      }
      aria-pressed={playing}
      disabled={missing}
      aria-busy={loading}
      onClick={() => togglePreview(track, cover)}
    >
      <Icon name={playing ? 'pause' : 'play'} size="sm" />
    </button>
  );
}

const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// One preview at a time, pinned to the bottom of the page while it plays.
export function MusicPreviewBar() {
  const { t } = useLumenLocale();
  const preview = usePreview();
  if (!preview.key || !preview.track) return null;
  const track = preview.track;
  const pct = Math.min(
    100,
    Math.round((preview.position / (preview.duration || 30)) * 100)
  );
  return (
    <div
      className="preview-bar"
      role="region"
      aria-label={t('lumen.music.previewPlayer', 'Preview player')}
    >
      <span className="preview-art">
        <Cover
          src={preview.cover ?? undefined}
          title={track.title}
          icon="music"
        />
      </span>
      <span className="preview-meta">
        <b>{preview.title}</b>
        <small>
          {preview.status === 'missing'
            ? t('lumen.music.noPreview', 'No preview for this song')
            : [preview.artistName, t('lumen.music.previewWord', 'Preview')]
                .filter(Boolean)
                .join(' · ')}
        </small>
      </span>
      <PreviewButton track={track} cover={preview.cover} />
      <span className="preview-time">{clock(preview.position)}</span>
      <span
        className="preview-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={t('lumen.music.previewProgress', 'Preview progress')}
      >
        <i style={{ width: `${pct}%` }} />
      </span>
      <span className="preview-time">{clock(preview.duration)}</span>
      <button
        type="button"
        className="btn-icon"
        aria-label={t('lumen.music.closePreview', 'Close preview')}
        onClick={stopPreview}
      >
        <Icon name="x" size="sm" />
      </button>
    </div>
  );
}

export function PlayButton({
  target,
  label,
  className = 'btn btn-primary btn-sm',
}: {
  target: PlayTarget;
  label?: string;
  className?: string;
}) {
  const { t } = useLumenLocale();
  const { linkFor, player } = useMusicPlayer();
  const url = linkFor(target);
  if (!url || !player) return null;
  const name =
    target.kind === 'track'
      ? target.track.title
      : target.kind === 'album'
        ? target.album.title
        : target.artist.name;
  return (
    <a
      className={className}
      href={url}
      target="lumen-music-player"
      rel="noreferrer"
      aria-label={t('lumen.music.playIn', 'Play {title} in {app}', {
        title: name,
        app: playerName(player, t),
      })}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        openPlayer(url);
      }}
    >
      <Icon name="play" size="sm" />
      {label ?? t('lumen.music.play', 'Play')}
    </a>
  );
}
