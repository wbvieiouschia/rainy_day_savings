// Our Rainy Day - workspaces (individual & shared savings) and invites
import { db } from './firebase-init.js';
import {
  collection, query, where, onSnapshot, addDoc, setDoc, updateDoc,
  doc, writeBatch, arrayUnion, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let user = null;          // { id, name, email }
let workspaces = [];      // workspaces I belong to
let invites = [];         // pending invites sent to my email
let activeId = null;
let unsubs = [];

// remembered active workspace (per-device convenience only)
const lsKey = () => `rainyday:active:${user?.id}`;
const lsGet = () => { try { return localStorage.getItem(lsKey()); } catch { return null; } };
const lsSet = (v) => { try { localStorage.setItem(lsKey(), v); } catch { /* ignore */ } };

function showMsg(id, text, ok = false) {
  const el = $(id);
  el.textContent = text;
  el.className = 'text-xs font-semibold ' + (ok ? 'text-emerald-600' : 'text-rose-600');
}
function clearMsg(id) { $(id).classList.add('hidden'); }

// ---------- session wiring ----------
function stop() {
  unsubs.forEach((u) => u());
  unsubs = [];
  workspaces = []; invites = []; activeId = null; user = null;
}

function start(u) {
  stop();
  user = u;
  activeId = lsGet();

  unsubs.push(onSnapshot(
    query(collection(db, 'workspaces'), where('members', 'array-contains', u.id)),
    (snap) => {
      workspaces = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (a.createdAt?.seconds ?? Number.MAX_SAFE_INTEGER) - (b.createdAt?.seconds ?? Number.MAX_SAFE_INTEGER));
      if (!workspaces.some((w) => w.id === activeId)) activeId = workspaces[0]?.id ?? null;
      render();
    },
    (err) => { console.error(err); showMsg('workspaceMsg', 'Could not load your savings: ' + (err.code || err.message)); }
  ));

  unsubs.push(onSnapshot(
    query(collection(db, 'invites'),
      where('toEmail', '==', u.email.toLowerCase()),
      where('status', '==', 'pending')),
    (snap) => { invites = snap.docs.map((d) => ({ id: d.id, ...d.data() })); renderInbox(); },
    (err) => console.error('Invites listener:', err)
  ));
}

document.addEventListener('rainyday:signedin', (e) => start(e.detail));
document.addEventListener('rainyday:signedout', () => {
  stop(); closeWorkspaceModal(); closeInboxModal(); window.closeAddModals();
});
if (window.currentUser) start(window.currentUser); // in case sign-in finished first

// ---------- rendering ----------
function render() {
  const ws = workspaces.find((w) => w.id === activeId);
  const badge = $('workspaceBadge');

  if (!ws) {
    $('headerWorkspaceTitle').textContent = 'No savings yet';
    badge.textContent = 'Empty';
    badge.className = 'text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200 shrink-0';
    $('emptySavingsState').classList.remove('hidden');
    $('dashboardContent').classList.add('hidden');
  } else {
    $('headerWorkspaceTitle').textContent = ws.name;
    if (ws.type === 'shared') {
      badge.textContent = 'Shared';
      badge.className = 'text-[11px] font-bold px-2 py-0.5 rounded-full bg-fuchsia-100 text-fuchsia-700 border border-fuchsia-200 shrink-0';
    } else {
      badge.textContent = 'Individual';
      badge.className = 'text-[11px] font-bold px-2 py-0.5 rounded-full bg-cyan-100 text-cyan-700 border border-cyan-200 shrink-0';
    }
    $('emptySavingsState').classList.add('hidden');
    $('dashboardContent').classList.remove('hidden');
  }

  renderWorkspaceList();
  renderInbox();
  window.lucide?.createIcons();
  document.dispatchEvent(new CustomEvent('rainyday:workspace', {
    detail: ws ? { id: ws.id, name: ws.name, type: ws.type, memberNames: ws.memberNames || {} } : null
  }));
}

