export interface Episode {
  episodeNumber: number;
  name?: string;
  availabilitySources?: { hd: boolean; fourK: boolean }[];
  sonarrAvailability?: { hd: boolean; fourK: boolean };
}

export interface SeasonEpisodes {
  seasonNumber: number;
  episodes: Episode[];
}

export const eligibleEpisode = (
  seasonNumber: number,
  episode: Episode,
  pending: ReadonlyMap<number, Set<number>>,
  quality: 'hd' | 'fourK'
) =>
  Number.isSafeInteger(episode.episodeNumber) &&
  episode.episodeNumber > 0 &&
  !pending.get(seasonNumber)?.has(episode.episodeNumber) &&
  !episode.sonarrAvailability?.[quality] &&
  !episode.availabilitySources?.some((source) => source[quality]);
