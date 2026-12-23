import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getFirestore, collection, doc, setDoc, getDoc, addDoc, updateDoc, onSnapshot, query, where
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig, FARE, CITY, ADMIN_EMAILS, NEAR_KM } from './firebase-config.js';

/* ---------- helpers ---------- */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rs = (n) => 'Rs ' + Math.round(n).toLocaleString('en-US');
const r10 = (n) => Math.round(n / 10) * 10;
const rad = (x) => (x * Math.PI) / 180;
function hav(a, b) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
const kmOf = (a, b) => +(hav(a, b) * FARE.detour).toFixed(1);
const fareOf = (k) => r10(FARE.base + FARE.perKm * k);
const lo = (sg) => Math.max(10, sg - FARE.maxDown);
const hi = (sg) => sg + FARE.maxUp;
const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); };
const telHref = (p) => 'tel:' + String(p || '').replace(/[^\d+]/g, '');
let toastTimer = null;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}
function cssVar(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim() || '#0b7a4b'; }

const ready = !String(firebaseConfig.apiKey || '').startsWith('PASTE');
const ADMINS = (ADMIN_EMAILS || []).map((e) => String(e).toLowerCase());
let auth, db;

const S = {
  user: null, profile: null, isAdmin: false, map: null, layer: null, sig: '',
  from: null, to: null, pick: 'from', offer: 0, sres: [],
  rides: [], ride: null, offers: [], offersFor: null, offUnsub: null,
  openRides: [], myRides: [], myOffers: {}, offerSubs: {}, pphone: {},
  drivers: [], allRides: [],
  neg: {}, unsubs: [], loc: null, locSet: false, watch: null, started: false,
  seen: new Set(), seenInit: false, liveCount: -1, signingUp: false, mode: 'login', role: 'passenger'
};

/* ---------- awaaz aur alert ---------- */
let actx = null;
function unlockAudio() {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
  } catch (e) { /* awaaz na chale to koi baat nahi */ }
}
document.addEventListener('click', unlockAudio);
document.addEventListener('touchstart', unlockAudio, { passive: true });
function beep() {
  if (actx) {
    [0, 0.25, 0.5].forEach((t) => {
      const o = actx.createOscillator(), g = actx.createGain();
      o.frequency.value = 880; g.gain.value = 0.25;
      o.connect(g); g.connect(actx.destination);
      o.start(actx.currentTime + t); o.stop(actx.currentTime + t + 0.15);
    });
  }
  if (navigator.vibrate) navigator.vibrate([250, 120, 250, 120, 250]);
}
function alertNew(n) {
  beep();
  toast(n === 1 ? 'Nayi ride request aayi hai' : n + ' nayi ride requests aayi hain');
  if ('Notification' in window && Notification.permission === 'granted' && document.hidden && navigator.serviceWorker) {
    navigator.serviceWorker.ready.then((reg) => reg.showNotification('Safar: nayi ride request', { body: 'Aap ke qareeb ek passenger hai.', vibrate: [250, 120, 250], tag: 'safar-req' })).catch(() => {});
  }
}

/* ---------- auth screen ---------- */
function setMode(m) {
  S.mode = m;
  $('#m-login').setAttribute('aria-pressed', String(m === 'login'));
  $('#m-signup').setAttribute('aria-pressed', String(m === 'signup'));
  $('#signup-only').hidden = m !== 'signup';
  $('#auth-go').textContent = m === 'signup' ? 'Account banayein' : 'Login';
  $('#f-pass').autocomplete = m === 'signup' ? 'new-password' : 'current-password';
  $('#auth-err').hidden = true;
}
function setRole(r) {
  S.role = r;
  $('#r-pax').setAttribute('aria-pressed', String(r === 'passenger'));
  $('#r-drv').setAttribute('aria-pressed', String(r === 'driver'));
  $('#drv-only').hidden = r !== 'driver';
}
function authError(e) {
  const map = {
    'auth/invalid-credential': 'Email ya password ghalat hai.',
    'auth/invalid-email': 'Email sahi likhein.',
    'auth/email-already-in-use': 'Is email se account pehle se hai. Login karein.',
    'auth/weak-password': 'Password kam az kam 6 huroof ka rakhein.',
    'auth/network-request-failed': 'Internet check karein.',
    'auth/operation-not-allowed': 'Firebase mein Email/Password login on nahi hai.',
    'auth/unauthorized-domain': 'Is website ka address Firebase ke Authorized domains mein add karein.'
  };
  const el = $('#auth-err');
  el.textContent = e.code === 'x' ? e.message : (map[e.code] || ('Masla: ' + (e.code || e.message)));
  el.hidden = false;
}
function bindAuth() {
  $('#m-login').onclick = () => setMode('login');
  $('#m-signup').onclick = () => setMode('signup');
  $('#r-pax').onclick = () => setRole('passenger');
  $('#r-drv').onclick = () => setRole('driver');
  $('#authform').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#auth-err').hidden = true;
    const email = $('#f-email').value.trim(), pass = $('#f-pass').value;
    const btn = $('#auth-go'); btn.disabled = true;
    try {
      if (S.mode === 'signup') {
        const name = $('#f-name').value.trim(), phone = $('#f-phone').value.trim();
        const car = $('#f-car').value.trim(), plate = $('#f-plate').value.trim();
        const cnic = $('#f-cnic').value.trim(), lic = $('#f-lic').value.trim();
        if (!name) throw { code: 'x', message: 'Apna naam likhein.' };
        const digits = phone.replace(/\D/g, '');
        if (digits.length < 10 || digits.length > 13) throw { code: 'x', message: 'Phone number sahi likhein.' };
        const drv = S.role === 'driver';
        if (drv && (!car || !plate)) throw { code: 'x', message: 'Gaari aur number plate likhein.' };
        if (drv && cnic.replace(/\D/g, '').length !== 13) throw { code: 'x', message: 'CNIC 13 hindson ka hona chahiye.' };
        if (drv && !lic) throw { code: 'x', message: 'License number likhein.' };
        S.signingUp = true;
        const cred = await createUserWithEmailAndPassword(auth, email, pass);
        await setDoc(doc(db, 'users', cred.user.uid), {
          name, phone, role: S.role, approved: !drv, rejected: false,
          car: drv ? car : '', plate: drv ? plate : '', cnic: drv ? cnic : '', license: drv ? lic : '', createdAtMs: Date.now()
        });
        S.signingUp = false;
        await enter(cred.user);
      } else {
        await signInWithEmailAndPassword(auth, email, pass);
      }
    } catch (err) {
      S.signingUp = false;
      authError(err);
    } finally { btn.disabled = false; }
  });
}

