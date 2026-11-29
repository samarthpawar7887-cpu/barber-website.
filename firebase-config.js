import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

export const firebaseConfig = {
  apiKey: "AIzaSyDHL9YzEhZimAWyvqxKxPfx9TpCg3KZMiI",
  authDomain: "barber-rewards-781be.firebaseapp.com",
  projectId: "barber-rewards-781be",
  storageBucket: "barber-rewards-781be.firebasestorage.app",
  messagingSenderId: "239272211333",
  appId: "1:239272211333:web:7d5b144b30041df5648aec"
};

export const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);
