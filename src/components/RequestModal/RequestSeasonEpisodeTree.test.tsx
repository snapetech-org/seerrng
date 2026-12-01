import type { SeasonEpisodeSelection } from '@server/interfaces/api/seasonInterfaces';
import type { SeasonWithEpisodes, TvDetails } from '@server/models/Tv';
import { JSDOM } from 'jsdom';
import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { IntlProvider } from 'react-intl';
import { afterEach, expect, it, vi } from 'vitest';
import RequestSeasonEpisodeTree from './RequestSeasonEpisodeTree';

const swr = vi.hoisted(() => ({
  data: undefined as SeasonWithEpisodes[] | undefined,
  error: undefined as Error | undefined,
  isValidating: false,
  mutate: vi.fn().mockResolvedValue(undefined),
  get: vi.fn(),
  cached: undefined as SeasonWithEpisodes[] | undefined,
  fetcher: undefined as (() => Promise<SeasonWithEpisodes[]>) | undefined,
  key: undefined as unknown,
}));
vi.mock('swr', () => ({
  unstable_serialize: JSON.stringify,
  useSWRConfig: () => ({ cache: { get: () => ({ data: swr.cached }) } }),
  default: (key: unknown, fetcher: () => Promise<SeasonWithEpisodes[]>) => {
    swr.key = key;
    swr.fetcher = fetcher;
    return swr;
  },
}));
vi.mock('axios', () => ({ default: { get: swr.get } }));
const seasons = [
  { seasonNumber: 0, episodeCount: 1 },
  { seasonNumber: 1, episodeCount: 2 },
] as TvDetails['seasons'];
const metadata = [
  {
    seasonNumber: 0,
    episodes: [{ id: 0, episodeNumber: 1, name: 'Special', airDate: null }],
  },
  {
    seasonNumber: 1,
    episodes: [
      { id: 11, episodeNumber: 1, name: 'First', airDate: null },
      { id: 12, episodeNumber: 2, name: 'Second', airDate: null },
    ],
  },
] as SeasonWithEpisodes[];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  swr.data = undefined;
  swr.cached = undefined;
  swr.error = undefined;
  swr.isValidating = false;
});

const setup = async (
  initial: SeasonEpisodeSelection[] = [{ seasonNumber: 1 }],
  blocked: Record<number, number[]> = {},
  options: {
    selectionMode?: 'multiple' | 'single-episode';
    visibleSeasons?: TvDetails['seasons'];
    disabledSeasons?: number[];
  } = {}
) => {
  const dom = new JSDOM('<div id="root"></div>');
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('Element', dom.window.Element);
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.getElementById('root')!);
  const changed = vi.fn();
  const ready = vi.fn();
  const loading = vi.fn();
  const Harness = () => {
    const [selection, setSelection] = useState(initial);
    return (
      <IntlProvider locale="en">
        <RequestSeasonEpisodeTree
          tvId={24}
          seasons={options.visibleSeasons ?? seasons}
          selections={selection}
          disabledSeasons={options.disabledSeasons}
          disabledEpisodes={blocked}
          availableEpisodesBySeason={{ 1: [2] }}
          selectionMode={options.selectionMode}
          onSelectionsChange={(next) => {
            changed(next);
            setSelection(next);
          }}
          onReadyChange={ready}
          onLoadingChange={loading}
        />
      </IntlProvider>
    );
  };
  const render = async () => {
    await act(async () => root.render(<Harness />));
  };
  await render();
  const button = (label: string) =>
    [...document.querySelectorAll('button')].find(
      (candidate) =>
        candidate.getAttribute('aria-label') === label ||
        candidate.textContent?.trim() === label
    )!;
  const click = async (label: string) => {
    await act(async () => button(label).click());
  };
  const checkSeason = async (number: number) => {
    const input = [
      ...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ].find((candidate) =>
      candidate
        .closest('label')
        ?.textContent?.includes(`Season ${String(number).padStart(2, '0')}`)
    );
    if (!input) throw new Error(`Missing full-season fallback ${number}`);
    await act(async () => input.click());
  };
  const close = async () => {
    await act(async () => root.unmount());
    dom.window.close();
  };
  return { changed, ready, loading, render, button, click, checkSeason, close };
};