/* ---------- enter / leave ---------- */
async function enter(u) {
  const ref = doc(db, 'users', u.uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) { toast('Profile nahi mili. Naya account banayein.'); await signOut(auth); return; }
  S.user = u; S.profile = snap.data();
  S.isAdmin = ADMINS.indexOf((u.email || '').toLowerCase()) !== -1;
  $('#auth').hidden = true; $('#app').hidden = false;
  $('#mapwrap').classList.toggle('adminmode', S.isAdmin);
  initMap();
  S.unsubs.push(onSnapshot(ref, (s) => { if (s.exists()) { S.profile = s.data(); startRole(); render(); } }));
  startRole();
  if (!S.isAdmin) locate(false);
  render();
}
function startRole() {
  if (S.started) return;
  if (S.isAdmin) { S.started = true; startAdmin(); }
  else if (S.profile.role === 'passenger') { S.started = true; startPassenger(); }
  else if (S.profile.role === 'driver' && S.profile.approved) { S.started = true; startDriver(); }
}
function leave() {
  S.unsubs.forEach((f) => f()); S.unsubs = [];
  Object.values(S.offerSubs).forEach((f) => f()); S.offerSubs = {};
  if (S.offUnsub) { S.offUnsub(); S.offUnsub = null; }
  if (S.watch != null && navigator.geolocation) { navigator.geolocation.clearWatch(S.watch); S.watch = null; }
  Object.assign(S, {
    user: null, profile: null, isAdmin: false, from: null, to: null, pick: 'from', offer: 0, sres: [],
    rides: [], ride: null, offers: [], offersFor: null, openRides: [], myRides: [], myOffers: {}, pphone: {},
    drivers: [], allRides: [], neg: {}, sig: '', started: false, seen: new Set(), seenInit: false, liveCount: -1
  });
  $('#app').hidden = true; $('#auth').hidden = false;
  if (S.layer) S.layer.clearLayers();
}

