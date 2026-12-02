// Admins can hide parts of the You page, or the whole page, from people who aren't admins
// (Lumen settings > You page). Saved in lumen-config.json as
//   "youPage": { "hidePage": true, "hideSections": ["appearance", "play"] }
// Hiding only takes the controls away: everyone keeps the choices they already saved, and
// anything never set keeps its default. Admins always see the whole page, so nobody can lock
// themselves out of these settings.
export const YOU_SECTIONS = [
  'appearance',
  'play',
  'requesting',
  'discoverRows',
  'importLists',
  'requestLimits',
  'libraryTools',
  'more',
] as const;
export type YouSection = (typeof YOU_SECTIONS)[number];

export interface YouPageSetting {
  hidePage?: boolean;
  hideSections?: string[];
}

export interface YouPageView {
  page: boolean; // the You tab, the sidebar entry and the full page at /me
  sections: Record<YouSection, boolean>;
}

// Only SeerrNG's Admin permission sees hidden You sections; Manage Settings does not.
const SEES_EVERYTHING = 2n;
export const seesWholeYouPage = (permissions: unknown): boolean =>
  typeof permissions === 'number' &&
  Number.isSafeInteger(permissions) &&
  permissions >= 0 &&
  (BigInt(permissions) & SEES_EVERYTHING) !== 0n;

// what the file says, with anything unknown or malformed left out
export const readYouPageSetting = (
  value: unknown
): { hidePage: boolean; hideSections: YouSection[] } => {
  const source =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const listed: unknown[] = Array.isArray(source.hideSections)
    ? source.hideSections
    : [];
  return {
    hidePage: source.hidePage === true,
    hideSections: YOU_SECTIONS.filter((section) => listed.includes(section)),
  };
};

// what this person sees
export const youPageView = (
  value: unknown,
  permissions: unknown
): YouPageView => {
  const sections = Object.fromEntries(
    YOU_SECTIONS.map((section) => [section, true])
  ) as Record<YouSection, boolean>;
  if (seesWholeYouPage(permissions)) return { page: true, sections };
  const setting = readYouPageSetting(value);
  for (const section of setting.hideSections) sections[section] = false;
  return { page: !setting.hidePage, sections };
};

// the value to save; undefined when everything shows, so the file stays as it was
export const youPageSetting = (
  hidePage: boolean,
  hideSections: readonly YouSection[]
): YouPageSetting | undefined => {
  const hidden = YOU_SECTIONS.filter((section) =>
    hideSections.includes(section)
  );
  if (!hidePage && !hidden.length) return undefined;
  return {
    ...(hidePage ? { hidePage: true } : {}),
    ...(hidden.length ? { hideSections: hidden } : {}),
  };
};
