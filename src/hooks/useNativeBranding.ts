import useSWR from 'swr';

interface BrandingAssets {
  logo?: string;
  icon?: string;
}

interface BrandingConfiguration {
  branding?: BrandingAssets;
  nativeBranding?: BrandingAssets & { mode: 'shared' | 'custom' };
}

const uploadedAsset = (url: unknown, kind: 'logo' | 'icon') =>
  typeof url === 'string' &&
  /^\/api\/v1\/lumen\/branding\/(logo|icon)-[a-f0-9-]{36}\.png$/.test(url) &&
  url.startsWith(`/api/v1/lumen/branding/${kind}-`)
    ? url
    : undefined;

export default function useNativeBranding(): BrandingAssets {
  const { data } = useSWR<BrandingConfiguration>('/api/v1/lumen/configuration');
  const mode = data?.nativeBranding?.mode;
  const assets =
    mode === 'shared'
      ? data?.branding
      : mode === 'custom'
        ? data?.nativeBranding
        : undefined;

  return {
    logo: uploadedAsset(assets?.logo, 'logo'),
    icon: uploadedAsset(assets?.icon, 'icon'),
  };
}
