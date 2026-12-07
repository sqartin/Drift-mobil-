// The in-app products. The ids must be created with exactly these names in Play Console (Monetise > Products >
// In-app products); the prices shown in the store come from Google Play in the player's currency, the `usd`
// figure is only the suggestion for Play Console and what the browser test store shows.
// See PLAY_CONSOLE.md.

export type ProductKind = 'premium' | 'noads' | 'starter' | 'yen';
export interface Product {
  id: string;
  kind: ProductKind;
  /** consumable: can be bought again and again (yen packs); the others are bought once and restored */
  consumable: boolean;
  /** yen added to the wallet */
  yen: number;
  /** a car given with the product */
  car?: string;
  name: string;
  desc: string;
  /** suggested price for Play Console (USD) */
  usd: number;
  /** label on the card: "best value", "+20 %" */
  tag?: string;
}

export const PRODUCTS: Product[] = [
  { id: 'kaze_premium', kind: 'premium', consumable: false, yen: 0, name: 'KAZE Premium', desc: 'No ads, +50 % money and XP, every car without a level lock, double daily bonus', usd: 4.99 },
  { id: 'kaze_no_ads', kind: 'noads', consumable: false, yen: 0, name: 'Remove ads', desc: 'No ads in the game, for good', usd: 2.99 },
  { id: 'kaze_starter', kind: 'starter', consumable: false, yen: 75000, car: 'fd', name: 'Starter pack', desc: '¥ 75,000 and the Mazda RX-7 FD3S - once per player', usd: 1.99, tag: 'Once' },
  { id: 'kaze_yen_50k', kind: 'yen', consumable: true, yen: 50000, name: '¥ 50,000', desc: 'A part or two', usd: 0.99 },
  { id: 'kaze_yen_150k', kind: 'yen', consumable: true, yen: 150000, name: '¥ 150,000', desc: 'A new car', usd: 2.49, tag: '+20 %' },
  { id: 'kaze_yen_400k', kind: 'yen', consumable: true, yen: 400000, name: '¥ 400,000', desc: 'A car fully tuned', usd: 4.99, tag: '+60 %' },
  { id: 'kaze_yen_1m', kind: 'yen', consumable: true, yen: 1000000, name: '¥ 1,000,000', desc: 'The whole garage', usd: 9.99, tag: 'Best value' },
];
export const productById = (id: string) => PRODUCTS.find((p) => p.id === id);

/** Premium: money and XP from every run x1.5, daily login bonus x2 */
export const PREMIUM_RUN_BONUS = 1.5;
export const PREMIUM_LOGIN_BONUS = 2;

/** The game has no ads yet. While this is false the store still sells "Remove ads" (it is part of Premium
 *  too) but says so honestly; set it true once an ad network is added, and show ads only if !adsRemoved(). */
export const ADS_LIVE = false;
