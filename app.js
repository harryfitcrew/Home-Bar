// Home Bar app. Recipes come from the Google Sheet (or the built-in data.js until the
// Sheet has been reached once). Each person's ticked ingredients, tools and favourites
// are kept on the phone and synced to their row on the People tab.
(() => {
const CFG = window.HOMEBAR_CONFIG || {};
const SCRIPT_URL = String(CFG.scriptUrl || '').trim();
const SYNC = !!SCRIPT_URL;

const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} }
};
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = s => document.querySelector(s);
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-');

/* ---------------- Recipe data ---------------- */
const CAT_ORDER = ['Spirits', 'Liqueurs & wine', 'Bitters & syrups', 'Mixers', 'Dairy & coffee', 'Fresh & garnish'];
const TYPE_ORDER = ['Classics', 'Cocktails', 'Mocktails', 'Margaritas', 'Spirit & mixer', 'Shots', 'Sours', 'Spritzes & bubbles', 'Creamy & coffee', 'Tropical', 'Frozen', 'Hot drinks', 'Party & pitchers'];
const DC_ORDER = ['Vodka', 'Whiskey', 'Brandy & cognac', 'Rum', 'Gin & tequila', 'No spirit needed', 'Mocktails'];
const REP = { All: 'Aperol Spritz', Cocktails: 'Cosmopolitan', Mocktails: 'Shirley Temple', Margaritas: 'Classic Margarita', 'Spirit & mixer': 'Bourbon & Coke', Shots: 'B-52', Sours: 'Whiskey Sour', 'Spritzes & bubbles': 'Mimosa', 'Creamy & coffee': 'Espresso Martini', Tropical: 'Blue Hawaii', Classics: 'Old Fashioned', Frozen: 'Strawberry Daiquiri', 'Hot drinks': 'Irish Coffee', 'Party & pitchers': 'Sangria' };
const ordered = (pref, have) => [...pref.filter(x => have.includes(x)), ...have.filter(x => !pref.includes(x))];

let I = [], D = [], ING = {}, CATS = [], TYPES = ['All'], DC = [];
const st = { v: 'ingredients', q: '', ty: 'All', tl: 'any', f: { ingredients: 'all', drinks: 'all', recipes: 'all' }, open: null,
  mk: { style: 'any', spirit: 'any', strength: 'any', near: false, pick: null, seen: [], shaking: false } };

function applyData(data) {
  I = (data.ingredients || []).map(x => [String(x[0]), String(x[1]), String(x[2]), typeof x[3] === 'number' ? x[3] : null]);
  ING = {};
  I.forEach(x => { ING[x[0]] = { id: x[0], n: x[1], cat: x[2], abv: x[3] }; });
  D = (data.drinks || []).map(d => ({
    ...d,
    y: d.y || [],
    m: d.m || [],
    i: (d.i || []).map(x => [String(x[0]).split('|').filter(a => ING[a]).join('|'), x[1], x[2]]).filter(x => x[0])
  })).filter(d => d.i.length);
  CATS = ordered(CAT_ORDER, [...new Set(I.map(x => x[2]))]);
  TYPES = ['All', ...ordered(TYPE_ORDER, [...new Set(D.flatMap(d => d.y))])];
  DC = ordered(DC_ORDER, [...new Set(D.map(d => d.c))]);
  if (!TYPES.includes(st.ty)) st.ty = 'All';
}

let cachedData = LS.get('homebar.data', null);
let dataStr = cachedData ? JSON.stringify(cachedData) : '';
applyData(cachedData || window.DEFAULT_DATA || { ingredients: [], drinks: [] });

/* ---------------- Person state ---------------- */
let me = LS.get('homebar.me', null);
let code = LS.get('homebar.code', '');
const pkey = n => 'homebar.p.' + (n || '~this-phone').toLowerCase();
let P, owned, tools, rate;
// Older versions saved favourites; each one becomes a 5 star rating.
const ratingsOf = o => { const r = { ...(o.rate || {}) }; (o.fav || []).forEach(k => { if (!r[k]) r[k] = 5; }); return r; };
function usePerson(o) {
  P = { owned: o.owned || [], tools: o.tools || [], rate: ratingsOf(o), hide: !!o.hide, updated: o.updated || 0, dirty: !!o.dirty };
  owned = new Set(P.owned); tools = new Set(P.tools); rate = { ...P.rate };
}
function loadPersonLocal() { usePerson(LS.get(pkey(me), null) || {}); loadLogLocal(); }
function adopt(S) { usePerson({ ...S, dirty: false }); LS.set(pkey(me), P); }
function changed() {
  P.owned = [...owned]; P.tools = [...tools]; P.rate = { ...rate };
  P.updated = Date.now(); P.dirty = true;
  LS.set(pkey(me), P);
  schedulePush();
}

/* ---------------- Drinks log ("I had one"), used by Wrapped ----------------
   Each entry is [entry ID, drink ID, time, standard drinks]. Changes are queued on the
   phone and sent to the Log tab of the Sheet, so logging works offline too. */
let LOG = [], QUEUE = [];
const lkey = n => 'homebar.log.' + (n || '~this-phone').toLowerCase();
const qkey = n => 'homebar.q.' + (n || '~this-phone').toLowerCase();
function loadLogLocal() { LOG = LS.get(lkey(me), []); QUEUE = LS.get(qkey(me), []); }
function saveLog() { LS.set(lkey(me), LOG); LS.set(qkey(me), QUEUE); }
function takeLog(server) {
  const dels = new Set(QUEUE.filter(o => o.op === 'del').map(o => o.e));
  const seen = new Set(), next = [];
  for (const x of [...(server || []), ...QUEUE.filter(o => o.op === 'add').map(o => o.x)]) {
    if (dels.has(x[0]) || seen.has(x[0])) continue;
    seen.add(x[0]); next.push(x);
  }
  next.sort((a, b) => a[2] - b[2]);
  const changedLog = JSON.stringify(next) !== JSON.stringify(LOG);
  LOG = next; saveLog();
  return changedLog;
}
function logDrink(d) {
  const t = Date.now(), x = [t.toString(36) + Math.random().toString(36).slice(2, 8), slug(d.n), t, kind(d).std];
  LOG.push(x); QUEUE.push({ op: 'add', x, n: d.n }); saveLog(); flushQueue();
  return x;
}
function unlog(e) {
  LOG = LOG.filter(x => x[0] !== e);
  const i = QUEUE.findIndex(o => o.op === 'add' && o.x[0] === e);
  if (i >= 0) QUEUE.splice(i, 1); else QUEUE.push({ op: 'del', e });
  saveLog(); flushQueue();
}
let flushing = null;
function flushQueue() {
  if (!SYNC || !me || !code || flushing || !QUEUE.length) return flushing;
  const who = me;
  flushing = (async () => {
    try {
      while (QUEUE.length && who === me) {
        const o = QUEUE[0];
        if (o.op === 'add') await api({ action: 'log', code, name: who, e: o.x[0], id: o.x[1], t: o.x[2], s: o.x[3], n: o.n }, true);
        else await api({ action: 'unlog', code, name: who, e: o.e }, true);
        if (who !== me) break;
        QUEUE.shift(); saveLog();
      }
    } catch (e) { syncError(e); }
    finally { flushing = null; }
  })();
  return flushing;
}
loadPersonLocal();

/* ---------------- Sync with the Google Sheet ---------------- */
const sync = { status: SYNC ? 'idle' : 'off', msg: '', last: LS.get('homebar.lastSync', 0), warnings: [], people: [], fromSheet: !!cachedData, pulledAt: 0 };
const DOT = { ok: '#2e9e5b', pending: '#e0a100', error: '#d63a2a', offline: '#8f8c86', idle: 'transparent', off: 'transparent' };
function setSync(s, msg) { sync.status = s; sync.msg = msg || ''; paintMe(); if ($('#settings').open) paintSettings(); }

async function api(params, post) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = post
      ? await fetch(SCRIPT_URL, { method: 'POST', body: JSON.stringify(params), signal: ctrl.signal })
      : await fetch(SCRIPT_URL + (SCRIPT_URL.includes('?') ? '&' : '?') + new URLSearchParams(params), { signal: ctrl.signal });
    const r = await res.json();
    if (!r.ok) { const e = new Error(r.error || 'The Sheet returned an error'); e.server = true; throw e; }
    return r;
  } finally { clearTimeout(timer); }
}

function syncError(e) {
  if (e.server && /access code/i.test(e.message)) {
    setSync('error', 'Wrong access code');
    openWelcome('The access code has changed. Please enter the new one.');
  } else if (!navigator.onLine) setSync('offline', 'changes will sync when you reconnect');
  else setSync('error', e.server ? e.message : 'Could not reach the Google Sheet');
}

function takeData(r) {
  sync.people = r.people || [];
  sync.warnings = r.warnings || [];
  if (r.data && r.data.drinks && r.data.drinks.length) {
    sync.fromSheet = true;
    const s = JSON.stringify(r.data);
    if (s !== dataStr) { dataStr = s; LS.set('homebar.data', r.data); applyData(r.data); return true; }
  }
  return false;
}
function synced() { sync.last = Date.now(); LS.set('homebar.lastSync', sync.last); setSync('ok'); }

let pulling = null;
function pull() {
  if (!SYNC || !code || pulling) return pulling;
  pulling = (async () => {
    setSync('pending');
    try {
      const r = await api({ action: 'load', code, name: me || '' });
      let redraw = takeData(r);
      if (me) {
        const S = r.person;
        if (P.dirty && (!S || P.updated >= S.updated)) await push(true);
        else if (S && S.updated > P.updated) { adopt(S); redraw = true; }
        else if (!S) { P.dirty = true; await push(true); }
        if (takeLog(r.log)) redraw = true;
        await flushQueue();
      }
      sync.pulledAt = Date.now();
      if (sync.status === 'pending') synced();
      if (redraw) keepScroll(render);
    } catch (e) { syncError(e); }
    finally { pulling = null; }
  })();
  return pulling;
}

