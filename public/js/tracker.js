// Our Rainy Day - bi-monthly budget & savings tracker (Payout 1 / Payout 2 per month)
import { db } from './firebase-init.js';
import {
  collection, onSnapshot, doc, runTransaction, deleteDoc, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const peso = (n) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(round2(n));
const fmt = (n) => new Intl.NumberFormat('en-PH', { maximumFractionDigits: 2 }).format(round2(n));
const parseAmt = (v) => { const n = parseFloat(String(v).replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? round2(n) : NaN; };
const kfmt = (n) => (n >= 1000 ? `${round2(n / 1000)}K` : String(round2(n)));
const uid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));

// ----- month helpers (keys look like "2026-12") -----
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const currentKey = () => keyOf(new Date());
const shiftKey = (key, n) => { const [y, m] = key.split('-').map(Number); return keyOf(new Date(y, m - 1 + n, 1)); };
const labelOf = (key) => { const [y, m] = key.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }); };

// ----- state -----
let ws = null;                 // { id, name, type, memberNames }
let months = {};               // monthKey -> stored month document
let viewMonth = currentKey();
let payout = 's1';             // 's1' | 's2'
let unsub = null;
let dirty = false;             // a re-render was postponed while someone was typing
const me = () => window.currentUser;

function toast(text, ok = false) {
  const el = $('toast');
  if (!el) return;
  el.textContent = text;
  el.className = 'fixed bottom-5 left-1/2 -translate-x-1/2 z-[60] max-w-[90vw] px-4 py-3 rounded-2xl text-sm font-bold text-white shadow-lg ' + (ok ? 'bg-emerald-600' : 'bg-rose-600');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.add('hidden'), 4000);
}

// ============ CONTROLS (registered first, using delegation so they always work) ============
document.addEventListener('click', (e) => {
  const nav = e.target.closest('[data-nav]');
  if (nav && ws) {
    const a = nav.dataset.nav;
    if (a === 'prev') { viewMonth = shiftKey(viewMonth, -1); render(); }
    else if (a === 'next') { viewMonth = shiftKey(viewMonth, 1); render(); }
    else if (a === 'reset') resetMonth();
    return;
  }
  const root = e.target.closest('#trackerRoot');
  if (!root || !ws) return;
  const tab = e.target.closest('[data-tab]');
  if (tab) { payout = tab.dataset.tab; render(); return; }
  const db1 = e.target.closest('[data-del-bill]');
  if (db1) { edit((d) => { d[payout].bills = d[payout].bills.filter((b) => b.id !== db1.dataset.delBill); }); return; }
  const dx = e.target.closest('[data-del-extra]');
  if (dx) { edit((d) => { d[payout].extras = d[payout].extras.filter((x) => x.id !== dx.dataset.delExtra); }); }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.id === 'monthSelect') { viewMonth = t.value; render(); return; }
  if (!ws || !t.closest || !t.closest('#trackerRoot')) return;

  if (t.matches('[data-amt]')) {
    const v = parseAmt(t.value);
    if (!(v >= 0)) { toast('Please enter a valid amount.'); t.value = fmt(t.dataset.raw || 0); return; }
    const f = t.dataset.field, id = t.dataset.id, who = t.dataset.uid;
    edit((d) => {
      const P = d[payout];
      if (f === 'base') P.base[who] = v;
      else if (f === 'saving') P.savings[who] = v;
      else if (f === 'bill') { const b = P.bills.find((x) => x.id === id); if (b) b.amount = v; }
      else if (f === 'fee' && P.fee) P.fee.amount = v;
    });
  } else if (t.matches('[data-saved]')) {
    edit((d) => { d[payout].saved[t.dataset.saved] = t.checked; });
  } else if (t.matches('[data-bill-paid]')) {
    edit((d) => { const b = d[payout].bills.find((x) => x.id === t.dataset.billPaid); if (b) b.paid = t.checked; });
  } else if (t.matches('[data-fee-on]')) {
    edit((d) => { if (d[payout].fee) d[payout].fee.on = t.checked; });
  }
});