it('allows an explicit full-season request when every episode metadata request fails', async () => {
  const ui = await setup([]);
  try {
    swr.get.mockRejectedValue(new Error('Provider timeout'));
    expect(await swr.fetcher!()).toEqual([]);
    swr.data = [];
    swr.isValidating = false;
    await ui.render();

    expect(document.body.textContent).toContain('Episodes Could Not Be Loaded');
    expect(document.body.textContent).toContain(
      'Request a full season without episode details'
    );
    expect(ui.ready).toHaveBeenLastCalledWith(false);
    expect(ui.changed).not.toHaveBeenCalled();

    await ui.checkSeason(1);
    expect(ui.changed).toHaveBeenLastCalledWith([{ seasonNumber: 1 }]);
    expect(ui.ready).toHaveBeenLastCalledWith(true);
  } finally {
    await ui.close();
  }
});

it('does not offer a full-season fallback for a disabled season', async () => {
  const ui = await setup([], {}, { disabledSeasons: [1] });
  try {
    swr.get.mockRejectedValue(new Error('Provider timeout'));
    expect(await swr.fetcher!()).toEqual([]);
    swr.data = [];
    swr.isValidating = false;
    await ui.render();

    expect(
      document.querySelector('[data-testid="request-full-season-fallback"]')
    ).toBeNull();
    expect(ui.ready).toHaveBeenLastCalledWith(false);
  } finally {
    await ui.close();
  }
});

it('uses the actual shared tree to change whole-season selection into episode-number payloads and clear/all', async () => {
  swr.data = metadata;
  const ui = await setup();
  try {
    expect(ui.ready).toHaveBeenLastCalledWith(true);
    await ui.click('Expand Season 01');
    await ui.click('Deselect episode 1: First');
    expect(ui.changed).toHaveBeenLastCalledWith([
      { seasonNumber: 1, episodeNumbers: [2] },
    ]);
    await ui.click('Clear Selection');
    expect(ui.changed).toHaveBeenLastCalledWith([]);
    await ui.click('Select all requestable episodes');
    expect(ui.changed).toHaveBeenLastCalledWith([
      { seasonNumber: 0 },
      { seasonNumber: 1 },
    ]);
  } finally {
    await ui.close();
  }
});

it('keeps unavailable episodes requestable, disables blocked episodes and leaves disclosure independent', async () => {
  swr.data = metadata;
  const ui = await setup([], { 1: [2] });
  try {
    await ui.click('Expand Season 01');
    expect(ui.changed).not.toHaveBeenCalled();
    expect(ui.button('Select episode 2: Second').disabled).toBe(true);
    expect(ui.button('Select episode 1: First').disabled).toBe(false);
    await ui.click('Select episode 1: First');
    expect(ui.changed).toHaveBeenLastCalledWith([{ seasonNumber: 1 }]);
    expect(
      document.querySelector('[aria-label="Not Available"]')
    ).not.toBeNull();
  } finally {
    await ui.close();
  }
});

it('limits Episode Queue selection to one requestable starting episode', async () => {
  swr.data = metadata;
  const ui = await setup(
    [{ seasonNumber: 1 }],
    {},
    {
      selectionMode: 'single-episode',
      visibleSeasons: seasons.filter((season) => season.seasonNumber > 0),
    }
  );
  try {
    expect(ui.changed).toHaveBeenLastCalledWith([
      { seasonNumber: 1, episodeNumbers: [1] },
    ]);
    expect(
      document.querySelector('[data-tree-part="select-all"] button')
    ).toBeNull();
    expect(
      [...document.querySelectorAll('[data-tree-part="season"] button')].some(
        (button) =>
          button.getAttribute('aria-label') ===
          'Select requestable episodes in Season 01'
      )
    ).toBe(false);
    await ui.click('Expand Season 01');
    expect(
      ui.button('Deselect episode 1: First').getAttribute('aria-pressed')
    ).toBe('true');
    await ui.click('Select episode 2: Second');
    expect(ui.changed).toHaveBeenLastCalledWith([
      { seasonNumber: 1, episodeNumbers: [2] },
    ]);
  } finally {
    await ui.close();
  }
});

it('starts the queue at the first selectable episode when no current selection remains', async () => {
  swr.data = metadata;
  const ui = await setup(
    [],
    { 1: [1] },
    {
      selectionMode: 'single-episode',
      visibleSeasons: seasons.filter((season) => season.seasonNumber > 0),
    }
  );
  try {
    expect(ui.changed).toHaveBeenLastCalledWith([
      { seasonNumber: 1, episodeNumbers: [2] },
    ]);
  } finally {
    await ui.close();
  }
});

