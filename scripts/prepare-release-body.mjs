#!/usr/bin/env node

import { readFile, writeFile } from 'node:fs/promises';

export const MAX_RELEASE_BODY_LENGTH = 120_000;

export function prepareReleaseBody({
  tag,
  previousTag,
  repository,
  serverUrl,
  notes,
}) {
  if (![tag, previousTag, repository, serverUrl, notes].every(Boolean)) {
    throw new Error(
      'Release tag, previous tag, repository, server URL, and notes are required.'
    );
  }
  const compareUrl = `${serverUrl}/${repository}/compare/${previousTag}...${tag}`;
  const body = `# SeerrNG ${tag}\n\nFull commit history: ${compareUrl}\n\n${notes.trim()}\n\nContainer images are published by this release pipeline; binary assets and package channels follow after asset generation.\n`;
  if (body.length > MAX_RELEASE_BODY_LENGTH) {
    throw new Error(
      `Curated release body is ${body.length} characters; maximum allowed is ${MAX_RELEASE_BODY_LENGTH}.`
    );
  }
  return body;
}

function readArgument(name) {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
}

if (import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  try {
    const body = prepareReleaseBody({
      tag: readArgument('--tag'),
      previousTag: readArgument('--previous-tag'),
      repository: process.env.GITHUB_REPOSITORY,
      serverUrl: process.env.GITHUB_SERVER_URL,
      notes: await readFile(readArgument('--notes-file'), 'utf8'),
    });
    await writeFile(readArgument('--output'), body);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
