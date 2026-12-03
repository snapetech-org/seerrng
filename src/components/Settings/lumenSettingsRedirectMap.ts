/**
 * Fixed internal allow-list mapping classic SeerrNG `/settings/*` routes to the
 * corresponding Lumen Administration route. Only literal internal paths are
 * ever returned (never user-supplied URLs or query redirects).
 */
export const CLASSIC_SETTINGS_TO_LUMEN: Readonly<Record<string, string>> = {
  '/settings': '/lumen/admin',
  '/settings/main': '/lumen/admin/general',
  '/settings/users': '/lumen/admin/users',
  '/settings/categories': '/lumen/admin/categories',
  '/settings/plex': '/lumen/admin/media-libraries',
  '/settings/jellyfin': '/lumen/admin/media-libraries',
  '/settings/services': '/lumen/admin/section/apps',
  '/settings/prowlarr': '/lumen/admin/prowlarr',
  '/settings/library-migration': '/lumen/admin/library-migration',
  '/settings/discovery': '/lumen/admin/discovery',
  '/settings/metadata': '/lumen/admin/metadata',
  '/settings/network': '/lumen/admin/network',
  '/settings/logs': '/lumen/admin/logs',
  '/settings/jobs': '/lumen/admin/jobs',
  '/settings/about': '/lumen/admin/about',
  '/settings/notifications': '/lumen/admin/notifications',
  '/settings/notifications/apprise': '/lumen/admin/notifications/apprise',
  '/settings/notifications/discord': '/lumen/admin/notifications/discord',
  '/settings/notifications/email': '/lumen/admin/notifications/email',
  '/settings/notifications/gotify': '/lumen/admin/notifications/gotify',
  '/settings/notifications/ntfy': '/lumen/admin/notifications/ntfy',
  '/settings/notifications/pushbullet': '/lumen/admin/notifications/pushbullet',
  '/settings/notifications/pushover': '/lumen/admin/notifications/pushover',
  '/settings/notifications/slack': '/lumen/admin/notifications/slack',
  '/settings/notifications/telegram': '/lumen/admin/notifications/telegram',
  '/settings/notifications/webhook': '/lumen/admin/notifications/webhook',
  '/settings/notifications/webpush': '/lumen/admin/notifications/webpush',
};

export function resolveClassicSettingsLumenHref(
  pathname: string,
  searchTarget?: string | string[]
): string {
  const normalized =
    pathname.length > 1 && pathname.endsWith('/')
      ? pathname.slice(0, -1)
      : pathname;
  const target = Array.isArray(searchTarget) ? searchTarget[0] : searchTarget;

  if (
    normalized === '/settings/services' &&
    (target === 'prowlarr' || target === 'prowlarr-settings-title')
  ) {
    return '/lumen/admin/prowlarr';
  }

  if (Object.hasOwn(CLASSIC_SETTINGS_TO_LUMEN, normalized)) {
    return CLASSIC_SETTINGS_TO_LUMEN[normalized];
  }

  return '/lumen/admin';
}
