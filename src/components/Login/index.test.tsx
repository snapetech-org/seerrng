import { SettingsProvider } from '@app/context/SettingsContext';
import { MediaServerType } from '@server/constants/server';
import type { PublicSettingsResponse } from '@server/interfaces/api/settingsInterfaces';
import axios from 'axios';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { IntlProvider } from 'react-intl';
import { SWRConfig, useSWRConfig } from 'swr';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import Login from './index';

// React DOM checks for input event support when it loads, so the document has to
// exist before the imports run.
const dom = await vi.hoisted(async () => {
  const { JSDOM } = await import('jsdom');
  const { window } = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/login',
  });
  for (const [name, value] of Object.entries({
    window,
    document: window.document,
    navigator: window.navigator,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    vi.stubGlobal(name, value);
  }
  return { window };
});
const icon = vi.hoisted(() => () => ({ default: () => <svg /> }));
vi.mock('@app/assets/services/emby-icon-only.svg', icon);
vi.mock('@app/assets/services/jellyfin-icon.svg', icon);
vi.mock('@app/assets/services/plex.svg', icon);
vi.mock('@app/components/Common/ImageFader', () => ({ default: () => null }));
vi.mock('@app/components/Common/PageTitle', () => ({ default: () => null }));
vi.mock('@app/components/Layout/LanguagePicker', () => ({
  default: () => null,
}));
vi.mock('@app/components/Login/PlexLoginButton', () => ({
  default: () => <button type="button" data-testid="plex-login-button" />,
}));
vi.mock('@app/components/TransportSecurityNotice', () => ({
  default: function TransportReady({
    onReadinessChange,
  }: {
    onReadinessChange: (ready: boolean) => void;
  }) {
    React.useEffect(() => onReadinessChange(true), [onReadinessChange]);
    return null;
  },
}));
vi.mock('@app/hooks/useNativeBranding', () => ({ default: () => ({}) }));
vi.mock('@app/hooks/useToasts', () => ({
  default: () => ({ addToast: vi.fn() }),
}));
vi.mock('@app/hooks/useUser', () => ({
  useUser: () => ({ user: undefined, revalidate: vi.fn() }),
}));
vi.mock('next/dist/client/router', () => {
  const router = { isReady: true, query: {} };
  return { useRouter: () => router };
});
vi.mock('next/image', () => ({ default: () => null }));

const SETTINGS_URL = '/api/v1/settings/public';

let root: Root;
let host: HTMLDivElement;
let answerSettings: (settings: Partial<PublicSettingsResponse>) => void;
let refreshSettings: () => Promise<unknown>;

const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(1_000);
  });

const publicSettings = (
  settings: Partial<PublicSettingsResponse>
): Partial<PublicSettingsResponse> => ({
  initialized: true,
  applicationTitle: 'Example',
  mediaServerType: MediaServerType.JELLYFIN,
  mediaServerLogin: true,
  localLogin: true,
  openIdProviders: [],
  ...settings,
});

const settingsArrive = async (settings: Partial<PublicSettingsResponse>) => {
  answerSettings(publicSettings(settings));
  await settle();
};

const settingsRefresh = async (settings: Partial<PublicSettingsResponse>) => {
  await act(async () => {
    const refreshed = refreshSettings();
    answerSettings(publicSettings(settings));
    await refreshed;
  });
  await settle();
};

const RefreshHandle = () => {
  const { mutate } = useSWRConfig();
  refreshSettings = () => mutate(SETTINGS_URL);
  return null;
};

const find = <T extends HTMLElement = HTMLElement>(selector: string) =>
  host.querySelector<T>(selector);
const localForm = () => find('[data-testid="local-signin-button"]');
const jellyfinForm = () => find('#username');
const toLocalButton = () => find('[data-testid="seerr-login-button"]');
const toJellyfinButton = () => find('[data-testid="mediaserver-login-button"]');
const click = async (element: HTMLElement | null) => {
  expect(element).not.toBeNull();
  await act(async () => element?.click());
  await settle();
};