let pushTimer = null, pushing = null;
function schedulePush() {
  if (!SYNC || !me || !code) return;
  setSync('pending');
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => push(), 1200);
}
async function push(inner) {
  if (!SYNC || !me || !code) return;
  if (pushing) await pushing.catch(() => {});
  if (!P.dirty) { if (!inner) synced(); return; }
  const sent = P.updated, who = me;
  pushing = (async () => {
    try {
      const r = await api({ action: 'save', code, name: who, owned: P.owned, tools: P.tools, rate: P.rate, hide: !!P.hide, updated: sent }, true);
      if (who !== me) return;
      if (r.person && r.person.updated > sent && r.person.updated > P.updated) { adopt(r.person); keepScroll(render); }
      else if (P.updated === sent) { P.dirty = false; LS.set(pkey(me), P); }
      if (!inner) synced();
    } catch (e) { syncError(e); throw e; }
    finally { pushing = null; }
  })();
  return pushing.catch(() => {});
}

window.addEventListener('online', () => pull());
window.addEventListener('offline', () => SYNC && setSync('offline', 'changes will sync when you reconnect'));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - sync.pulledAt > 30000) pull();
  if (document.visibilityState === 'hidden' && P.dirty) { clearTimeout(pushTimer); push(); }
});

/* ---------------- Person button, welcome and settings ---------------- */
function paintMe() {
  $('#meName').textContent = me || (SYNC ? 'Sign in' : 'This phone');
  $('#meInit').textContent = me ? me.trim()[0].toUpperCase() : '?';
  $('#meBtn').style.setProperty('--dot', DOT[sync.status] || 'transparent');
}

function openWelcome(err) {
  const d = $('#welcome');
  $('#wName').value = me || '';
  $('#wCode').value = code || '';
  $('#wErr').textContent = err || '';
  $('#wTitle').textContent = me ? 'Switch person' : 'Welcome to Home Bar';
  $('#wCancel').textContent = me ? 'Cancel' : 'Not now';
  $('#wPeople').innerHTML = sync.people.length
    ? sync.people.map(n => `<button type="button" class="chip" data-person="${esc(n)}" aria-pressed="${n === me}">${esc(n)}</button>`).join('')
    : '';
  if ($('#settings').open) $('#settings').close();
  if (!d.open) d.showModal();
  setTimeout(() => (me ? $('#wName').select() : $('#wName').focus()), 50);
}

$('#wPeople').addEventListener('click', e => {
  const b = e.target.closest('[data-person]');
  if (b) { $('#wName').value = b.dataset.person; $('#wPeople').querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', c === b)); }
});
$('#wCancel').addEventListener('click', () => $('#welcome').close());
$('#wForm').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('#wName').value.replace(/\s+/g, ' ').trim().slice(0, 40);
  const c = $('#wCode').value.trim();
  if (!name) { $('#wErr').textContent = 'Please enter your name.'; return; }
  if (!c) { $('#wErr').textContent = 'Please enter the access code.'; return; }
  const btn = $('#wGo');
  btn.disabled = true; btn.textContent = 'Connecting…'; $('#wErr').textContent = '';
  try {
    if (me && P.dirty) { clearTimeout(pushTimer); await push(); }
    const r = await api({ action: 'load', code: c, name });
    const wasAnon = !me, prevP = P, prevLog = LOG;
    code = c; LS.set('homebar.code', code);
    me = r.person ? r.person.name : name; LS.set('homebar.me', me);
    loadPersonLocal();
    // First sign-in as a new person: keep anything ticked before signing in.
    if (wasAnon && !r.person && !P.updated && prevP.updated) {
      usePerson({ ...prevP, dirty: true }); LS.set(pkey(me), P);
    }
    if (wasAnon && !r.person && prevLog.length && !LOG.length) {
      QUEUE = prevLog.map(x => ({ op: 'add', x, n: (D.find(d => slug(d.n) === x[1]) || { n: x[1] }).n }));
      LOG = prevLog.slice(); saveLog();
    }
    takeLog(r.log);
    takeData(r);
    if (r.person && !(P.dirty && P.updated >= r.person.updated)) adopt(r.person);
    else { P.dirty = true; await push(true); }
    if (!sync.people.some(n => n.toLowerCase() === me.toLowerCase())) sync.people.push(me);
    sync.pulledAt = Date.now();
    synced();
    flushQueue();
    $('#welcome').close();
    render();
    toast(r.person ? `Welcome back, ${me}` : `Welcome, ${me}. Tick what's in your bar.`);
  } catch (err) {
    $('#wErr').textContent = err.server ? (/access code/i.test(err.message) ? 'That access code is not right.' : err.message)
      : 'Could not reach the Google Sheet. Check your connection and try again.';
  } finally { btn.disabled = false; btn.textContent = 'Start'; }
});

const STATUS = { ok: 'Up to date', pending: 'Syncing…', error: 'Problem', offline: 'Offline', idle: 'Not synced yet', off: 'Not set up' };
function paintSettings() {
  const when = sync.last ? new Date(sync.last).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Never';
  const rows = [
    ['Person', me || (SYNC ? 'Not signed in' : 'This phone only')],
    ['Sync', STATUS[sync.status] + (sync.msg ? `: ${sync.msg}` : '')],
    ['Last synced', SYNC ? when : 'n/a'],
    ['Recipes', `${D.length} drinks, ${sync.fromSheet ? 'from the Google Sheet' : 'built into the app'}`]
  ];
  $('#sInfo').innerHTML = rows.map(r => `<div><span>${esc(r[0])}</span><span>${esc(r[1])}</span></div>`).join('') +
    (SYNC ? '' : '<p>Syncing is not set up. Add your Google Apps Script URL to config.js (see the README).</p>');
  const w = $('#sWarn');
  w.hidden = !sync.warnings.length;
  w.innerHTML = sync.warnings.length ? `<li><b>${sync.warnings.length} problem(s) in the Sheet:</b></li>` + sync.warnings.slice(0, 20).map(x => `<li>${esc(x)}</li>`).join('') : '';
  $('#sSync').hidden = !SYNC || !code;
  $('#sSwitch').hidden = !SYNC;
  $('#sSwitch').textContent = me ? 'Switch person' : 'Sign in';
  $('#sGroupWrap').hidden = !SYNC || !me;
  $('#sGroup').checked = !P.hide;
}
$('#sGroup').addEventListener('change', e => { P.hide = !e.target.checked; changed(); });
$('#sWrapped').addEventListener('click', () => { $('#settings').close(); openWrapped(defaultPeriod()); });
$('#meBtn').addEventListener('click', () => {
  if (SYNC && !me) { openWelcome(); return; }
  paintSettings(); $('#settings').showModal();
});
$('#sClose').addEventListener('click', () => $('#settings').close());
$('#sSwitch').addEventListener('click', () => openWelcome());
$('#sSync').addEventListener('click', async () => { clearTimeout(pushTimer); await push(); await pull(); paintSettings(); });

let toastTimer;
function toast(msg, undo) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('act', !!undo);
  if (undo) {
    const b = document.createElement('button');
    b.textContent = 'Undo';
    b.onclick = () => { undo(); t.classList.remove('show'); };
    t.appendChild(b);
  }
  t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), undo ? 5000 : 2600);
}