document.addEventListener('submit', (e) => {
  const f = e.target;
  if (f.id !== 'extraForm' && f.id !== 'billForm') return;
  e.preventDefault();
  if (!ws || !me()) return;
  if (f.id === 'extraForm') {
    const desc = $('extraDesc').value.trim();
    const amount = parseAmt($('extraAmount').value);
    if (!desc) { toast('Add a short description first.'); return; }
    if (!(amount > 0)) { toast('Enter an amount greater than zero.'); return; }
    edit((d) => { d[payout].extras.push({ id: uid(), desc: desc.slice(0, 60), amount, by: me().id, byName: me().name, createdAt: Date.now() }); });
  } else {
    const name = $('billName').value.trim();
    const amount = parseAmt($('billAmount').value);
    if (!name) { toast('Add a name for the bill.'); return; }
    if (!(amount >= 0)) { toast('Enter a valid amount.'); return; }
    edit((d) => { d[payout].bills.push({ id: uid(), name: name.slice(0, 40), amount, paid: false }); });
  }
});

// editable amounts: show the plain number while typing, formatted otherwise
document.addEventListener('focusin', (e) => {
  const t = e.target;
  if (t.matches && t.matches('[data-amt]')) {
    const raw = parseAmt(t.value);
    t.dataset.raw = String(Number.isFinite(raw) ? raw : 0);
    t.value = t.dataset.raw;
    if (t.select) t.select();
  }
});
document.addEventListener('focusout', (e) => {
  const t = e.target;
  if (t.matches && t.matches('[data-amt]') && t.dataset.raw !== undefined && t.value.trim() === t.dataset.raw) t.value = fmt(t.dataset.raw);
  setTimeout(() => { if (dirty && !isEditing()) render(); }, 0);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-amt]')) { e.preventDefault(); e.target.blur(); }
});

document.addEventListener('rainyday:home', () => { viewMonth = currentKey(); payout = 's1'; render(); });

const isEditing = () => {
  const a = document.activeElement;
  return !!(a && a.tagName === 'INPUT' && a.type !== 'checkbox' && a.closest && a.closest('#trackerRoot'));
};

// ============ DATA ============
const defaultBills = {
  s1: [{ id: 'rent', name: 'Rent', amount: 2500, paid: false },
       { id: 'electricity', name: 'Electricity', amount: 500, paid: false },
       { id: 'grocery', name: 'Grocery', amount: 1000, paid: false }],
  s2: [{ id: 'grocery2', name: 'Grocery', amount: 1000, paid: false }]
};
const defaultFee = { s1: { label: 'Additional BH Fee (if 2 ta)', amount: 500, on: false }, s2: null };
const defBase = () => (ws && ws.type === 'shared' ? 8000 : 16000);
const defSave = () => (ws && ws.type === 'shared' ? 5000 : 10000);

// fill in anything missing with the defaults
function resolve(stored) {
  const d = stored || {}, out = {};
  for (const p of ['s1', 's2']) {
    const s = d[p] || {};
    out[p] = {
      base: { ...(s.base || {}) },
      savings: { ...(s.savings || {}) },
      saved: { ...(s.saved || {}) },
      bills: Array.isArray(s.bills) ? s.bills.map((b) => ({ ...b })) : defaultBills[p].map((b) => ({ ...b })),
      fee: s.fee === undefined ? (defaultFee[p] ? { ...defaultFee[p] } : null) : s.fee,
      extras: Array.isArray(s.extras) ? s.extras.map((x) => ({ ...x })) : []
    };
  }
  return out;
}

const members = () => Object.entries((ws && ws.memberNames) || {})
  .sort((a, b) => String(a[1]).localeCompare(String(b[1])) || a[0].localeCompare(b[0]));
const baseOf = (P, id) => (P.base[id] !== undefined ? Number(P.base[id]) : defBase());
const saveOf = (P, id) => (P.savings[id] !== undefined ? Number(P.savings[id]) : defSave());
const sum = (arr) => round2(arr.reduce((s, n) => s + (Number(n) || 0), 0));

