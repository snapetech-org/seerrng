type Player = { name: string; offset: number };
export function turnFor(n: number, count: number): number;
export function standings(
  players: Player[],
  scores: number[],
  low: boolean
): { name: string; turns: number; total: number; best: number | null }[];
export function mountPad(
  root: HTMLElement,
  title?: string,
  revision?: string
): void;