/* ---------- map ---------- */
function initMap() {
  if (S.map) { setTimeout(() => S.map.invalidateSize(), 50); return; }
  S.map = L.map('map', { zoomControl: false }).setView(CITY.center, CITY.zoom);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(S.map);
  S.layer = L.layerGroup().addTo(S.map);
  S.map.on('click', onMapClick);
  setTimeout(() => S.map.invalidateSize(), 100);
}
function isPassenger() { return S.profile && S.profile.role === 'passenger' && !S.isAdmin; }
function isDriverOn() { return S.profile && S.profile.role === 'driver' && S.profile.approved && !S.isAdmin; }
function locate(setPickup) {
  if (!navigator.geolocation) { if (setPickup) toast('Is phone mein location nahi mil rahi.'); return; }
  navigator.geolocation.getCurrentPosition((pos) => {
    S.loc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    if (setPickup && isPassenger()) {
      const p = { lat: S.loc.lat, lng: S.loc.lng, name: 'Meri location' };
      setPoint('from', p);
      S.pick = 'to';
      nameOf(p, 'from');
    }
    if (S.map && (setPickup || (isDriverOn() && !S.locSet))) { S.map.setView([S.loc.lat, S.loc.lng], 14); S.locSet = true; }
    if (isDriverOn()) checkNew();
    render();
  }, () => { if (setPickup) toast('Location ki ijazat dein ya map par tap karein.'); }, { enableHighAccuracy: true, timeout: 10000 });
}
function watchDriver() {
  if (!navigator.geolocation || S.watch != null) return;
  S.watch = navigator.geolocation.watchPosition((pos) => {
    const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    const moved = !S.loc || hav(S.loc, p) > 0.05;
    if (!moved) return;
    S.loc = p;
    if (S.map && !S.locSet) { S.map.setView([p.lat, p.lng], 14); S.locSet = true; }
    checkNew(); render();
  }, () => {}, { enableHighAccuracy: true, maximumAge: 15000 });
}
function setPoint(kind, p) {
  S[kind] = p;
  if (S.from && S.to) S.offer = fareOf(kmOf(S.from, S.to));
}
async function nameOf(p, kind) {
  const fallback = p.lat.toFixed(4) + ', ' + p.lng.toFixed(4);
  let name = fallback;
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&lat=' + p.lat + '&lon=' + p.lng);
    const j = await r.json();
    const a = j.address || {};
    const parts = [a.road || a.neighbourhood || a.suburb, a.suburb || a.city_district || a.city].filter(Boolean);
    const uniq = parts.filter((v, i) => parts.indexOf(v) === i);
    if (uniq.length) name = uniq.join(', ');
    else if (j.display_name) name = j.display_name.split(',').slice(0, 2).join(',').trim();
  } catch (e) { /* internet ya limit ka masla: coordinates hi dikhayein */ }
  if (S[kind] === p) { p.name = name; render(); }
}
function onMapClick(e) {
  if (!isPassenger() || S.ride) return;
  const p = { lat: e.latlng.lat, lng: e.latlng.lng, name: e.latlng.lat.toFixed(4) + ', ' + e.latlng.lng.toFixed(4) };
  const kind = S.pick;
  setPoint(kind, p);
  if (kind === 'from') S.pick = 'to';
  nameOf(p, kind);
  render();
}
function draw() {
  if (!S.map || S.isAdmin) return;
  const pts = []; let fit = false;
  if (isPassenger()) {
    const src = S.ride ? { from: S.ride.from, to: S.ride.to } : { from: S.from, to: S.to };
    if (src.from) pts.push({ p: src.from, k: 'from' });
    if (src.to) pts.push({ p: src.to, k: 'to' });
    fit = true;
  } else if (isDriverOn()) {
    const act = driverActive();
    if (act) { pts.push({ p: act.from, k: 'from' }, { p: act.to, k: 'to' }); fit = true; }
    else nearby().forEach((r) => pts.push({ p: r.from, k: 'from' }));
  }
  if (S.loc) pts.push({ p: S.loc, k: 'me' });
  const sig = JSON.stringify(pts.map((x) => [x.p.lat, x.p.lng, x.k])) + fit;
  if (sig === S.sig) return;
  S.sig = sig;
  S.layer.clearLayers();
  const col = { from: cssVar('--accent'), to: cssVar('--warn'), me: '#2b6fff' };
  pts.forEach((x) => L.circleMarker([x.p.lat, x.p.lng], { radius: x.k === 'me' ? 7 : 9, color: '#fff', weight: 2, fillColor: col[x.k], fillOpacity: 1 }).addTo(S.layer));
  const route = pts.filter((x) => x.k !== 'me');
  if (fit && route.length === 2) L.polyline(route.map((x) => [x.p.lat, x.p.lng]), { color: col.from, weight: 4, dashArray: '2 8', lineCap: 'round' }).addTo(S.layer);
  if (fit && route.length >= 2) S.map.fitBounds(route.map((x) => [x.p.lat, x.p.lng]), { paddingTopLeft: [40, 70], paddingBottomRight: [40, Math.round(window.innerHeight * 0.42)] });
  else if (fit && route.length === 1) S.map.setView([route[0].p.lat, route[0].p.lng], 15);
}

/* ---------- jagah ki talash ---------- */
async function doSearch() {
  const q = $('#q').value.trim();
  if (q.length < 3) { toast('Kam az kam 3 huroof likhein.'); return; }
  const c = CITY.center, d = 0.6;
  const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=pk&viewbox=' +
    (c[1] - d) + ',' + (c[0] + d) + ',' + (c[1] + d) + ',' + (c[0] - d) + '&q=' + encodeURIComponent(q);
  $('#qgo').disabled = true;
  try {
    const r = await fetch(url);
    const j = await r.json();
    S.sres = j.map((x) => ({ lat: +x.lat, lng: +x.lon, name: String(x.display_name).split(',').slice(0, 2).join(',').trim(), full: x.display_name }));
    $('#qres').innerHTML = S.sres.length
      ? S.sres.map((x, i) => '<button type="button" data-i="' + i + '">' + esc(x.full.split(',').slice(0, 3).join(',')) + '</button>').join('')
      : '<button type="button" disabled>Kuch nahi mila. Doosra naam likh kar dekhein.</button>';
  } catch (e) { toast('Talash nahi ho saki. Internet check karein.'); }
  $('#qgo').disabled = false;
}
function bindSearch() {
  $('#qgo').onclick = doSearch;
  $('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
  $('#qres').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]'); if (!b) return;
    const x = S.sres[+b.dataset.i]; if (!x) return;
    const kind = S.pick;
    setPoint(kind, { lat: x.lat, lng: x.lng, name: x.name });
    if (kind === 'from') S.pick = 'to';
    S.map.setView([x.lat, x.lng], 15);
    S.sres = []; $('#qres').innerHTML = ''; $('#q').value = '';
    render();
  });
}

