import { SetupConnectionsProvider } from '@app/context/SetupConnectionsContext';
import type { LidarrSettings } from '@server/lib/settings';
import type * as FormikTypes from 'formik';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { IntlProvider } from 'react-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import LidarrModal from './index';

const state = vi.hoisted(() => ({
  post: vi.fn(),
  put: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('@headlessui/react', () => ({
  Transition: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('axios', () => ({
  default: {
    post: state.post,
    put: state.put,
  },
}));
vi.mock('@app/hooks/useToasts', () => ({
  default: () => ({ addToast: state.toast }),
}));
vi.mock('@app/components/Settings/SettingsHelp', () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <span>{children}</span>
  ),
}));
vi.mock('@app/components/Common/Modal', async () => {
  const formik = await vi.importActual<typeof FormikTypes>('formik');
  return {
    default: ({
      children,
      onSecondary,
      secondaryDisabled,
      onOk,
      okDisabled,
    }: {
      children: React.ReactNode;
      onSecondary: () => Promise<void>;
      secondaryDisabled: boolean;
      onOk: () => void;
      okDisabled: boolean;
    }) => {
      const { values, setValues } =
        formik.useFormikContext<Record<string, unknown>>();
      return (
        <div role="dialog">
          <button
            type="button"
            data-testid="fill-connection-details"
            onClick={() =>
              void setValues({
                ...values,
                name: 'Lidarr',
                hostname: 'lidarr.example',
                port: '8686',
                ssl: false,
                apiKey: 'test-api-key',
                baseUrl: '',
              })
            }
          >
            Fill connection details
          </button>
          <button
            type="button"
            data-testid="test-connection"
            disabled={secondaryDisabled}
            onClick={() => void onSecondary()}
          >
            Test connection
          </button>
          <button
            type="button"
            data-testid="save-connection"
            disabled={okDisabled}
            onClick={onOk}
          >
            Save connection
          </button>
          {children}
        </div>
      );
    },
  };
});

let dom: JSDOM;
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/settings/services',
  });
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('HTMLButtonElement', dom.window.HTMLButtonElement);
  vi.stubGlobal('HTMLInputElement', dom.window.HTMLInputElement);
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  dom.window.close();
  vi.unstubAllGlobals();
});

it('ignores a connection test result after its fields change', async () => {
  let resolveManualTest!: (response: {
    data: {
      profiles: { id: number; name: string }[];
      metadataProfiles: { id: number; name: string }[];
      rootFolders: { id: number; path: string }[];
      tags: { id: number; label: string }[];
      urlBase: string;
    };
  }) => void;
  state.post
    .mockResolvedValueOnce({
      data: {
        profiles: [{ id: 1, name: 'Initial profile' }],
        metadataProfiles: [{ id: 1, name: 'Initial metadata profile' }],
        rootFolders: [{ id: 1, path: '/music' }],
        tags: [],
        urlBase: '',
      },
    })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveManualTest = resolve;
        })
    );

  await act(async () =>
    root.render(
      <IntlProvider locale="en">
        <SetupConnectionsProvider>
          <LidarrModal
            lidarr={
              {
                id: 1,
                name: 'Lidarr',
                hostname: 'lidarr.example',
                port: 8686,
                apiKey: 'test-api-key',
                baseUrl: '',
                useSsl: false,
                activeProfileId: 1,
                activeDirectory: '/music',
                tags: [],
                isDefault: false,
                externalUrl: '',
                downloadQueueSize: 20,
                syncEnabled: true,
                preventSearch: false,
                tagRequests: false,
                activeMetadataProfileId: 1,
              } as unknown as LidarrSettings
            }
            onClose={() => undefined}
            onSave={() => undefined}
          />
        </SetupConnectionsProvider>
      </IntlProvider>
    )
  );

  await act(async () => {
    await Promise.resolve();
  });
  await act(async () => {
    container
      .querySelector<HTMLButtonElement>('[data-testid="test-connection"]')!
      .click();
  });

  const hostname = container.querySelector<HTMLInputElement>('#hostname')!;
  const reactPropsKey = Object.keys(hostname).find((key) =>
    key.startsWith('__reactProps$')
  );
  const hostnameProps = reactPropsKey
    ? (
        hostname as HTMLInputElement &
          Record<
            string,
            | {
                onChange?: (event: {
                  target: { value: string };
                  currentTarget: { value: string };
                }) => void;
              }
            | undefined
          >
      )[reactPropsKey]
    : undefined;
  expect(hostnameProps?.onChange).toBeTypeOf('function');
  await act(async () => {
    hostnameProps?.onChange?.({
      target: { value: 'changed.example' },
      currentTarget: { value: 'changed.example' },
    });
  });

  await act(async () => {
    resolveManualTest({
      data: {
        profiles: [{ id: 2, name: 'Stale profile' }],
        metadataProfiles: [{ id: 2, name: 'Stale metadata profile' }],
        rootFolders: [{ id: 2, path: '/stale' }],
        tags: [{ id: 2, label: 'stale' }],
        urlBase: '/stale',
      },
    });
    await Promise.resolve();
  });

  expect(container.querySelector<HTMLInputElement>('#hostname')?.value).toBe(
    'changed.example'
  );
  expect(container.querySelector<HTMLInputElement>('#baseUrl')?.value).toBe('');
  expect(
    container.querySelector<HTMLSelectElement>('#activeProfileId')?.disabled
  ).toBe(true);
  expect(container.textContent).not.toContain('Stale profile');
  expect(
    container.querySelector<HTMLButtonElement>(
      '[data-testid="save-connection"]'
    )?.disabled
  ).toBe(true);
});