/* ---------------- Drink logic (from the original Home Bar) ---------------- */
const TOOLS = [['jigger', 'Jigger (measure)'], ['shaker', 'Cocktail shaker'], ['strainer', 'Strainer'], ['spoon', 'Bar spoon'], ['muddler', 'Muddler'], ['squeezer', 'Citrus squeezer'], ['blender', 'Blender']];
const TN = Object.fromEntries(TOOLS);
const toolsOf = d => {
  if (d._t) return d._t;
  const t = d.m.join(' ').toLowerCase().replace(/\(don't shake\)|, or shake very hard|without ice first/g, ''), r = new Set();
  if (d.i.some(x => !x[2] && /ml/.test(x[1]))) r.add('jigger');
  if (/shake/.test(t)) { r.add('shaker'); r.add('strainer'); }
  if (/strain/.test(t)) r.add('strainer');
  if (/stir with ice|stir for|stir 30|stir until/.test(t)) r.add('spoon');
  if (/layer|float|spoon/.test(t)) r.add('spoon');
  if (/muddle|\bpress/.test(t)) r.add('muddler');
  if (/blend/.test(t)) r.add('blender');
  if (d.i.some(x => !x[2] && /juice/.test(x[1]))) r.add('squeezer');
  return d._t = TOOLS.map(x => x[0]).filter(k => r.has(k));
};
const noTools = d => !toolsOf(d).some(k => k !== 'jigger');

/* Drink profile: boozy or refreshing, dark or light spirit, strong, light or alcohol-free.
   Worked out from the recipe; the Sheet's Style, Spirit and Strength columns override it. */
const DEFAULT_ABV = { vodka: 40, bourbon: 40, whiskey: 40, brandy: 37.5, cognac: 40, rum: 37.5, gin: 40, tequila: 38,
  cointreau: 40, triplesec: 30, aperol: 11, kahlua: 20, baileys: 17, curacao: 25, bianco: 15, rosso: 15, campari: 25, prosecco: 11,
  ango: 44, orbit: 28, dryverm: 18, cherrybrandy: 24, benedictine: 40, malibu: 21, peach: 20, amaretto: 24, jager: 35, redwine: 13, beer: 5 };
const DARK = new Set(['bourbon', 'whiskey', 'brandy', 'cognac', 'kahlua', 'baileys', 'jager', 'amaretto', 'redwine', 'cherrybrandy', 'benedictine', 'rosso', 'campari']);
const FRESH = new Set(['soda', 'tonic', 'lemonade', 'cola', 'gingerbeer', 'gingerale', 'cranberry', 'oj', 'pineapple', 'grapefruit', 'apple', 'energy', 'tomato', 'passion', 'lime', 'lemon', 'prosecco', 'elder', 'limecordial', 'strawberry', 'redwine']);
const BASE = new Set(['vodka', 'bourbon', 'whiskey', 'brandy', 'cognac', 'rum', 'gin', 'tequila']);
const STRONG_AT = 1.6; // standard drinks (10 g of alcohol) per serve
const abvOf = id => ING[id] && typeof ING[id].abv === 'number' ? ING[id].abv : (DEFAULT_ABV[id] || 0);
function mlOf(id, a) {
  a = String(a).toLowerCase(); let m;
  if ((m = a.match(/(\d+(?:\.\d+)?)\s*ml/))) return +m[1];
  if (/^top/.test(a)) return 120;
  if ((m = a.match(/(\d+)\s*dash/))) return m[1] * 0.8;
  if (/drop/.test(a)) return 0.5;
  if ((m = a.match(/(\d+)\s*tbsp/))) return m[1] * 15;
  if ((m = a.match(/(\d+)\s*tsp/))) return m[1] * 5;
  if ((m = a.match(/(\d+)\s*scoop/))) return m[1] * 60;
  if (/glass/.test(a)) return 330;
  if ((m = a.match(/(\d+)\s*hulled/))) return m[1] * 12;
  if (/½/.test(a)) return 15;
  if (id === 'egg') return /white/.test(a) ? 30 : 45;
  return 0;
}
function kind(d) {
  if (d._k) return d._k;
  let total = 0, fresh = 0, alc = 0, top = null, topAlc = 0, base = null, baseAlc = 0;
  for (const x of d.i) {
    if (x[2]) continue;
    const ids = alts(x[0]), id = ids[0], v = mlOf(id, x[1]), a = v * abvOf(id) / 100;
    total += v; alc += a;
    if (ids.some(k => FRESH.has(k))) fresh += v;
    if (a > topAlc) { topAlc = a; top = { id, amt: String(x[1]) }; }
    if (BASE.has(id) && a > baseAlc) { baseAlc = a; base = { id, amt: String(x[1]) }; }
  }
  const method = d.m.join(' ');
  const hw = method.match(/about (\d+) ml[^.]*water/i); if (hw) total += +hw[1];
  const sv = method.match(/serves (\d+)/i), serves = sv ? +sv[1] : 1;
  const std = Math.round(alc * 0.789 / 10 / serves * 10) / 10;
  const hot = /\bhot\b|boiled|warm everything|simmer/i.test(method + ' ' + d.i.map(x => x[1]).join(' '));
  const free = std < 0.15, main = base || top;
  const k = {
    style: !hot && total > 0 && fresh / total >= 0.45 ? 'refreshing' : 'boozy',
    spirit: free ? 'none' : (DARK.has(main.id) || (main.id === 'rum' && /dark/i.test(main.amt))) ? 'dark' : 'light',
    strength: free ? 'free' : std >= STRONG_AT ? 'strong' : 'light',
    std: free ? 0 : std
  };
  if (d.st) k.style = d.st;
  if (d.sp) k.spirit = d.sp;
  if (d.str) { k.strength = d.str; if (d.str === 'free') { k.spirit = 'none'; k.std = 0; } }
  return d._k = k;
}
const profile = d => {
  const k = kind(d);
  return [k.style === 'boozy' ? 'Boozy' : 'Refreshing',
    k.spirit === 'none' ? null : (k.spirit === 'dark' ? 'Dark spirit' : 'Light spirit'),
    k.strength === 'free' ? 'Alcohol-free' : (k.strength === 'strong' ? 'Strong' : 'Light'),
    k.std ? `about ${k.std} standard drink${k.std === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ');
};

/* Ratings */
const star = (on, size) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><path d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3L2.9 9.5l6.3-.9z" fill="${on ? '#f5a524' : 'none'}" stroke="${on ? '#f5a524' : 'currentColor'}" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
const stars = (id, n) => `<div class="stars" role="radiogroup" aria-label="Your rating">${[1, 2, 3, 4, 5].map(i => `<button class="st" role="radio" aria-checked="${n === i}" aria-label="${i} star${i > 1 ? 's' : ''}" data-star="${id}" data-n="${i}">${star(i <= n, 30)}</button>`).join('')}${n ? `<button class="st-clear" data-star="${id}" data-n="0">Clear</button>` : ''}</div>`;
function setRating(id, n) {
  const d = D.find(x => slug(x.n) === id);
  if (n) rate[id] = n; else delete rate[id];
  changed();
  if (d) toast(n === 5 ? `${d.n} added to your favourites` : n ? `${d.n}: ${n} out of 5` : `Rating cleared for ${d.n}`);
}
const alts = id => id.split('|'), has = id => alts(id).some(a => owned.has(a)), label = id => alts(id).map(a => ING[a] ? ING[a].n : a).join(' or ');
const req = d => d.i.filter(x => !x[2]);
const miss = d => req(d).filter(x => !has(x[0])).map(x => x[0]);
const usedIn = k => D.filter(d => d.i.some(x => alts(x[0]).includes(k))).length;
const unlocks = k => D.filter(d => { const m = miss(d); return m.length === 1 && alts(m[0]).includes(k); }).length;
const ck = '<svg viewBox="0 0 16 16" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5l3 3 7-7"/></svg>';
const SH = { coupe: '<path d="M5 9h30q-4 14-15 14T5 9z" fill="C"/><path d="M5 9h30q-4 14-15 14T5 9zM20 23v17M12 42h16"/>',
  rocks: '<rect x="9" y="22" width="22" height="18" fill="C" stroke="none"/><path d="M8 12h24v29H8zM8 22h24" />',
  highball: '<rect x="12" y="13" width="16" height="31" fill="C" stroke="none"/><path d="M11 4h18v41H11z"/>',
  wine: '<path d="M9 14h22q0 14-11 14T9 14z" fill="C" stroke="none"/><path d="M10 5h20q3 23-10 23T10 5zM20 28v12M13 42h14"/>',
  shot: '<path d="M13 24h14l-1.4 18H14.4z" fill="C" stroke="none"/><path d="M12 18h16l-2 24H14z"/>',
  mug: '<rect x="9" y="16" width="18" height="25" fill="C" stroke="none"/><path d="M8 10h20v32H8zM28 17h4a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-4"/>',
  flute: '<path d="M15.5 12h9l-1 16h-7z" fill="C" stroke="none"/><path d="M15 4h10l-1 24h-8zM20 28v12M14 42h12"/>' };
const GR = { lime: '#9cc43a', lemon: '#f2d43a', orange: '#f39a2a' };
const RIM = { coupe: [33, 9], rocks: [31, 12], highball: [28, 5], wine: [30, 7], mug: [27, 10], flute: [25, 5] };
const ICE = { rocks: [[11, 25], [19, 28], [14, 32]], highball: [[13, 17], [19, 23], [13, 30], [19, 36]], mug: [[11, 20], [18, 25]] };
const glass = d => {
  const g = SH[d.g] ? d.g : 'highball', col = /^#[0-9a-f]{6}$/i.test(d.col) ? d.col : '#d9c2a0';
  const id = 'g' + slug(d.n), ids = d.i.flatMap(x => alts(x[0]));
  let gar = ''; const r = RIM[g], gk = ['lime', 'lemon', 'orange'].find(k => ids.includes(k));
  if (r) {
    if (ids.includes('cherry')) gar = `<path d="M${r[0]} ${r[1] - 1}q2-6 5-7" stroke="#4a7a2a" stroke-width="1.2"/><circle cx="${r[0]}" cy="${r[1]}" r="3.4" fill="#c4122f" stroke="none"/><circle cx="${r[0] - 1}" cy="${r[1] - 1.2}" r=".9" fill="#fff" opacity=".7" stroke="none"/>`;
    else if (ids.includes('mint')) gar = `<path d="M${r[0]} ${r[1]}c-6-2-7-8-3-10 3 2 4 6 3 10zM${r[0]} ${r[1]}c5-3 9-1 9 3-4 1-7 0-9-3z" fill="#3f9a3a" stroke="#2c6e28" stroke-width=".6"/>`;
    else if (gk) gar = `<circle cx="${r[0]}" cy="${r[1]}" r="5.5" fill="${GR[gk]}" stroke="#fff" stroke-width="1"/><circle cx="${r[0]}" cy="${r[1]}" r="3.8" fill="none" stroke="#fff" stroke-width=".5" opacity=".9"/><path d="M${r[0] - 3.8} ${r[1]}h7.6M${r[0]} ${r[1] - 3.8}v7.6M${r[0] - 2.7} ${r[1] - 2.7}l5.4 5.4M${r[0] + 2.7} ${r[1] - 2.7}l-5.4 5.4" stroke="#fff" stroke-width=".5" opacity=".8"/>`;
  }
  const ice = (ICE[g] || []).map(([x, y]) => `<rect x="${x}" y="${y}" width="8" height="7" rx="1.8" fill="#fff" opacity=".38" stroke="#fff" stroke-opacity=".7" stroke-width=".6" transform="rotate(${(x * 7) % 14 - 7} ${x + 4} ${y + 3.5})"/>`).join('');
  return `<svg class="gl" viewBox="0 0 40 48" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".35" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".28"/></linearGradient></defs><g stroke-opacity=".45">${SH[g].replace(/<[^<]*fill="C"[^>]*>/, m => m.replace('fill="C"', `fill="${col}"`) + m.replace('fill="C"', `fill="url(#${id})"`))}</g>${ice}<path d="M${g === 'highball' ? 13 : g === 'rocks' ? 10 : g === 'mug' ? 10 : g === 'shot' ? 14 : g === 'flute' ? 16.5 : 12} ${g === 'coupe' || g === 'wine' ? 11 : g === 'flute' ? 7 : g === 'shot' ? 21 : g === 'highball' ? 7 : 14}v${g === 'highball' ? 30 : g === 'rocks' || g === 'mug' ? 20 : 8}" stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity=".6"/>${gar}</svg>`;
};

/* ---------------- Views ---------------- */
const CH = { ingredients: [['all', 'All'], ['have', 'In my bar'], ['buy', 'To buy']], drinks: [['all', 'All'], ['can', 'Can make'], ['one', '1 away'], ['rated', '★ Rated']], recipes: [['all', 'All'], ['can', 'Can make']], maker: [] };
const TITLE = { ingredients: 'Ingredients', drinks: 'Drinks', recipes: 'How to make', maker: 'Cocktail maker' };

function stat() {
  const can = D.filter(d => !miss(d).length).length, have = I.filter(x => owned.has(x[0])).length;
  $('#stat').innerHTML = `You can make <b>${can}</b> of ${D.length} drinks · ${have} of ${I.length} ingredients in your bar`;
  $('#meter').style.width = (D.length ? can / D.length * 100 : 0) + '%';
}

function chips() {
  $('#chips').innerHTML = CH[st.v].map(([k, l]) => `<button class="chip" data-f="${k}" aria-pressed="${st.f[st.v] === k}">${l}</button>`).join('') +
    (st.v !== 'ingredients' ? `<span class="brk"></span><span class="lbl">Tools</span>${[['any', 'Any'], ['none', 'None needed'], ['mine', 'My tools']].map(([k, l]) => `<button class="chip" data-tl="${k}" aria-pressed="${st.tl === k}">${l}</button>`).join('')}` : '') +
    (st.v === 'ingredients' ? '<button class="chip ghost" id="cp">Copy shopping list</button><button class="chip ghost" id="rs">Clear all</button>' : '');
}

function vIng() {
  const q = st.q, f = st.f.ingredients;
  const best = I.filter(x => !owned.has(x[0])).map(x => [x, unlocks(x[0])]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 4);
  let h = best.length && !q ? `<div class="next"><h3>Best next buys</h3><ol>${best.map(([x, u]) => `<li>${esc(x[1])} <span>unlocks ${u} drink${u > 1 ? 's' : ''}</span></li>`).join('')}</ol></div>` : '';
  h += '<textarea class="copy" id="ta" readonly aria-label="Shopping list"></textarea>';
  for (const c of CATS) {
    const rows = I.filter(x => x[2] === c && x[1].toLowerCase().includes(q) && (f === 'all' || (f === 'have') === owned.has(x[0])));
    if (!rows.length) continue;
    const hv = I.filter(x => x[2] === c && owned.has(x[0])).length, tot = I.filter(x => x[2] === c).length;
    h += `<h2 class="grp">${esc(c)}<small>${hv} of ${tot}</small></h2><div class="list">` + rows.map(x => {
      const o = owned.has(x[0]), u = o ? 0 : unlocks(x[0]);
      return `<div class="row"><button class="cb" role="checkbox" aria-checked="${o}" data-k="${esc(x[0])}" aria-label="${esc(x[1])}">${ck}</button><div class="rn" data-k="${esc(x[0])}"><b>${esc(x[1])}</b><span>Used in ${usedIn(x[0])} drinks</span></div>${u ? `<span class="tag">+${u} drink${u > 1 ? 's' : ''}</span>` : ''}</div>`;
    }).join('') + '</div>';
  }
  if (!q || TOOLS.some(x => x[1].toLowerCase().includes(q))) {
    const rows = TOOLS.filter(x => x[1].toLowerCase().includes(q) && (f === 'all' || (f === 'have') === tools.has(x[0])));
    if (rows.length) {
      h += `<h2 class="grp">Bar tools<small>${tools.size} of ${TOOLS.length}</small></h2><div class="list">` + rows.map(x => {
        const o = tools.has(x[0]), n = D.filter(d => toolsOf(d).includes(x[0])).length;
        return `<div class="row"><button class="cb" role="checkbox" aria-checked="${o}" data-tk="${x[0]}" aria-label="${x[1]}">${ck}</button><div class="rn" data-tk="${x[0]}"><b>${x[1]}</b><span>Needed for ${n} drinks</span></div></div>`;
      }).join('') + '</div>';
    }
  }
  return h;
}

function filt() {
  const q = st.q, f = st.f[st.v];
  return D.filter(d => {
    const m = miss(d).length;
    if (q && !(d.n.toLowerCase().includes(q) || d.i.some(x => label(x[0]).toLowerCase().includes(q)))) return false;
    if (st.v === 'drinks' && st.ty !== 'All' && !d.y.includes(st.ty)) return false;
    if (st.tl === 'none' && !noTools(d)) return false;
    if (st.tl === 'mine' && !toolsOf(d).every(k => k === 'jigger' || tools.has(k))) return false;
    return (f === 'rated' && rate[slug(d.n)]) || f === 'all' || (f === 'can' && !m) || (f === 'one' && m === 1);
  });
}

function card(d) {
  const m = miss(d), id = slug(d.n), n = rate[id] || 0;
  return `<div class="card" role="button" tabindex="0" data-go="${id}">${glass(d)}<span class="cd"><b>${esc(d.n)}</b><span>${esc(req(d).map(x => label(x[0])).join(', '))}</span><span class="tline">${noTools(d) ? 'No tools needed' : 'Tools: ' + toolsOf(d).filter(k => k !== 'jigger').map(k => TN[k].replace('Cocktail ', '').replace(' (measure)', '').toLowerCase()).join(', ')}</span></span>${m.length ? `<span class="pill no">Need ${esc(m.map(label).join(', '))}</span>` : '<span class="pill ok">Ready</span>'}<button class="fav${n ? ' on' : ''}" data-rate="${id}" aria-label="${n ? `Rated ${n} out of 5. Change rating` : 'Rate'} ${esc(d.n)}">${star(!!n, 22)}${n ? `<b>${n}</b>` : ''}</button></div>`;
}

function vDrinks() {
  const ds = filt();
  let h = wrBanner() + `<div class="types" role="list">${TYPES.map(t => {
    const all = t === 'All' ? D : D.filter(d => d.y.includes(t)), r = D.find(d => d.n === REP[t]) || all[0] || D[0], can = all.filter(d => !miss(d).length).length;
    return `<button class="ty" role="listitem" data-ty="${esc(t)}" aria-pressed="${st.ty === t}">${r ? glass(r) : ''}<b>${t === 'All' ? 'All drinks' : esc(t)}</b><span>${can} of ${all.length} ready</span></button>`;
  }).join('')}</div>`;
  if (!ds.length) return h + `<p class="empty">${st.f.drinks === 'rated' && !Object.keys(rate).length ? 'No ratings yet. Tap the star on any drink you have tried and rate it out of 5. Your 5 star drinks become favourites.' : 'No drinks match.'}</p>`;
  const group = (title, g) => g.length ? `<h2 class="grp">${title}<small>${g.filter(d => !miss(d).length).length} ready</small></h2><div class="list">` + g.map(card).join('') + '</div>' : '';
  if (st.f.drinks === 'rated') {
    for (let n = 5; n >= 1; n--) h += group(n === 5 ? '★ Favourites' : `${n} star${n > 1 ? 's' : ''}`, ds.filter(d => rate[slug(d.n)] === n));
    return h;
  }
  const favs = ds.filter(d => rate[slug(d.n)] === 5);
  h += group('★ Favourites', favs);
  for (const c of DC) h += group(esc(c), ds.filter(d => d.c === c && rate[slug(d.n)] !== 5));
  return h;
}

function vRec() {
  const ds = filt();
  if (!ds.length) return '<p class="empty">No recipes match.</p>';
  let h = '';
  for (const c of DC) {
    const g = ds.filter(d => d.c === c);
    if (!g.length) continue;
    h += `<h2 class="grp">${esc(c)}<small>${g.length}</small></h2><div class="list">` + g.map(d => {
      const m = miss(d), id = slug(d.n), gl = SH[d.g] ? d.g : 'highball';
      return `<details class="rc" id="r-${id}"${st.open === id ? ' open' : ''}><summary>${glass(d)}<span class="cd"><b>${esc(d.n)}</b><span>${gl === 'highball' ? 'Tall glass' : gl[0].toUpperCase() + gl.slice(1) + ' glass'}${rate[id] ? ` · <span class="rs">★ ${rate[id]}</span>` : ''}</span></span>${m.length ? `<span class="pill no">Need ${m.length}</span>` : '<span class="pill ok">Ready</span>'}</summary><div class="body">${recipeBody(d)}</div></details>`;
    }).join('') + '</div>';
  }
  return h;
}

function recipeBody(d) {
  const id = slug(d.n);
  return `<p class="prof">${esc(profile(d))}</p><h4>Ingredients</h4><ul class="ing">${d.i.map(x => `<li class="${x[2] ? 'opt' : has(x[0]) ? '' : 'miss'}"><span class="amt">${esc(x[1])}</span><span>${esc(label(x[0]))}${x[2] ? ' (optional)' : has(x[0]) ? '' : ' · need'}</span></li>`).join('')}</ul><h4>Tools</h4><p class="tl">${toolsOf(d).length ? toolsOf(d).map(k => `<span class="${k === 'jigger' || tools.has(k) ? '' : 'miss'}">${TN[k]}</span>`).join('') : '<span>None, just the glass</span>'}</p><h4>Method</h4><ol class="steps">${d.m.map(s => `<li>${esc(s)}</li>`).join('')}</ol>${d.t ? `<p class="tip">${esc(d.t)}</p>` : ''}<div class="had"><button class="btn pri" data-had="${id}">I had one</button><span>${esc(hadText(id))}</span></div><h4>Your rating</h4>${stars(id, rate[id] || 0)}`;
}

/* Cocktail maker */
const MK = [
  ['style', 'In the mood for', [['boozy', 'Boozy'], ['refreshing', 'Refreshing'], ['any', 'Either']]],
  ['spirit', 'Spirit', [['dark', 'Dark'], ['light', 'Light'], ['any', 'Either']]],
  ['strength', 'Strength', [['strong', 'Strong'], ['light', 'Light'], ['free', 'No alcohol'], ['any', 'Any']]]
];
function mkMatch(d) {
  const k = kind(d), o = st.mk;
  if (o.style !== 'any' && k.style !== o.style) return false;
  if (o.strength !== 'any' && k.strength !== o.strength) return false;
  if (o.strength !== 'free' && o.spirit !== 'any' && k.spirit !== o.spirit) return false;
  return true;
}
function mkPool() {
  const fits = D.filter(mkMatch);
  return { ready: fits.filter(d => !miss(d).length), near: fits.filter(d => miss(d).length === 1), fits };
}
function mkPick() {
  const p = mkPool(), pool = st.mk.near ? [...p.ready, ...p.near] : p.ready;
  if (!pool.length) { st.mk.pick = null; return; }
  let left = pool.filter(d => !st.mk.seen.includes(slug(d.n)));
  if (!left.length) { st.mk.seen = st.mk.pick ? [st.mk.pick] : []; left = pool.filter(d => slug(d.n) !== st.mk.pick); if (!left.length) left = pool; }
  // Drinks you rated highly come up more often; ones you rated low come up less.
  const w = d => ({ 5: 3, 4: 2, 3: 1, 2: 0.5, 1: 0.25 }[rate[slug(d.n)]] || 1);
  let r = Math.random() * left.reduce((t, d) => t + w(d), 0), pick = left[0];
  for (const d of left) { r -= w(d); if (r <= 0) { pick = d; break; } }
  st.mk.pick = slug(pick.n);
  st.mk.seen.push(st.mk.pick);
}
function vMaker() {
  const o = st.mk, p = mkPool(), n = p.ready.length + (o.near ? p.near.length : 0);
  let h = '<section class="mk"><p class="mk-intro">Choose what you feel like and I\'ll pick a drink you can make from your bar.</p>';
  for (const [key, label, opts] of MK) {
    const off = key === 'spirit' && o.strength === 'free';
    h += `<div class="mk-q"><h3>${label}</h3><div class="seg${off ? ' off' : ''}" role="radiogroup" aria-label="${label}">${opts.map(([v, l]) => `<button role="radio" data-mk="${key}" data-val="${v}" aria-checked="${o[key] === v}"${off ? ' disabled' : ''}>${l}</button>`).join('')}</div></div>`;
  }
  h += `<label class="mk-near"><input type="checkbox" id="mkNear"${o.near ? ' checked' : ''}> Include drinks that need one more ingredient</label>`;
  h += `<button class="shake${o.shaking ? ' go' : ''}" id="mkGo"${n ? '' : ' disabled'}><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 7h8l-1 13a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1z"/><path d="M8.5 7l.5-3h6l.5 3M10 2h4"/></svg>${o.pick ? 'Shake another' : 'Shake one up'}</button>`;
  h += `<p class="mk-count">${n ? `${n} drink${n > 1 ? 's' : ''} in your bar match${n > 1 ? '' : 'es'}` : p.fits.length ? 'Nothing in your bar matches yet.' : 'No drinks match that mix. Try changing one of the choices.'}</p>`;
  if (!n && p.near.length && !o.near) h += `<p class="mk-hint">${p.near.length} would match with one more ingredient, for example ${esc(p.near.slice(0, 3).map(d => `${d.n} (needs ${miss(d).map(label).join(', ')})`).join(', '))}. Tick the box above to include them.</p>`;
  const d = o.pick && D.find(x => slug(x.n) === o.pick);
  if (d && !o.shaking) {
    const m = miss(d);
    h += `<article class="mk-res" aria-live="polite"><div class="mk-head">${glass(d)}<div><h2>${esc(d.n)}</h2>${m.length ? `<span class="pill no">Need ${esc(m.map(label).join(', '))}</span>` : '<span class="pill ok">Ready</span>'}</div></div><div class="body">${recipeBody(d)}</div><div class="btns"><button class="btn" data-go="${o.pick}">Open in How to make</button></div></article>`;
  }
  return h + '</section>';
}

function render() {
  $('#title').textContent = TITLE[st.v];
  document.title = 'Home Bar · ' + TITLE[st.v];
  document.querySelectorAll('nav a').forEach(a => a.setAttribute('aria-current', a.dataset.v === st.v ? 'page' : 'false'));
  chips(); stat(); paintMe();
  document.querySelector('.tools').hidden = st.v === 'maker';
  const keepOpen = [...document.querySelectorAll('details.rc[open]')].map(d => d.id); // recipes stay open when the page redraws
  $('#view').innerHTML = st.v === 'ingredients' ? vIng() : st.v === 'drinks' ? vDrinks() : st.v === 'maker' ? vMaker() : vRec();
  keepOpen.forEach(id => { const d = document.getElementById(id); if (d) d.open = true; });
}
function keepScroll(fn) {
  const row = document.querySelector('.types'), sx = row ? row.scrollLeft : 0, sy = window.scrollY;
  fn();
  const nr = document.querySelector('.types'); if (nr) nr.scrollLeft = sx;
  window.scrollTo(0, sy);
}

function route() { const h = location.hash.slice(1); st.v = TITLE[h] ? h : 'ingredients'; render(); }
window.addEventListener('hashchange', () => {
  st.q = ''; $('#q').value = ''; route();
  const el = st.v === 'recipes' && st.open && document.getElementById('r-' + st.open);
  if (el) el.scrollIntoView({ block: 'start' }); else window.scrollTo(0, 0);
});

$('#q').addEventListener('input', e => { st.q = e.target.value.trim().toLowerCase(); render(); });
$('#chips').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.tl) { st.tl = b.dataset.tl; render(); return; }
  if (b.id === 'rs') { if (owned.size && confirm('Untick every ingredient in your bar?')) { owned.clear(); changed(); render(); } return; }
  if (b.id === 'cp') {
    const list = I.filter(x => !owned.has(x[0])).map(x => '- ' + x[1]).join('\n'), txt = 'Shopping list\n' + list, ta = $('#ta');
    ta.value = txt; ta.style.display = 'block';
    try { navigator.clipboard.writeText(txt).then(() => { b.textContent = 'Copied'; }, () => ta.select()); } catch (err) { ta.select(); }
    return;
  }
  st.f[st.v] = b.dataset.f; render();
});
$('#view').addEventListener('click', e => {
  const tk = e.target.closest('[data-tk]');
  if (tk) { const k = tk.dataset.tk; tools.has(k) ? tools.delete(k) : tools.add(k); changed(); keepScroll(render); return; }
  const hb = e.target.closest('[data-had]');
  if (hb) {
    const d = D.find(x => slug(x.n) === hb.dataset.had); if (!d) return;
    const x = logDrink(d);
    keepScroll(render);
    toast(`Logged ${d.n}`, () => { unlog(x[0]); keepScroll(render); });
    return;
  }
  const wb = e.target.closest('[data-wrapped]');
  if (wb) { openWrapped(wb.dataset.wrapped); return; }
  const sb = e.target.closest('[data-star]');
  if (sb) { setRating(sb.dataset.star, +sb.dataset.n); keepScroll(render); return; }
  const rb = e.target.closest('[data-rate]');
  if (rb) { openRate(rb.dataset.rate); return; }
  const mk = e.target.closest('[data-mk]');
  if (mk) { st.mk[mk.dataset.mk] = mk.dataset.val; st.mk.seen = []; if (st.mk.pick && !mkMatch(D.find(x => slug(x.n) === st.mk.pick) || {})) st.mk.pick = null; keepScroll(render); return; }
  if (e.target.closest('#mkGo')) {
    mkPick(); st.mk.shaking = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    keepScroll(render);
    if (st.mk.shaking) setTimeout(() => { st.mk.shaking = false; keepScroll(render); const r = document.querySelector('.mk-res'); if (r) r.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 700);
    else { const r = document.querySelector('.mk-res'); if (r) r.scrollIntoView({ block: 'start' }); }
    return;
  }
  const ty = e.target.closest('[data-ty]');
  if (ty) { st.ty = ty.dataset.ty; keepScroll(render); return; }
  const t = e.target.closest('[data-k]');
  if (t) { const k = t.dataset.k; owned.has(k) ? owned.delete(k) : owned.add(k); changed(); keepScroll(render); return; }
  const g = e.target.closest('[data-go]');
  if (g) { st.open = g.dataset.go; st.f.recipes = 'all'; location.hash = 'recipes'; }
});
$('#view').addEventListener('change', e => {
  if (e.target.id === 'mkNear') { st.mk.near = e.target.checked; st.mk.seen = []; keepScroll(render); }
});

/* Rating pop-up for drink cards */
let rateFor = null;
function openRate(id) {
  const d = D.find(x => slug(x.n) === id); if (!d) return;
  rateFor = id;
  $('#rTitle').textContent = d.n;
  $('#rStars').innerHTML = stars(id, rate[id] || 0);
  $('#rateDlg').showModal();
}
$('#rStars').addEventListener('click', e => {
  const b = e.target.closest('[data-star]'); if (!b) return;
  setRating(rateFor, +b.dataset.n); $('#rateDlg').close(); keepScroll(render);
});
$('#rClose').addEventListener('click', () => $('#rateDlg').close());

$('#view').addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.card[data-go]')) { e.preventDefault(); e.target.click(); }
});

