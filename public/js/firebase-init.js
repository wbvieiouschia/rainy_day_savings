// Our Rainy Day - Firebase initialisation
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const firebaseConfig = {
  apiKey: 'AIzaSyBbcCB1UYrdbDB-oilJxO0b_hhETP6uhpw',
  authDomain: 'our-rainy-day.firebaseapp.com',
  projectId: 'our-rainy-day',
  storageBucket: 'our-rainy-day.firebasestorage.app',
  messagingSenderId: '430876543545',
  appId: '1:430876543545:web:2578d9436e932ab41c5be8',
  measurementId: 'G-8408C19PSF'
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
