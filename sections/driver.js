// شاشة المندوب (11/11، طلبه) — منقولة من نسخة Pro: أوردراته الشغّالة بس + زرار «سلّمت للعميل» بيسجّل مكانه لحظة التسليم (مش تتبع طول اليوم).
// المندوب مبيقفلش الأوردر: بيسجّل deliveredAt + deliveredLoc بس، والكاشير بيشوف «سُلّم للعميل» ويقفل الأوردر بعد ما المندوب يرجّع الفلوس.
// القراية: query واحد (driverName == اسمه && status == PENDING) — القواعد بتشترط الفلتر ده. زرار الأدمن deliv_cfg/track.enabled=false بيوقف تسجيل الموقع.
import { collection, query, where, onSnapshot, getDocs, doc, updateDoc, setDoc, getDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { DCFG_DEFAULT, loadDcfg, tools } from "./dcfg.js?v=1";   // (4/12) المناطق والعمولة والوقت من لوحة التحكم

const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const M = n => (+n || 0).toLocaleString('en-US') + ' ج';
const timeStr = ts => new Date(ts).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
let T = tools(DCFG_DEFAULT), PROMISE = T.PROMISE, DAY_H = T.DAY_H;
const isOut = o => T.noLate(o);                      // مالهاش وعد وقت (عند أنس: خارج المعمورة)
const zName = o => T.zoneOf(o.zone).n || '—';
/* (15/11، طلبه) تقرير المندوب: أوردراته المقفولة وعمولة خارج المعمورة — اليوم التشغيلي 9ص → 9ص (زي شاشة الكاشير) */
const commOf = o => T.commOf(o), paid = o => commOf(o) > 0;
const commTxt = () => T.zones.filter(z => z.c).map(z => `${z.n} ${M(z.c)}`).join('، ') || 'مفيش منطقة عليها عمولة';
const dayKey = ts => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(ts));
const opDay = ts => dayKey(ts - DAY_H * 3600e3);
const addDay = (k, n) => { const [y, m, d] = k.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const cairoHour = ts => +new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hour12: false }).format(new Date(ts));
function cairoStart(k) { const [y, m, d] = k.split('-').map(Number); for (const h of [6, 7]) { const t = Date.UTC(y, m - 1, d, h); if (cairoHour(t) === 9) return t; } return Date.UTC(y, m - 1, d, 7); }
const dayLbl = k => `${+k.slice(8)}/${+k.slice(5, 7)}`;

function getLocation() {
  return new Promise(res => {
    if (!navigator.geolocation) return res({ status: 'unavailable' });
    navigator.geolocation.getCurrentPosition(
      p => res({ ok: true, lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), acc: Math.max(0, Math.round(p.coords.accuracy || 0)) }),
      e => res({ status: e.code === 1 ? 'denied' : e.code === 3 ? 'timeout' : 'unavailable' }),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
  });
}
const LOC_MSG = {
  denied: 'رفضت إذن الموقع، فمش هنقدر نسجّل مكان التسليم. تسلّم من غير موقع؟ (فعّل الإذن من إعدادات المتصفح)',
  timeout: 'الموقع اتأخر ومقدرناش نحدده. تسلّم من غير موقع؟',
  unavailable: 'الـ GPS مش متاح دلوقتي (شغّل الموقع في الموبايل). تسلّم من غير موقع؟',
};
const PLATFORM = /iPhone|iPad|iPod/i.test(navigator.userAgent) ? 'ios' : /Android/i.test(navigator.userAgent) ? 'android' : 'desktop';
const HOW = {
  android: 'اضغط أيقونة الإعدادات (🔒 أو ⚙) يسار الرابط ← الأذونات ← الموقع ← سماح. وتأكد إن الموقع (GPS) شغّال من إعدادات الموبايل.',
  ios: 'الإعدادات ← الخصوصية والأمان ← خدمات الموقع ← شغّلها، وبعدين Safari Websites ← «أثناء استخدام التطبيق». وارجع افتح البرنامج.',
  desktop: 'اضغط أيقونة الإعدادات يسار الرابط ← Site settings ← Location ← Allow، وبعدين حدّث الصفحة.',
};