function renderWorkspaceList() {
  const el = $('workspaceSwitcherList');
  el.innerHTML = workspaces.length ? workspaces.map((ws) => {
    const active = ws.id === activeId;
    return `<button data-ws="${esc(ws.id)}" class="w-full flex items-center justify-between p-3 rounded-2xl border transition text-left ${active ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200 hover:bg-slate-50'}">
      <div class="min-w-0">
        <p class="text-sm font-bold text-slate-900 truncate">${esc(ws.name)}</p>
        <p class="text-xs text-slate-500 capitalize">${esc(ws.type)} • ${Object.keys(ws.memberNames || {}).length} member(s)</p>
      </div>
      ${active ? '<span class="text-xs font-bold text-indigo-700 bg-white px-2 py-0.5 rounded-full border border-indigo-200">Active</span>' : '<i data-lucide="chevron-right" class="w-4 h-4 text-slate-400"></i>'}
    </button>`;
  }).join('') : '<p class="text-xs text-slate-400 italic py-1">No savings added yet.</p>';

  const ws = workspaces.find((w) => w.id === activeId);
  const showInvite = ws && ws.type === 'shared';
  $('inviteSection').classList.toggle('hidden', !showInvite);
  if (showInvite) $('inviteTargetName').textContent = ws.name;
  window.lucide?.createIcons();
}

function renderInbox() {
  const badge = $('inboxBadge');
  badge.textContent = invites.length;
  badge.classList.toggle('hidden', invites.length === 0);

  $('inboxList').innerHTML = invites.length ? invites.map((inv) => `
    <div class="p-4 rounded-2xl border border-slate-200 space-y-3">
      <p class="text-sm text-slate-700"><span class="font-bold">${esc(inv.fromName)}</span> invited you to join
        <span class="font-bold text-fuchsia-700">${esc(inv.workspaceName)}</span>.</p>
      <div class="flex gap-2">
        <button data-act="accept" data-id="${esc(inv.id)}" class="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-2 rounded-xl text-sm">Accept</button>
        <button data-act="decline" data-id="${esc(inv.id)}" class="flex-1 border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold py-2 rounded-xl text-sm">Decline</button>
      </div>
    </div>`).join('')
    : '<p class="text-sm text-slate-400 italic text-center py-4">No pending invites.</p>';
}

// ---------- actions ----------
async function createWorkspace(name, type) {
  const ref = await addDoc(collection(db, 'workspaces'), {
    name, type, code: null,
    members: [user.id],
    memberNames: { [user.id]: user.name },
    createdBy: user.id,
    createdAt: serverTimestamp()
  });
  activeId = ref.id; lsSet(ref.id);
  return ref;
}

async function sendInvite(wsId, wsName, rawEmail) {
  const email = rawEmail.trim().toLowerCase();
  if (email === user.email.toLowerCase()) throw new Error("That's your own email.");
  await setDoc(doc(db, 'invites', `${wsId}_${email}`), {
    workspaceId: wsId, workspaceName: wsName,
    fromUid: user.id, fromName: user.name,
    toEmail: email, status: 'pending',
    createdAt: serverTimestamp()
  });
}

window.handleCreateIndividualSavings = async (event) => {
  event.preventDefault();
  clearMsg('addMsg');
  const input = $('individualSpaceName');
  const name = input.value.trim();
  if (!user || !name) return;
  try {
    await createWorkspace(name, 'individual');
    input.value = '';
    window.closeAddModals(); render();
  } catch (err) { console.error(err); showMsg('addMsg', 'Could not create savings: ' + (err.code || err.message)); }
};

window.handleCreateSharedSavings = async (event) => {
  event.preventDefault();
  clearMsg('addMsg');
  const name = $('sharedSpaceName').value.trim();
  const email = $('sharedInviteEmail').value.trim();
  if (!user || !name) return;
  try {
    const ref = await createWorkspace(name, 'shared');
    if (email) {
      try { await sendInvite(ref.id, name, email); }
      catch (err) { console.error(err); window.closeAddModals(); render(); window.openWorkspaceModal(); showMsg('workspaceMsg', 'Savings created, but the invite failed: ' + (err.message || err.code) + ' You can retry below.'); return; }
    }
    $('sharedSpaceName').value = ''; $('sharedInviteEmail').value = '';
    window.closeAddModals(); render();
  } catch (err) { console.error(err); showMsg('addMsg', 'Could not create savings: ' + (err.code || err.message)); }
};