vi.stubGlobal('React', React);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.spyOn(axios, 'get').mockImplementation(
    () =>
      new Promise((resolve) => {
        answerSettings = (data) => resolve({ data });
      })
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <SWRConfig
        value={{ provider: () => new Map(), fetcher: async () => undefined }}
      >
        <IntlProvider locale="en">
          <SettingsProvider>
            <RefreshHandle />
            <Login initialBackdrops={[]} />
          </SettingsProvider>
        </IntlProvider>
      </SWRConfig>
    )
  );
  await settle();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(() => {
  dom.window.close();
  vi.unstubAllGlobals();
});

describe('sign-in form when the settings arrive after the page', () => {
  it('shows only the local form when Jellyfin sign-in is off', async () => {
    await settingsArrive({ mediaServerLogin: false });

    expect(localForm()).not.toBeNull();
    expect(jellyfinForm()).toBeNull();
    expect(toLocalButton()).toBeNull();
    expect(toJellyfinButton()).toBeNull();
  });

  it('shows only the Jellyfin form when local sign-in is off', async () => {
    await settingsArrive({ localLogin: false });

    expect(jellyfinForm()).not.toBeNull();
    expect(localForm()).toBeNull();
    expect(toLocalButton()).toBeNull();
    expect(toJellyfinButton()).toBeNull();
  });

  it('shows no form when both sign-in methods are off', async () => {
    await settingsArrive({ mediaServerLogin: false, localLogin: false });

    expect(jellyfinForm()).toBeNull();
    expect(localForm()).toBeNull();
  });

  it('starts with Jellyfin and switches both ways when both are on', async () => {
    await settingsArrive({});
    expect(jellyfinForm()).not.toBeNull();
    expect(localForm()).toBeNull();

    await click(toLocalButton());
    expect(localForm()).not.toBeNull();
    expect(jellyfinForm()).toBeNull();

    await click(toJellyfinButton());
    expect(jellyfinForm()).not.toBeNull();
    expect(localForm()).toBeNull();
  });

  it('shows the local form and the Plex button on a Plex server', async () => {
    await settingsArrive({ mediaServerType: MediaServerType.PLEX });

    expect(localForm()).not.toBeNull();
    expect(jellyfinForm()).toBeNull();
    expect(find('[data-testid="plex-login-button"]')).not.toBeNull();
  });

  it('keeps the chosen form when the settings refresh', async () => {
    await settingsArrive({});
    await click(toLocalButton());

    await settingsRefresh({ applicationTitle: 'Renamed' });

    expect(host.textContent).toContain('Login with Renamed');
    expect(localForm()).not.toBeNull();
    expect(jellyfinForm()).toBeNull();
  });

  it('leaves the Jellyfin form when a refresh turns it off', async () => {
    await settingsArrive({});
    expect(jellyfinForm()).not.toBeNull();

    await settingsRefresh({ mediaServerLogin: false });

    expect(localForm()).not.toBeNull();
    expect(jellyfinForm()).toBeNull();
  });

  it.each([
    ['Jellyfin', MediaServerType.JELLYFIN, false],
    ['Plex', MediaServerType.PLEX, false],
    ['Plex with its own button', MediaServerType.PLEX, true],
  ])(
    'keeps text typed in the local form before the settings arrive (%s)',
    async (_name, mediaServerType, mediaServerLogin) => {
      const email = find<HTMLInputElement>('#email');
      expect(email).not.toBeNull();
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          dom.window.HTMLInputElement.prototype,
          'value'
        )?.set?.call(email, 'user@example.com');
        email?.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });

      await settingsArrive({ mediaServerType, mediaServerLogin });

      expect(find<HTMLInputElement>('#email')?.value).toBe('user@example.com');
    }
  );
});
