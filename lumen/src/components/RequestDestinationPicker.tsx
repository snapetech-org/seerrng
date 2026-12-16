import { useLayoutEffect, useState } from 'react';
import { api, registerDestinationPicker, type User } from '../api';
import { useLumenLocale } from '../i18n';
import { destinations, type Destination } from '../requestDestinations';
import { ConfirmSheet } from './ConfirmSheet';

type Choice = {
  options: Destination[];
  select: (destination?: Destination) => void;
};

// Resolve at submission so one-click actions and individual collection items
// use the same grants and title restrictions as the detail pages.
export default function RequestDestinationPicker({ user }: { user: User }) {
  const { t } = useLumenLocale();
  const [choice, setChoice] = useState<Choice>();
  const [selected, setSelected] = useState(0);
  useLayoutEffect(() => {
    let live = true;
    let pending: Choice | undefined;
    const cancel = () => {
      throw new DOMException('Request cancelled', 'AbortError');
    };
    const unregister = registerDestinationPicker(async (kind, id, options) => {
      const service = kind === 'movie' ? 'radarr' : 'sonarr';
      const grants = user.requestServices ?? [];
      if (
        options.serverId != null ||
        options.requestServiceServerId != null ||
        options.userId != null ||
        !grants.some((key) => key.startsWith(service + ':'))
      )
        return options;
      const servers = await api<Destination[]>('/service/' + service);
      const candidates = destinations(
        servers,
        grants,
        service,
        !!options.is4k,
        true
      );
      const anime =
        candidates.some((s) => s.requestButtonAnimeOnly) &&
        !!(
          await api<{ keywords?: { id: number }[] }>('/' + kind + '/' + id)
        ).keywords?.some((k) => k.id === 210024);
      if (!live || pending) return cancel();
      const available = destinations(
        servers,
        grants,
        service,
        !!options.is4k,
        anime
      );
      if (!available.length && candidates.length)
        throw new Error(t('lumen.bookSeries.destinationUnavailable'));
      if (!available.length) return options;
      const destination =
        available.length === 1
          ? available[0]
          : await new Promise<Destination | undefined>((select) => {
              pending = { options: available, select };
              setSelected(0);
              setChoice(pending);
            });
      pending = undefined;
      if (!live || !destination) return cancel();
      return destination.isDefault
        ? options
        : { ...options, requestServiceServerId: destination.id };
    });
    return () => {
      live = false;
      unregister();
      pending?.select();
      setChoice(undefined);
    };
  }, [user, t]);
  if (!choice) return null;
  function close(destination?: Destination) {
    choice?.select(destination);
    setChoice(undefined);
  }
  return (
    <ConfirmSheet
      title={t('lumen.common.request')}
      body={t('lumen.quickRequest.chooseDestination')}
      confirm={t('lumen.common.request')}
      cancel={t('lumen.movie.policy.cancel')}
      onClose={() => close()}
      onConfirm={() => close(choice.options[selected])}
    >
      <label className="sel">
        <span className="lbl">{t('lumen.detail.server')}</span>
        <select
          value={selected}
          onChange={(event) => setSelected(Number(event.target.value))}
        >
          {choice.options.map((s, index) => (
            <option key={s.id} value={index}>
              {s.isDefault
                ? s.name
                : s.requestButtonLabel + ' (' + s.name + ')'}
            </option>
          ))}
        </select>
      </label>
    </ConfirmSheet>
  );
}
