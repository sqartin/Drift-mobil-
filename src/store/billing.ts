// The store's link to Google Play Billing (android/.../BillingPlugin.java), and a test store for the browser.
//
//  - native: the Android app. Prices come from Google Play; a purchase is paid out (money, car, Premium) and
//    only then finished with Google Play (consumed for yen packs, acknowledged for one-time products).
//    Purchases left open (the app closed during payment, a slow card, a crash) are picked up on every start.
//  - mock: the dev server, or any build opened with ?iap=mock - purchases succeed at once (tests, screenshots).
//  - none: the browser / PWA build, or a phone without Google Play: the store says where to buy.
//
// Everything is checked on the phone only. A player who edits the save can give himself money anyway (it is a
// single-player game); a server check of the purchase token (Google Play Developer API) can be added later.
import { registerPlugin, Capacitor } from '@capacitor/core';
import { PRODUCTS, productById } from './catalog';
import { grantPurchase, syncOwned, Grant } from '../game/profile';

interface NativeProduct { id: string; title: string; description: string; price?: string; micros?: number; currency?: string }
interface NativePurchase { products: string[]; token: string; orderId?: string; state: number; acknowledged: boolean; quantity: number }
interface PurchasesEvent { code: number; message?: string; purchases: NativePurchase[] }
interface KazeBillingPlugin {
  init(): Promise<{ ok: boolean }>;
  getProducts(o: { ids: string[] }): Promise<{ code: number; products: NativeProduct[] }>;
  purchase(o: { id: string }): Promise<{ code: number; message?: string }>;
  queryOwned(): Promise<{ code: number; purchases: NativePurchase[] }>;
  consume(o: { token: string }): Promise<{ code: number }>;
  acknowledge(o: { token: string }): Promise<{ code: number }>;
  addListener(ev: 'purchases', cb: (e: PurchasesEvent) => void): Promise<{ remove(): void }>;
}

/** Google Play's response codes (BillingClient.BillingResponseCode) */
export const CODE = { OK: 0, USER_CANCELED: 1, SERVICE_UNAVAILABLE: 2, BILLING_UNAVAILABLE: 3, ITEM_UNAVAILABLE: 4, DEVELOPER_ERROR: 5, ERROR: 6, ITEM_ALREADY_OWNED: 7, NETWORK_ERROR: 12 } as const;
/** Purchase.PurchaseState */
const PURCHASED = 1, PENDING = 2;

export type StoreMode = 'native' | 'mock' | 'none';
export type BuyOutcome = 'done' | 'pending' | 'cancel' | 'owned' | 'error' | 'unavailable';
export type StoreState = 'loading' | 'ready' | 'offline';

type Listener = (ev: { type: 'granted'; grant: Grant } | { type: 'pending'; id: string } | { type: 'changed' }) => void;

const MOCK_KEY = 'kaze-mock-iap-v1';

class Store {
  mode: StoreMode = 'none';
  state: StoreState = 'loading';
  /** formatted prices by product id (from Google Play; mock: the suggested USD price) */
  prices: Record<string, string> = {};
  /** last error code from Google Play (for the "store unavailable" line) */
  lastCode = 0;
  private plugin: KazeBillingPlugin | null = null;
  private listeners = new Set<Listener>();
  private waiting: { id: string; resolve: (o: BuyOutcome) => void } | null = null;
  private started = false;

  constructor() {
    const q = new URLSearchParams(location.search).get('iap');
    if (q === 'mock' || (import.meta.env.DEV && q !== 'none')) this.mode = 'mock';
    else if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') this.mode = 'native';
  }

  on(fn: Listener) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit(ev: Parameters<Listener>[0]) { for (const l of this.listeners) { try { l(ev); } catch (e) { console.warn(e); } } }

  /** connect, load the prices, pay out and finish purchases left open. Safe to call again (retry). */
  async start() {
    if (this.mode === 'none') { this.state = 'offline'; return; }
    if (this.mode === 'mock') {
      for (const p of PRODUCTS) this.prices[p.id] = '$' + p.usd.toFixed(2);
      this.state = 'ready';
      syncOwned(this.mockOwned());
      this.emit({ type: 'changed' });
      return;
    }
    this.state = 'loading'; this.emit({ type: 'changed' });
    try {
      if (!this.plugin) this.plugin = registerPlugin<KazeBillingPlugin>('KazeBilling');
      if (!this.started) {
        this.started = true;
        await this.plugin.addListener('purchases', (e) => this.onPurchases(e));
      }
      await this.plugin.init();
      const res = await this.plugin.getProducts({ ids: PRODUCTS.map((p) => p.id) });
      this.lastCode = res.code;
      for (const p of res.products) if (p.price) this.prices[p.id] = p.price;
      await this.restore(true);
      this.state = Object.keys(this.prices).length ? 'ready' : 'offline';
    } catch (e: any) {
      this.lastCode = +(e?.code ?? CODE.BILLING_UNAVAILABLE) || CODE.BILLING_UNAVAILABLE;
      this.state = 'offline';
    }
    this.emit({ type: 'changed' });
  }

