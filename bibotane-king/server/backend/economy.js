// Économie : pièces, diamants, transactions, boutique, inventaire, VIP.

import { get, run, all } from './db.js';

export const SHOP_ITEMS = [
  { id: 'die-classic', name: 'Dé classique', price: { coins: 100, diamonds: 0 } },
  { id: 'die-premium', name: 'Dé premium', price: { coins: 500, diamonds: 0 } },
  { id: 'pawn-custom', name: 'Pion personnalisé', price: { coins: 250, diamonds: 0 } },
  { id: 'board-dark', name: 'Tableau sombre', price: { coins: 0, diamonds: 25 } },
  { id: 'avatar-legend', name: 'Avatar légende', price: { coins: 0, diamonds: 40 } },
];

function ensureWallet(db, userId) {
  let w = get(db, 'SELECT * FROM wallets WHERE user_id = ?', [userId]);
  if (!w) {
    run(db, 'INSERT INTO wallets (user_id, coins, diamonds) VALUES (?, 1000, 100)', [userId]);
    w = get(db, 'SELECT * FROM wallets WHERE user_id = ?', [userId]);
  }
  return w;
}

export function getWallet(db, userId) {
  return ensureWallet(db, userId);
}

export function recordTransaction(db, userId, type, amount, reason) {
  run(db, 'INSERT INTO transactions (user_id, type, amount, reason) VALUES (?, ?, ?, ?)', [userId, type, amount, reason]);
}

export function getTransactions(db, userId) {
  return all(db, 'SELECT * FROM transactions WHERE user_id = ? ORDER BY id', [userId]);
}

export function getInventory(db, userId) {
  return all(db, 'SELECT item_id FROM inventory WHERE user_id = ? ORDER BY item_id', [userId]);
}

export function itemOwned(db, userId, itemId) {
  return !!get(db, 'SELECT 1 FROM inventory WHERE user_id = ? AND item_id = ?', [userId, itemId]);
}

export function purchaseItem(db, userId, itemId) {
  const item = SHOP_ITEMS.find((i) => i.id === itemId);
  if (!item) throw new Error('item inconnu');
  if (itemOwned(db, userId, itemId)) throw new Error('item déjà possédé');
  const w = getWallet(db, userId);
  if (item.price.coins > 0 && w.coins < item.price.coins) throw new Error('pièces insuffisantes');
  if (item.price.diamonds > 0 && w.diamonds < item.price.diamonds) throw new Error('diamants insuffisants');
  // Débit.
  run(db, 'UPDATE wallets SET coins = coins - ?, diamonds = diamonds - ? WHERE user_id = ?',
    [item.price.coins, item.price.diamonds, userId]);
  // Enregistrement de la transaction (montant négatif).
  run(db, 'INSERT INTO transactions (user_id, type, amount, reason) VALUES (?, ?, ?, ?)',
    [userId, 'purchase', -item.price.coins - item.price.diamonds, 'achat ' + item.name]);
  // Ajout à l'inventaire.
  run(db, 'INSERT INTO inventory (user_id, item_id) VALUES (?, ?)', [userId, itemId]);
  run(db, 'INSERT INTO shop_purchases (user_id, item_id, price_coins, price_diamonds) VALUES (?, ?, ?, ?)',
    [userId, itemId, item.price.coins, item.price.diamonds]);
  return { item, wallet: getWallet(db, userId) };
}

// VIP : abonnement mensuel (30 j) ou annuel (365 j).
const VIP_PLANS = { monthly: 30, annual: 365 };

export function subscribeVip(db, userId, plan) {
  if (!VIP_PLANS[plan]) throw new Error('plan invalide (monthly|annual)');
  const now = new Date();
  const renews = new Date(now.getTime() + VIP_PLANS[plan] * 24 * 60 * 60 * 1000);
  run(db, `INSERT INTO vip_subscriptions (user_id, plan, status, started_at, renews_at)
            VALUES (?, ?, 'active', ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET plan = excluded.plan, status = 'active', renews_at = excluded.renews_at`,
    [userId, plan, now.toISOString(), renews.toISOString()]);
  return getVipStatus(db, userId);
}

export function getVipStatus(db, userId) {
  const row = get(db, 'SELECT * FROM vip_subscriptions WHERE user_id = ?', [userId]);
  if (!row || row.status !== 'active') return { vip: false, plan: null, renewsAt: null };
  return { vip: true, plan: row.plan, renewsAt: row.renews_at };
}
