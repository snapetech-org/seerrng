import type { ReadarrSettings } from '@server/lib/settings';

export type BookServiceFormat = 'ebook' | 'audiobook';

export const isBinderyService = (
  service: Pick<ReadarrSettings, 'backend'>
): boolean => service.backend === 'bindery';

export const getReadarrServiceFormats = (
  service: Pick<ReadarrSettings, 'backend' | 'serviceType'>
): BookServiceFormat[] => {
  if (service.backend !== 'readarr' && service.serviceType === 'both') {
    return ['ebook', 'audiobook'];
  }

  return [service.serviceType === 'audiobook' ? 'audiobook' : 'ebook'];
};

export const readarrServiceSupportsFormat = (
  service: Pick<ReadarrSettings, 'backend' | 'serviceType'>,
  format: BookServiceFormat
): boolean => getReadarrServiceFormats(service).includes(format);

export const isReadarrBackend = (
  service: Pick<ReadarrSettings, 'backend'>
): boolean => service.backend === undefined || service.backend === 'readarr';

// Use the same destination during admission and when persisting the targets.
// A LazyLibrarian default cannot itself be the source of a catalog result.
export const defaultBookDestination = (
  servers: ReadarrSettings[],
  catalogId: number | undefined,
  format: BookServiceFormat
) => {
  const eligible = servers.filter((service) =>
    readarrServiceSupportsFormat(service, format)
  );
  const primary = eligible.find((service) => service.isDefault) ?? eligible[0];
  return primary?.backend === 'lazylibrarian'
    ? primary
    : (eligible.find((service) => service.id === catalogId) ?? primary);
};
