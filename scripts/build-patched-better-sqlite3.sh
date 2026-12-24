#!/bin/sh
set -eu

package_dir="$(dirname "$(node -p "require.resolve('better-sqlite3/package.json')")")"
package_version="$(node -p "require('$package_dir/package.json').version")"

if [ "$package_version" != "13.2.0" ]; then
	printf 'Expected better-sqlite3 13.2.0, got %s\n' "$package_version" >&2
	exit 1
fi

if grep -Fq "'SQLITE_ENABLE_FTS5'" "$package_dir/deps/defines.gypi"; then
	echo 'FTS5 must remain disabled; SeerrNG does not use it and bundled FTS5 has unresolved upstream memory-safety advisories' >&2
	exit 1
fi

# The package install normally builds from the patched source. Rebuild only
# when dependency lifecycle scripts were skipped, then verify the loaded binary.
if [ ! -f "$package_dir/build/Release/better_sqlite3.node" ]; then
	(cd "$package_dir" && npm run build-release)
fi

(cd "$package_dir" && node <<'NODE'
const Database = require('.');
const db = new Database(':memory:');
const details = db.prepare(`
	SELECT sqlite_version() AS version,
	       sqlite_source_id() AS source_id,
	       sqlite_compileoption_used('ENABLE_FTS5') AS fts5,
	       sqlite_compileoption_used('ENABLE_UPDATE_DELETE_LIMIT') AS update_limit
`).get();

if (details.version !== '3.54.1' || details.fts5 !== 0 ||
	details.update_limit !== 1) {
	throw new Error(`Unexpected compiled SQLite: ${JSON.stringify(details)}`);
}

db.exec(`
	CREATE TABLE update_check(value);
	INSERT INTO update_check(value) VALUES (1), (2);
	UPDATE update_check SET value = value + 10 LIMIT 1;
`);
db.close();
console.log(JSON.stringify({binding: require('./package.json').version, ...details}));
NODE
)