function css() {
  if (document.getElementById('drvCss')) return;
  const s = document.createElement('style'); s.id = 'drvCss';
  s.textContent = `
.drvwrap{max-width:560px;margin:0 auto;color:#1e293b}
.drvwrap .dhead{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:4px 0 10px}
.drvwrap .dhead h2{margin:0;font-size:19px}
.drvwrap .dcount{background:#dbeafe;color:#1e3a8a;border-radius:99px;padding:3px 12px;font-weight:800;font-size:14px}
.drvwrap .dnote{background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;border-radius:12px;padding:8px 12px;font-size:12.5px;margin-bottom:12px}
.drvwrap .dloc{border-radius:12px;padding:10px 12px;font-size:13px;margin-bottom:12px;border:1px solid;display:flex;flex-direction:column;gap:6px}
.drvwrap .dloc.ok{background:#ecfdf5;border-color:#a7f3d0;color:#065f46}
.drvwrap .dloc.warn{background:#fffbeb;border-color:#fde68a;color:#92400e}
.drvwrap .dloc.bad{background:#fef2f2;border-color:#fecaca;color:#991b1b}
.drvwrap .dhow{font-size:12px;line-height:1.7}
.drvwrap .dlb{background:#fff;border:1px solid currentColor;color:inherit;border-radius:10px;min-height:44px;font-weight:700;font-size:14px;box-shadow:none}
.drvwrap .dcard{background:#fff;border-radius:16px;padding:14px;margin-bottom:12px;box-shadow:0 2px 10px rgba(15,23,42,.08);border:2px solid transparent}
.drvwrap .dcard.late{border-color:#f87171;background:#fef2f2}
.drvwrap .dcard.sent{border-color:#4ade80;background:#f0fdf4}
.drvwrap .dtop{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}
.drvwrap .dcust{font-weight:800;font-size:17px}.drvwrap .dval{font-weight:900;font-size:22px;color:#0f766e;white-space:nowrap}
.drvwrap .dchg{font-size:13px;color:#b45309;font-weight:700;margin-top:2px}
.drvwrap .dchips{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}
.drvwrap .dchip{background:#f1f5f9;border-radius:99px;padding:4px 10px;font-size:12.5px;font-weight:700}
.drvwrap .dchip.out{background:#e0e7ff;color:#3730a3}.drvwrap .dchip.in{background:#ccfbf1;color:#115e59}.drvwrap .dchip.late{background:#fee2e2;color:#991b1b}.drvwrap .dchip.pay{background:#fef3c7;color:#92400e}
.drvwrap .dnotes{font-size:13px;background:#fffbeb;border-radius:10px;padding:6px 10px;margin-bottom:10px}
.drvwrap .dgo{width:100%;min-height:56px;border:0;border-radius:14px;background:#0f766e;color:#fff;font-size:19px;font-weight:800;cursor:pointer}
.drvwrap .dgo:disabled{opacity:.6}
.drvwrap .dwait{text-align:center;font-weight:800;color:#166534;font-size:15px;padding:10px;background:#dcfce7;border-radius:12px;line-height:1.7}
.drvwrap .dctl{display:flex;flex-direction:column;gap:8px;margin-bottom:12px}.drvwrap .dsub{font-size:13px;color:#475569;line-height:1.7}.drvwrap .dgo.stop{background:#dc2626}.drvwrap .dtrk{background:#fff;border-radius:14px;padding:10px;display:flex;flex-direction:column;gap:6px}
.drvwrap .dplace{background:#ecfeff;border:1px solid #a5f3fc;border-radius:12px;padding:10px;margin-bottom:10px;font-size:13px;display:flex;flex-direction:column;gap:8px}.drvwrap .dnav{display:flex;align-items:center;justify-content:center;min-height:46px;background:#0891b2;color:#fff;border-radius:12px;font-weight:800;font-size:16px;text-decoration:none}
.drvwrap .dtabs{display:flex;gap:8px;margin-bottom:12px}.drvwrap .dtab{flex:1;min-height:46px;border:2px solid #cbd5e1;background:#fff;border-radius:12px;font:inherit;font-weight:800;font-size:15px;color:#334155;cursor:pointer}.drvwrap .dtab.on{background:#0f766e;border-color:#0f766e;color:#fff}
.drvwrap .drng{display:flex;gap:6px;margin-bottom:10px}.drvwrap .drb{flex:1;min-height:42px;border:1px solid #cbd5e1;background:#fff;border-radius:10px;font:inherit;font-weight:700;font-size:13.5px;cursor:pointer}.drvwrap .drb.on{background:#dbeafe;border-color:#3b82f6;color:#1e3a8a}
.drvwrap .dsum{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px}.drvwrap .dsum div{background:#fff;border-radius:12px;padding:10px;text-align:center;box-shadow:0 1px 6px rgba(15,23,42,.07)}.drvwrap .dsum b{display:block;font-size:22px;color:#0f766e}.drvwrap .dsum small{color:#64748b;font-size:12px}.drvwrap .dsum .cm b{color:#4338ca}
.drvwrap .dday{font-weight:800;font-size:13px;color:#475569;margin:12px 2px 6px;display:flex;justify-content:space-between}
.drvwrap .drow{background:#fff;border-radius:12px;padding:10px 12px;margin-bottom:6px;display:flex;justify-content:space-between;gap:8px;align-items:center;box-shadow:0 1px 5px rgba(15,23,42,.06)}.drvwrap .drow.out{border-right:4px solid #6366f1}.drvwrap .drow small{color:#64748b}.drvwrap .dcm{font-weight:900;color:#4338ca;white-space:nowrap}
.drvwrap .dempty{text-align:center;color:#64748b;padding:30px 10px;font-size:16px}
.dtoast{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#0f172a;color:#fff;padding:10px 16px;border-radius:12px;z-index:99;font-size:14px}
`;
  document.head.appendChild(s);
}