/* ---------- passenger ---------- */
function startPassenger() {
  const uid = S.user.uid;
  S.unsubs.push(onSnapshot(query(collection(db, 'rides'), where('passengerId', '==', uid)), (snap) => {
    S.rides = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    S.ride = S.rides.filter((r) => !r.dismissed && r.status !== 'cancelled').sort((a, b) => b.createdAtMs - a.createdAtMs)[0] || null;
    syncOffers(); render();
  }, (e) => toast('Rides load nahi hui: ' + e.code)));
}
function syncOffers() {
  const need = S.ride && S.ride.status === 'open' ? S.ride.id : null;
  if (S.offersFor === need) return;
  if (S.offUnsub) { S.offUnsub(); S.offUnsub = null; }
  S.offers = []; S.offersFor = need;
  if (need) S.offUnsub = onSnapshot(collection(db, 'rides', need, 'offers'), (snap) => { S.offers = snap.docs.map((d) => d.data()); render(); });
}
const routeHTML = (a, b) => '<div class="route"><span><i></i><b>' + esc(a.name) + '</b></span><span><i class="d"></i><b>' + esc(b.name) + '</b></span></div>';
function callBtn(phone, label) {
  return phone ? '<a class="btn ghost" href="' + esc(telHref(phone)) + '">' + label + ' (' + esc(phone) + ')</a>' : '';
}
function driverBlock(r) {
  return '<div class="card"><div class="kv"><strong>' + esc(r.driverName) + '</strong></div>' +
    '<div class="kv"><span>Gaari</span><span>' + esc(r.driverCar) + ' · ' + esc(r.driverPlate) + '</span></div>' +
    '<div class="kv"><span>Kiraya (cash)</span><strong>' + rs(r.price) + '</strong></div></div>';
}
function ratingText(o) { return o.ratingCount ? o.ratingAvg.toFixed(1) + ' ★ (' + o.ratingCount + ' rides)' : 'Naya driver'; }
function renderPassenger() {
  const r = S.ride; let b = '';
  if (!r) {
    const same = S.from && S.to && kmOf(S.from, S.to) < 0.3;
    b += '<div class="chips">' +
      '<button class="chip' + (S.pick === 'from' ? ' on' : '') + '" data-a="pk" data-k="from"><span class="cap">Pickup</span><span>' + (S.from ? esc(S.from.name) : 'Dhoondein ya map par tap') + '</span></button>' +
      '<button class="chip' + (S.pick === 'to' ? ' on' : '') + '" data-a="pk" data-k="to"><span class="cap">Drop-off</span><span>' + (S.to ? esc(S.to.name) : 'Dhoondein ya map par tap') + '</span></button></div>';
    b += '<button class="btn ghost sm" data-a="me">Meri location pickup banayein</button>';
    if (!S.from || !S.to) {
      b += '<p class="note">Upar se Pickup ya Drop-off chunein, phir jagah dhoondein ya map par tap karein.</p>';
    } else if (same) {
      b += '<p class="note bad">Pickup aur drop-off bohat qareeb hain.</p>';
    } else {
      const k = kmOf(S.from, S.to), sg = fareOf(k);
      if (!S.offer) S.offer = sg;
      b += '<div class="card"><div class="kv"><span>Doori</span><strong>' + k + ' km</strong></div><div class="kv"><span>App ka kiraya</span><strong>' + rs(sg) + '</strong></div></div>';
      b += '<div class="fare"><span class="cap">Aapka offer</span><div class="step"><button data-a="f-" aria-label="Kiraya kam karein">−</button><div class="big">' + rs(S.offer) + '</div><button data-a="f+" aria-label="Kiraya barhayein">+</button></div>' +
        '<p class="note">Aap ' + rs(FARE.maxDown) + ' tak kam kar sakte hain (kam az kam ' + rs(lo(sg)) + '). Cash payment.</p></div>';
      b += '<button class="btn" data-a="req">Ride request karein</button>';
    }
  } else if (r.status === 'open' && r.expiresAt <= Date.now()) {
    b += '<div class="card"><strong>Kisi driver ne jawab nahi diya</strong><p class="note">Kiraya thoda barha kar dobara try karein.</p></div><button class="btn" data-a="again">Dobara try karein</button>';
  } else if (r.status === 'open') {
    b += routeHTML(r.from, r.to);
    b += '<div class="row"><span>Aapka offer: <strong>' + rs(r.offer) + '</strong></span><span class="note">Request <b class="cd" data-exp="' + r.expiresAt + '">' + mmss(r.expiresAt - Date.now()) + '</b> mein khatam</span></div>';
    const offs = S.offers.slice().sort((a, c) => a.driverPrice - c.driverPrice);
    if (!offs.length) b += '<div class="wait"><span class="dots"><b></b><b></b><b></b></span>Aas-paas ke drivers ko request bhej di gayi hai</div>';
    offs.forEach((o) => {
      const tag = o.match && o.round === 0 ? '<span class="tag">Aapke kiraye par</span>' : '<span class="tag c">Counter offer</span>';
      b += '<div class="offer"><div class="top"><div><div class="nm">' + esc(o.driverName) + tag + '</div>' +
        '<div class="mt">' + esc(o.car) + ' · ' + esc(o.plate) + '</div><div class="mt">' + ratingText(o) + '</div></div><div class="pr">' + rs(o.driverPrice) + '</div></div>';
      if (o.turn === 'passenger') {
        b += '<button class="btn" data-a="pick" data-id="' + esc(o.driverId) + '">' + rs(o.driverPrice) + ' par is driver ko chunein</button>';
        const mn = o.passengerPrice + 10, mx = o.driverPrice - 10;
        if (mn <= mx) {
          const key = negKey(r.id, o.driverId, o.round), val = negVal(key, mn, mx);
          b += '<div class="fare"><span class="cap">Ya apna counter dein (aapka pichla ' + rs(o.passengerPrice) + ')</span>' + stepperHTML(key, val) + '</div>' +
            '<button class="btn ghost" data-a="p-send" data-id="' + esc(o.driverId) + '" data-key="' + key + '">Counter ' + rs(val) + ' bhejein</button>';
        } else {
          b += '<p class="note">Ab aur counter ki gunjaish nahi. Accept karein ya doosra driver chunein.</p>';
        }
      } else {
        b += '<div class="wait"><span class="dots"><b></b><b></b><b></b></span>Aap ne ' + rs(o.passengerPrice) + ' bheja. Driver ke jawab ka intezar.</div>';
      }
      b += '</div>';
    });
    b += '<button class="link" data-a="cancel">Request cancel karein</button>';
  } else if (r.status === 'matched') {
    b += '<span class="pill">Driver aa raha hai</span>' + driverBlock(r) + callBtn(r.driverPhone, 'Driver ko call karein') + '<p class="note">' + esc(r.driverName) + ' aap ke pickup ki taraf aa raha hai.</p>';
  } else if (r.status === 'riding') {
    b += '<span class="pill">Safar jari hai</span>' + routeHTML(r.from, r.to) + driverBlock(r) + callBtn(r.driverPhone, 'Driver ko call karein');
  } else if (r.status === 'done') {
    b += '<div class="card"><span class="cap">Manzil par pohanch gaye</span><div class="big" style="text-align:left">' + rs(r.price) + '</div><p class="note">Ye raqam driver ko cash mein dein.</p></div>';
    if (r.rating) b += '<p class="note">Aap ne ' + r.rating + ' ★ di. Shukriya!</p>';
    else b += '<span class="cap">Driver ko rating dein</span><div class="stars">' + [1, 2, 3, 4, 5].map((n) => '<button data-a="rate" data-v="' + n + '">' + n + ' ★</button>').join('') + '</div>';
    b += '<button class="btn" data-a="new">Naya ride</button>';
  }
  $('#sheet').innerHTML = b;
}
async function requestRide() {
  const k = kmOf(S.from, S.to), sg = fareOf(k), now = Date.now();
  const ref = await addDoc(collection(db, 'rides'), {
    passengerId: S.user.uid, passengerName: S.profile.name,
    from: S.from, to: S.to, km: k, suggested: sg, offer: S.offer,
    status: 'open', createdAtMs: now, expiresAt: now + FARE.expireSec * 1000,
    driverId: null, driverName: null, driverCar: null, driverPlate: null, driverPhone: null, price: null, dismissed: false
  });
  // Phone number alag jagah rakha jata hai: match hone ke baad hi driver dekh sakta hai.
  await setDoc(doc(db, 'rides', ref.id, 'private', 'contact'), { phone: S.profile.phone, name: S.profile.name });
  S.from = null; S.to = null; S.pick = 'from'; S.offer = 0; S.sig = '';
}