function calc(P, mem) {
  const baseTotal = sum(mem.map(([id]) => baseOf(P, id)));
  const saveTotal = sum(mem.map(([id]) => saveOf(P, id)));
  const savedAmt = sum(mem.filter(([id]) => P.saved[id]).map(([id]) => saveOf(P, id)));
  const budget = round2(baseTotal - saveTotal);
  const billsTotal = sum(P.bills.map((b) => b.amount));
  const fee = P.fee && P.fee.on ? Number(P.fee.amount) || 0 : 0;
  const extras = sum(P.extras.map((x) => x.amount));
  const finalBudget = round2(budget - billsTotal - fee);
  return { baseTotal, saveTotal, savedAmt, budget, billsTotal, fee, extras, finalBudget, final: round2(finalBudget - extras) };
}

async function mutate(key, fn) {
  const wsId = ws.id;
  const ref = doc(db, 'workspaces', wsId, 'months', key);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const data = resolve(snap.exists() ? snap.data() : null);
    fn(data);
    tx.set(ref, { s1: data.s1, s2: data.s2, updatedAt: serverTimestamp() });
  });
}
function edit(fn) {
  if (!ws) return Promise.resolve();
  return mutate(viewMonth, fn).catch((err) => { console.error(err); toast('Could not save: ' + (err.code || err.message)); });
}
async function resetMonth() {
  if (!ws) return;
  if (!confirm(`Reset ${labelOf(viewMonth)} back to the default numbers? Paid ticks and extra spending for this month will be cleared.`)) return;
  try { await deleteDoc(doc(db, 'workspaces', ws.id, 'months', viewMonth)); toast('Month reset.', true); }
  catch (err) { console.error(err); toast('Could not reset: ' + (err.code || err.message)); }
}

// ============ WORKSPACE WIRING ============
function unsubscribe() { if (unsub) { unsub(); unsub = null; } }
function subscribe() {
  unsub = onSnapshot(
    collection(db, 'workspaces', ws.id, 'months'),
    (snap) => { months = {}; snap.forEach((d) => { months[d.id] = d.data(); }); render(); },
    (err) => { console.error(err); toast('Could not load data: ' + (err.code || err.message)); }
  );
}
document.addEventListener('rainyday:workspace', (e) => {
  const next = e.detail;
  if (!next) { unsubscribe(); ws = null; months = {}; render(); return; }
  const changed = !ws || ws.id !== next.id;
  ws = next;
  if (changed) { unsubscribe(); months = {}; viewMonth = currentKey(); payout = 's1'; subscribe(); }
  render();
});
document.addEventListener('rainyday:signedout', () => { unsubscribe(); ws = null; months = {}; });

// ============ RENDERING ============
const PALETTE = [
  { dot: 'bg-indigo-500', avatar: 'bg-indigo-100 text-indigo-700' },
  { dot: 'bg-rose-500', avatar: 'bg-rose-100 text-rose-700' },
  { dot: 'bg-emerald-500', avatar: 'bg-emerald-100 text-emerald-700' },
  { dot: 'bg-amber-500', avatar: 'bg-amber-100 text-amber-700' }
];
const firstName = (n) => String(n || '?').trim().split(/\s+/)[0];
const initial = (n) => firstName(n).charAt(0).toUpperCase();

const amtInput = (value, attrs, prefix = '₱', tone = 'text-slate-900') =>
  `<span class="inline-flex items-center font-extrabold ${tone}">${prefix}<input type="text" inputmode="decimal" data-amt ${attrs} value="${fmt(value)}" aria-label="Amount" class="w-24 text-right text-base font-extrabold bg-transparent rounded-lg px-1 py-0.5 hover:bg-slate-200/60 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-400"></span>`;

function renderMonthControls() {
  const box = $('monthControls');
  if (!box) return;
  if (!ws) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  let opts = '';
  for (let i = -12; i <= 12; i++) { const k = shiftKey(viewMonth, i); opts += `<option value="${k}"${k === viewMonth ? ' selected' : ''}>${labelOf(k)}</option>`; }
  $('monthSelect').innerHTML = opts;
}

