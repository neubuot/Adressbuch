/** Nur was die Tests der App aus der Sammelstelle brauchen */
export function buildTree(hashes: string[]): {
  root: string;
  paths: Map<string, Array<{ side: 'l' | 'r'; hash: string }>>;
};
export function nextRun(since: number, hour: number): number;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createAnchor(options?: Record<string, unknown>): any;
