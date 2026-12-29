'use strict';

/* Purchases: the conversions marked with ✓, kept only on this phone, and what they add up to.
   Each one keeps the rates of its moment, so what was spent never changes afterwards. */

let purchases = []; // newest first
let spentIn = CODES.includes(store.get('spentIn')) ? store.get('spentIn') : 'ARS'; // currency of the totals
let lastSave = 0;

const DECIMALS = { USD: 2, PHP: 2, ARS: 0 };
const money = (n, code) => new Intl.NumberFormat(lang, {
  minimumFractionDigits: DECIMALS[code], maximumFractionDigits: DECIMALS[code], useGrouping: 'always', numberingSystem: 'latn'
}).format(n) + '\u00a0' + code;

function readPurchases() {
  const list = store.get('purchases');
  return Array.isArray(list) ? list.filter(p => p && CODES.includes(p.code) && p.percent >= 0
    && [p.at, p.amount, p.usd, p.PHP, p.ARS].every(n => n > 0)) : [];
}

// Always starts from what is stored: the app may also be open in a browser tab.
function changePurchases(change) {
  const list = change(readPurchases());
  if (!store.set('purchases', list)) return false;
  purchases = list;
  showPurchases();
  return true;
}
const forget = purchase => changePurchases(list => list.filter(other => other.at !== purchase.at));
const bringBack = purchase => changePurchases(list => [...list, purchase].sort((a, b) => b.at - a.at));

// Price and taxes of a purchase, each rounded as it is shown, so that they add up.
function costOf(purchase) {
  const price = purchase.usd * (spentIn === 'USD' ? 1 : purchase[spentIn]), round = n => Number(n.toFixed(DECIMALS[spentIn]));
  return { price: round(price), taxes: round(price * purchase.percent / 100) };
}

function showPurchases() {
  for (const button of $('spent-codes').children) button.setAttribute('aria-pressed', button.dataset.code === spentIn);
  const costs = purchases.map(costOf), sum = part => costs.reduce((total, cost) => total + cost[part], 0);
  $('untaxed').textContent = money(sum('price'), spentIn);
  $('taxes').textContent = money(sum('taxes'), spentIn);
  $('total').textContent = money(sum('price') + sum('taxes'), spentIn);
  $('spent-count').textContent = purchases.length || '';
  $('spent-none').hidden = purchases.length > 0;
  $('spent-list').replaceChildren(...purchases.map((purchase, i) => {
    const item = $('spent-row').content.firstElementChild.cloneNode(true);
    const amount = `${format(purchase.amount)}\u00a0${purchase.code}`, { price, taxes } = costs[i];
    const texts = { what: amount, when: describe(purchase.at), paid: money(price + taxes, spentIn), tax: taxes ? T.taxesOf(money(taxes, spentIn)) : '' };
    for (const name in texts) item.querySelector('.' + name).textContent = texts[name];
    const remove = item.querySelector('button');
    remove.setAttribute('aria-label', T.remove(amount));
    remove.addEventListener('click', () => {
      if (forget(purchase)) offerUndo($('removed'), T.removed, () => bringBack(purchase));
    });
    return item;
  }));
}

// Says what happened and, for a few seconds, lets it be undone.
function offerUndo(box, message, undo) {
  clearTimeout(box.timer);
  const text = document.createElement('p');
  text.textContent = message;
  box.replaceChildren(text);
  if (undo) {
    const button = document.createElement('button');
    button.textContent = T.undo;
    button.addEventListener('click', () => { box.replaceChildren(); undo(); });
    box.append(button);
  }
  box.timer = setTimeout(() => box.replaceChildren(), 6000);
}

$('bought').addEventListener('click', () => {
  if (!(value > 0) || Date.now() - lastSave < 700) return; // a double tap is one purchase
  lastSave = Date.now();
  const purchase = {
    at: lastSave, code: active, amount: value, usd: convert(value, active, 'USD'),
    PHP: rates.PHP, ARS: rates.ARS, percent: card.on ? card.percent : 0
  };
  if (!changePurchases(list => [purchase, ...list])) return offerUndo($('saved'), T.notSaved);
  offerUndo($('saved'), T.saved(`${format(value)}\u00a0${active}`), () => forget(purchase));
  typed = null; // the next digit starts a new amount
  render();
  // Asks the phone not to clear the app's data when it runs out of space.
  if (isInstalled && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
});

/* ---------- Menu and history ---------- */

const showPercent = () => { $('percent').value = String(card.percent).replace('.', decimalMark); };

function refreshPurchases() {
  purchases = readPurchases();
  showPurchases();
}

if ($('drawer').showModal) $('menu').hidden = $('bought').hidden = false;
$('drawer-title').textContent = document.title;

$('menu').addEventListener('click', () => {
  refreshPurchases();
  showPercent();
  $('drawer').showModal();
});
$('drawer-close').addEventListener('click', () => $('drawer').close());
$('drawer').addEventListener('click', event => { if (event.target === $('drawer')) $('drawer').close(); });

$('percent').addEventListener('input', event => {
  const text = event.target.value.trim().replace(',', '.'), percent = Number(text);
  if (text && percent >= 0 && percent <= 100) setCard({ percent });
});
$('percent').addEventListener('change', showPercent); // back to the last valid one
$('percent').addEventListener('keydown', event => { if (event.key === 'Enter') event.target.blur(); });

$('open-spent').addEventListener('click', () => {
  $('drawer').close();
  $('spent').showModal();
});
$('spent-close').addEventListener('click', () => $('spent').close());
$('spent-codes').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  spentIn = button.dataset.code;
  store.set('spentIn', spentIn);
  showPurchases();
});
