// Build helper: the English catalog ships only the entries the inline defaults can't stand in
// for. Every t('key', 'English') call already carries its English text, so an entry whose
// text matches every call that uses it adds nothing but download (about 400KB of the first
// page's JavaScript). An entry stays when:
// - its text differs from an inline default, or some call has no default,
// - its key appears anywhere else in the source (lookup tables, props, tests by key),
// - its key could be built at run time (`lumen.status.${s}`, 'lumen.status.' + s).
// Other languages are untouched, and their missing entries still fall back to the same
// English text through the inline default.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ENTRY =
  /^ {2}'((?:[^'\\]|\\.)+)':\s*\n?\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"),?\n/gm;
const STRING = String.raw`'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|\`[^\`$\\]*\``;
const CALL = new RegExp(
  String.raw`\bt\(\s*(['"])([\w.\-]+)\1\s*(?:,\s*(${STRING}))?\s*[,)]`,
  'g'
);

function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (!path.endsWith(join('i18n', 'locales'))) sources(path, out);
    } else if (/\.(ts|tsx|mjs|js)$/.test(name)) out.push(path);
  }
  return out;
}

// string literals from this repository's own source, read exactly as JavaScript reads them
const unquote = (literal) => new Function(`return (${literal});`)();

export function trimEnglishCatalog(code, srcDir) {
  const catalog = new Map();
  for (const m of code.matchAll(ENTRY)) {
    try {
      catalog.set(m[1], unquote(m[2]));
    } catch {
      // unusual escape: keep it (never dropped below)
    }
  }
  const files = sources(srcDir).map((f) => readFileSync(f, 'utf8'));
  // how often each key is written down at all, and how often in a matching t() call
  const mentions = new Map();
  const matching = new Map();
  const prefixes = new Set();
  for (const text of files) {
    for (const m of text.matchAll(/(['"`])([a-zA-Z][\w-]*(?:\.[\w-]+)+)\1/g))
      mentions.set(m[2], (mentions.get(m[2]) ?? 0) + 1);
    for (const m of text.matchAll(CALL)) {
      if (!m[3]) continue;
      let fallback;
      try {
        fallback = unquote(m[3]);
      } catch {
        continue;
      }
      if (catalog.get(m[2]) === fallback)
        matching.set(m[2], (matching.get(m[2]) ?? 0) + 1);
    }
    for (const m of text.matchAll(/`([a-zA-Z][\w.-]*)\$\{/g))
      prefixes.add(m[1]);
    for (const m of text.matchAll(/(['"])([a-zA-Z][\w.-]*\.)\1\s*\+/g))
      prefixes.add(m[2]);
  }
  const dynamic = [...prefixes].filter((p) => p.includes('.'));
  const drop = new Set();
  let unused = 0;
  for (const [key] of catalog) {
    if (dynamic.some((prefix) => key.startsWith(prefix))) continue;
    const used = matching.get(key) ?? 0;
    if (!mentions.has(key)) unused++;
    if (!used || used !== mentions.get(key)) continue;
    drop.add(key);
  }
  if (process.env.LUMEN_TRIM_DEBUG) {
    const why = { dynamic: 0, noMatchingCall: 0, otherMentions: 0 };
    const byPrefix = new Map();
    for (const [key] of catalog) {
      if (drop.has(key)) continue;
      const p = dynamic.find((prefix) => key.startsWith(prefix));
      if (p) {
        why.dynamic++;
        byPrefix.set(p, (byPrefix.get(p) ?? 0) + 1);
      } else if (!matching.get(key)) why.noMatchingCall++;
      else why.otherMentions++;
    }
    console.log('never mentioned:', unused, why);
    console.log([...byPrefix].sort((a, b) => b[1] - a[1]).slice(0, 25));
  }
  const trimmed = code.replace(ENTRY, (whole, key) =>
    drop.has(key) ? '' : whole
  );
  return { code: trimmed, kept: catalog.size - drop.size, dropped: drop.size };
}

export function trimEnglishCatalogPlugin(srcDir) {
  return {
    name: 'lumen-trim-english-catalog',
    apply: 'build',
    // before TypeScript is stripped, while the file is still in its generated form
    enforce: 'pre',
    transform(code, id) {
      if (!id.replace(/\\/g, '/').endsWith('/i18n/locales/en.generated.ts'))
        return null;
      const result = trimEnglishCatalog(code, srcDir);
      this.info?.(
        `English catalog: ${result.kept} entries kept, ${result.dropped} covered by inline defaults`
      );
      return { code: result.code, map: null };
    },
  };
}