/* ---------------- Wrapped: your week or month in drinks ---------------- */
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const drinkById = id => D.find(d => slug(d.n) === id);
const nameOf = id => { const d = drinkById(id); return d ? d.n : id.replace(/-/g, ' '); };
const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;
const startOfDay = t => { const d = new Date(t); return +new Date(d.getFullYear(), d.getMonth(), d.getDate()); };

function period(k) {
  const now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const week = k === 'week' || k === 'lastweek';
  let s, e, ps;
  if (week) {
    s = new Date(today); s.setDate(today.getDate() - (today.getDay() + 6) % 7 - (k === 'lastweek' ? 7 : 0));
    e = new Date(s); e.setDate(s.getDate() + 7);
    ps = new Date(s); ps.setDate(s.getDate() - 7);
  } else {
    s = new Date(today.getFullYear(), today.getMonth() - (k === 'lastmonth' ? 1 : 0), 1);
    e = new Date(s.getFullYear(), s.getMonth() + 1, 1);
    ps = new Date(s.getFullYear(), s.getMonth() - 1, 1);
  }
  const last = new Date(e); last.setDate(e.getDate() - 1);
  const label = week
    ? (s.getMonth() === last.getMonth() ? `${s.getDate()} to ${last.getDate()} ${MON[s.getMonth()]}` : `${s.getDate()} ${MON[s.getMonth()]} to ${last.getDate()} ${MON[last.getMonth()]}`)
    : `${MONTHS[s.getMonth()]} ${s.getFullYear()}`;
  return { k, s: +s, e: +e, label, unit: week ? 'week' : 'month', prev: { s: +ps, e: +s }, current: k === 'week' || k === 'month' };
}
function defaultPeriod() {
  const dow = (new Date().getDay() + 6) % 7, lw = period('lastweek');
  return dow <= 1 && LOG.some(x => x[2] >= lw.s && x[2] < lw.e) && !LOG.some(x => x[2] >= period('week').s) ? 'lastweek' : 'week';
}
function hadText(id) {
  const all = LOG.filter(x => x[1] === id);
  if (!all.length) return "Tap when you've had one, for your Wrapped";
  const wk = all.filter(x => x[2] >= period('week').s).length;
  return wk ? `Had ${wk === 1 ? 'once' : wk === 2 ? 'twice' : wk + ' times'} this week` : `Last had ${new Date(all[all.length - 1][2]).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}`;
}
function wrBanner() {
  if (!LOG.length) return '<div class="wr-ban quiet"><span><b>Home Bar Wrapped</b><small>Tap "I had one" on a recipe to get a weekly and monthly round-up.</small></span></div>';
  const k = defaultPeriod(), p = period(k), n = LOG.filter(x => x[2] >= p.s && x[2] < p.e).length;
  return `<button class="wr-ban" data-wrapped="${k}"><span><b>${k === 'lastweek' ? 'Last week, wrapped' : 'Your week so far, wrapped'}</b><small>${plural(n, 'drink')} logged · tap to see your Wrapped</small></span><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>`;
}