/* ---------- driver ---------- */
function liveOpen() { const now = Date.now(); return S.openRides.filter((r) => r.expiresAt > now).sort((a, b) => b.createdAtMs - a.createdAtMs); }
function nearby() {
  const list = liveOpen();
  return S.loc ? list.filter((r) => hav(S.loc, r.from) <= NEAR_KM) : list;
}
function driverActive() { return S.myRides.find((r) => r.status === 'matched' || r.status === 'riding') || null; }
function myRating() {
  const rated = S.myRides.filter((r) => r.rating);
  return rated.length ? { avg: rated.reduce((s, r) => s + r.rating, 0) / rated.length, n: rated.length } : { avg: 0, n: 0 };
}
function checkNew() {
  if (!isDriverOn() || driverActive()) return;
  const ids = nearby().filter((r) => !S.myOffers[r.id]).map((r) => r.id);
  const fresh = ids.filter((id) => !S.seen.has(id));
  ids.forEach((id) => S.seen.add(id));
  if (S.seenInit && fresh.length) alertNew(fresh.length);
}
function startDriver() {
  const uid = S.user.uid;
  watchDriver();
  S.unsubs.push(onSnapshot(query(collection(db, 'rides'), where('status', '==', 'open')), (snap) => {
    S.openRides = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    syncMyOffers(); checkNew(); S.seenInit = true; render();
  }, (e) => toast('Requests load nahi hui: ' + e.code)));
  S.unsubs.push(onSnapshot(query(collection(db, 'rides'), where('driverId', '==', uid)), (snap) => {
    S.myRides = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    S.myRides.filter((r) => (r.status === 'matched' || r.status === 'riding') && S.pphone[r.id] == null).forEach((r) => {
      S.pphone[r.id] = '';
      getDoc(doc(db, 'rides', r.id, 'private', 'contact')).then((s) => { if (s.exists()) { S.pphone[r.id] = s.data().phone || ''; render(); } }).catch(() => {});
    });
    render();
  }, (e) => toast('Rides load nahi hui: ' + e.code)));
}
function syncMyOffers() {
  const ids = new Set(S.openRides.map((r) => r.id));
  ids.forEach((id) => {
    if (S.offerSubs[id]) return;
    S.offerSubs[id] = onSnapshot(doc(db, 'rides', id, 'offers', S.user.uid), (snap) => {
      S.myOffers[id] = snap.exists() ? snap.data() : null; render();
    });
  });
  Object.keys(S.offerSubs).forEach((id) => {
    if (!ids.has(id)) { S.offerSubs[id](); delete S.offerSubs[id]; delete S.myOffers[id]; }
  });
}
function todayEarn() {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  return S.myRides.filter((r) => r.status === 'done' && (r.doneAtMs || 0) >= d.getTime()).reduce((s, r) => s + (r.price || 0), 0);
}
function navLink(p) { return 'https://www.google.com/maps/dir/?api=1&destination=' + p.lat + ',' + p.lng; }
function renderDriver() {
  const p = S.profile;
  if (!p.approved) {
    $('#sheet').innerHTML = p.rejected
      ? '<div class="card"><strong>Aap ki application qabool nahi hui</strong><p class="note">Zyada maloomat ke liye admin se rabta karein.</p></div>'
      : '<div class="card"><strong>Aap ki application review mein hai</strong><p class="note">Admin aap ki maloomat check kar ke approve karega. Approve hote hi yahan ride requests nazar aane lagen gi. Ye page khula rakhein ya baad mein dobara kholein.</p></div>' +
        '<div class="card"><div class="kv"><span>Naam</span><span>' + esc(p.name) + '</span></div><div class="kv"><span>Phone</span><span>' + esc(p.phone) + '</span></div><div class="kv"><span>Gaari</span><span>' + esc(p.car) + ' · ' + esc(p.plate) + '</span></div></div>';
    return;
  }
  const act = driverActive(); let b = '';
  if (act) {
    const going = act.status === 'matched';
    b += '<span class="pill">' + (going ? 'Ride mil gayi' : 'Safar jari hai') + '</span>' + routeHTML(act.from, act.to);
    b += '<div class="card"><div class="kv"><span>Passenger</span><strong>' + esc(act.passengerName) + '</strong></div><div class="kv"><span>Kiraya (cash)</span><strong>' + rs(act.price) + '</strong></div></div>';
    b += callBtn(S.pphone[act.id], 'Passenger ko call karein');
    b += '<a class="btn ghost" target="_blank" rel="noopener" href="' + navLink(going ? act.from : act.to) + '">Google Maps mein rasta kholein</a>';
    b += going ? '<button class="btn" data-a="start" data-id="' + act.id + '">Passenger mil gaya, safar shuru</button>'
               : '<button class="btn" data-a="finish" data-id="' + act.id + '">Safar mukammal, cash wasool kiya</button>';
  } else {
    const rt = myRating();
    b += '<div class="row"><span class="pill">Online</span><span class="note">Aaj ki kamai: <strong>' + rs(todayEarn()) + '</strong> · ' + (rt.n ? rt.avg.toFixed(1) + ' ★ (' + rt.n + ')' : 'abhi rating nahi') + '</span></div>';
    if (!S.loc) b += '<p class="note">Qareebi requests dekhne ke liye location on karein. Abhi saari requests dikh rahi hain.</p>';
    else b += '<p class="note">Aap ke ' + NEAR_KM + ' km ke andar ki requests dikh rahi hain.</p>';
    const list = nearby();
    if (!list.length) b += '<div class="wait"><span class="dots"><b></b><b></b><b></b></span>Nayi request ka intezar</div>';
    list.forEach((r) => {
      const mine = S.myOffers[r.id];
      const away = S.loc ? ' · pickup aap se ' + kmOf(S.loc, r.from) + ' km' : '';
      b += '<div class="req"><div class="row"><span class="cap">' + r.km + ' km' + away + '</span><span class="note"><b class="cd" data-exp="' + r.expiresAt + '">' + mmss(r.expiresAt - Date.now()) + '</b></span></div>' +
        routeHTML(r.from, r.to) +
        '<div class="kv"><span>Passenger ka offer</span><strong>' + rs(r.offer) + '</strong></div>';
      if (mine && mine.turn === 'passenger') {
        b += '<div class="wait"><span class="dots"><b></b><b></b><b></b></span>Aap ne ' + rs(mine.driverPrice) + ' bheja. Passenger ke jawab ka intezar.</div>';
      } else if (mine) {
        b += '<div class="kv"><span>Passenger ka counter</span><strong>' + rs(mine.passengerPrice) + '</strong></div>' +
          '<button class="btn" data-a="d-acc" data-id="' + r.id + '">' + rs(mine.passengerPrice) + ' par accept</button>';
        const mn = mine.passengerPrice + 10, mx = mine.driverPrice - 10;
        if (mn <= mx) {
          const key = negKey(r.id, S.user.uid, mine.round), val = negVal(key, mn, mx);
          b += '<div class="fare"><span class="cap">Ya apna counter dein (aapka pichla ' + rs(mine.driverPrice) + ')</span>' + stepperHTML(key, val) + '</div>' +
            '<button class="btn ghost" data-a="d-re" data-id="' + r.id + '" data-key="' + key + '">Counter ' + rs(val) + ' bhejein</button>';
        } else {
          b += '<p class="note">Ab aur counter ki gunjaish nahi. Accept karein ya chhor dein.</p>';
        }
      } else {
        const mn = r.offer + 10, mx = Math.max(mn, hi(r.suggested));
        const key = negKey(r.id, S.user.uid, 0), val = negVal(key, mn, mx, Math.min(mx, r.offer + 20));
        b += '<button class="btn" data-a="d-ok" data-id="' + r.id + '">' + rs(r.offer) + ' par accept</button>' +
          '<div class="fare"><span class="cap">Ya apna counter-offer dein</span>' + stepperHTML(key, val) + '</div>' +
          '<button class="btn ghost" data-a="d-send" data-id="' + r.id + '" data-key="' + key + '">Counter ' + rs(val) + ' bhejein</button>';
      }
      b += '</div>';
    });
  }
  $('#sheet').innerHTML = b;
}

