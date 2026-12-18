// Our Rainy Day - monthly savings tracker (goal, deposits/withdrawals, history)
import { db } from './firebase-init.js';
import {
  collection, onSnapshot, doc, runTransaction, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const peso = (n) => new Intl.NumberFormat('en-PH', {
  style: 'currency', currency: 'PHP', minimumFractionDigits: 0, maximumFractionDigits: 2
}).format(n || 0);
const round2 = (n) => Math.round(n * 100) / 100;

// ----- month helpers (keys look like "2026-12") -----
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const currentKey = () => keyOf(new Date());
const parts = (key) => key.split('-').map(Number);
const shiftKey = (key, n) => { const [y, m] = parts(key); return keyOf(new Date(y, m - 1 + n, 1)); };
const labelOf = (key) => { const [y, m] = parts(key); return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }); };
const lastDay = (key) => { const [y, m] = parts(key); return new Date(y, m, 0).getDate(); };
const todayStr = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD in local time
const shortDate = (str) => { const [y, m, d] = str.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };

// ----- state -----
let ws = null;            // { id, name, type, memberNames }
let months = {};          // monthKey -> { goal, entries }
let viewMonth = currentKey();
let unsub = null;
let entryType = 'deposit';
const me = () => window.currentUser;

const signed = (e) => (e.type === 'withdrawal' ? -1 : 1) * (Number(e.amount) || 0);
const netOf = (entries = []) => round2(entries.reduce((s, e) => s + signed(e), 0));

function showMsg(id, text, ok = false) {
  const el = $(id);
  el.textContent = text;
  el.className = 'text-xs font-semibold ' + (ok ? 'text-emerald-600' : 'text-rose-600');
}
const clearMsg = (id) => $(id).classList.add('hidden');

// goal for a month; if none set, carry over the most recent earlier goal
function goalFor(key) {
  const own = Number(months[key]?.goal) || 0;
  if (own > 0) return { goal: own, carried: false };
  const earlier = Object.keys(months).filter((k) => k < key && Number(months[k]?.goal) > 0).sort().pop();
  return earlier ? { goal: Number(months[earlier].goal), carried: true } : { goal: 0, carried: false };
}

// ----- workspace wiring -----
function unsubscribe() { if (unsub) { unsub(); unsub = null; } }

function subscribe() {
  unsub = onSnapshot(
    collection(db, 'workspaces', ws.id, 'months'),
    (snap) => {
      months = {};
      snap.forEach((d) => { months[d.id] = d.data(); });
      render();
    },
    (err) => { console.error(err); showMsg('entryMsg', 'Could not load savings data: ' + (err.code || err.message)); }
  );
}

document.addEventListener('rainyday:workspace', (e) => {
  const next = e.detail;
  if (!next) { unsubscribe(); ws = null; months = {}; return; }
  const changed = !ws || ws.id !== next.id;
  ws = next;
  if (changed) { unsubscribe(); months = {}; viewMonth = currentKey(); subscribe(); }
  render();
});
document.addEventListener('rainyday:signedout', () => { unsubscribe(); ws = null; months = {}; });

// ----- writing (transaction so two people saving at once don't overwrite each other) -----
async function mutateMonth(key, fn) {
  const wsId = ws.id;
  const ref = doc(db, 'workspaces', wsId, 'months', key);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists() ? snap.data() : {};
    const current = { goal: Number(data.goal) || 0, entries: Array.isArray(data.entries) ? data.entries : [] };
    tx.set(ref, { ...fn(current), updatedAt: serverTimestamp() });
  });
}