function summaryHTML(c1, c2, mem, data) {
  const baseMonth = round2(c1.baseTotal + c2.baseTotal);
  const goal = round2(c1.saveTotal + c2.saveTotal);
  const saved = round2(c1.savedAmt + c2.savedAmt);
  const pct = goal > 0 ? Math.max(0, Math.min(100, Math.round((saved / goal) * 100))) : 0;
  const net = round2(c1.final + c2.final);
  const perMember = mem.map(([id, name], i) => {
    const t = round2(baseOf(data.s1, id) + baseOf(data.s2, id));
    return `<span class="inline-flex items-center gap-1"><span class="w-2 h-2 rounded-full ${PALETTE[i % 4].dot}"></span>${esc(firstName(name))}: ${peso(t)}</span>`;
  }).join('');
  return `<div class="grid grid-cols-1 md:grid-cols-3 gap-4">
    <div class="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm">
      <div class="flex items-start justify-between"><p class="text-[11px] font-bold uppercase tracking-wider text-slate-400">Monthly Base Pay</p>
        <span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-cyan-50 text-cyan-700 border border-cyan-200">S1 + S2</span></div>
      <p class="text-3xl font-extrabold text-slate-900 mt-2">${peso(baseMonth)}</p>
      <p class="text-xs text-slate-500 mt-1 flex flex-wrap gap-x-3 gap-y-1">${perMember}</p>
    </div>
    <div class="rounded-3xl p-5 text-white shadow-lg shadow-indigo-200 bg-gradient-to-br from-fuchsia-600 to-indigo-600">
      <div class="flex items-start justify-between"><p class="text-[11px] font-bold uppercase tracking-wider text-white/80">Monthly Savings Saved</p><i data-lucide="piggy-bank" class="w-5 h-5 text-white/80"></i></div>
      <p class="text-3xl font-extrabold mt-2">${peso(saved)} <span class="text-sm font-semibold text-white/75">/ ${peso(goal)}</span></p>
      <div class="mt-3 h-2.5 bg-white/25 rounded-full overflow-hidden"><div class="h-full bg-white rounded-full transition-all" style="width:${pct}%"></div></div>
    </div>
    <div class="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm">
      <div class="flex items-start justify-between"><p class="text-[11px] font-bold uppercase tracking-wider text-slate-400">Net Remaining Spendable</p>
        <span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">P1 + P2</span></div>
      <p class="text-3xl font-extrabold mt-2 ${net < 0 ? 'text-rose-600' : 'text-emerald-600'}">${peso(net)}</p>
      <p class="text-xs text-slate-500 mt-1">After savings &amp; planned bills</p>
    </div></div>`;
}

function tabsHTML() {
  const tab = (id, label) => `<button data-tab="${id}" class="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold transition ${payout === id ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'}"><i data-lucide="calendar-days" class="w-4 h-4"></i>${label}</button>`;
  return `<div class="inline-flex bg-slate-200/70 p-1 rounded-2xl gap-1">${tab('s1', 'Payout 1 (S1)')}${tab('s2', 'Payout 2 (S2)')}</div>`;
}

