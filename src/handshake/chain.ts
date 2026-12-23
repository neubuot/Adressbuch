/**
 * Fragt die Doichain, ob und seit wann die Wurzel eines Sammelnachweises dort
 * steht. Der Browser fragt eine öffentliche Schnittstelle, übertragen wird nur
 * diese eine Prüfsumme.
 */

import { getChainUrl } from '../config';
import { isHash } from './format';

export type ChainAnswer =
  | { state: 'found'; block: number; time: string; txid: string }
  | { state: 'missing' }
  | { state: 'unreachable' };

export async function askChain(root: string, request: typeof fetch = (...args) => fetch(...args)): Promise<ChainAnswer> {
  try {
    const response = await request(`${getChainUrl()}/v1/poe/${root}`, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) return { state: 'unreachable' };
    const answer = (await response.json()) as {
      hash?: unknown;
      status?: unknown;
      first_anchored?: { height?: unknown; block_time?: unknown; txid?: unknown } | null;
    };
    if (answer.hash !== root) return { state: 'unreachable' };
    const first = answer.first_anchored;
    // Der früheste Eintrag zählt, auch wenn der Name inzwischen abgelaufen ist
    if (first && typeof first.height === 'number' && first.height > 0 && typeof first.block_time === 'number' && isHash(first.txid)) {
      return { state: 'found', block: first.height, time: new Date(first.block_time * 1000).toISOString(), txid: first.txid };
    }
    return answer.status === 'unknown' || answer.status === 'pending' ? { state: 'missing' } : { state: 'unreachable' };
  } catch {
    return { state: 'unreachable' };
  }
}

/** Seite zum Nachschlagen für Menschen */
export function chainPage(root: string): string {
  return `https://verifile.it/#${root}`;
}
