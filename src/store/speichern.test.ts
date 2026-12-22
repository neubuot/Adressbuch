import { describe, it, expect, vi, beforeEach } from 'vitest';

/** Kleine Datenbank im Speicher, die sich anhalten und stören lässt */
const box = vi.hoisted(() => ({
  row: undefined as undefined | { id: string; snapshot: Uint8Array; updatedAt: string },
  puts: 0,
  fail: false,
  hold: null as Promise<void> | null,
}));

vi.mock('./db', () => ({
  db: {
    documents: {
      get: async () => box.row,
      put: async (row: { id: string; snapshot: Uint8Array; updatedAt: string }) => {
        if (box.hold) await box.hold;
        if (box.fail) throw new Error('QuotaExceededError');
        box.puts++;
        box.row = row;
      },
    },
  },
}));

import { AutomergeStore } from './automerge-store';
import { openChanges } from './journal';

async function open(): Promise<AutomergeStore> {
  const store = new AutomergeStore();
  await store.load();
  return store;
}

describe('Speichern', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.assign(box, { row: undefined, puts: 0, fail: false, hold: null });
  });

  it('holt eine Änderung nach, wenn die Seite vor dem Speichern geschlossen wurde', async () => {
    const store = await open();
    box.hold = new Promise(() => undefined); // die Datenbank wird nie fertig
    void store.updateMyCard({ firstName: 'Anna', phoneMobile: '0151 1' });
    expect(openChanges()).toHaveLength(1);

    box.hold = null;
    const again = await open();
    expect(again.getDoc().myCard).toMatchObject({ firstName: 'Anna', phoneMobile: '0151 1' });
    expect(openChanges()).toHaveLength(0);
    expect((await open()).getDoc().myCard.firstName).toBe('Anna');
  });

  it('streicht den Vermerk, sobald gespeichert ist', async () => {
    const store = await open();
    await store.updateMyCard({ firstName: 'Anna' });
    expect(openChanges()).toHaveLength(0);
  });

  it('fasst schnelle Änderungen zusammen und meldet erst fertig, wenn alles steht', async () => {
    const store = await open();
    const before = box.puts;
    await Promise.all(Array.from({ length: 20 }, (_, i) => store.updateMyCard({ city: `Ort ${i}` })));
    expect(box.puts - before).toBeLessThanOrEqual(2);
    expect((await open()).getDoc().myCard.city).toBe('Ort 19');
  });

  it('zeigt eine Änderung sofort an, ohne auf die Datenbank zu warten', async () => {
    const store = await open();
    const seen: string[] = [];
    store.onChange((doc) => seen.push(doc.myCard.firstName));
    const done = store.updateMyCard({ firstName: 'Anna' });
    expect(seen).toEqual(['Anna']);
    await done;
  });

  it('zwei Fenster überschreiben einander nicht', async () => {
    const one = await open();
    const two = await open();
    await one.updateMyCard({ firstName: 'Anna' });
    await two.updateMyCard({ city: 'Passau' });
    expect(two.getDoc().myCard).toMatchObject({ firstName: 'Anna', city: 'Passau' });
    expect((await open()).getDoc().myCard).toMatchObject({ firstName: 'Anna', city: 'Passau' });
  });

  it('zwei erste Starts zugleich ergeben ein gemeinsames Adressbuch', async () => {
    let last: Promise<unknown> = Promise.resolve();
    const request = (_name: string, task: () => Promise<void>) => (last = last.then(task));
    Object.defineProperty(navigator, 'locks', { value: { request }, configurable: true });
    const [one, two] = await Promise.all([open(), open()]);
    await one.updateMyCard({ firstName: 'Anna' });
    await two.updateMyCard({ city: 'Passau' });
    expect((await open()).getDoc().myCard).toMatchObject({ firstName: 'Anna', city: 'Passau' });
    Reflect.deleteProperty(navigator, 'locks');
  });

  it('eine eingespielte Sicherung bleibt stehen, auch wenn ein anderes Fenster offen ist', async () => {
    const one = await open();
    const two = await open();
    const { save, from } = await import('@automerge/automerge');
    const backup = new AutomergeStore();
    await backup.replaceWith(save(from(JSON.parse(JSON.stringify(backup.getDoc())))));
    await one.replaceWith(save(backup.getDoc() as never));
    const restored = one.getDoc().myCard.id;
    await two.updateMyCard({ firstName: 'Alt' });
    expect(two.getBlock()).toBe('replaced');
    expect((await open()).getDoc().myCard).toMatchObject({ id: restored, firstName: '' });
  });

  it('meldet, wenn sich nichts speichern lässt, und erholt sich', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const store = await open();
    box.fail = true;
    await store.updateMyCard({ firstName: 'Anna' });
    expect(store.hasSaveError()).toBe(true);
    box.fail = false;
    await store.save();
    expect(store.hasSaveError()).toBe(false);
    expect((await open()).getDoc().myCard.firstName).toBe('Anna');
    quiet.mockRestore();
  });
});