function panelHTML(data, c, mem) {
  const P = data[payout], n = payout === 's1' ? 1 : 2;

  const baseRows = mem.map(([id, name], i) => `
    <div class="flex items-center justify-between gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-100">
      <div class="flex items-center gap-3 min-w-0">
        <span class="w-10 h-10 rounded-xl font-extrabold flex items-center justify-center shrink-0 ${PALETTE[i % 4].avatar}">${esc(initial(name))}</span>
        <div class="min-w-0"><p class="text-sm font-bold text-slate-900 truncate">${esc(firstName(name))}</p><p class="text-xs text-slate-500">Base contribution</p></div>
      </div>${amtInput(baseOf(P, id), `data-field="base" data-uid="${esc(id)}"`)}
    </div>`).join('');

  const saveRows = mem.map(([id, name]) => {
    const done = !!P.saved[id];
    return `<div class="flex items-center justify-between gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-100">
      <label class="flex items-center gap-3 cursor-pointer min-w-0 flex-1">
        <input type="checkbox" data-saved="${esc(id)}" ${done ? 'checked' : ''} class="w-6 h-6 shrink-0 accent-indigo-600 cursor-pointer">
        <span class="min-w-0"><span class="block text-sm font-bold text-slate-900 truncate">${esc(firstName(name))}'s Savings (${esc(initial(name))})</span>
        <span class="block text-xs ${done ? 'text-emerald-600 font-semibold' : 'text-slate-500'}">${done ? 'Transferred' : 'Pending transfer'}</span></span>
      </label>${amtInput(saveOf(P, id), `data-field="saving" data-uid="${esc(id)}"`)}
    </div>`;
  }).join('');

  const billRows = P.bills.map((b) => `
    <div class="flex items-center justify-between gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-100">
      <label class="flex items-center gap-3 cursor-pointer min-w-0 flex-1">
        <input type="checkbox" data-bill-paid="${esc(b.id)}" ${b.paid ? 'checked' : ''} class="w-6 h-6 shrink-0 accent-indigo-600 cursor-pointer">
        <span class="min-w-0"><span class="block text-sm font-bold text-slate-900 truncate">${esc(b.name)}</span>
        <span class="block text-xs ${b.paid ? 'text-emerald-600 font-semibold' : 'text-sky-600'}">${b.paid ? 'Paid' : 'Unpaid'}</span></span>
      </label>
      <div class="flex items-center gap-1">${amtInput(b.amount, `data-field="bill" data-id="${esc(b.id)}"`)}
        <button data-del-bill="${esc(b.id)}" class="w-8 h-8 rounded-lg text-slate-300 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center" title="Remove bill"><i data-lucide="trash-2" class="w-4 h-4"></i></button></div>
    </div>`).join('');

  const feeRow = P.fee ? `
    <div class="flex items-center justify-between gap-3 p-3 rounded-2xl bg-amber-50 border border-amber-200">
      <label class="flex items-center gap-3 cursor-pointer min-w-0 flex-1">
        <input type="checkbox" data-fee-on ${P.fee.on ? 'checked' : ''} class="w-6 h-6 shrink-0 accent-amber-600 cursor-pointer">
        <span class="min-w-0"><span class="block text-sm font-bold text-amber-900">${esc(P.fee.label)}</span>
        <span class="block text-xs text-amber-700">Deducts ${peso(P.fee.amount)} from Final Payout ${n} balance</span></span>
      </label>${amtInput(P.fee.amount, 'data-field="fee"', '−₱', 'text-amber-800')}
    </div>` : '';

  const extraRows = P.extras.length ? [...P.extras].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map((x) => `
    <div class="flex items-center justify-between gap-3 py-2.5 border-b border-slate-100 last:border-0">
      <div class="min-w-0"><p class="text-sm font-bold text-slate-900 truncate">${esc(x.desc)}</p><p class="text-xs text-slate-500">${esc(x.byName || '')}</p></div>
      <div class="flex items-center gap-1 shrink-0"><span class="font-extrabold text-rose-600">−${peso(x.amount)}</span>
        <button data-del-extra="${esc(x.id)}" class="w-8 h-8 rounded-lg text-slate-300 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center" title="Delete"><i data-lucide="trash-2" class="w-4 h-4"></i></button></div>
    </div>`).join('')
    : `<div class="border-2 border-dashed border-slate-200 rounded-2xl py-6 text-center text-sm text-slate-400 font-semibold">No extra expenses logged yet for S${n}.</div>`;

  const left = `
    <div class="space-y-5">
      <div class="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
        <div class="flex items-center justify-between"><h3 class="flex items-center gap-2 font-extrabold text-slate-900"><span class="w-2.5 h-2.5 rounded-full bg-cyan-500"></span>S${n} Base Pay</h3>
          <span class="text-sm font-extrabold px-3 py-1 rounded-full bg-cyan-50 text-cyan-700 border border-cyan-200">${peso(c.baseTotal)}</span></div>
        ${baseRows}
      </div>
      <div class="bg-white rounded-3xl border border-fuchsia-200 p-5 shadow-sm space-y-3">
        <div class="flex items-center justify-between"><h3 class="flex items-center gap-2 font-extrabold text-slate-900"><i data-lucide="shield-check" class="w-5 h-5 text-fuchsia-600"></i>Savings Target</h3>
          <span class="text-sm font-extrabold px-3 py-1 rounded-full bg-fuchsia-50 text-fuchsia-700 border border-fuchsia-200">${peso(c.saveTotal)}</span></div>
        <p class="text-xs text-slate-500">Tap to mark each savings share as transferred/set aside:</p>
        ${saveRows}
        <div class="flex items-center justify-between pt-3 border-t border-slate-100">
          <p class="text-[11px] font-bold uppercase tracking-wider text-slate-500">Spending Budget (${kfmt(c.baseTotal)} - ${kfmt(c.saveTotal)})</p>
          <span class="text-sm font-extrabold px-3 py-1 rounded-full bg-rose-50 text-rose-600 border border-rose-200">${peso(c.budget)}</span></div>
      </div>
    </div>`;

  const right = `
    <div class="space-y-5">
      <div class="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
        <div class="flex items-start justify-between gap-3">
          <div><h3 class="font-extrabold text-slate-900">${n === 1 ? 'First' : 'Second'} Payout Allocation</h3><p class="text-xs text-slate-500">From your ${peso(c.budget)} spending budget</p></div>
          <div class="text-right"><p class="text-[11px] font-bold text-slate-400">Final Budget</p><p class="text-2xl font-extrabold ${c.finalBudget < 0 ? 'text-rose-600' : 'text-emerald-600'}">${peso(c.finalBudget)}</p></div>
        </div>
        ${billRows}
        ${feeRow}
        <form id="billForm" class="flex gap-2 pt-1">
          <input id="billName" type="text" maxlength="40" placeholder="Add a bill (e.g., Water)" class="flex-1 min-w-0 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500">
          <input id="billAmount" type="text" inputmode="decimal" placeholder="₱ Amount" class="w-28 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500">
          <button type="submit" class="bg-slate-800 hover:bg-slate-900 text-white font-bold px-3 rounded-xl text-sm" title="Add bill"><i data-lucide="plus" class="w-4 h-4"></i></button>
        </form>
      </div>
      <div class="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
        <div class="flex items-start justify-between gap-3">
          <div><h3 class="font-extrabold text-slate-900">Extra Spending Log</h3><p class="text-xs text-slate-500">Track purchases deducted from your <span class="font-bold">${peso(c.finalBudget)}</span> Final budget</p></div>
          <span class="text-xs font-bold px-3 py-1 rounded-full bg-slate-100 text-slate-600 shrink-0">Spent: ${peso(c.extras)}</span>
        </div>
        <form id="extraForm" class="flex gap-2">
          <input id="extraDesc" type="text" maxlength="60" placeholder="e.g., GrabFood, Load, Coffee..." class="flex-1 min-w-0 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500">
          <input id="extraAmount" type="text" inputmode="decimal" placeholder="₱ Amount" class="w-28 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500">
          <button type="submit" class="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-4 rounded-xl text-sm flex items-center gap-1"><i data-lucide="plus" class="w-4 h-4"></i> Add</button>
        </form>
        <div>${extraRows}</div>
      </div>
    </div>`;

  return `<div class="grid lg:grid-cols-2 gap-5 items-start">${left}${right}</div>`;
}

