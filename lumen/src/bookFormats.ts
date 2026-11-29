export type BookFormat = 'ebook' | 'audiobook';

type BookServices = {
  booksEnabled?: boolean;
  ebookServiceEnabled?: boolean;
  audiobookServiceEnabled?: boolean;
  readmeabookEnabled?: boolean;
};

/** Category visibility and service format support are separate settings. */
export function bookFormatServiceEnabled(
  settings: BookServices | null | undefined,
  format: BookFormat
): boolean {
  if (!settings) return false;
  if (format === 'ebook')
    return settings.ebookServiceEnabled ?? settings.booksEnabled ?? false;
  if (
    settings.readmeabookEnabled !== undefined ||
    settings.audiobookServiceEnabled !== undefined
  )
    return (
      settings.readmeabookEnabled === true ||
      settings.audiobookServiceEnabled === true
    );
  // Older servers only advertise whether any book service is configured.
  return settings.booksEnabled ?? false;
}