// ----- rendering -----
function render() {
  if (!ws || !me()) return;
  const cur = months[viewMonth] || { goal: 0, entries: [] };
  const entries = Array.isArray(cur.entries) ? cur.entries : [];
  const total = netOf(entries);
  const { goal, carried } = goalFor(viewMonth);

  $('monthLabel').textContent = labelOf(viewMonth);
  $('monthToday').classList.toggle('hidden', viewMonth === currentKey());

  // summary
  $('sumMonth').textContent = peso(total);
  const pct = goal > 0 ? Math.round((total / goal) * 100) : 0;
  $('goalBar').style.width = Math.max(0, Math.min(100, pct)) + '%';
  $('goalText').textContent = goal > 0 ? `Goal ${peso(goal)}${carried ? ' (carried over)' : ''}` : 'No goal set yet';
  $('goalPct').textContent = goal > 0 ? pct + '%' : '';
  $('sumRemaining').textContent = goal > 0 ? (total >= goal ? 'Goal reached! 🎉' : peso(goal - total)) : '—';
  $('sumAllTime').textContent = peso(round2(Object.values(months).reduce((s, m) => s + netOf(m.entries), 0)));
  if (document.activeElement !== $('goalInput')) $('goalInput').value = Number(cur.goal) > 0 ? cur.goal : '';

  // entry form: keep the date inside the viewed month
  const dateEl = $('entryDate');
  dateEl.min = `${viewMonth}-01`;
  dateEl.max = `${viewMonth}-${pad(lastDay(viewMonth))}`;
  if (!dateEl.value || dateEl.value < dateEl.min || dateEl.value > dateEl.max) {
    const t = todayStr();
    dateEl.value = t.slice(0, 7) === viewMonth ? t : dateEl.min;
  }
  const on = 'flex-1 py-2 rounded-lg text-sm font-bold bg-white shadow-sm ';
  const off = 'flex-1 py-2 rounded-lg text-sm font-bold text-slate-500 hover:text-slate-800';
  $('typeDeposit').className = entryType === 'deposit' ? on + 'text-emerald-700' : off;
  $('typeWithdrawal').className = entryType === 'withdrawal' ? on + 'text-rose-700' : off;

  // per-member totals
  const names = ws.memberNames || {};
  $('memberTotals').innerHTML = Object.entries(names).map(([uid, name]) => {
    const t = netOf(entries.filter((e) => e.by === uid));
    return `<div class="rounded-2xl border border-slate-200 p-4">
      <p class="text-xs font-bold uppercase tracking-wider text-slate-400">${esc(name)}${uid === me().id ? ' (you)' : ''}</p>
      <p class="text-2xl font-extrabold text-slate-900">${peso(t)}</p></div>`;
  }).join('');

  // entries
  const sorted = [...entries].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
  $('entryList').innerHTML = sorted.length ? sorted.map((e) => {
    const dep = e.type !== 'withdrawal';
    return `<div class="flex items-center justify-between gap-3 py-3 border-b border-slate-100 last:border-0">
      <div class="min-w-0">
        <p class="text-sm font-bold text-slate-900 truncate">${esc(e.note || (dep ? 'Deposit' : 'Withdrawal'))}</p>
        <p class="text-xs text-slate-500">${esc(shortDate(e.date))} • ${esc(e.byName)}</p>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <span class="font-extrabold ${dep ? 'text-emerald-600' : 'text-rose-600'}">${dep ? '+' : '−'}${peso(e.amount)}</span>
        ${e.by === me().id ? `<button data-del="${esc(e.id)}" class="w-8 h-8 rounded-lg hover:bg-rose-50 text-slate-400 hover:text-rose-600 flex items-center justify-center" title="Delete"><i data-lucide="trash-2" class="w-4 h-4"></i></button>` : ''}
      </div></div>`;
  }).join('') : '<p class="text-sm text-slate-400 italic py-4 text-center">No entries this month yet.</p>';

  // history
  const keys = Object.keys(months).sort().reverse();
  $('historyList').innerHTML = keys.length ? keys.map((k) => {
    const t = netOf(months[k].entries);
    return `<button data-month="${esc(k)}" class="w-full flex items-center justify-between p-3 rounded-2xl border transition text-left ${k === viewMonth ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200 hover:bg-slate-50'}">
      <span class="text-sm font-bold text-slate-900">${esc(labelOf(k))}</span>
      <span class="text-sm font-extrabold text-slate-700">${peso(t)}</span></button>`;
  }).join('') : '<p class="text-sm text-slate-400 italic">Your months will show up here.</p>';

  window.lucide?.createIcons();
}

// ----- events -----
$('monthPrev').addEventListener('click', () => { viewMonth = shiftKey(viewMonth, -1); render(); });
$('monthNext').addEventListener('click', () => { viewMonth = shiftKey(viewMonth, 1); render(); });
$('monthToday').addEventListener('click', () => { viewMonth = currentKey(); render(); });
$('typeDeposit').addEventListener('click', () => { entryType = 'deposit'; render(); });
$('typeWithdrawal').addEventListener('click', () => { entryType = 'withdrawal'; render(); });

$('historyList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-month]');
  if (b) { viewMonth = b.dataset.month; render(); }
});

$('goalForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!ws) return;
  const goal = round2(parseFloat($('goalInput').value) || 0);
  if (goal < 0) return;
  try { await mutateMonth(viewMonth, (d) => ({ ...d, goal })); }
  catch (err) { console.error(err); showMsg('entryMsg', 'Could not save the goal: ' + (err.code || err.message)); }
});

$('entryForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  clearMsg('entryMsg');
  if (!ws || !me()) return;
  const amount = round2(parseFloat($('entryAmount').value));
  if (!isFinite(amount) || amount <= 0) { showMsg('entryMsg', 'Enter an amount greater than zero.'); return; }
  const date = $('entryDate').value || todayStr();
  const key = date.slice(0, 7);
  const entry = {
    id: (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2)),
    by: me().id, byName: me().name,
    type: entryType, amount, date,
    note: $('entryNote').value.trim().slice(0, 100),
    createdAt: Date.now()
  };
  const btn = e.submitter; if (btn) btn.disabled = true;
  try {
    await mutateMonth(key, (d) => ({ ...d, entries: [...d.entries, entry] }));
    $('entryAmount').value = ''; $('entryNote').value = '';
    viewMonth = key; render();
  } catch (err) {
    console.error(err);
    showMsg('entryMsg', 'Could not save the entry: ' + (err.code || err.message));
  } finally { if (btn) btn.disabled = false; }
});

$('entryList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-del]');
  if (!b || !ws) return;
  if (!confirm('Delete this entry?')) return;
  try { await mutateMonth(viewMonth, (d) => ({ ...d, entries: d.entries.filter((x) => x.id !== b.dataset.del) })); }
  catch (err) { console.error(err); showMsg('entryMsg', 'Could not delete: ' + (err.code || err.message)); }
});