function footerHTML(c1, c2, c) {
  const cell = (label, value, tone, valTone = 'text-slate-900') =>
    `<div class="text-center px-2"><p class="text-[11px] font-bold uppercase tracking-wider ${tone}">${label}</p><p class="text-2xl font-extrabold ${valTone}">${peso(value)}</p></div>`;
  return `<div class="bg-white rounded-3xl border border-fuchsia-200 p-5 shadow-sm grid grid-cols-3 divide-x divide-slate-200">
    ${cell('Per Payout Savings', c.saveTotal, 'text-fuchsia-600')}
    ${cell('P1 Final', c1.final, 'text-slate-500', c1.final < 0 ? 'text-rose-600' : 'text-slate-900')}
    ${cell('P2 Final', c2.final, 'text-emerald-600', c2.final < 0 ? 'text-rose-600' : 'text-slate-900')}
  </div>`;
}

function render() {
  renderMonthControls();
  const root = $('trackerRoot');
  if (!root || !ws || !me()) return;
  if (isEditing()) { dirty = true; return; }   // don't wipe what someone is typing
  dirty = false;
  const data = resolve(months[viewMonth]);
  const mem = members();
  const c1 = calc(data.s1, mem), c2 = calc(data.s2, mem);
  const c = payout === 's1' ? c1 : c2;
  root.innerHTML = summaryHTML(c1, c2, mem, data) + tabsHTML() + panelHTML(data, c, mem) + footerHTML(c1, c2, c);
  if (window.lucide) window.lucide.createIcons();
}

console.log('[Our Rainy Day] tracker.js v6 loaded');