export function mountDriver(root, { db, driverName, uid }) {
  css(); root.classList.add('drvwrap');
  loadDcfg(db).then(C => { T = tools(C); PROMISE = T.PROMISE; DAY_H = T.DAY_H; try { draw(); } catch (e) { } });   // (4/12) لوحة التحكم
  let ORDERS = [], READY = false, BUSY = '', SEEN = null, TRK = true;
  /* (14/11، طلبه) موقع العميل المحفوظ من توصيلة قبل كده (deliv_places/{رقم العميل}) — بيظهر لأي مندوب لو العميل طلب تاني */
  const PLACES = new Map(), PLQ = new Set();
  function needPlaces() {
    ORDERS.forEach(o => {
      const k = o.custId; if (!k || PLACES.has(k) || PLQ.has(k)) return; PLQ.add(k);
      getDoc(doc(db, 'deliv_places', k)).then(s => { PLACES.set(k, s.exists() ? s.data() : null); draw(); }).catch(() => { PLQ.delete(k); });
    });
  }
  const placeBox = o => {
    const p = o.custId && PLACES.get(o.custId); if (!p) return '';
    const t = p.at && p.at.toMillis ? p.at.toMillis() : 0, dt = t ? new Date(t) : null, when = dt ? `${dt.getDate()}/${dt.getMonth() + 1}` : '';
    return `<div class="dplace"><div>📍 <b>موقع العميل محفوظ</b>${when ? ' — من توصيلة ' + when : ''}${p.by ? ' (سلّمها ' + esc(p.by) + ')' : ''}${p.n > 1 ? ' · ' + p.n + ' مرات' : ''}</div>
      <a class="dnav" href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}" target="_blank" rel="noopener">🧭 وصّلني للعميل</a></div>`;
  };
  /* (15/11، طلبه) لينك موقع العميل اللي الكاشير لزقه وقت التأكيد (custLoc) — المندوب يدوس ويسوق عليه */
  const custBox = o => /^https:\/\/\S+$/i.test(o.custLoc || '') ? `<div class="dplace"><div>📌 <b>العميل بعت موقعه</b></div><a class="dnav" href="${esc(o.custLoc)}" target="_blank" rel="noopener">🧭 افتح موقع العميل</a></div>` : '';
  const sget = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }, sset = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { } };

  /* ===== (13/11، طلبه) تنبيه الأوردر الجديد: سارينة عالية + اهتزاز + شاشة حمرا لحد ما يدوس «تمام» + إشعار نظام لو الصفحة في الخلفية ===== */
  let AC = null, ALERT_T = null, ALERT_EL = null, WL = null;
  /* (13/11) الصوت: عنصر <audio> بسارينة متولّدة (WAV) — بيشتغل حتى لو زرار الصامت في الآيفون شغال (Web Audio بيتكتم معاه) — وWeb Audio احتياطي */
  const makeSirenUrl = () => {
    const sr = 22050, secs = 3, pulse = 0.25, N = sr * secs, buf = new ArrayBuffer(44 + N * 2), v = new DataView(buf);
    const w = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + N * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, N * 2, true);
    for (let i = 0; i < N; i++) {
      const t = i / sr, k = Math.floor(t / pulse), f = k % 2 ? 1050 : 1500, ph = (t * f) % 1, inP = (t % pulse) / pulse;
      const env = inP < 0.04 ? inP / 0.04 : inP > 0.9 ? Math.max(0, (1 - inP) / 0.1) : 1;
      v.setInt16(44 + i * 2, (ph < 0.5 ? 1 : -1) * 30000 * env, true);
    }
    return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  };
  let SIREN_AUD = null, AUD_OK = false;
  try { SIREN_AUD = new Audio(makeSirenUrl()); SIREN_AUD.preload = 'auto'; SIREN_AUD.volume = 1; } catch (e) { }
  const audioOk = () => AUD_OK || (!!AC && AC.state === 'running');
  function unlockAudio() {
    try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); if (AC.state !== 'running') AC.resume().then(draw); } catch (e) { }
    try {
      if (SIREN_AUD && !AUD_OK) { SIREN_AUD.muted = true; SIREN_AUD.play().then(() => { SIREN_AUD.pause(); SIREN_AUD.currentTime = 0; SIREN_AUD.muted = false; AUD_OK = true; draw(); }).catch(() => { SIREN_AUD.muted = false; }); }
    } catch (e) { }
  }
  document.addEventListener('pointerdown', unlockAudio, true);   // أي لمسة بتفتح الصوت (شرط المتصفح)
  function siren(secs = 3) {
    try { navigator.vibrate && navigator.vibrate([400, 150, 400, 150, 400, 150, 400]); } catch (e) { }
    if (SIREN_AUD) { try { SIREN_AUD.muted = false; SIREN_AUD.currentTime = 0; const pr = SIREN_AUD.play(); if (pr && pr.then) { pr.then(() => { AUD_OK = true; }).catch(() => webSiren(secs)); } return; } catch (e) { } }
    webSiren(secs);
  }
  function webSiren(secs) {
    try {
      unlockAudio(); if (!AC) return;
      const t0 = AC.currentTime, pulse = 0.25, n = Math.floor(secs / pulse);
      const comp = AC.createDynamicsCompressor(); comp.threshold.value = -12; comp.ratio.value = 6;
      const master = AC.createGain(); master.gain.value = 1; comp.connect(master); master.connect(AC.destination);
      for (let i = 0; i < n; i++) {
        const t = t0 + i * pulse, o = AC.createOscillator(), g = AC.createGain();
        o.type = 'square'; o.frequency.value = i % 2 ? 1050 : 1500; o.connect(g); g.connect(comp);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.9, t + 0.01);
        g.gain.setValueAtTime(0.9, t + pulse * 0.85); g.gain.exponentialRampToValueAtTime(0.0001, t + pulse * 0.98);
        o.start(t); o.stop(t + pulse);
      }
    } catch (e) { }
  }
  function dismissAlert() { clearInterval(ALERT_T); ALERT_T = null; if (ALERT_EL) { ALERT_EL.remove(); ALERT_EL = null; } }
  async function sysNotify(list) {
    try {
      if (!('Notification' in window) || Notification.permission !== 'granted') return;
      const reg = await navigator.serviceWorker.ready, o = list[0];
      reg.showNotification('🆕 أوردر جديد ليك', { body: `${o.customerName || 'عميل'} · ${M(o.orderValue)}${list.length > 1 ? ' (+' + (list.length - 1) + ')' : ''}`, tag: 'new-order', renotify: true, requireInteraction: true, vibrate: [400, 150, 400, 150, 400], icon: 'icons/drv-192.png' });
    } catch (e) { }
  }
  function newOrderAlert(list) {
    dismissAlert(); siren(3); sysNotify(list);
    ALERT_EL = document.createElement('div');
    ALERT_EL.style.cssText = 'position:fixed;inset:0;z-index:200;background:#b91c1c;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center';
    ALERT_EL.innerHTML = `<div style="font-size:64px">🚨</div><div style="font-size:30px;font-weight:900">أوردر جديد!</div>
      ${list.slice(0, 3).map(o => `<div style="font-size:20px;font-weight:700">👤 ${esc(o.customerName || 'عميل')} — ${M(o.orderValue)}</div>`).join('')}
      <button type="button" style="margin-top:14px;min-height:60px;width:100%;max-width:320px;border:0;border-radius:16px;background:#fff;color:#b91c1c;font:inherit;font-size:22px;font-weight:900">تمام، استلمت ✔</button>`;
    ALERT_EL.querySelector('button').onclick = dismissAlert;
    document.body.appendChild(ALERT_EL);
    let n = 0; ALERT_T = setInterval(() => { if (++n > 20) return dismissAlert(); siren(3); }, 6000);   // بتكرر كل 6 ثواني لحد ما يدوس (أقصى دقيقتين)
  }
  async function wantWake() { try { if ('wakeLock' in navigator && !WL && !document.hidden && (TON || ORDERS.length)) { WL = await navigator.wakeLock.request('screen'); WL.addEventListener('release', () => { WL = null; }); } } catch (e) { } }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wantWake(); });

  /* ===== (13/11، طلبه) التتبع المباشر: المندوب بيشغّله بزرار، وبيبعت موقعه لـ deliv_loc/{uid}؛ الكاشير بيشوفه. المتصفح بيوقفه لو الشاشة اتقفلت ===== */
  let LIVEOK = true, TON = sget('drv_trk') === '1', WATCH = null, HB = null, LAST = null, LASTSENT = 0, SENT = 0, TERR = '';
  const SEND_EVERY = 60e3, HEARTBEAT = 120e3, MIN_MOVE = 30;   // (27/11) كانت 30/60 ثانية — كل كتابة موقع بتتعاد قراءتها على كل شاشة دليفري مفتوحة (حصة Firebase)
  const dist = (a, b) => { const R = 6371000, r = x => x * Math.PI / 180, dl = r(b.lat - a.lat), dg = r(b.lng - a.lng); const h = Math.sin(dl / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dg / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
  async function pushLoc(on) {
    const data = on && LAST ? { name: driverName, on: true, lat: LAST.lat, lng: LAST.lng, acc: Math.round(LAST.acc || 0), spd: LAST.spd == null ? null : Math.round(LAST.spd * 3.6), at: serverTimestamp() } : { name: driverName, on: false, at: serverTimestamp() };
    await setDoc(doc(db, 'deliv_loc', uid), data);
    if (on) { SENT++; LASTSENT = Date.now(); }
  }
  const tryPush = async () => { try { await pushLoc(true); TERR = ''; } catch (e) { TERR = 'مقدرتش أبعت الموقع: ' + (e.code || e.message); } draw(); };
  function onPos(p) {
    const c = p.coords, prev = LAST; LAST = { lat: c.latitude, lng: c.longitude, acc: c.accuracy, spd: c.speed };
    const dt = Date.now() - LASTSENT;
    if (!prev || (dt >= SEND_EVERY && dist(prev, LAST) >= MIN_MOVE) || dt >= HEARTBEAT) tryPush(); else draw();
  }
  function onPosErr(e) { TERR = { 1: 'إذن الموقع مرفوض — فعّله من إعدادات المتصفح.', 2: 'مش قادر أحدد الموقع — شغّل GPS.', 3: 'تحديد الموقع اتأخر — اتأكد إن GPS شغال.' }[e.code] || e.message; if (e.code === 1) stopTrack(true); else draw(); }
  function startTrack() {
    if (!LIVEOK || WATCH != null) return;
    if (!navigator.geolocation) { TERR = 'المتصفح ده مش بيدعم تحديد الموقع'; draw(); return; }
    TERR = ''; TON = true; sset('drv_trk', '1'); LAST = null; SENT = 0; LASTSENT = 0;
    WATCH = navigator.geolocation.watchPosition(onPos, onPosErr, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
    HB = setInterval(() => { if (TON && LAST && Date.now() - LASTSENT >= HEARTBEAT) tryPush(); }, 10000);   // نبضة لو واقف
    wantWake(); draw();
  }
  async function stopTrack(silent) {
    TON = false; sset('drv_trk', ''); LAST = null;
    if (WATCH != null) navigator.geolocation.clearWatch(WATCH); WATCH = null; clearInterval(HB); HB = null;
    try { if (WL) await WL.release(); } catch (e) { } WL = null;
    try { await pushLoc(false); } catch (e) { if (!silent) TERR = 'الإيقاف اتسجّل على موبايلك بس: ' + (e.code || e.message); }
    draw();
  }
  function ctlBar() {
    const notif = ('Notification' in window) && Notification.permission === 'default';
    const sound = !audioOk() ? `<button type="button" class="dlb" data-sound>🔔 اضغط لتفعيل صوت تنبيه الأوردر</button>` : '<div class="dsub">🔔 صوت التنبيه شغال <button type="button" class="dlb" data-sound style="min-height:36px;font-size:12px;padding:0 10px">جرّب الصوت</button></div>';
    const trk = !LIVEOK ? '<div class="dsub">⛔ التتبع المباشر متوقف من الإدارة</div>'
      : `<div class="dtrk"><button type="button" class="dgo ${TON ? 'stop' : ''}" style="min-height:48px;font-size:17px" data-trk>${TON ? '⏹ إيقاف التتبع' : '▶ تشغيل التتبع'}</button>
         <div class="dsub">${TON ? (LAST ? `🟢 شغال — دقة ±${Math.round(LAST.acc)} م · اتبعت ${SENT} مرة` : '🟡 بدوّر على الموقع…') : '⚪ التتبع مقفول'}${TON ? '<br>سيب الشاشة مفتوحة على التطبيق — لو اتقفلت الإشارة بتقف' : ''}<br><span style="color:#0e7490">عايز التتبع يفضل شغال والموبايل مقفول؟ استخدم تطبيق <b>Traccar Client</b> (اطلب الإعدادات من المدير).</span></div></div>`;
    return `<div class="dctl">${sound}${notif ? '<button type="button" class="dlb" data-notif>📲 فعّل إشعارات النظام</button>' : ''}${trk}${TERR ? `<div class="dsub" style="color:#b91c1c">${esc(TERR)}</div>` : ''}</div>`;
  }
  let PERM = (window.isSecureContext && navigator.geolocation) ? 'unknown' : 'unsupported', TEST = null, TESTING = false;
  const toast = t => { const d = document.createElement('div'); d.className = 'dtoast'; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 2600); };

  function locBar() {
    if (!TRK) return '<div class="dnote">📍 تسجيل مكان التسليم متوقف من الإدارة — هتسلّم من غير موقع.</div>';
    const btn = t => `<button type="button" class="dlb" data-loctest ${TESTING ? 'disabled' : ''}>${TESTING ? '⏳ بفحص…' : t}</button>`;
    if (PERM === 'unsupported') return `<div class="dloc bad"><b>🔴 الموقع مش متاح في المتصفح ده</b><span>افتح البرنامج من كروم أو سفاري على رابط https. التسليم هيتسجّل من غير موقع.</span></div>`;
    if (PERM === 'denied') return `<div class="dloc bad"><b>🔴 الموقع محظور</b><span>هتسلّم من غير موقع لحد ما تفتحه.</span><div class="dhow">${HOW[PLATFORM]}</div>${btn('🔄 جرّب تاني')}</div>`;
    if (TEST && !TEST.ok) return `<div class="dloc warn"><b>🟡 مقدرتش أحدد موقعك</b><span>${TEST.status === 'timeout' ? 'الموقع اتأخر — جرّب في مكان مفتوح.' : 'الـ GPS مش متاح — شغّل «الموقع/Location» من إعدادات الموبايل.'}</span>${btn('🔄 فحص تاني')}</div>`;
    if (TEST && TEST.ok) return `<div class="dloc ${TEST.acc > 100 ? 'warn' : 'ok'}"><b>${TEST.acc > 100 ? '🟡' : '🟢'} الموقع شغّال — دقة ±${TEST.acc} متر</b>${TEST.acc > 100 ? '<span>الدقة ضعيفة — لو أمكن اقف في مكان مفتوح قبل التسليم.</span>' : ''}${btn('🔄 فحص تاني')}</div>`;
    if (PERM === 'granted') return `<div class="dloc ok"><b>🟢 الموقع مسموح</b>${btn('📍 اختبر موقعي')}</div>`;
    return `<div class="dloc warn"><b>🟡 لسه ماسمحتش بالموقع</b><span>فعّله دلوقتي علشان التسليم يتسجّل بمكانه.</span>${btn('📍 فعّل الموقع')}</div>`;
  }
  async function testLocation() {
    if (TESTING || PERM === 'unsupported') return;
    TESTING = true; draw();
    const r = await getLocation(); TESTING = false; TEST = r;
    if (r.ok) PERM = 'granted'; else if (r.status === 'denied') { PERM = 'denied'; TEST = null; }
    draw();
  }

  function card(o, now) {
    const sent = !!o.deliveredAt, out = isOut(o), t0 = o.assignedAt || o.startTime;
    const min = Math.floor((now - t0) / 60000), late = !sent && !out && (now - o.startTime) >= PROMISE;
    return `<div class="dcard ${sent ? 'sent' : late ? 'late' : ''}"><div class="dtop"><div><div class="dcust">👤 ${esc(o.customerName || 'عميل')}</div>${o.changeGiven ? `<div class="dchg">فكة معاك: ${M(o.changeGiven)}</div>` : ''}</div><div class="dval">${M(o.orderValue)}</div></div>
      <div class="dchips"><span class="dchip ${out ? 'out' : 'in'}">${esc(zName(o))}</span>
        <span class="dchip">🕒 خرجت من ${min} د</span>${late ? '<span class="dchip late">⚠ عدّى 30 دقيقة</span>' : ''}
        ${o.isVisa ? '<span class="dchip pay">💳 فيزا</span>' : ''}${o.isVodafoneCash ? '<span class="dchip pay">📱 فودافون كاش</span>' : ''}</div>
      ${o.notes ? `<div class="dnotes">📝 ${esc(o.notes)}</div>` : ''}
      ${sent ? '' : custBox(o)}${sent ? '' : placeBox(o)}
      ${sent ? `<div class="dwait">✅ سلّمته للعميل ${timeStr(o.deliveredAt)}<br>ارجع الصيدلية وسلّم الفلوس للكاشير</div>`
             : `<button type="button" class="dgo" data-fin="${esc(o.id)}" ${BUSY ? 'disabled' : ''}>${BUSY === o.id ? '⏳ بحدد موقعك…' : '✔ سلّمت للعميل'}</button>`}</div>`;
  }

  async function deliver(id) {
    const o = ORDERS.find(x => x.id === id); if (!o || BUSY || o.deliveredAt) return;
    if (!navigator.onLine) { toast('مفيش نت — مينفعش تسجّل التسليم دلوقتي'); return; }
    if (!confirm(`تأكيد إنك سلّمت أوردر «${o.customerName || 'عميل'}» (${M(o.orderValue)}) للعميل؟`)) return;
    BUSY = id; draw();
    let loc = { skipped: true };
    if (TRK) {
      loc = await getLocation();
      if (loc.ok) PERM = 'granted'; else if (loc.status === 'denied') PERM = 'denied';
      if (!loc.ok && !confirm(LOC_MSG[loc.status])) { BUSY = ''; draw(); return; }
    }
    const data = { deliveredAt: Date.now(), locStatus: loc.ok ? 'ok' : (loc.status || 'off'), ...(loc.ok ? { deliveredLoc: { lat: loc.lat, lng: loc.lng, acc: loc.acc } } : {}) };
    try {
      await updateDoc(doc(db, 'deliv_orders', id), data);
      if (loc.ok && loc.acc <= 150 && o.custId) {   // مكان العميل بيتحفظ لو الدقة كويسة (≤150م) والعميل مسجّل في فارما فلاي
        try {
          const prev = PLACES.get(o.custId);
          await setDoc(doc(db, 'deliv_places', o.custId), { custId: o.custId, name: o.customerName || '', lat: loc.lat, lng: loc.lng, acc: loc.acc, by: driverName, orderId: id, n: ((prev && prev.n) || 0) + 1, at: serverTimestamp() });
          PLACES.set(o.custId, { custId: o.custId, name: o.customerName || '', lat: loc.lat, lng: loc.lng, acc: loc.acc, by: driverName, n: ((prev && prev.n) || 0) + 1, at: { toMillis: () => Date.now() } });
        } catch (e) { }
      }
      toast(loc.ok && loc.acc > 100 ? `✔ اتسجّل (دقة الموقع ضعيفة ±${loc.acc} متر)` : '✔ اتسجّل — ارجع للصيدلية بالفلوس');
    } catch (e) { toast('مقدرتش أسجّل: ' + (e.code === 'permission-denied' ? 'الأوردر اتغيّر أو اتقفل — حدّث الصفحة' : (e.code || e.message))); }
    BUSY = ''; draw();
  }

  /* ===== (15/11، طلبه) تقرير المندوب: أوردراته المقفولة + عمولة خارج المعمورة ===== */
  let TAB = 'orders', RANGE = 'today', REP = null;
  async function loadReport() {
    REP = { loading: true }; draw();
    const today = opDay(Date.now()), first = RANGE === '7' ? addDay(today, -6) : RANGE === 'yday' ? addDay(today, -1) : today;
    const st = cairoStart(first), en = RANGE === 'yday' ? cairoStart(today) : Infinity;
    try {
      const s = await getDocs(query(collection(db, 'deliv_orders'), where('driverName', '==', driverName), where('endTime', '>=', st)));
      REP = { rows: s.docs.map(d => ({ id: d.id, ...d.data() })).filter(o => o.status === 'COMPLETED' && o.endTime && o.endTime < en).sort((a, b) => b.endTime - a.endTime) };
    } catch (e) { REP = { err: e }; }
    draw();
  }
  function reportHtml() {
    const rng = `<div class="drng">${[['today', 'النهارده'], ['yday', 'إمبارح'], ['7', 'آخر 7 أيام']].map(([k, t]) => `<button type="button" class="drb ${RANGE === k ? 'on' : ''}" data-rng="${k}">${t}</button>`).join('')}</div>`;
    if (!REP || REP.loading) return rng + '<div class="dempty">⏳ جاري تحميل التقرير…</div>';
    if (REP.err) {
      const e = REP.err, link = (String(e.message || '').match(/https:\/\/console\.firebase\.google\.com\S+/) || [])[0];
      return rng + `<div class="dempty" style="color:#b91c1c">مقدرتش أحمّل التقرير: ${esc(e.code || e.message)}${e.code === 'failed-precondition' ? '<br>محتاج إعداد لمرة واحدة من المدير (فهرس في Firebase).' + (link ? `<br><a href="${esc(link)}" target="_blank" rel="noopener" style="word-break:break-all">افتح اللينك ده (للمدير)</a>` : '') : ''}</div>`;
    }
    const rows = REP.rows, out = rows.filter(paid), comm = rows.reduce((s, o) => s + commOf(o), 0);
    let body = '', lastDay = '';
    rows.forEach(o => {
      const dk = opDay(o.endTime);
      if (RANGE === '7' && dk !== lastDay) {
        lastDay = dk; const dr = rows.filter(x => opDay(x.endTime) === dk);
        body += `<div class="dday"><span>📅 ${dayLbl(dk)}</span><span>${dr.length} أوردر${dr.some(paid) ? ` · عمولة ${M(dr.reduce((s, x) => s + commOf(x), 0))}` : ''}</span></div>`;
      }
      body += `<div class="drow ${isOut(o) ? 'out' : ''}"><div><b>${esc(o.customerName || 'عميل')}</b><br><small>${timeStr(o.endTime)} · ${esc(zName(o))}</small></div><div style="text-align:left"><b>${M(o.orderValue)}</b>${paid(o) ? `<div class="dcm">+ ${M(commOf(o))}</div>` : ''}</div></div>`;
    });
    return rng + `<div class="dsum"><div><b>${rows.length}</b><small>أوردر اتسلّم واتقفل</small></div><div class="cm"><b>${M(comm)}</b><small>عمولة (${out.length} أوردر بعمولة)</small></div></div>
      ${rows.length ? body : '<div class="dempty">مفيش أوردرات مقفولة في الفترة دي</div>'}
      <div class="dnote">الأوردر بيدخل التقرير بعد ما الكاشير يقفله (بعد ما تسلّم الفلوس). العمولة دلوقتي: ${commTxt()}.</div>
      <button type="button" class="dlb" style="width:100%" data-repref>🔄 تحديث</button>`;
  }

  function draw() {
    const now = Date.now();
    const list = [...ORDERS].sort((a, b) => (a.assignedAt || a.startTime) - (b.assignedAt || b.startTime));
    const pend = list.filter(o => !o.deliveredAt).length;
    root.innerHTML = `<div class="dhead"><h2>🛵 أهلاً ${esc(driverName)}</h2><span class="dcount">${pend} للتسليم</span></div>
      <div class="dtabs"><button type="button" class="dtab ${TAB === 'orders' ? 'on' : ''}" data-tab="orders">🛵 أوردراتي</button><button type="button" class="dtab ${TAB === 'report' ? 'on' : ''}" data-tab="report">📊 تقريري</button></div>
      ${TAB === 'report' ? reportHtml() : `<div class="dnote">📍 بنسجّل موقعك لحظة ضغطك على «سلّمت للعميل». ولو تطبيق التتبع (Traccar) شغّال على موبايلك، الكاشير بيشوف مكانك طول الشغل. الكاشير هو اللي بيقفل الأوردر بعد ما تسلّمه الفلوس.</div>
      ${locBar()}
      ${ctlBar()}
      ${!READY ? '<div class="dempty">⏳ جاري التحميل…</div>' : list.length ? list.map(o => card(o, now)).join('') : '<div class="dempty">مفيش أوردرات عليك دلوقتي ✔</div>'}`}`;
    root.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { TAB = b.dataset.tab; if (TAB === 'report' && !REP) loadReport(); else draw(); });
    root.querySelectorAll('[data-rng]').forEach(b => b.onclick = () => { RANGE = b.dataset.rng; loadReport(); });
    root.querySelectorAll('[data-repref]').forEach(b => b.onclick = loadReport);
    root.querySelectorAll('[data-fin]').forEach(b => b.onclick = () => deliver(b.dataset.fin));
    root.querySelectorAll('[data-loctest]').forEach(b => b.onclick = testLocation);
    root.querySelectorAll('[data-sound]').forEach(b => b.onclick = () => { unlockAudio(); siren(3); });
    root.querySelectorAll('[data-notif]').forEach(b => b.onclick = async () => { try { await Notification.requestPermission(); } catch (e) { } draw(); });
    root.querySelectorAll('[data-trk]').forEach(b => b.onclick = () => (TON ? stopTrack() : startTrack()));
  }

  onSnapshot(query(collection(db, 'deliv_orders'), where('driverName', '==', driverName), where('status', '==', 'PENDING')), { includeMetadataChanges: true }, snap => {
    if (!READY && snap.metadata.fromCache) return;   // (19/12) أول نسخة من السيرفر — وإلا الأوردرات القديمة ترن كأنها جديدة
    ORDERS = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    const ids = new Set(ORDERS.map(o => o.id));
    if (SEEN) { const fresh = ORDERS.filter(o => !SEEN.has(o.id)); if (fresh.length) newOrderAlert(fresh); }
    wantWake();
    SEEN = ids; READY = true; needPlaces(); draw();
  }, e => { root.innerHTML = `<div class="dempty" style="color:#b91c1c">مقدرتش أقرا أوردراتك: ${esc(e.code || e.message)}${e.code === 'permission-denied' ? ' — كلّم المدير (حسابك مش مربوط باسمك)' : ''}</div>`; });
  onSnapshot(doc(db, 'deliv_cfg', 'live'), s => { LIVEOK = !s.exists() || s.data().enabled !== false; if (!LIVEOK && TON) stopTrack(true); else draw(); }, () => { });
  if (TON) setTimeout(() => { const t = TON; TON = false; if (t) startTrack(); }, 1500);   // رجوع بعد ريفريش: كمّل التتبع لو كان شغال
  onSnapshot(doc(db, 'deliv_cfg', 'track'), s => { TRK = !s.exists() || s.data().enabled !== false; draw(); }, () => { });
  if (PERM === 'unknown' && navigator.permissions && navigator.permissions.query) {
    navigator.permissions.query({ name: 'geolocation' }).then(st => { PERM = st.state; st.onchange = () => { PERM = st.state; if (PERM !== 'granted') TEST = null; draw(); }; draw(); }).catch(() => { });
  }
  setInterval(() => { if (root.isConnected && !BUSY && !TESTING) draw(); }, 30000);
  draw();
}
