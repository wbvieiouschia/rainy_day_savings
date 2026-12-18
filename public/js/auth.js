// Our Rainy Day - authentication (replaces handleEmailSignIn / handleCreateUser / logout)
import { auth, db } from './firebase-init.js';
import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signOut, onAuthStateChanged, updateProfile, sendPasswordResetEmail
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { doc, setDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const $ = (id) => document.getElementById(id);

function showError(el, msg) { el.textContent = msg; el.classList.remove('hidden'); }

function friendlyError(err) {
  console.error('Firebase error:', err.code, err);
  const code = err.code || '';
  if (code.startsWith('auth/api-key-not-valid') || code === 'auth/invalid-api-key')
    return 'The Firebase API key is not valid. Check public/js/firebase-init.js.';
  switch (err.code) {
    case 'auth/operation-not-allowed':
    case 'auth/configuration-not-found':
      return 'Email/Password sign-in is not enabled. Turn it on in Firebase Console > Authentication > Sign-in method.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':  return 'Invalid email or password. Please try again.';
    case 'auth/email-already-in-use': return 'An account with this email already exists.';
    case 'auth/weak-password':   return 'Password must be at least 6 characters.';
    case 'auth/invalid-email':   return 'Please enter a valid email address.';
    case 'auth/too-many-requests': return 'Too many attempts. Please wait a moment and try again.';
    case 'auth/network-request-failed': return 'Network error. Check your connection.';
    default: return `Something went wrong (${err.code || err.message}). Please try again.`;
  }
}

function setBusy(form, busy) {
  form.querySelectorAll('button[type="submit"]').forEach(b => { b.disabled = busy; b.classList.toggle('opacity-60', busy); });
}

// Called whenever we know who is signed in
function applySignedIn(user) {
  const name = user.displayName || (user.email || '').split('@')[0];
  window.currentUser = { id: user.uid, name, email: user.email };
  $('authScreen').classList.add('hidden');
  const sub = $('headerUserSubtitle');
  if (sub) sub.textContent = `Signed in as ${name} (${user.email})`;
  document.dispatchEvent(new CustomEvent('rainyday:signedin', { detail: window.currentUser }));
}

function applySignedOut() {
  window.currentUser = null;
  $('authScreen').classList.remove('hidden');
  document.dispatchEvent(new CustomEvent('rainyday:signedout'));
}

window.handleEmailSignIn = async (event) => {
  event.preventDefault();
  const form = event.target, errEl = $('loginError');
  errEl.classList.add('hidden');
  setBusy(form, true);
  try {
    await signInWithEmailAndPassword(auth, $('loginEmail').value.trim(), $('loginPassword').value);
    form.reset();
  } catch (err) {
    showError(errEl, friendlyError(err));
  } finally { setBusy(form, false); }
};

window.handleCreateUser = async (event) => {
  event.preventDefault();
  const form = event.target, errEl = $('signupError');
  errEl.classList.add('hidden');
  const name = $('newUserName').value.trim();
  const email = $('newUserEmail').value.trim();
  const password = $('newUserPassword').value;
  if (!name) return;
  setBusy(form, true);
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(cred.user, { displayName: name });
    await setDoc(doc(db, 'users', cred.user.uid), {
      name, email: email.toLowerCase(), createdAt: serverTimestamp()
    });
    applySignedIn(auth.currentUser); // refresh so the new name shows immediately
    form.reset();
  } catch (err) {
    showError(errEl, friendlyError(err));
  } finally { setBusy(form, false); }
};

window.handleResetPassword = async () => {
  const errEl = $('loginError'), infoEl = $('loginInfo');
  errEl.classList.add('hidden'); infoEl.classList.add('hidden');
  const email = $('loginEmail').value.trim();
  if (!email) { showError(errEl, 'Enter your email above first, then click Reset Password.'); return; }
  try {
    await sendPasswordResetEmail(auth, email);
    infoEl.textContent = 'If an account exists for that email, a reset link has been sent.';
    infoEl.classList.remove('hidden');
  } catch (err) { showError(errEl, friendlyError(err)); }
};

window.logout = async () => { await signOut(auth); };

// Keeps you signed in across page reloads
onAuthStateChanged(auth, (user) => (user ? applySignedIn(user) : applySignedOut()));

console.log('[Our Rainy Day] auth.js v6 loaded');