function wstats(p) {
  const ent = LOG.filter(x => x[2] >= p.s && x[2] < p.e);
  const prevN = LOG.filter(x => x[2] >= p.prev.s && x[2] < p.prev.e).length;
  const count = {}, lastAt = {};
  ent.forEach(x => { count[x[1]] = (count[x[1]] || 0) + 1; lastAt[x[1]] = x[2]; });
  const ids = Object.keys(count).sort((a, b) => count[b] - count[a] || lastAt[b] - lastAt[a]);
  const firstEver = {};
  LOG.forEach(x => { if (firstEver[x[1]] === undefined || x[2] < firstEver[x[1]]) firstEver[x[1]] = x[2]; });
  const fresh = ids.filter(id => firstEver[id] >= p.s);
  const ds = ent.map(x => drinkById(x[1])).filter(Boolean);
  const tally = f => { const o = {}; ds.forEach(d => { const k = f(d); if (k) o[k] = (o[k] || 0) + 1; }); return o; };
  const types = {}; ds.forEach(d => d.y.forEach(t => { types[t] = (types[t] || 0) + 1; }));
  const days = [0, 0, 0, 0, 0, 0, 0]; ent.forEach(x => { days[(new Date(x[2]).getDay() + 6) % 7]++; });
  const end = Math.min(p.e, startOfDay(Date.now()) + 86400000 * 1.5);
  let elapsed = 0; for (let t = new Date(p.s); +t < end && +t < p.e; t.setDate(t.getDate() + 1)) elapsed++;
  const boozeDays = new Set(ent.filter(x => x[3] > 0).map(x => startOfDay(x[2])));
  return {
    ent, n: ent.length, prevN, count, ids, top: ids[0], fresh, types, days, elapsed,
    sections: tally(d => d.c), style: tally(d => kind(d).style), spirit: tally(d => kind(d).spirit),
    std: Math.round(ent.reduce((t, x) => t + (x[3] || 0), 0) * 10) / 10,
    freeDrinks: ent.filter(x => !(x[3] > 0)).length,
    freeDays: Math.max(0, elapsed - boozeDays.size)
  };
}