window.handleSendInvite = async (event) => {
  event.preventDefault();
  clearMsg('workspaceMsg');
  const ws = workspaces.find((w) => w.id === activeId);
  const input = $('inviteEmail');
  if (!ws || ws.type !== 'shared' || !input.value.trim()) return;
  try {
    await sendInvite(ws.id, ws.name, input.value);
    input.value = '';
    showMsg('workspaceMsg', 'Invite sent!', true);
  } catch (err) {
    console.error(err);
    showMsg('workspaceMsg', err.code === 'permission-denied'
      ? 'Could not send. This person may already have been invited.'
      : (err.message || 'Could not send the invite.'));
  }
};

async function acceptInvite(id) {
  const inv = invites.find((i) => i.id === id);
  if (!inv) return;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'workspaces', inv.workspaceId), {
      members: arrayUnion(user.id),
      [`memberNames.${user.id}`]: user.name
    });
    batch.update(doc(db, 'invites', id), { status: 'accepted' });
    await batch.commit();
    activeId = inv.workspaceId; lsSet(activeId);
    closeInboxModal(); render();
  } catch (err) { console.error(err); showMsg('inboxMsg', 'Could not accept: ' + (err.code || err.message)); }
}

async function declineInvite(id) {
  try { await updateDoc(doc(db, 'invites', id), { status: 'declined' }); }
  catch (err) { console.error(err); showMsg('inboxMsg', 'Could not decline: ' + (err.code || err.message)); }
}

// click handling (no inline handlers with user data)
$('workspaceSwitcherList').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-ws]');
  if (!btn) return;
  activeId = btn.dataset.ws; lsSet(activeId);
  closeWorkspaceModal(); render();
});
$('inboxList').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  btn.dataset.act === 'accept' ? acceptInvite(btn.dataset.id) : declineInvite(btn.dataset.id);
});

// ---------- modals ----------
window.openWorkspaceModal = () => { clearMsg('workspaceMsg'); renderWorkspaceList(); $('workspaceModal').classList.remove('hidden'); };
window.closeWorkspaceModal = () => $('workspaceModal').classList.add('hidden');
window.openInboxModal = () => { clearMsg('inboxMsg'); renderInbox(); $('inboxModal').classList.remove('hidden'); };
window.closeInboxModal = () => $('inboxModal').classList.add('hidden');
const closeWorkspaceModal = window.closeWorkspaceModal;
const closeInboxModal = window.closeInboxModal;

// ---------- "Add savings" popups (choose Individual or Shared) ----------
window.openAddChoiceModal = () => {
  window.closeWorkspaceModal();
  clearMsg('addMsg');
  $('addFormModal').classList.add('hidden');
  $('addChoiceModal').classList.remove('hidden');
  window.lucide?.createIcons();
};
window.openAddForm = (type) => {
  clearMsg('addMsg');
  $('addChoiceModal').classList.add('hidden');
  $('addFormModal').classList.remove('hidden');
  const shared = type === 'shared';
  $('addIndividualForm').classList.toggle('hidden', shared);
  $('addSharedForm').classList.toggle('hidden', !shared);
  $('addFormTitle').textContent = shared ? 'New Shared Savings' : 'New Individual Savings';
  window.lucide?.createIcons();
  setTimeout(() => $(shared ? 'sharedSpaceName' : 'individualSpaceName').focus(), 50);
};
window.closeAddModals = () => {
  $('addChoiceModal').classList.add('hidden');
  $('addFormModal').classList.add('hidden');
};

// Logo -> back to the main dashboard (closes popups, scrolls up, jumps to this month)
window.goHome = () => {
  window.closeWorkspaceModal(); window.closeInboxModal(); window.closeAddModals();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  document.dispatchEvent(new CustomEvent('rainyday:home'));
};

console.log('[Our Rainy Day] workspaces.js v6 loaded');