/* Baat-cheet (negotiation): har driver ke saath ek offer document.
   driverPrice = driver ka kiraya, passengerPrice = passenger ka kiraya, turn = ab kiski bari hai. */
const negKey = (rideId, driverId, round) => rideId + ':' + driverId + ':' + round;
function negVal(key, mn, mx, def) {
  if (S.neg[key] == null) S.neg[key] = def != null ? def : r10((mn + mx) / 2);
  S.neg[key] = Math.min(mx, Math.max(mn, S.neg[key]));
  return S.neg[key];
}
function stepperHTML(key, val) {
  return '<div class="step"><button data-a="n-" data-key="' + key + '" aria-label="Kam karein">−</button><div class="big" style="font-size:1.8rem">' + rs(val) + '</div><button data-a="n+" data-key="' + key + '" aria-label="Barhayein">+</button></div>';
}
async function firstOffer(ride, price) {
  const rt = myRating();
  await setDoc(doc(db, 'rides', ride.id, 'offers', S.user.uid), {
    driverId: S.user.uid, driverName: S.profile.name, car: S.profile.car, plate: S.profile.plate, phone: S.profile.phone,
    ratingAvg: rt.avg, ratingCount: rt.n,
    driverPrice: price, passengerPrice: ride.offer, turn: 'passenger', round: 0, match: price === ride.offer, updatedAtMs: Date.now()
  });
}

