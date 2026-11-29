// Answers lumen-boot.js started before the app loaded (see public/lumen-boot.js). Each is
// handed out once, to the first caller; later callers ask the server themselves.
type Boot = Record<string, Promise<unknown> | undefined>;
type Early = { path: string; response: Promise<Response> } | null;

const boot = () => (window as unknown as { __lumenBoot?: Boot }).__lumenBoot;

export function takeBoot(key: string): Promise<Response> | undefined {
  const all = boot();
  const answer = all?.[key] as Promise<Response> | undefined;
  if (answer && all) delete all[key];
  return answer;
}

// For api(): also the account's settings, which lumen-boot.js can only ask for once it knows
// the account. Resolves to null when what it asked for isn't this path.
export function takeEarlyAnswer(
  path: string
): Promise<Response | null> | undefined {
  const direct = takeBoot(path);
  if (direct) return direct;
  if (!/^\/user\/\d+\/settings\/main$/.test(path)) return undefined;
  const all = boot();
  const main = all?.main as Promise<Early> | undefined;
  if (!main || !all) return undefined;
  delete all.main;
  return main.then((early) => (early?.path === path ? early.response : null));
}