// Picks a line that stays the same each time you open the same Wrapped, but differs between weeks.
const pickLine = (arr, salt) => { let h = 0; const k = String(wr.p ? wr.p.s : 0) + (me || '') + salt; for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) >>> 0; return arr[h % arr.length]; };
const times = n => n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`;

function persona(w) {
  const n = w.n, share = k => (w.types[k] || 0) / n;
  const list = [
    [w.freeDrinks / n >= 0.5, 'The Mocktail Maestro', 'All the flavour, none of the regret. Annoyingly well adjusted.'],
    [n >= 3 && w.count[w.top] / n >= 0.6, 'The Creature of Habit', `Same drink, every time. The ${nameOf(w.top)} should be paying you rent.`],
    [share('Spritzes & bubbles') >= 0.4, 'The Spritz Society', 'You think "aperitivo" is a personality. Congratulations, it now is.'],
    [share('Tropical') >= 0.4, 'The Tropical Explorer', "You've never been to the Caribbean, but your bar has. Twice."],
    [share('Creamy & coffee') >= 0.4, 'The Creamy Dreamer', "Dessert, but make it boozy. Your dentist and your liver aren't speaking to you."],
    [share('Sours') >= 0.4, 'The Sour Puss', 'Sharp, zesty and slightly bitter. Much like your group chat.'],
    [share('Classics') >= 0.5, 'The Classicist', 'Old school. You definitely say "a proper drink" without irony.'],
    [(w.spirit.dark || 0) / n >= 0.6, 'The Dark Horse', 'Brown spirits and brooding. Very main character, very leather armchair.'],
    [n >= 4 && w.ids.length / n >= 0.8, 'The Adventurer', 'Never the same drink twice. Commitment issues, but make it fun.'],
    [(w.style.refreshing || 0) / n >= 0.7, 'The Long Drink', 'Tall, cold and mostly mixer. Basically hydrating, if you squint.'],
    [true, 'The All-Rounder', "A bit of everything. Connoisseur or just indecisive? We'll never know."]
  ];
  const hit = list.find(x => x[0]);
  return { title: hit[1], line: hit[2] };
}

const SECTION_PERSON = { Vodka: 'a vodka person', Whiskey: 'a whiskey person', 'Brandy & cognac': 'a brandy person', Rum: 'a rum person', 'Gin & tequila': 'a gin and tequila person', 'No spirit needed': 'a liqueur and wine person', Mocktails: 'a mocktail person' };
const SECTION_ROAST = {
  Vodka: "The spirit of choice for people who'd rather not taste their spirit.",
  Whiskey: 'You either own a leather armchair or talk about wanting one.',
  'Brandy & cognac': 'Brandy. Are you, by any chance, 74 years old?',
  Rum: 'All the pirate energy, none of the boat.',
  'Gin & tequila': 'Elegant or chaotic, never anything in between.',
  'No spirit needed': 'Technically drinking. Spiritually, brunch.',
  Mocktails: 'The designated driver we all secretly respect.'
};
const DAY_ROAST = [
  'Monday. Starting the week strong, in the wrong direction.',
  'Tuesday. Nobody drinks on a Tuesday. Except you, apparently.',
  'Wednesday. Hump day, in more ways than one.',
  'Thursday, also known as "basically Friday".',
  'Friday. Groundbreaking. Truly nobody saw that coming.',
  'Saturday. Textbook. Not a single original thought.',
  'Sunday. The Sunday scaries, liquid edition.'
];
const GRADS = [['#f2551d', '#ff9a3c'], ['#1f63d6', '#5fb0ff'], ['#6b2fd6', '#d65fd0'], ['#0f8a5f', '#6fcf8f'], ['#c2185b', '#ff6f91'], ['#b7740c', '#f5c24a'], ['#23395d', '#4f7cac'], ['#1e1e1c', '#4a4740']];
const SEC_LABEL = { 'No spirit needed': 'Liqueurs & wine' };
const bars = (o, total) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) =>
  `<div class="wr-bar"><span>${esc(SEC_LABEL[k] || k)}</span><i style="--w:${Math.max(6, Math.round(v / total * 100))}%"></i><b>${v}</b></div>`).join('');

function wrSlides(p) {
  const w = wstats(p), who = me ? `${esc(me)}'s` : 'Your', unit = p.unit, scale = unit === 'week' ? 1 : 4;
  wr.stats = w;
  const S = [];
  const picker = `<div class="wr-pick" role="radiogroup" aria-label="Period">${[['week', 'This week'], ['lastweek', 'Last week'], ['month', 'This month'], ['lastmonth', 'Last month']].map(([k, l]) => `<button role="radio" aria-checked="${p.k === k}" data-wp="${k}">${l}</button>`).join('')}</div>`;
  S.push(`<p class="wr-k">Home Bar Wrapped</p><h1>${who} ${unit}<br>in drinks</h1><p class="wr-l">${p.label}</p><p class="wr-quip">${pickLine(["We've seen your log. We need to talk.", 'Your liver asked us to put this together.', "Sit down. This won't take long. Or will it?", 'Brace yourself. The data does not lie.'], 'cover')}</p>${picker}<p class="wr-tap">Tap to start</p>`);
  if (!w.n) {
    S.push(`<p class="wr-k">${p.label}</p><h2>Nothing logged${p.current ? ' yet' : ''} this ${unit}</h2><p>${pickLine(['Either you had a very quiet ' + unit + ', or you forgot to tap "I had one". We know which one we believe.', "A clean slate. Suspiciously clean."], 'empty')}</p><p class="wr-sub">Open any recipe and tap <b>I had one</b> after a drink. Wrapped does the rest.</p>`);
    return S;
  }
  // How many
  const n = w.n, d = n - w.prevN;
  const countLine = n === 1 ? 'One drink. Living on the edge, are we?'
    : n <= 3 * scale ? 'Restrained. Suspiciously restrained.'
    : n <= 9 * scale ? `A very respectable amount of "just the one".`
    : `That's not a ${unit}, that's a residency.`;
  const vsLine = !w.prevN ? `Nothing logged last ${unit}, so we'll call this a debut.`
    : d > 0 ? `Up ${d} on last ${unit}. Trending, just not in a good way.`
    : d < 0 ? `Down ${-d} on last ${unit}. Your liver sends its regards.`
    : `Exactly the same as last ${unit}. A creature of routine.`;
  S.push(`<p>${p.current ? "So far you've had" : 'You had'}</p><div class="wr-big" data-count="${n}">${n}</div><p>${n === 1 ? 'drink' : 'drinks'}${w.ids.length > 1 ? `, ${w.ids.length} different ones` : w.n > 1 ? ', all the same one. Bold.' : ''}</p><p class="wr-quip">${countLine}</p><p class="wr-sub">${vsLine}</p>`);
  // Top drink
  const td = drinkById(w.top), tc = w.count[w.top], tr = rate[w.top];
  const topLine = tr && tr <= 2 && tc > 1 ? `You rated it ${tr} star${tr > 1 ? 's' : ''} and still had it ${times(tc)}. Make it make sense.`
    : tr === 5 ? 'Five stars from you, which explains a lot.'
    : !tr ? "You haven't even rated it. Commitment issues?"
    : tc >= 3 ? 'At this point it should be paying rent.'
    : 'Solid choice. Not exciting, but solid.';
  S.push(`${td ? `<div class="wr-gl">${glass(td)}</div>` : ''}<p>Your top drink</p><h2>${esc(nameOf(w.top))}</h2><p>Had ${times(tc)}${tr ? ` · ${'★'.repeat(tr)}` : ''}</p><p class="wr-quip">${topLine}</p>${w.ids.length > 1 ? `<p class="wr-sub">Runner up: ${esc(nameOf(w.ids[1]))}</p>` : ''}`);
  // Spirit
  const topSec = Object.entries(w.sections).sort((a, b) => b[1] - a[1])[0];
  if (topSec) S.push(`<p>This ${unit} you were</p><h2>${esc(SECTION_PERSON[topSec[0]] || topSec[0])}</h2><p class="wr-quip">${esc(SECTION_ROAST[topSec[0]] || 'Interesting choice. We will leave it there.')}</p><div class="wr-bars">${bars(w.sections, w.n)}</div>`);
  // Mood
  const ref = Math.round((w.style.refreshing || 0) / n * 100);
  const alc = (w.spirit.dark || 0) + (w.spirit.light || 0), dark = alc ? Math.round((w.spirit.dark || 0) / alc * 100) : 0;
  const moodLine = ref >= 70 ? 'Mostly refreshing. Basically a smoothie with ambition.'
    : ref <= 30 ? 'Mostly boozy. Mixers are for the weak, apparently.'
    : 'A balanced diet of booze and bubbles. Very Switzerland of you.';
  const darkLine = !alc ? '' : dark >= 70 ? ' Dark spirits only. Brooding.' : dark <= 30 ? ' Clear spirits. Clear conscience? Debatable.' : '';
  S.push(`<p>Your mood</p><h2>${ref >= 50 ? `${ref}% refreshing` : `${100 - ref}% boozy`}</h2><p class="wr-quip">${moodLine}${darkLine}</p><div class="wr-split"><i style="--w:${100 - ref}%"></i><span>Boozy ${100 - ref}%</span><span>Refreshing ${ref}%</span></div>${alc ? `<div class="wr-split b"><i style="--w:${dark}%"></i><span>Dark spirit ${dark}%</span><span>Light spirit ${100 - dark}%</span></div>` : ''}`);
  // Day
  const maxDay = Math.max(...w.days), best = w.days.indexOf(maxDay), oneDay = w.days.filter(v => v).length === 1 && n > 2;
  S.push(`<p>Your go-to day</p><h2>${DAYS[best]}</h2><p class="wr-quip">${oneDay ? `Every single drink on a ${DAYS[best]}. Efficient, if nothing else.` : DAY_ROAST[best]}</p><div class="wr-days">${w.days.map((v, i) => `<div><i style="--h:${maxDay ? Math.max(4, Math.round(v / maxDay * 100)) : 4}%"></i><span>${DAYS[i][0]}</span></div>`).join('')}</div>`);
  // Discoveries
  S.push(w.fresh.length
    ? `<p>New discoveries</p><h2>${plural(w.fresh.length, 'first-time try', 'first-time tries')}</h2><p class="wr-quip">${w.fresh.length >= 3 ? 'Look at you, branching out. Growth.' : 'Baby steps. We see you trying.'}</p><ul class="wr-list">${w.fresh.slice(0, 5).map(id => `<li><span>${esc(nameOf(id))}</span><b>${rate[id] ? '★'.repeat(rate[id]) : 'Not rated'}</b></li>`).join('')}</ul>${w.fresh.some(id => !rate[id]) ? "<p class=\"wr-sub\">Rate them. We're not mind readers.</p>" : ''}`
    : `<p>New discoveries</p><h2>Zero new drinks</h2><p class="wr-quip">${D.length} recipes in here and you chose loyalty. Adorable.</p><button class="wr-btn" data-wgo="maker">Fine, open the maker</button>`);
  // Balance
  const perWeek = w.std / (unit === 'week' ? 1 : Math.max(1, w.elapsed / 7));
  const stdLine = perWeek >= 14 ? "We're not judging. (We're judging a little.)"
    : perWeek >= 6 ? "Middle of the road. Your liver is shrugging, not screaming."
    : 'Practically a wellness influencer.';
  const freeLine = w.freeDays === 0 ? ' Zero alcohol-free days. Your liver has lodged a formal complaint.'
    : w.freeDays >= Math.ceil(w.elapsed * 0.7) ? ' Mostly dry days. Who even are you?' : '';
  S.push(`<p>The damage</p><div class="wr-big" data-count="${w.std}" data-dec="1">${w.std}</div><p>standard drinks, roughly</p><p class="wr-quip">${stdLine}${freeLine}</p><div class="wr-pair"><div><b>${w.freeDays}</b><span>alcohol-free ${w.freeDays === 1 ? 'day' : 'days'}${p.current ? ' so far' : ''}</span></div><div><b>${w.freeDrinks}</b><span>${w.freeDrinks === 1 ? 'mocktail' : 'mocktails'}${w.freeDrinks ? '' : '. Not one.'}</span></div></div>`);
  // Personality
  const ps = persona(w); wr.persona = ps;
  S.push(`<p>Your drinking personality is</p><h1 class="wr-ps">${ps.title}</h1><p class="wr-quip">${esc(ps.line)}</p>`);
  // Group
  if (SYNC && me) {
    S.push('<div id="wrBoard" class="wr-grp"><p>The leaderboard</p><h2>Loading…</h2></div>');
    S.push('<div id="wrGroup" class="wr-grp"><p>Group awards</p><h2>Loading…</h2></div>');
  }
  // Summary
  S.push(`<p class="wr-k">${p.label}</p><h2>${who} ${unit}, wrapped</h2><div class="wr-sum"><div><span>Drinks</span><b>${n}</b></div><div><span>Different</span><b>${w.ids.length}</b></div><div class="wide"><span>Top drink</span><b>${esc(nameOf(w.top))}</b></div><div><span>New tries</span><b>${w.fresh.length}</b></div><div><span>Go-to day</span><b>${DAYS[best].slice(0, 3)}</b></div><div class="wide"><span>Personality</span><b>${ps.title}</b></div></div><p class="wr-quip">${pickLine(['Same time next ' + unit + '? Your liver says no.', "That's a wrap. Drink some water.", 'Screenshot it before you forget it happened.'], 'end')}</p><div class="wr-acts"><button class="wr-btn" id="wrShare">Share</button><button class="wr-btn ghost" id="wrDone">Done</button></div>`);
  return S;
}

