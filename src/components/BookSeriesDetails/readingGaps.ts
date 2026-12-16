type Work = { id: string; title: string };
type Format = 'ebook' | 'audiobook';
export function readingGaps<T extends Work>(
  text: string,
  items: T[],
  missing: (item: T, format: Format) => boolean
) {
  if (!text || text.length > 100000) return;
  try {
    const { schema, format, language, works } = JSON.parse(text);
    if (
      schema !== 'ng-books-v1' ||
      !['ebook', 'audiobook'].includes(format) ||
      typeof language !== 'string' ||
      !language.trim() ||
      language.length > 24 ||
      !Array.isArray(works) ||
      works.length > 500
    )
      return;
    const selected: T[] = [];
    for (const w of works) {
      const hits = items.filter(
        (item) => item.id === w.id && item.title === w.title && w.id
      );
      if (
        hits.length === 1 &&
        !selected.includes(hits[0]) &&
        missing(hits[0], format)
      )
        selected.push(hits[0]);
    }
    return {
      format: format as Format,
      language: language as string,
      selected,
      skipped: works.length - selected.length,
    };
  } catch {
    return;
  }
}