/* ---------- admin ---------- */
function startAdmin() {
  S.unsubs.push(onSnapshot(query(collection(db, 'users'), where('role', '==', 'driver')), (snap) => {
    S.drivers = snap.docs.map((d) => ({ id: d.id, ...d.data() })); render();
  }, (e) => toast('Drivers load nahi hue: ' + e.code + '. Rules mein admin email check karein.')));
  S.unsubs.push(onSnapshot(collection(db, 'rides'), (snap) => {
    S.allRides = snap.docs.map((d) => ({ id: d.id, ...d.data() })); render();
  }, (e) => toast('Rides load nahi hui: ' + e.code)));
}
function driverCard(d, buttons) {
  return '<div class="apcard"><div class="row"><strong>' + esc(d.name) + '</strong><span class="note">' + esc(d.phone) + '</span></div>' +
    '<div class="kv"><span>Gaari</span><span>' + esc(d.car) + ' · ' + esc(d.plate) + '</span></div>' +
    '<div class="kv"><span>CNIC</span><span>' + esc(d.cnic) + '</span></div>' +
    '<div class="kv"><span>License</span><span>' + esc(d.license) + '</span></div>' +
    '<div class="two">' + buttons + '</div></div>';
}
function renderAdmin() {
  const pend = S.drivers.filter((d) => !d.approved && !d.rejected);
  const ok = S.drivers.filter((d) => d.approved);
  const no = S.drivers.filter((d) => !d.approved && d.rejected);
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  const today = S.allRides.filter((r) => r.createdAtMs >= t0.getTime());
  const done = today.filter((r) => r.status === 'done');
  let b = '<div class="row"><strong>Admin</strong><button class="btn ghost sm" data-a="logout">Logout</button></div>';
  b += '<div class="card"><div class="kv"><span>Aaj ki requests</span><strong>' + today.length + '</strong></div><div class="kv"><span>Aaj mukammal rides</span><strong>' + done.length + '</strong></div><div class="kv"><span>Aaj ka kul kiraya</span><strong>' + rs(done.reduce((s, r) => s + (r.price || 0), 0)) + '</strong></div><div class="kv"><span>Approved drivers</span><strong>' + ok.length + '</strong></div></div>';
  b += '<span class="cap">Approval ke intezar mein (' + pend.length + ')</span>';
  if (!pend.length) b += '<p class="note">Koi nayi application nahi.</p>';
  pend.forEach((d) => { b += driverCard(d, '<button class="btn" data-a="ap" data-id="' + d.id + '">Approve</button><button class="btn ghost" data-a="rj" data-id="' + d.id + '">Reject</button>'); });
  b += '<span class="cap">Approved drivers (' + ok.length + ')</span>';
  ok.forEach((d) => { b += driverCard(d, '<button class="btn ghost" data-a="rj" data-id="' + d.id + '">Block karein</button><span></span>'); });
  if (no.length) {
    b += '<span class="cap">Reject / block (' + no.length + ')</span>';
    no.forEach((d) => { b += driverCard(d, '<button class="btn" data-a="ap" data-id="' + d.id + '">Dobara approve</button><span></span>'); });
  }
  $('#sheet').innerHTML = b;
}

/* ---------- render ---------- */
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; render(); });
function renderBar() {
  const role = S.isAdmin ? 'Admin' : (S.profile.role === 'driver' ? 'Driver' : 'Passenger');
  const canAlert = isDriverOn() && 'Notification' in window && Notification.permission === 'default';
  $('#bar').innerHTML = '<div class="who"><strong>Safar</strong><span class="pill' + (S.profile.role === 'driver' ? ' warn' : '') + '">' + role + '</span><span class="nm">' + esc(S.profile.name) + '</span></div>' +
    '<div>' + (canAlert ? '<button class="btn sm" data-a="notif">Alerts on karein</button> ' : '') +
    (deferredInstall ? '<button class="btn sm" data-a="install">Install</button> ' : '') +
    (S.isAdmin ? '' : '<button class="btn ghost sm" data-a="logout">Logout</button>') + '</div>';
}
function render() {
  if (!S.user || !S.profile) return;
  renderBar();
  $('#search').hidden = !(isPassenger() && !S.ride);
  if (S.isAdmin) renderAdmin();
  else if (S.profile.role === 'driver') renderDriver();
  else renderPassenger();
  draw();
}