it('does not edit or drop selections with incomplete/loading metadata and reports readiness', async () => {
  swr.data = metadata.slice(0, 1);
  swr.isValidating = true;
  const ui = await setup();
  try {
    expect(ui.ready).toHaveBeenLastCalledWith(false);
    expect(ui.loading).toHaveBeenLastCalledWith(true);
    expect(document.body.textContent).toContain('Loading Episodes');
    await ui.click('Select all requestable episodes');
    expect(ui.changed).not.toHaveBeenCalled();
    swr.data = metadata;
    swr.isValidating = false;
    await ui.render();
    expect(ui.ready).toHaveBeenLastCalledWith(true);
    await ui.click('Expand Season 01');
    expect(
      ui.button('Deselect episode 1: First').getAttribute('aria-pressed')
    ).toBe('true');
  } finally {
    await ui.close();
  }
  expect(ui.ready).toHaveBeenLastCalledWith(false);
});

it('allows a normal TV request to select loaded seasons while another season retries', async () => {
  const visibleSeasons = [
    { ...seasons[1], seasonNumber: 1 },
    { ...seasons[1], seasonNumber: 2 },
  ];
  swr.data = metadata.slice(1);
  const ui = await setup([], {}, { visibleSeasons });
  try {
    expect(ui.ready).toHaveBeenLastCalledWith(false);
    expect(document.body.textContent).toContain(
      'Choose episodes from loaded seasons'
    );
    await ui.click('Select episode 1: First');
    expect(ui.changed).toHaveBeenLastCalledWith([
      { seasonNumber: 1, episodeNumbers: [1] },
    ]);
    expect(ui.ready).toHaveBeenLastCalledWith(true);
    expect(ui.button('Deselect episode 1: First').disabled).toBe(false);
  } finally {
    await ui.close();
  }
});

it('retries metadata GETs only, preserves cached selected rows on failure and recovers editing', async () => {
  swr.data = metadata;
  swr.error = new Error('Fixture metadata failure');
  const ui = await setup();
  try {
    expect(ui.ready).toHaveBeenLastCalledWith(false);
    await ui.click('Expand Season 01');
    expect(ui.button('Deselect episode 1: First').disabled).toBe(true);
    expect(
      ui.button('Deselect episode 1: First').getAttribute('aria-pressed')
    ).toBe('true');
    await ui.click('Retry');
    expect(swr.mutate).toHaveBeenCalledOnce();
    expect(ui.changed).not.toHaveBeenCalled();
    swr.cached = metadata.slice(0, 1);
    swr.get.mockResolvedValueOnce({ data: metadata[1] });
    expect(await swr.fetcher!()).toEqual(metadata);
    expect(swr.get).toHaveBeenCalledExactlyOnceWith('/api/v1/tv/24/season/1');
    swr.error = undefined;
    await ui.render();
    expect(ui.ready).toHaveBeenLastCalledWith(true);
    expect(ui.button('Deselect episode 1: First').disabled).toBe(false);
  } finally {
    await ui.close();
  }
});

it('loads seasons through the single-season route and permits an explicit queue start', async () => {
  const visibleSeasons = Array.from({ length: 13 }, (_, i) => ({
    ...seasons[1],
    seasonNumber: i + 1,
  }));
  swr.get.mockImplementation(async (url: string) => {
    const seasonNumber = Number(url.split('/').at(-1));
    return {
      data:
        metadata.find((season) => season.seasonNumber === seasonNumber) ?? {
          seasonNumber,
          episodes: [
            {
              id: seasonNumber + 1000,
              episodeNumber: 1,
              name: 'Episode',
              airDate: null,
            },
          ],
        },
    };
  });
  const previous = [{ seasonNumber: 1 }, { seasonNumber: 13 }];
  const ui = await setup(
    previous,
    {},
    {
      selectionMode: 'single-episode',
      visibleSeasons,
    }
  );
  try {
    swr.data = await swr.fetcher!();
    expect(swr.get).toHaveBeenCalledTimes(13);
    expect(swr.get.mock.calls.map((call) => call[0])).toEqual(
      visibleSeasons.map(
        (season) => `/api/v1/tv/24/season/${season.seasonNumber}`
      )
    );
    await ui.render();
    expect(ui.ready).toHaveBeenLastCalledWith(true);
    expect(ui.changed).toHaveBeenCalledWith([
      { seasonNumber: 1, episodeNumbers: [1] },
    ]);
    await ui.click('Expand Season 01');
    await ui.click('Select episode 2: Second');
    expect(ui.changed).toHaveBeenLastCalledWith([
      { seasonNumber: 1, episodeNumbers: [2] },
    ]);
    expect(ui.ready).toHaveBeenLastCalledWith(true);
  } finally {
    await ui.close();
  }
});

