export interface Destination {
  id: number;
  name: string;
  isDefault: boolean;
  is4k?: boolean;
  requestButtonLabel?: string;
  requestButtonAnimeOnly?: boolean;
}

export function destinations(
  servers: Destination[],
  grants: string[],
  service: string,
  is4k: boolean,
  anime: boolean
) {
  const eligible = servers.filter(
    (s) => !!s.is4k === is4k && (!s.requestButtonAnimeOnly || anime)
  );
  return [
    ...eligible.filter((s) => s.isDefault),
    ...eligible.filter(
      (s) =>
        !s.isDefault &&
        s.requestButtonLabel?.trim() &&
        grants.includes(service + ':' + s.id)
    ),
  ];
}