  /** can this product be bought now */
  canBuy(id: string) { return this.state === 'ready' && !!this.prices[id] && !this.waiting; }

  /** buy: resolves when Google Play answers (the sheet can stay open for a while) */
  buy(id: string): Promise<BuyOutcome> {
    if (!productById(id) || !this.canBuy(id)) return Promise.resolve('unavailable');
    if (this.mode === 'mock') {
      const token = `mock-${id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      if (!productById(id)!.consumable) { const o = this.mockOwned(); if (!o.includes(id)) o.push(id); this.saveMock(o); }
      this.pay(id, token);
      this.emit({ type: 'changed' });
      return Promise.resolve('done');
    }
    return new Promise<BuyOutcome>((resolve) => {
      this.waiting = { id, resolve };
      this.plugin!.purchase({ id }).then((r) => {
        // the sheet did not open (product not active in Play Console, no Google account, ...)
        if (r.code !== CODE.OK) this.finishWait(r.code === CODE.ITEM_ALREADY_OWNED ? 'owned' : r.code === CODE.USER_CANCELED ? 'cancel' : 'error', r.code);
      }).catch(() => this.finishWait('error', CODE.ERROR));
    });
  }

  /** "Restore purchases": ask Google Play what this account owns and finish anything left open */
  async restore(quiet = false): Promise<boolean> {
    if (this.mode === 'mock') { syncOwned(this.mockOwned()); this.emit({ type: 'changed' }); return true; }
    if (this.mode !== 'native' || !this.plugin) return false;
    try {
      const r = await this.plugin.queryOwned();
      if (r.code !== CODE.OK) { this.lastCode = r.code; return false; }
      for (const p of r.purchases) await this.handle(p);
      // only a successful answer may take a refunded product away
      syncOwned(r.purchases.filter((p) => p.state === PURCHASED).flatMap((p) => p.products).filter((id) => !productById(id)?.consumable));
      if (!quiet) this.emit({ type: 'changed' });
      return true;
    } catch { return false; }
  }

  private finishWait(o: BuyOutcome, code = 0) {
    if (code) this.lastCode = code;
    const w = this.waiting; this.waiting = null;
    w?.resolve(o);
    this.emit({ type: 'changed' });
  }

  private async onPurchases(e: PurchasesEvent) {
    if (e.code === CODE.OK) {
      let pending = false, done = false;
      for (const p of e.purchases) { const r = await this.handle(p); if (r === 'pending') pending = true; if (r === 'done') done = true; }
      if (this.waiting) this.finishWait(done ? 'done' : pending ? 'pending' : 'done');
      else this.emit({ type: 'changed' });
    } else if (e.code === CODE.USER_CANCELED) this.finishWait('cancel');
    else if (e.code === CODE.ITEM_ALREADY_OWNED) { await this.restore(true); this.finishWait('owned'); }
    else this.finishWait('error', e.code);
  }

  /** one purchase from Google Play: pay it out once, then finish it */
  private async handle(p: NativePurchase): Promise<'done' | 'pending' | 'skip'> {
    const id = p.products[0];
    const pr = productById(id);
    if (!pr) return 'skip';
    if (p.state === PENDING) { this.emit({ type: 'pending', id }); return 'pending'; }
    if (p.state !== PURCHASED) return 'skip';
    // pay out first (once per token), then finish: if the app dies in between, the purchase comes back on the
    // next start and is only finished then
    for (let i = 0; i < Math.max(1, p.quantity | 0); i++) this.pay(id, i ? `${p.token}#${i}` : p.token);
    try {
      if (pr.consumable) await this.plugin!.consume({ token: p.token });
      else if (!p.acknowledged) await this.plugin!.acknowledge({ token: p.token });
    } catch { /* retried on the next start */ }
    return 'done';
  }

  private pay(id: string, token: string) {
    const g = grantPurchase(id, token);
    if (g) this.emit({ type: 'granted', grant: g });
  }

  private mockOwned(): string[] { try { return JSON.parse(localStorage.getItem(MOCK_KEY) || '[]'); } catch { return []; } }
  private saveMock(o: string[]) { try { localStorage.setItem(MOCK_KEY, JSON.stringify(o)); } catch { /* private mode */ } }
}

export const store = new Store();