const RANK_ROAST = {
  first: ['Someone please check on them.', 'An achievement, technically.', 'Their liver has asked for a transfer.', 'Undisputed. Unwell, possibly.'],
  second: ['So close. Try harder. (Actually, don\'t.)', 'Always the bridesmaid.', 'Silver. Respectable chaos.'],
  third: ['Bronze. Participation with extra steps.', 'Podium finish, somehow.'],
  last: ['Allegedly "just the one".', 'The sensible one. Boring, but sensible.', 'Were you even there?'],
  middle: ['Solidly mid-table.', 'Neither hero nor villain.', 'Present and accounted for.']
};
const groupCache = {};
async function fillGroup(p) {
  const key = p.s + '-' + p.e, unit = p.unit;
  const set = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
  try {
    const g = groupCache[key] || (groupCache[key] = (await api({ action: 'group', code, start: p.s, end: p.e })).group);
    const lb = (g.leaderboard || []).filter(x => x.drinks || x.mocktails);
    if (!lb.length) {
      set('wrBoard', `<p>The leaderboard</p><h2>Empty</h2><p class="wr-quip">Nobody on the group slide has logged a drink this ${unit}. Either it was a very dry ${unit}, or everyone's lying.</p>`);
      set('wrGroup', '<p>Group awards</p><h2>Nothing to hand out</h2><p class="wr-quip">The trophy cabinet remains empty.</p>');
      return;
    }
    let rank = 0, prev = null;
    const rows = lb.map((x, i) => {
      if (prev === null || x.drinks !== prev) rank = i + 1;
      prev = x.drinks;
      const tier = lb.length === 1 ? 'first' : rank === 1 ? 'first' : i === lb.length - 1 ? 'last' : rank === 2 ? 'second' : rank === 3 ? 'third' : 'middle';
      const mine = me && x.name.toLowerCase() === me.toLowerCase();
      return { ...x, rank, mine, quip: pickLine(RANK_ROAST[tier], 'rank' + x.name) };
    });
    const meRow = rows.find(r => r.mine);
    const ord = r => r + (r % 10 === 1 && r % 100 !== 11 ? 'st' : r % 10 === 2 && r % 100 !== 12 ? 'nd' : r % 10 === 3 && r % 100 !== 13 ? 'rd' : 'th');
    const youLine = !meRow ? "You're not on it. Hidden in Settings, or genuinely well behaved?"
      : lb.length === 1 ? "Just you on the board. Drinking alone, statistically speaking."
      : meRow.rank === 1 ? 'You came first. We are not sure that is a good thing.'
      : meRow === rows[rows.length - 1] ? `You came last out of ${lb.length}. Lightweight.`
      : `You came ${ord(meRow.rank)} out of ${lb.length}. ${meRow.rank === 2 ? 'So close to infamy.' : 'Unremarkable, in the best way.'}`;
    set('wrBoard', `<p>The leaderboard</p><h2>Most drinks this ${unit}</h2><ol class="wr-lb">${rows.map(r => `<li class="${r.mine ? 'wr-me' : ''}"><span class="rk">${r.rank}</span><span class="nm"><b>${esc(r.name)}</b><small>${esc(r.quip)}</small></span><span class="ct"><b>${r.drinks}</b><small>${r.drinks === 1 ? 'drink' : 'drinks'}${r.mocktails ? ` + ${r.mocktails} mocktail${r.mocktails > 1 ? 's' : ''}` : ''}</small></span></li>`).join('')}</ol><p class="wr-quip">${youLine}</p>`);
    const names = a => esc(a.names.length > 2 ? a.names.slice(0, 2).join(', ') + ' and others' : a.names.join(' and '));
    const AW = { adventurous: 'Will drink anything once.', explorer: "Clearly hasn't found 'the one' yet.", mocktail: 'The responsible one. Somebody had to be.', critic: 'Has opinions. So many opinions.' };
    set('wrGroup', `<p>Group awards</p><h2>And the winners are</h2>` +
      (g.popular ? `<div class="wr-aw"><span>Group favourite</span><b>${esc(nameOf(g.popular.id))}</b><small>had by ${plural(g.popular.people, 'person', 'people')}. Groupthink at its finest.</small></div>` : '') +
      (g.topRated ? `<div class="wr-aw"><span>Highest rated</span><b>${esc(nameOf(g.topRated.id))}</b><small>★ ${g.topRated.avg} from ${g.topRated.raters} people. Rare consensus.</small></div>` : '') +
      g.awards.map(a => `<div class="wr-aw"><span>${esc(a.title)}</span><b>${names(a)}</b><small>${a.value} ${esc(a.unit)}. ${esc(AW[a.key] || '')}</small></div>`).join(''));
  } catch (e) {
    const msg = navigator.onLine ? "The Google Sheet isn't answering. Probably hungover." : 'Connect to the internet to see how badly everyone else did.';
    set('wrBoard', `<p>The leaderboard</p><h2>Can't load it</h2><p class="wr-quip">${msg}</p>`);
    set('wrGroup', `<p>Group awards</p><h2>Can't load them</h2><p class="wr-quip">${msg}</p>`);
  }
}