/* ---------- actions ---------- */
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-a]'); if (!el || !S.user) return;
  const a = el.dataset.a, id = el.dataset.id, r = S.ride;
  try {
    if (a === 'logout') { await signOut(auth); return; }
    if (a === 'install' && deferredInstall) { deferredInstall.prompt(); deferredInstall = null; render(); return; }
    if (a === 'notif') { await Notification.requestPermission(); render(); return; }
    if (a === 'pk') { S.pick = el.dataset.k; }
    else if (a === 'me') { locate(true); return; }
    else if (a === 'f+') { const sg = fareOf(kmOf(S.from, S.to)); S.offer = Math.min(hi(sg), S.offer + 10); }
    else if (a === 'f-') { const sg = fareOf(kmOf(S.from, S.to)); S.offer = Math.max(lo(sg), S.offer - 10); }
    else if (a === 'req') { el.disabled = true; await requestRide(); return; }
    else if (a === 'cancel' && r) { await updateDoc(doc(db, 'rides', r.id), { status: 'cancelled' }); return; }
    else if (a === 'again' && r) { await updateDoc(doc(db, 'rides', r.id), { status: 'cancelled' }); return; }
    else if (a === 'new' && r) { await updateDoc(doc(db, 'rides', r.id), { dismissed: true }); return; }
    else if (a === 'rate' && r) { await updateDoc(doc(db, 'rides', r.id), { rating: +el.dataset.v }); return; }
    else if (a === 'pick' && r) {
      const o = S.offers.find((x) => x.driverId === id); if (!o) return;
      el.disabled = true;
      await updateDoc(doc(db, 'rides', r.id), { status: 'matched', driverId: o.driverId, driverName: o.driverName, driverCar: o.car, driverPlate: o.plate, driverPhone: o.phone || '', price: o.driverPrice, matchedAtMs: Date.now() });
      return;
    }
    else if (a === 'n+') { S.neg[el.dataset.key] += 10; }
    else if (a === 'n-') { S.neg[el.dataset.key] -= 10; }
    else if (a === 'p-send' && r) {
      const o = S.offers.find((x) => x.driverId === id); if (!o) return;
      el.disabled = true;
      await updateDoc(doc(db, 'rides', r.id, 'offers', id), { passengerPrice: S.neg[el.dataset.key], turn: 'driver', round: o.round + 1, updatedAtMs: Date.now() });
      return;
    }
    else if (a === 'd-ok') { const ride = S.openRides.find((x) => x.id === id); if (ride) { el.disabled = true; await firstOffer(ride, ride.offer); } return; }
    else if (a === 'd-send') { const ride = S.openRides.find((x) => x.id === id); if (ride) { el.disabled = true; await firstOffer(ride, S.neg[el.dataset.key]); } return; }
    else if (a === 'd-re') {
      const mine = S.myOffers[id]; if (!mine) return;
      el.disabled = true;
      await updateDoc(doc(db, 'rides', id, 'offers', S.user.uid), { driverPrice: S.neg[el.dataset.key], turn: 'passenger', round: mine.round + 1, updatedAtMs: Date.now() });
      return;
    }
    else if (a === 'd-acc') {
      const mine = S.myOffers[id]; if (!mine) return;
      el.disabled = true;
      await updateDoc(doc(db, 'rides', id), { status: 'matched', driverId: S.user.uid, driverName: S.profile.name, driverCar: S.profile.car, driverPlate: S.profile.plate, driverPhone: S.profile.phone, price: mine.passengerPrice, matchedAtMs: Date.now() });
      return;
    }
    else if (a === 'start') { await updateDoc(doc(db, 'rides', id), { status: 'riding', startedAtMs: Date.now() }); return; }
    else if (a === 'finish') { await updateDoc(doc(db, 'rides', id), { status: 'done', doneAtMs: Date.now() }); return; }
    else if (a === 'ap') { await updateDoc(doc(db, 'users', id), { approved: true, rejected: false }); return; }
    else if (a === 'rj') { await updateDoc(doc(db, 'users', id), { approved: false, rejected: true }); return; }
    render();
  } catch (err) {
    toast('Masla aaya: ' + (err.code || err.message));
    render();
  }
});

/* har second: countdown aur expiry */
setInterval(() => {
  if (!S.user || !S.profile || S.isAdmin) return;
  const now = Date.now();
  document.querySelectorAll('.cd').forEach((el) => { el.textContent = mmss(+el.dataset.exp - now); });
  let state = 0;
  if (isDriverOn()) state = nearby().length;
  else if (isPassenger()) state = S.ride && S.ride.status === 'open' && S.ride.expiresAt <= now ? 1 : 0;
  if (state !== S.liveCount) { S.liveCount = state; render(); }
}, 1000);

/* ---------- start ---------- */
function main() {
  if (!ready) {
    $('#auth').hidden = false;
    $('#authform').innerHTML = '<h1>Safar</h1><div class="setup"><strong>Setup baqi hai.</strong><br>firebase-config.js file kholein aur apni Firebase web app ki config paste karein.</div>';
    return;
  }
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app); db = getFirestore(app);
  bindAuth(); bindSearch(); setMode('login'); setRole('passenger');
  onAuthStateChanged(auth, async (u) => {
    if (S.signingUp) return;
    if (!u) { leave(); return; }
    try { await enter(u); } catch (e) { toast('Login ke baad masla: ' + (e.code || e.message)); }
  });
}
main();