it('loads a 29-season series sequentially without changing the starting selection', async () => {
  const visibleSeasons = Array.from({ length: 29 }, (_, seasonNumber) => ({
    ...seasons[1],
    seasonNumber,
    episodeCount: 1,
  }));
  swr.get.mockReset();
  let activeRequests = 0;
  let maxActiveRequests = 0;
  swr.get.mockImplementation(async (url: string) => {
    activeRequests++;
    maxActiveRequests = Math.max(maxActiveRequests, activeRequests);
    await Promise.resolve();
    activeRequests--;
    const number = Number(url.split('/').at(-1));
    return { data: {
      seasonNumber: number,
      episodes: [
        {
          id: number + 1000,
          episodeNumber: 1,
          name: 'Episode',
          airDate: null,
        },
      ],
    } };
  });
  const ui = await setup(
    [{ seasonNumber: 1, episodeNumbers: [1] }],
    {},
    {
      selectionMode: 'single-episode',
      visibleSeasons,
    }
  );
  try {
    swr.data = await swr.fetcher!();
    await ui.render();
    expect(swr.data).toHaveLength(29);
    expect(swr.get).toHaveBeenCalledTimes(29);
    expect(maxActiveRequests).toBe(1);
    expect(ui.ready).toHaveBeenLastCalledWith(true);
    expect(ui.changed).not.toHaveBeenCalled();
  } finally {
    await ui.close();
    swr.get.mockReset();
  }
});

it('counts a valid season with no episodes as loaded metadata', async () => {
  const visibleSeasons = [
    { seasonNumber: 1, episodeCount: 0 },
  ] as TvDetails['seasons'];
  swr.get.mockResolvedValueOnce({
    data: { seasonNumber: 1, episodes: [] },
  });
  const ui = await setup([], {}, { visibleSeasons });
  try {
    swr.data = await swr.fetcher!();
    await ui.render();
    expect(swr.data).toEqual([{ seasonNumber: 1, episodes: [] }]);
    expect(swr.get).toHaveBeenCalledTimes(1);
    expect(ui.ready).toHaveBeenLastCalledWith(true);
  } finally {
    await ui.close();
    swr.get.mockReset();
  }
});

it('continues loading later seasons when one season fails twice', async () => {
  const visibleSeasons = Array.from({ length: 13 }, (_, seasonNumber) => ({
    ...seasons[1],
    seasonNumber,
    episodeCount: 1,
  }));
  const responseFor = (seasonNumber: number) => ({
      seasonNumber,
    episodes: [
      {
        id: seasonNumber + 1000,
        episodeNumber: 1,
        name: 'Episode',
        airDate: null,
      },
    ],
  });
  swr.get.mockImplementation(async (url: string) => {
    const seasonNumber = Number(url.split('/').at(-1));
    if (seasonNumber === 4) throw new Error('Provider timeout');
    return { data: responseFor(seasonNumber) };
  });
  const ui = await setup([{ seasonNumber: 0 }], {}, { visibleSeasons });
  try {
    swr.data = await swr.fetcher!();
    await ui.render();
    expect(swr.data).toHaveLength(12);
    expect(swr.get).toHaveBeenCalledTimes(14);
    expect(swr.get.mock.calls.map((call) => call[0])).toEqual(
      visibleSeasons.flatMap((season) =>
        season.seasonNumber === 4
          ? [
              '/api/v1/tv/24/season/4',
              '/api/v1/tv/24/season/4',
            ]
          : [`/api/v1/tv/24/season/${season.seasonNumber}`]
      )
    );
    expect(ui.ready).toHaveBeenLastCalledWith(true);
  } finally {
    await ui.close();
    swr.get.mockReset();
  }
});

it('retries a transient failed season request before leaving the tree incomplete', async () => {
  const response = (seasonNumber: number) => ({
    data: {
      seasonNumber,
      episodes: [
        {
          id: seasonNumber + 1000,
          episodeNumber: 1,
          name: 'Episode',
          airDate: null,
        },
      ],
    },
  });
  swr.get
    .mockRejectedValueOnce(new Error('Temporary provider timeout'))
    .mockResolvedValueOnce(response(0))
    .mockResolvedValueOnce(response(1));
  const ui = await setup();
  try {
    swr.data = await swr.fetcher!();
    await ui.render();
    expect(swr.data).toHaveLength(2);
    expect(swr.get).toHaveBeenCalledTimes(3);
    expect(swr.get.mock.calls.map((call) => call[0])).toEqual([
      '/api/v1/tv/24/season/0',
      '/api/v1/tv/24/season/0',
      '/api/v1/tv/24/season/1',
    ]);
    expect(ui.ready).toHaveBeenLastCalledWith(true);
  } finally {
    await ui.close();
    swr.get.mockReset();
  }
});
