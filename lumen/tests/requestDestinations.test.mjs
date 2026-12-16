import assert from 'node:assert/strict';
import test from 'node:test';
import { destinations } from '../src/requestDestinations.ts';

const services = [
  { id: 1, requestButtonLabel: 'Other household' },
  { id: 0, requestButtonLabel: 'Home' },
  { id: 2, requestButtonLabel: 'Anime', requestButtonAnimeOnly: true },
  { id: 3, requestButtonLabel: '4K', is4k: true },
  { id: 4, requestButtonLabel: '  ' },
];
const grants = ['radarr:1', 'sonarr:0', 'sonarr:2', 'sonarr:3', 'sonarr:4'];
test('only labelled, granted destinations in the correct tier are eligible without a default', () => {
  assert.deepEqual(destinations(services, grants, 'sonarr', false, false), [
    services[1],
  ]);
  assert.deepEqual(destinations(services, grants, 'radarr', false, false), [
    services[0],
  ]);
  assert.deepEqual(destinations(services, grants, 'sonarr', true, false), [
    services[3],
  ]);
  assert.deepEqual(destinations(services, grants, 'sonarr', false, true), [
    services[1],
    services[2],
  ]);
});
test('default is first even when a labelled service appears earlier', () => {
  const fallback = { id: 5, isDefault: true };
  assert.deepEqual(
    destinations([...services, fallback], grants, 'sonarr', false, false),
    [fallback, services[1]]
  );
});
