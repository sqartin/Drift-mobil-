// The soundtrack is rendered here, off the main thread (a track takes a few seconds on a phone), and kept on the
// device (IndexedDB, 16-bit) so every later start plays it at once. A new game version with changed music bumps
// MUSIC_VERSION and the old copies are dropped.
import { renderTrack, TrackId, MUSIC_VERSION } from './tracks';

export interface MusicRequest { req: number; id: TrackId; /** only make sure it is rendered and stored */ warm?: boolean }
export interface MusicReply { req: number; id: TrackId; left?: Float32Array; right?: Float32Array; rate?: number; error?: string }

const DB = 'kaze-music', STORE = 'tracks';
let dbp: Promise<IDBDatabase | null> | null = null;
function openDb(): Promise<IDBDatabase | null> {
  return (dbp ??= new Promise((resolve) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => {
        const db = r.result;
        // drop the copies of other versions
        try {
          const tx = db.transaction(STORE, 'readwrite'), st = tx.objectStore(STORE);
          const k = st.getAllKeys();
          k.onsuccess = () => { for (const key of k.result) if (!String(key).endsWith('@' + MUSIC_VERSION)) st.delete(key); };
        } catch { /* ignore */ }
        resolve(db);
      };
      r.onerror = () => resolve(null);
    } catch { resolve(null); }
  }));
}
async function load(key: string): Promise<{ rate: number; pcm: Int16Array } | null> {
  const db = await openDb(); if (!db) return null;
  return new Promise((resolve) => {
    try {
      const g = db.transaction(STORE).objectStore(STORE).get(key);
      g.onsuccess = () => resolve(g.result ?? null); g.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}
async function store(key: string, v: { rate: number; pcm: Int16Array }) {
  const db = await openDb(); if (!db) return;
  await new Promise<void>((resolve) => {
    try { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(v, key); tx.oncomplete = () => resolve(); tx.onerror = () => resolve(); tx.onabort = () => resolve(); } catch { resolve(); }
  });
}

async function handle(m: MusicRequest): Promise<{ reply: MusicReply; transfer: Transferable[] }> {
  const key = m.id + '@' + MUSIC_VERSION;
  let hit = await load(key);
  let left: Float32Array | undefined, right: Float32Array | undefined, rate = 0;
  if (!hit) {
    const r = renderTrack(m.id);
    left = r.left; right = r.right; rate = r.rate;
    const n = left.length, pcm = new Int16Array(n * 2);
    for (let i = 0; i < n; i++) { pcm[2 * i] = Math.round(Math.max(-1, Math.min(1, left[i])) * 32767); pcm[2 * i + 1] = Math.round(Math.max(-1, Math.min(1, right[i])) * 32767); }
    await store(key, { rate, pcm });
    if (m.warm) return { reply: { req: m.req, id: m.id }, transfer: [] };
  } else {
    if (m.warm) return { reply: { req: m.req, id: m.id }, transfer: [] };
    const pcm = hit.pcm, n = pcm.length / 2; rate = hit.rate;
    left = new Float32Array(n); right = new Float32Array(n);
    for (let i = 0; i < n; i++) { left[i] = pcm[2 * i] / 32767; right[i] = pcm[2 * i + 1] / 32767; }
    hit = null;
  }
  return { reply: { req: m.req, id: m.id, left, right, rate }, transfer: [left!.buffer, right!.buffer] };
}

// one request at a time, in order
let queue = Promise.resolve();
self.onmessage = (e: MessageEvent<MusicRequest>) => {
  const m = e.data;
  queue = queue.then(async () => {
    try {
      const { reply, transfer } = await handle(m);
      (self as unknown as Worker).postMessage(reply, transfer);
    } catch (err) {
      (self as unknown as Worker).postMessage({ req: m.req, id: m.id, error: String(err) } satisfies MusicReply);
    }
  });
};
