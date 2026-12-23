// Firebase console se apni web app ki config yahan paste karein.
// (apiKey chhupi hui cheez nahi hoti, ye web app mein hamesha nazar aati hai.)
export const firebaseConfig = {
  apiKey: "PASTE_API_KEY",
  authDomain: "PASTE_PROJECT_ID.firebaseapp.com",
  projectId: "PASTE_PROJECT_ID",
  storageBucket: "",
  messagingSenderId: "",
  appId: "PASTE_APP_ID"
};

// Admin ka email (jis se aap Safar mein signup karein). Isi email ko admin screen milti hai.
// Ye wohi email firestore-rules.txt mein bhi likhni hai.
export const ADMIN_EMAILS = ["PASTE_ADMIN_EMAIL"];

// Shehar ka markaz aur zoom (abhi Lahore).
export const CITY = { center: [31.5204, 74.3587], zoom: 12 };

// Driver ko sirf itne km (seedhi doori) ke andar ki requests dikhein.
export const NEAR_KM = 5;

// Kiraya = base + perKm * km (app ka suggested kiraya).
// detour: seedhi doori ko sadak ki doori banane ka factor.
// maxDown: passenger app ke kiraye se is se zyada kam nahi likh sakta (Rs).
// maxUp: kiraya app ke kiraye se is se zyada upar nahi ja sakta (Rs).
// expireSec: request kitni der live rahe (seconds).
export const FARE = { base: 80, perKm: 32, detour: 1.3, maxDown: 20, maxUp: 200, expireSec: 120 };