const wr = { p: null, slides: [], i: 0 };
function openWrapped(k) {
  wr.p = period(k || 'week');
  wr.slides = wrSlides(wr.p);
  wr.i = 0;
  const o = $('#wrapped');
  o.hidden = false;
  document.body.style.overflow = 'hidden';
  showSlide();
  o.focus();
}
function closeWrapped() { $('#wrapped').hidden = true; document.body.style.overflow = ''; keepScroll(render); }
function showSlide() {
  const i = wr.i, g = GRADS[i % GRADS.length], o = $('#wrapped');
  o.style.setProperty('--g1', g[0]); o.style.setProperty('--g2', g[1]);
  $('#wrBars').innerHTML = wr.slides.map((_, j) => `<i class="${j < i ? 'done' : j === i ? 'now' : ''}"></i>`).join('');
  const st = $('#wrStage');
  st.innerHTML = `<section class="wr-s">${wr.slides[i]}</section>`;
  if (st.querySelector('#wrGroup, #wrBoard')) fillGroup(wr.p);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  requestAnimationFrame(() => st.querySelector('.wr-s').classList.add('in'));
  st.querySelectorAll('[data-count]').forEach(el => {
    const to = +el.dataset.count, dec = el.dataset.dec ? 1 : 0;
    if (reduce || !to) return;
    const t0 = performance.now();
    const step = t => { const f = Math.min(1, (t - t0) / 800), v = to * (1 - Math.pow(1 - f, 3)); el.textContent = v.toFixed(dec); if (f < 1) requestAnimationFrame(step); else el.textContent = String(to); };
    requestAnimationFrame(step);
  });
}
function wrMove(dir) {
  const n = wr.i + dir;
  if (n < 0) return;
  if (n >= wr.slides.length) { closeWrapped(); return; }
  wr.i = n; showSlide();
}
$('#wrapped').addEventListener('click', e => {
  const wp = e.target.closest('[data-wp]');
  if (wp) { wr.p = period(wp.dataset.wp); wr.slides = wrSlides(wr.p); showSlide(); return; }
  if (e.target.closest('#wrX') || e.target.closest('#wrDone')) { closeWrapped(); return; }
  if (e.target.closest('#wrShare')) { shareWrapped(); return; }
  const go = e.target.closest('[data-wgo]');
  if (go) { closeWrapped(); location.hash = go.dataset.wgo; return; }
  if (e.target.closest('button, a')) return;
  const r = e.currentTarget.getBoundingClientRect();
  wrMove(e.clientX - r.left < r.width * 0.3 ? -1 : 1);
});
$('#wrapped').addEventListener('keydown', e => {
  if (e.key === 'Escape') closeWrapped();
  else if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); wrMove(1); }
  else if (e.key === 'ArrowLeft') wrMove(-1);
});

/* Share card: a 1080 x 1920 picture of your Wrapped, ready for a story or a message. */
async function shareWrapped() {
  const btn = $('#wrShare'); if (btn) { btn.disabled = true; btn.textContent = 'Making picture…'; }
  try {
    try { await Promise.all([document.fonts.load('600 80px Unbounded'), document.fonts.load('600 40px Inter')]); } catch (e) {}
    const w = wr.stats, p = wr.p, c = document.createElement('canvas');
    c.width = 1080; c.height = 1920;
    const g = c.getContext('2d');
    const bg = g.createLinearGradient(0, 0, 1080, 1920);
    bg.addColorStop(0, '#f2551d'); bg.addColorStop(0.55, '#c2185b'); bg.addColorStop(1, '#6b2fd6');
    g.fillStyle = bg; g.fillRect(0, 0, 1080, 1920);
    g.fillStyle = 'rgba(255,255,255,.08)';
    [[900, 260, 320], [120, 1500, 380], [980, 1700, 200]].forEach(([x, y, r]) => { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); });
    const wrap = (text, x, y, max, lh) => {
      const words = String(text).split(' '); let line = '';
      for (const wd of words) { const t = line ? line + ' ' + wd : wd; if (g.measureText(t).width > max && line) { g.fillText(line, x, y); y += lh; line = wd; } else line = t; }
      g.fillText(line, x, y); return y + lh;
    };
    g.fillStyle = '#fff';
    g.font = '600 38px Inter, system-ui, sans-serif'; g.fillText('HOME BAR WRAPPED', 90, 190);
    g.font = '600 92px Unbounded, Inter, sans-serif';
    let y = wrap(`${me ? me + "'s" : 'My'} ${p.unit} in drinks`, 90, 330, 900, 110);
    g.font = '500 44px Inter, system-ui, sans-serif'; g.globalAlpha = 0.85; g.fillText(p.label, 90, y + 10); g.globalAlpha = 1;
    y += 150;
    const rows = [['Drinks', String(w.n)], ['Different drinks', String(w.ids.length)], ['Top drink', nameOf(w.top)], ['New tries', String(w.fresh.length)], ['Personality', wr.persona.title]];
    for (const [k, v] of rows) {
      g.font = '600 36px Inter, system-ui, sans-serif'; g.globalAlpha = 0.8; g.fillText(k.toUpperCase(), 90, y); g.globalAlpha = 1;
      g.font = '600 70px Unbounded, Inter, sans-serif'; y = wrap(v, 90, y + 86, 900, 84) + 40;
    }
    g.font = 'italic 500 38px Inter, system-ui, sans-serif'; g.globalAlpha = 0.9; wrap(wr.persona.line, 90, Math.min(y + 10, 1700), 900, 50); g.globalAlpha = 1;
    g.font = '600 36px Inter, system-ui, sans-serif'; g.globalAlpha = 0.85; g.fillText('Made with Home Bar', 90, 1840); g.globalAlpha = 1;
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    const file = new File([blob], `home-bar-wrapped-${p.unit}.png`, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'My Home Bar Wrapped' }).catch(() => {});
    } else {
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
  } finally { if (btn) { btn.disabled = false; btn.textContent = 'Share'; } }
}

/* ---------------- Start ---------------- */
route();
if (SYNC) {
  if (!me || !code) openWelcome();
  else pull();
}
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
})();
