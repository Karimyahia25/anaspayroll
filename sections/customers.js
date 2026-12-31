// قسم متابعة العملاء (21/10) — بيتحمّل أول ما تفتح تبويب "العملاء".
// القوايم بيحسبها سيرفر الصيدلية كل يوم 6 الصبح (الجرعة + عادة العميل) وبيكتبها في crm/meta + crm/list_N + crm/visits.
// (23/10، قرار د. يحيى) مفيش توزيع: كل موظف بيفتح القوايم من حسابه ويحط اسمه على العميل اللي هيتابعه ← crm_claim/{كود العميل}
// (فيه نسخة من الكارت). العميل اللي عليه اسم حد بيختفي من قوايم الباقيين 14 يوم.
// التواصل بيتسجل في crm_log. "اشترى" بيتعرف لوحده: فاتورة للعميل بعد يوم التواصل بـ 14 يوم أو أقل (من crm/visits).
import { getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, setDoc, collection, addDoc, deleteDoc, query, where, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getDoc, getDocs } from "./rc.js?v=2";

import { pickTip, tipText, tipById } from "./tips.js?v=7";

const $ = (s, r = document) => r.querySelector(s);
const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const N = n => (n == null || isNaN(n)) ? '—' : Math.round(n).toLocaleString('en-US');
const M = n => N(n) + ' ج';
const D = s => { if (!s) return '—'; const [y, m, d] = String(s).slice(0, 10).split('-'); return `${+d}/${+m}`; };
const today = () => new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);       // تاريخ القاهرة
// 1 يوم · يومين · 3 أيام · 15 يوم
const days = n => n === 1 ? 'يوم' : n === 2 ? 'يومين' : n <= 10 ? `${n} أيام` : `${n} يوم`;
const nm = n => String(n).replace(/\*/g, '').replace(/\s+/g, ' ').trim();   // النجمة ملهاش معنى
// «موجود» / «صفر» جنب الصنف. الاسم جوه «حفاضات (آخر مرة: …)» هو اللي بيتدوّر عليه. صنف مش في الملف = مفيش كلمة (منخمّنش).
let STKN = null;
function stk(label) {
  if (!STKN) { STKN = {}; for (const [k, v] of Object.entries(STK)) STKN[nm(k)] = Math.max(STKN[nm(k)] || 0, v); }
  const l = String(label == null ? '' : label), m = /\(آخر مرة:\s*(.*)\)\s*$/.exec(l), v = STKN[nm(m ? m[1] : l)];
  return v == null ? '' : v ? ' <span class="bd" style="background:#15803D">موجود</span>' : ' <span class="bd" style="background:#B91C1C">صفر</span>';
}
const addDays = (s, n) => { const t = new Date(s + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

const LISTS = [['قرّب', '⏰ ميعاده قرّب', 'ابعتله قبل ما يخلص'],
               ['اتأخر', '⚠️ اتأخر', 'عدّى ميعاده ومجاش — يمكن جاب من برا أو نسي'],
               ['بعد', '💔 بعد عننا', 'مجاش خالص من أكتر من شهرين — رسالة الاسترجاع']];
const GRP = { lapsed: ['كان بيشتري وبطّل', '#8E5A2B'], med: ['دوا', '#0B8577'], diaper: ['حفاضات', '#2A6FB0'], milk: ['لبن أطفال', '#6B5BA8'], adult: ['كبار السن', '#7F8C8D'], cosmo: ['تجميل', '#C2417A'], soc: ['سوشيال', '#C2417A'], vit: ['فيتامينات', '#E08A00'], price: ['سعر اتغير', '#B03A2E'] };
const RES = [['تم', '✅ اتكلمنا', 'ok'], ['بعتنا واتس', '💬 بعتنا واتس', 'wa'], ['مردش', '📵 مردش', 'nr'], ['مش مهتم', '🙅 مش مهتم', 'no']];   // (17/11، طلبه) «رقم غلط» اتشال، و«بعتنا واتس» اتضاف
const WINDOW = 14;            // اشترى خلال 14 يوم من التواصل = نجاح
const RETRY_NR = 2;           // مردش: يرجع يظهر بعد يومين
const NOINT_DAYS = 90;        // (29/12) «مش مهتم»: يختفي من القوايم والحملات 90 يوم
const TOP_LIST = 'أهم العملاء';
let NOINT_OLD = [];           // تسجيلات «مش مهتم» كلها (السجل العادي آخر 35 يوم بس)

let ROOT, ROLE, DB = null, LOCAL = null, META = {}, CARDS = [], VIS = {}, LOG = [];
let STK = {};   // (16/12، طلبه) {اسم الصنف: 1 موجود / 0 صفر} من السيرفر (crm/stock) — مع كل تحديث للقوايم
let ST = { tab: 'قرّب', q: '', grp: '', leak: false, deliv: false, hideDone: true, shown: 40 };
let H = null, HS = { q: '', sel: null, months: 0, shown: 60 };   // بحث بصنف
let CLAIM = {}, MY = { uid: '', name: '' };                    // مين حاطط اسمه على العميل {كود العميل: {uid, name, at, d}}
const LOG_DAYS = 35;           // سجل التواصل اللي بيتحمّل (الأقدم موجود في Firebase بس مبيتقراش)
const CLAIM_DAYS = 14;        // الاسم بيفضل على العميل 14 يوم وبعدها يرجع متاح للكل

/* ---------- ستايل ---------- */
function css() {
  if ($('#crmCss')) return;
  const s = document.createElement('style'); s.id = 'crmCss';
  s.textContent = `
#crmRoot .cbar{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;margin:4px 0 12px;padding:8px;position:sticky;top:8px;z-index:4;border-radius:18px;background:linear-gradient(135deg,#0F1B2D,#0A6B60)}
#crmRoot .cbar::-webkit-scrollbar{display:none}
@media(max-width:899px){#crmRoot .cbar{top:58px}}
@media(min-width:900px){#crmRoot .cbar{flex-wrap:wrap;overflow:visible}}   /* (18/11، طلبه) على الكمبيوتر كل التبويبات ظاهرة على سطرين مفيش سكرول */
#crmRoot .cbar button{flex:0 0 auto;background:rgba(255,255,255,.12);color:#fff;border:1px solid rgba(255,255,255,.18);border-radius:999px;padding:9px 15px;font-size:13.5px;font-weight:700;min-height:44px}
#crmRoot .cbar button.on{background:#FFC83D;color:#10202E;border-color:transparent}
#crmRoot .cbar .n{display:inline-block;margin-inline-start:6px;background:rgba(0,0,0,.18);border-radius:99px;padding:1px 8px;font-size:12px}
#crmRoot .ck{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));margin-bottom:12px}
#crmRoot .ck>div{background:var(--card);border-radius:16px;padding:12px 14px;box-shadow:var(--shadow);border-inline-start:4px solid var(--green)}
#crmRoot .ck .l{font-size:12px;color:var(--muted)}#crmRoot .ck .v{font-family:Alexandria,sans-serif;font-size:21px;font-weight:700}
#crmRoot .ctl{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px}
#crmRoot .ctl input[type=search]{flex:1;min-width:180px}
#crmRoot .ctl.chips{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;padding-bottom:2px}#crmRoot .ctl.chips::-webkit-scrollbar{display:none}#crmRoot .ctl.chips>*{flex:0 0 auto}
#crmRoot .chip{display:inline-flex;align-items:center;gap:5px;min-height:40px;padding:6px 12px;border-radius:99px;border:1px solid var(--line);background:var(--card);color:var(--ink);font-size:13px;cursor:pointer;font-weight:600}
#crmRoot .chip.on{background:var(--green);color:var(--on-green);border-color:var(--green)}
#crmRoot .chip input{width:auto;margin:0}
#crmRoot .cc{background:var(--card);border-radius:18px;padding:14px;margin-bottom:10px;box-shadow:var(--shadow);border-inline-start:5px solid var(--g,#0B8577)}
#crmRoot .cc.done{opacity:.62}
#crmRoot .cc .top{display:flex;justify-content:space-between;gap:8px;align-items:flex-start;flex-wrap:wrap}
#crmRoot .cc h4{margin:0;font-size:16px}
#crmRoot .cc .meta{font-size:12.5px;color:var(--muted);margin-top:3px;line-height:1.7}
#crmRoot .cc .when{font-size:14.5px;font-weight:700;color:var(--ink);margin-top:6px}
#crmRoot .cc .val{font-family:Alexandria,sans-serif;font-weight:700;font-size:15px;white-space:nowrap}
#crmRoot .bd{display:inline-block;padding:2px 9px;border-radius:99px;font-size:11.5px;font-weight:700;color:#fff;margin-inline-end:4px}
#crmRoot .bd.lk{background:#B0761F}#crmRoot .bd.dl{background:#2A6FB0}#crmRoot .bd.ok{background:#1B7F3B}
#crmRoot .its{margin:10px 0 8px;padding:0;list-style:none;font-size:13.5px;line-height:1.8}
#crmRoot .its li{border-top:1px dashed var(--line);padding:3px 0;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}
#crmRoot .its .s{color:var(--muted);font-size:12px}
#crmRoot .ph{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}
#crmRoot .cupd{font-size:13px;font-weight:700;padding:7px 12px;border-radius:12px;background:var(--green-soft);color:var(--green-deep);white-space:nowrap}
#crmRoot .cupd.old{background:#FDECEA;color:#A32E1E}
#crmRoot .addr{font-size:13px;font-weight:600;margin-top:3px;color:var(--ink);line-height:1.6}
#crmRoot .ph{align-items:center}
#crmRoot .ph .cpn{min-height:44px;min-width:44px;padding:6px 10px;border-radius:10px;font-size:16px;background:var(--card);color:var(--green-deep);border:1px solid var(--line);margin-inline-start:-2px}
#crmRoot .ph a{display:inline-flex;align-items:center;min-height:44px;padding:6px 14px;border-radius:10px;background:var(--green-soft);color:var(--green-deep);font-weight:700;text-decoration:none;direction:ltr}
#crmRoot .act{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
#crmRoot .act button{min-height:44px;font-size:13.5px;padding:8px 12px}
#crmRoot .act button.r-wa{background:#128C7E}#crmRoot .act button.r-ok{background:#1B7F3B}#crmRoot .act button.r-nr{background:#B0761F}#crmRoot .act button.r-no{background:#7F8C8D}#crmRoot .act button.r-bad{background:#A32E1E}
#crmRoot .last{font-size:12.5px;margin-top:8px;padding:7px 10px;border-radius:10px;background:var(--paper)}
#crmRoot .last.nt{background:#FFF6D6;color:var(--ink)}
#crmRoot .last.win{background:color-mix(in srgb,#1B7F3B 14%,var(--card));color:var(--ink);font-weight:600}
#crmRoot details.msg{margin-top:6px}#crmRoot details.msg summary{cursor:pointer;color:var(--green);font-size:13px;font-weight:700}
#crmRoot details.msg pre{white-space:pre-wrap;font-family:inherit;font-size:13px;background:var(--paper);padding:10px;border-radius:10px;margin:6px 0 0;line-height:1.8}
#crmRoot #crefresh{min-height:44px;padding:8px 14px;font-weight:700}#crmRoot #crefresh:disabled{opacity:.6}
#crmRoot h4.prof,#crmRoot .hn.prof{cursor:pointer}#crmRoot h4.prof:hover,#crmRoot .hn.prof:hover{text-decoration:underline}
#crmRoot .tip{margin-top:8px;padding:9px 11px;border-radius:10px;background:var(--green-soft);color:var(--green-deep);font-size:13px;line-height:1.8}
#crmRoot .more{display:block;margin:12px auto;min-width:200px}
#crmRoot .why{font-size:13px;color:var(--muted);margin:0 0 10px;line-height:1.7}
#crmRoot table{width:100%;border-collapse:collapse;font-size:13px}#crmRoot th,#crmRoot td{padding:8px;border-top:1px solid var(--line);text-align:right}
#crmRoot th{color:var(--muted);font-size:12px}
#crmRoot .tw{overflow-x:auto}
#crmRoot .hc{background:var(--card);border-radius:18px;padding:14px;margin-bottom:10px;box-shadow:var(--shadow)}
#crmRoot .hr{border-top:1px solid var(--line);padding:10px 0}#crmRoot .hr:first-child{border-top:0}
#crmRoot .hn{font-weight:700;font-size:15px}#crmRoot .hs{font-size:12.5px;color:var(--muted);margin-top:2px;line-height:1.7}
#crmRoot .asg{margin-top:8px;font-size:13px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}#crmRoot .asg select{width:auto;min-height:40px;padding:6px 10px}
#crmRoot .bulk{background:var(--card);border-radius:14px;padding:10px;box-shadow:var(--shadow);font-size:13.5px}#crmRoot .bulk select{width:auto;min-height:40px;padding:6px 10px}
#crmRoot .toast{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#0F1B2D;color:#fff;padding:10px 18px;border-radius:12px;z-index:80;font-size:14px}
`;
  document.head.appendChild(s);
}

/* ---------- بيانات ---------- */
async function load() {
  if (LOCAL) { ({ meta: META, cards: CARDS, visits: VIS, log: LOG } = LOCAL); STK = LOCAL.stock || {}; STKN = null; dropSocial(); await loadPrices(); await loadNotes(); return true; }
  const m = await getDoc(doc(DB, 'crm', 'meta'));
  if (!m.exists()) return false;
  META = JSON.parse(m.data().d); const n = m.data().chunks; CARDS = [];
  for (let i = 0; i < n; i++) { const c = await getDoc(doc(DB, 'crm', 'list_' + i)); if (c.exists()) CARDS.push(...JSON.parse(c.data().d)); }
  const v = await getDoc(doc(DB, 'crm', 'visits')); VIS = v.exists() ? JSON.parse(v.data().d) : {};
  try { const s = await getDoc(doc(DB, 'crm', 'stock')); STK = s.exists() ? JSON.parse(s.data().d) : {}; } catch (e) { STK = {}; }
  STKN = null;
  LOG_ALL = false;
  LOG = ROLE === 'emp' && !MY.dev                          // الموظف بيقرا تسجيلاته هو بس (القواعد) — الجهاز المشترك بيقرا الكل
    ? (await getDocs(query(collection(DB, 'crm_log'), where('by', '==', MY.uid)))).docs.map(d => ({ _id: d.id, ...d.data() }))
    /* (9/11) آخر LOG_DAYS بس — الحسابات كلها محتاجة 30 يوم بالكتير، والقراية الكاملة كانت بتكبر كل يوم (حد Firebase المجاني) */
    : await loadAllLog();
  await applyDeleted();
  await loadNoInt();
  LOADED = Date.now();
  await loadClaims();
  await loadPrices();
  await loadNotes();
  dropSocial();
  return true;
}
// (12/11، قراره) عملاء السوشيال في تبويبهم بس — بيتشالوا من كل القوايم التانية (قرّب/اتأخر/بعد عننا). الأرقام اللي فوق بتتحسب من اللي فاضل.
let SOCREM = [];
function dropSocial() { SOCREM = CARDS.filter(c => SOC_RX.test(c.name || '')); CARDS = CARDS.filter(c => !SOC_RX.test(c.name || '')); }
// مين حاطط اسمه على العميل ده (آخر 14 يوم)
function owner(id) {
  const c = CLAIM[id];
  return c && c.at >= addDays(today(), -CLAIM_DAYS) ? c : null;
}
// الجهاز المشترك (crm): uid واحد للكل فالملكية بالاسم؛ حساب الموظف الفردي بالـ uid
const isMe = o => !!o && (MY.dev ? enName(o.name) === enName(MY.name) : o.uid === MY.uid);
const mine = id => isMe(owner(id));
const SNAP = ['id', 'name', 'phones', 'status', 'grp', 'items', 'due', 'late', 'visit', 'leak', 'monthly', 'deliv', 'area', 'msg', 'camp', 'last', 'v90', 'tk', 'cond'];
async function claim(id) {
  const c = cardFor(id), snap = {}; SNAP.forEach(k => { if (c[k] !== undefined) snap[k] = c[k]; });
  const rec = { uid: MY.uid, name: MY.name, at: today(), d: JSON.stringify(snap) };
  if (!LOCAL) await setDoc(doc(DB, 'crm_claim', String(id)), { ...rec, ts: serverTimestamp() });
  CLAIM[id] = rec; claimCacheSave();
}
async function unclaim(id) {
  if (!LOCAL) await deleteDoc(doc(DB, 'crm_claim', String(id)));
  delete CLAIM[id]; claimCacheSave();
}
/* (31/12، حصة Firebase) «أنا هتابعه» تدريجي: أول فتحة في اليوم بتقرا القايمة كلها (~600 مستند)، وبعدها الجديد بس (ts).
   الاسم اللي اتشال من جهاز تاني بيختفي هنا تاني يوم (مع القراية الكاملة). */
const CLMC_KEY = 'crm_claim_cache_v1';
let CLMC = { fullDay: '', sync: '' };
const claimCacheSave = () => { if (LOCAL) return; try { localStorage.setItem(CLMC_KEY, JSON.stringify({ u: logUid(), ...CLMC, map: CLAIM })); } catch (e) { /* الكاش اختياري */ } };
async function loadClaims() {
  let c = null; try { c = JSON.parse(localStorage.getItem(CLMC_KEY) || 'null'); } catch (e) {}
  const ok = !!(c && c.u && c.u === logUid() && c.fullDay === today() && c.sync && c.map);
  const cut = addDays(today(), -CLAIM_DAYS), started = new Date().toISOString();
  const snap = await getDocs(query(collection(DB, 'crm_claim'), ok ? where('ts', '>', new Date(new Date(c.sync).getTime() - LOGC_OVERLAP)) : where('at', '>=', cut)));
  const map = ok ? c.map : {};
  snap.docs.forEach(d => { const { ts, ...rec } = d.data(); map[d.id] = rec; });
  Object.keys(map).forEach(id => { if (!(map[id].at >= cut)) delete map[id]; });
  CLAIM = map;
  const offline = snap.metadata.fromCache;                     // قراية من كاش الجهاز: العلامة متتقدمش
  CLMC = ok ? { fullDay: c.fullDay, sync: offline ? c.sync : started } : { fullDay: offline ? '' : today(), sync: offline ? '' : started };
  claimCacheSave();
}
/* (27/11 → 7/12) كاش سجل التواصل للأدمن/المشاهد/الجهاز المشترك: بيقرا سجل كل الموظفين (مستند لكل تواصل — 800+ مستند دلوقتي).
   (7/12، حصة Firebase) كاش **تدريجي** في الجهاز (localStorage): أول فتحة في اليوم بتقرا السجل كله، والفتحات اللي بعدها بتقرا **الجديد بس**
   (`at` بعد آخر واحد معانا − 10 دقايق تداخل، ونشيل المكرر بالـ id). التواصل اللي اتمسح من جهاز تاني بيختفي عندنا بكرة (القراية الكاملة اليومية).
   وبيتحدّث محلياً مع كل تسجيل/مسح. */
// (27/12) التسجيلات القديمة باسمه العربي تتحسب على الاسم الإنجليزي
const enName = n => String(n || '').trim() === 'أحمد طارق' ? 'AHMED TAREK' : /^(د\.?\s*)?محمد وجيه$/.test(String(n || '').trim()) ? 'WAGEH' : n;
const enWho = rows => { rows.forEach(r => { r.byName = enName(r.byName); }); return rows; };
const LOGC_KEY = 'crm_log_cache_v2', LOGC_OVERLAP = 2 * 36e5;
let LOG_ALL = false, LOGC = { fullDay: '' };   // LOG_ALL = السجل اللي في الذاكرة هو سجل الكل (مش سجل موظف واحد)
const logUid = () => { try { const u = getAuth(getApp()).currentUser; return (u && u.uid) || ''; } catch (e) { return ''; } };
// (29/12) «الجديد» = من آخر مرة **سحبنا من السيرفر** — مش من آخر تسجيل عندنا: تسجيلنا إحنا كان بيقدّم العلامة فيتسقط شغل الأجهزة التانية.
// الكاش القديم (من غير وقت سحب) بيرجع من يوم قبل آخر قراية كاملة، فالناقص بيتسحب لوحده.
const sinceOf = (syncAt, fullDay) => new Date(syncAt ? new Date(syncAt).getTime() - LOGC_OVERLAP : new Date(fullDay + 'T00:00:00').getTime() - 864e5).toISOString();
const logCacheSave = () => { if (!LOG_ALL) return; try { localStorage.setItem(LOGC_KEY, JSON.stringify({ u: logUid(), days: LOG_DAYS, fullDay: LOGC.fullDay, syncAt: LOGC.syncAt, rows: LOG })); } catch (e) { /* الكاش اختياري */ } };
async function loadAllLog() {
  const cut = addDays(today(), -LOG_DAYS), uid = logUid();
  let c = null; try { c = JSON.parse(localStorage.getItem(LOGC_KEY) || 'null'); } catch (e) {}
  const ok = !!(c && c.u && c.u === uid && c.days === LOG_DAYS && c.fullDay >= addDays(today(), -6) && Array.isArray(c.rows));
  const started = new Date().toISOString();   // لو القراية جت من كاش الجهاز (أوفلاين) العلامة متتقدمش
  let rows;
  if (ok) {                                                    // تدريجي: الجديد بس
    const snap = await getDocs(query(collection(DB, 'crm_log'), where('at', '>', sinceOf(c.syncAt, c.fullDay))));
    const fresh = snap.docs.map(d => ({ _id: d.id, ...d.data() }));
    const byId = new Map(c.rows.map(r => [r._id, r])); fresh.forEach(r => byId.set(r._id, r));
    rows = [...byId.values()].filter(r => r.day >= cut);
    LOGC = { fullDay: c.fullDay, syncAt: snap.metadata.fromCache ? c.syncAt : started };
  } else {                                                     // (19/12) قراية كاملة مرة في الأسبوع بس
    const snap = await getDocs(query(collection(DB, 'crm_log'), where('day', '>=', cut)));
    rows = snap.docs.map(d => ({ _id: d.id, ...d.data() }));
    LOGC = snap.metadata.fromCache ? { fullDay: '' } : { fullDay: today(), syncAt: started };
  }
  LOG_ALL = true; LOG = enWho(rows); logCacheSave();
  return rows;
}
/* (29/12) المسح كان بيفضل ظاهر على الأجهزة التانية لحد أسبوع (القراية التدريجية بتجيب الجديد بس) — بنسجّل رقم الممسوح في crm/dellog وكل جهاز بيشيله */
async function applyDeleted() {
  try {
    const d = await getDoc(doc(DB, 'crm', 'dellog')); if (!d.exists()) return;
    const gone = new Set(JSON.parse(d.data().d).map(x => x[0]));
    LOG = LOG.filter(x => !gone.has(x._id)); NOINT_OLD = NOINT_OLD.filter(x => !gone.has(x._id)); logCacheSave();
  } catch (e) { /* مش أساسي */ }
}
async function loadNoInt() {
  try {
    const w = [where('result', '==', 'مش مهتم')];
    if (ROLE === 'emp' && !MY.dev) w.push(where('by', '==', MY.uid));
    NOINT_OLD = (await getDocs(query(collection(DB, 'crm_log'), ...w))).docs.map(d => ({ _id: d.id, ...d.data() }));
  } catch (e) { NOINT_OLD = []; }
}
// «مش مهتم» خلال 90 يوم ومفيش بعدها «اتكلمنا» ← بيرجّع تاريخ رجوعه، وإلا ''
function noInt(id) {
  const L = logsOf(+id), seen = new Set(L.map(x => x._id));
  const all = L.concat(NOINT_OLD.filter(x => x.cust === +id && !seen.has(x._id)));
  const n = all.filter(x => x.result === 'مش مهتم' && x.day > addDays(today(), -NOINT_DAYS)).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
  return n && !all.some(x => x.result === 'تم' && String(x.at) > String(n.at)) ? addDays(n.day, NOINT_DAYS) : '';
}
// أهم 70: اتبعتله العرض ده فعلاً (مش أي تواصل). «مردش» بيرجع بعد يومين
const topSent = id => logsOf(+id).some(x => x.list === TOP_LIST && (x.result !== 'مردش' || x.day > addDays(today(), -RETRY_NR)));
async function saveLog(rec) {
  if (LOCAL) { rec._id = 'L' + Date.now(); LOG.push(rec); return; }
  const r = await addDoc(collection(DB, 'crm_log'), rec); rec._id = r.id; LOG.push(rec); logCacheSave();
}
async function delLog(id) {
  if (!LOCAL) await deleteDoc(doc(DB, 'crm_log', id));
  LOG = LOG.filter(x => x._id !== id); NOINT_OLD = NOINT_OLD.filter(x => x._id !== id); logCacheSave();
  if (LOCAL) return;
  try {
    const d = await getDoc(doc(DB, 'crm', 'dellog')), cut = addDays(today(), -LOG_DAYS - 7);
    const list = (d.exists() ? JSON.parse(d.data().d) : []).filter(x => x[1] >= cut);
    list.push([id, today()]);
    await setDoc(doc(DB, 'crm', 'dellog'), { d: JSON.stringify(list) });
  } catch (e) { /* المسح نفسه تم */ }
}

// علامة d/D في اسم العميل = ليه خصم عندنا (مش متسجل في السيستم، في الاسم بس): "علاء d" · "D MANAR" · "*Dايمان"
const hasDisc = n => /(^|[^A-Za-zء-ي])[dD](?![A-Za-z])/.test(n) || /^\*?\s*[dD](?=[ء-ي])/.test(n);
const logsOf = id => LOG.filter(x => x.cust === id).sort((a, b) => String(b.at).localeCompare(String(a.at)));
// اشترى بعد التواصل: أول فاتورة من يوم التواصل لحد 14 يوم بعده
function boughtAfter(rec) {
  const v = VIS[String(rec.cust)] || [], end = addDays(rec.day, WINDOW);
  const hit = v.filter(([d]) => d >= rec.day && d <= end);
  return hit.length ? { day: hit[0][0], amt: hit.reduce((a, x) => a + x[1], 0), sameOnly: hit.every(x => x[0] === rec.day) } : null;   // sameOnly: كل المشتريات في يوم المكالمة نفسه (الفاتورة من غير ساعة)
}
/* (18/11، طلبه) «فكّرني»: لو آخر تواصل فيه remind (تاريخ) العميل بيختفي لحد التاريخ ده وبعدين بيرجع أول القايمة بعلامة ⏰ */
const TIPSENT = {};      // (18/11) آخر نصيحة اتنسخت لكل عميل في الجلسة دي — بتتسجل مع نتيجة التواصل علشان نقيس أثرها
const remindDue = c => { const L = logsOf(c.id)[0]; return !!(L && L.remind && L.remind <= today()); };
function contactedRecently(c) {
  if (noInt(c.id)) return true;
  const L = logsOf(c.id)[0]; if (!L) return false;
  if (L.remind) return L.remind > today();
  if (L.result === 'مردش') return L.day > addDays(today(), -RETRY_NR);
  return L.day > addDays(today(), -WINDOW);
}

/* ---------- عرض ---------- */
function shell() {
  ROOT.innerHTML = `
  <div class="card" style="margin-bottom:12px"><div class="hdr" style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center">
    <div><h2 style="margin:0">متابعة العملاء</h2><p class="sub" id="cmeta" style="margin:4px 0 0"></p></div>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><div id="cupd" class="cupd"></div>
      ${ROLE === 'admin' || ROLE === 'emp' ? '<button type="button" class="ghost" id="crefresh">🔄 تحديث</button>' : ''}</div>
    <div class="meta" id="cstat" style="width:100%;margin-top:6px">يتحدّث لوحده الساعة 12 ظهراً · 5 مساءً · 8 مساءً${ROLE === 'admin' || ROLE === 'emp' ? ' — أو دوس «تحديث» لو عايز أحدث أرقام (بياخد ~5 دقايق).' : '.'}</div>
  </div></div>
  <div class="ck" id="ckpi"></div>
  <div class="cbar" id="cbar"></div>
  <div id="cbody"></div>`;
}
function kpis() {
  if (ROLE === 'emp') {                                   // عدّاد الموظف: تسجيلاته هو بس — كلّم كام عميل (النهارده / 7 / 30 يوم)
    const mineLog = LOG.filter(x => x.byName === MY.name), cnt = d => new Set(results(d, mineLog).recs.map(x => x.cust)).size;
    const R7 = results(7, mineLog), ok7 = R7.recs.filter(x => x.result === 'تم').length;
    $('#ckpi', ROOT).innerHTML = `
      <div><div class="l">كلّمت النهارده</div><div class="v">${N(cnt(0))}</div><div class="l">عميل</div></div>
      <div><div class="l">آخر 7 أيام</div><div class="v">${N(cnt(7))}</div><div class="l">عميل · اتكلمت مع ${N(ok7)}</div></div>
      <div><div class="l">آخر 30 يوم</div><div class="v">${N(cnt(30))}</div><div class="l">عميل</div></div>
      <div style="border-color:#1B7F3B"><div class="l">اشتروا بعد ما كلّمتهم (7 أيام)</div><div class="v">${N(R7.won.length)}</div><div class="l">${M(R7.rev)}</div></div>`;
    $('#cmeta', ROOT).textContent = `حط اسمك على العميل اللي هتكلمه — بيختفي من قوايم زمايلك ${CLAIM_DAYS} يوم.`; return; }
  // الأرقام من القوايم اللي فاضلة بعد فصل السوشيال (مش من ملخص السيرفر)
  const n = {}, v = {}, wk = results(7);
  for (const c of CARDS) { n[c.status] = (n[c.status] || 0) + 1; v[c.status] = (v[c.status] || 0) + (c.monthly || 0); }
  const tracked = (META.tracked || 0) - SOCREM.filter(c => c.status !== 'بعد').length;
  $('#ckpi', ROOT).innerHTML = `
    <div><div class="l">عملاء متابعين</div><div class="v">${N(tracked)}</div></div>
    <div style="border-color:#2A6FB0"><div class="l">ميعادهم قرّب</div><div class="v">${N(n['قرّب'])}</div><div class="l">${M(v['قرّب'])}/شهر</div></div>
    <div style="border-color:#B0761F"><div class="l">اتأخروا</div><div class="v">${N(n['اتأخر'])}</div><div class="l">${M(v['اتأخر'])}/شهر</div></div>
    <div style="border-color:#1B7F3B"><div class="l">اشتروا بعد التواصل (7 أيام)</div><div class="v">${N(wk.won.length)}</div><div class="l">${M(wk.rev)}</div></div>`;
  $('#cmeta', ROOT).textContent = `آخر تحديث من السيرفر: ${META.at || '—'} · الأرقام على مشتريات لحد ${D(META.ref)}`;
}
const campBtns = () => `<button class="${ST.tab === 'baby' ? 'on' : ''}" data-tab="baby">🍼 حفاضات ولبن</button><button class="${ST.tab === 'soc' ? 'on' : ''}" data-tab="soc">📣 عملاء السوشيال</button><button class="${ST.tab === 'vit' ? 'on' : ''}" data-tab="vit">💊 فيتامينات</button><button class="${ST.tab === 'ivz' ? 'on' : ''}" data-tab="ivz">🎁 عرض الإيفرزين</button><button class="${ST.tab === 'top' ? 'on' : ''}" data-tab="top">⭐ أهم 100 عميل</button><button class="${ST.tab === 'price' ? 'on' : ''}" data-tab="price">💰 أسعار اتغيرت${PR.rows ? `<span class="n">${priceRows().length}</span>` : ''}</button>`;
const todayBtn = () => `<button class="${ST.tab === 'today' ? 'on' : ''}" data-tab="today">🎯 هدف اليوم<span class="n">${todayDone()}${ROLE === 'emp' ? '/' + DAILY_TARGET : ''}</span></button>`;
function bar() {
  const cnt = s => CARDS.filter(c => c.status === s && !(ST.hideDone && contactedRecently(c)) && !(ROLE === 'emp' && owner(c.id))).length;
  if (ROLE === 'emp') {
    const n = myCards().filter(c => !contactedRecently(c)).length;
    $('#cbar', ROOT).innerHTML = todayBtn() + `<button class="${ST.tab === 'mine' ? 'on' : ''}" data-tab="mine">👤 عملائي<span class="n">${n}</span></button>`
      + LISTS.map(([k, t]) => `<button class="${ST.tab === k ? 'on' : ''}" data-tab="${k}">${t}<span class="n">${cnt(k)}</span></button>`).join('')
      + campBtns() + `${custBtn()}<button class="${ST.tab === 'find' ? 'on' : ''}" data-tab="find">🔎 بحث بصنف</button>`;
    $('#cbar', ROOT).querySelectorAll('button').forEach(b => b.onclick = () => { ST.tab = b.dataset.tab; ST.shown = 40; render(); });
    return;
  }
  $('#cbar', ROOT).innerHTML = todayBtn() + LISTS.map(([k, t]) => `<button class="${ST.tab === k ? 'on' : ''}" data-tab="${k}">${t}<span class="n">${cnt(k)}</span></button>`).join('')
    + campBtns()
    + `${custBtn()}<button class="${ST.tab === 'find' ? 'on' : ''}" data-tab="find">🔎 بحث بصنف</button>`
    + `<button class="${ST.tab === 'res' ? 'on' : ''}" data-tab="res">📈 النتايج</button>`
    + `<button class="${ST.tab === 'log' ? 'on' : ''}" data-tab="log">🗂️ سجل التواصل<span class="n">${LOG.length}</span></button>`;
  $('#cbar', ROOT).querySelectorAll('button').forEach(b => b.onclick = () => { ST.tab = b.dataset.tab; ST.shown = 40; render(); });
}
function filtered() {
  const q = ST.q.trim().toLowerCase();
  return CARDS.filter(c => c.status === ST.tab
    && !(ROLE === 'emp' && owner(c.id))                   // الموظف: اللي عليه اسم (بتاعه أو بتاع زميله) مش في القايمة
    && (!ST.grp || c.grp.includes(ST.grp))
    && !(ST.hideDone && contactedRecently(c))
    && (!q || c.name.toLowerCase().includes(q) || c.phones.join(' ').includes(q) || c.items.some(i => String(i[0]).toLowerCase().includes(q))));
}
// (12/11، طلبه) «ا/» قبل اسم العميل في كل الرسايل. رسايل القوايم الأساسية جاية جاهزة من السيرفر فبنظبطها هنا؛
// اللي اسمه دكتور/د. أو فيه «ا/» أصلاً أو «حضرتك» (من غير اسم) بيتساب زي ما هو.
/* (18/11، طلبه) رسالة التذكير: مختصرة وودودة، والنصيحة جواها (هادية ووديّة) — وزرار «🔄 غيّر النصيحة» و«🚫 من غير نصيحة» جنب نسخ الرسالة.
   رسايل القوايم الأساسية بتتبني هنا (مش من السيرفر)، ورسايل تبويبات الحملات (حفاضات/فيتامينات/سوشيال) بتتبني في تبويباتها. */
const TIPSHIFT = {}, NOTIP = {};
/* النصايح: اتوقفت 11/12 للمراجعة ورجعت 26/12 (قراره «رجّعها كلها»). للإيقاف: TIPS_ON = false */
const TIPS_ON = true;
const tipFor = c => { if (!TIPS_ON) return null; const k = tkOf(c); return !k || NOTIP[c.id] ? null : pickTip(c.id, k, TIPSHIFT[c.id] || 0); };
const withTip = (c, base) => { const x = tipFor(c); return x ? `${base}\n\n💡 حبينا نشاركك معلومة بسيطة تفيد حضرتك:\n${x.t}\n${x.q}` : base; };
const itemsPhrase = c => {
  const L = (c.items || []).slice(0, 3).map(i => nm(String(i[0]).replace(/\s*\(آخر مرة:.*?\)/, ''))).filter(Boolean);
  return { txt: L.length > 2 ? `${L[0]} و${L[1]} وغيرهم` : L.join(' و'), many: L.length > 1 };
};
/* (23/11، طلبه) اسم اللبن ونوع الحفاضات الفعلي لازم يبان في أي رسالة متابعة: الكارت بيجيب «حفاضات (آخر مرة: MOLFIX ...)» و«لبن/أغذية أطفال (آخر مرة: NAN ...)» ← بنطلّع الاسم اللي جوه */
function babyNames(c) {
  const labels = (c.items || []).map(i => String(i[0])), inner = l => nm((/\(آخر مرة:\s*(.*?)\)\s*$/.exec(l) || [])[1] || '');
  const raw = k => labels.filter(l => !/^(حفاضات|لبن)/.test(l) && kindOf(l) === k).map(l => nm(l));   // كروت «بعد عننا»: الأصناف أسماء خام (NAN 3 400GM MILK)
  return { d: [...labels.filter(l => /^حفاضات/.test(l)).map(inner), ...raw('d')].filter(Boolean), m: [...labels.filter(l => /^لبن/.test(l)).map(inner), ...raw('m')].filter(Boolean) };
}
function friendlyMsg(c) {
  const n = greetA(c.name), hi = n === 'حضرتك' ? '' : ' ' + n, g = c.grp || [], bn = babyNames(c);
  if (c.status === 'بعد' || g[0] === 'lapsed') {
    const had = [bn.d.length ? 'حفاضات ' + bn.d[0] : '', bn.m.length ? 'لبن ' + bn.m[0] : ''].filter(Boolean).join(' و');
    return `السلام عليكم ورحمة الله${hi} 🌿\nمعاك صيدلية د. أنس نحيلة 💚\n${had ? `كنت بتاخد عندنا ${had}، ومتوفرين لو محتاجه.\n` : ''}حبينا نطمّن على حضرتك، ولو عندك أي استفسار عن دواء أو منتج أو سعر ابعتلنا في أي وقت — إحنا موجودين 24 ساعة ونوصّل لحد باب بيتك.`;
  }
  // (19/11، طلبه) عميل بياخد حفاضات/لبن + علاج شهري (مثلاً طارق شعبان): الرسالة بتجمع الاتنين مش الحفاضات بس
  const head = `أهلاً${hi} 🌿
معاك صيدلية أنس نحيلة، بنطمن على حضرتك`;
  const late = c.status === 'اتأخر', hasD = g.includes('diaper'), hasM = g.includes('milk'), hasA = g.includes('adult');
  const L = (c.items || []).map(i => String(i[0])).filter(l => !/^(حفاضات|لبن)/.test(l)).slice(0, 3).map(l => nm(l.replace(/\s*\(آخر مرة:.*?\)/, ''))).filter(Boolean);
  const parts = [], dn = bn.d.slice();
  if (hasD) parts.push(dn.length ? `حفاضات ${dn.shift()}` : 'الحفاضات');
  if (hasA) parts.push(dn.length ? `حفاضات كبار ${dn.shift()}` : 'مستلزمات كبار السن');
  if (hasM) parts.push(bn.m.length ? `لبن ${bn.m[0]}` : 'اللبن');
  const others = L.length > 2 ? [`${L[0]} و${L[1]} وغيرهم`] : L;
  const all = [...parts, ...others];
  const what = all.length > 2 ? `${all[0]} و${all[1]} وغيرهم` : all.join(' و') || (g.includes('cosmo') ? 'المنتج' : 'الدوا');
  const plural = all.length > 1 || hasD;                  // الحفاضات/أكتر من صنف ← جمع
  const baby = hasD || hasM, mixed = baby && others.length > 0;
  const verb = late ? (plural ? 'ممكن يكونوا خلصوا' : 'ممكن يكون خلص') : (plural ? 'قربوا يخلصوا' : 'قرّب يخلص');
  const avail = plural ? (late ? 'لو محتاجينهم متوفرين عندنا' : 'متوفرين عندنا') : (late ? 'لو محتاجه متوفر عندنا' : 'متوفر عندنا');
  const sizes = hasD && !mixed ? ' بكل المقاسات' : '';
  return `${head}${baby ? ' وعلى البيبي' : ''} 💚\nلاحظنا إن ${what} ${verb} — ${avail}${sizes}، ونوصّل${plural ? 'هم' : 'ه'} لحد باب بيتك لو تحب.`;
}
const baseMsg = c => c.camp ? String(c.msg || '') : friendlyMsg(c);
/* (11/12، طلبه) لينك الموقع في آخر كل رسالة متابعة: «لمتابعة أقوى العروض والخصومات». بيتضاف مرة واحدة بس (لو الرسالة فيها اللينك أصلاً مبيتكررش).
   رسايل واتساب المعتمدة من ميتا (whatsapp.js) مش بتتغير من هنا — قوالب. */
const SITE_LINE = '🌐 لمتابعة أقوى العروض والخصومات: www.anasnehila.com';
const addSite = m => /anasnehila\.com/.test(m) ? m : `${m}\n\n${SITE_LINE}`;
/* (11/12، طلبه) رسايل بتشجّع على الاستفسار: سطر «عندك أي استفسار؟ صيدلي متخصص هيرد عليك فوراً» قبل المعلومة (لو الرسالة فيها «استفسار» أصلاً مبيتكررش) */
const ASK_LINE = 'عندك أي استفسار؟ ابعتلنا وصيدلي متخصص هيرد عليك فوراً 💬';
const addAsk = m => /استفسار/.test(m) ? m : `${m}\n${ASK_LINE}`;
/* (28/12، طلبه) لينك كوميونيتي الواتساب (012) في آخر كل رسالة متابعة — كمان رسايل العروض (إيفرزين/الأعلى). مرة واحدة بس. */
const COMM_LINE = '📢 ولو تحب توصلك عروضنا أول بأول، انضم لمجتمعنا على واتساب 👇\nhttps://chat.whatsapp.com/DJ3ycZRVnpiHuI4J1g0gp0';
const addComm = m => /chat\.whatsapp\.com/.test(m) ? m : `${m}\n\n${COMM_LINE}`;
const msgOf = c => addComm(c.camp === 'ivz' || c.camp === 'top' ? String(c.msg || '') : socFix(c, addSite(withTip(c, addAsk(baseMsg(c))))));   // رسالة العرض بالنص المعتمد
function refreshMsg(id, el) {                              // بعد تغيير النصيحة: نحدّث نص الرسالة في الكارت ونفتحه
  const card = el.closest('.cc'), c = cardFor(id), d = card && card.querySelector('details.msg'); if (!d) return;
  d.querySelector('pre').textContent = msgOf(c); d.open = true;
}
/* (17/11، طلبه) أي رسالة لعميل «سوشيال»: سطر الخصم بخط عريض في أول الرسالة + لينك الموقع (www). بيتظبط هنا علشان يغطي كمان الكروت المحجوزة قبل كده. */
const SOC_LINE = '*🔥 يوجد خصومات على العلاج الشهري تصل لـ 15% 🔥*';
function socFix(c, m) {
  if (!SOC_RX.test(c.name || '')) return m;
  if (!m.includes('15%')) { const L = m.split('\n'); L.splice(Math.min(1, L.length), 0, SOC_LINE); m = L.join('\n'); }
  m = m.replace(/(?<!www\.)anasnehila\.com/g, 'www.anasnehila.com');
  return /anasnehila\.com/.test(m) ? m : m + '\n🌐 www.anasnehila.com';
}
const greetA = n => { const g = greet(n); return g === 'حضرتك' ? g : (/^(ا\/|د[./\s]|دكتور|dr\b)/i.test(g) ? g : 'ا/ ' + g); };
/* (17/11، طلبه) النصيحة في أي تبويب ومع أي عميل بيشتري حفاضات / لبن / فيتامينات (من مجموعات الكارت وأصنافه، أو من مشترياته لو كارت حملة) */
function tkFromCard(c) {
  // (18/11) من مجموعة الكارت ومن أسماء الأصناف نفسها (كروت «بعد عننا/كان بيشتري وبطّل» مجموعتها lapsed ومفيهاش diaper/milk)
  const g = c.grp || [], names = (c.items || []).map(i => String(i[0])), ks = names.map(kindOf);
  return (g.includes('diaper') || ks.includes('d') ? 'd' : '') + (g.includes('milk') || ks.includes('m') ? 'm' : '') + (names.some(n => VIT_RX.test(n)) ? 'v' : '') + (c.cond || '');   // (7/12) cond من السيرفر: s سكر · p ضغط · c كوليسترول
}
const tkOf = c => c.tk || tkFromCard(c);
function tkOfCust(id) {
  histIndex(); const lim = addDays(today(), -365); let d = '', m = '', v = '';
  for (const x of BYC[id] || []) { if (x[1] < lim) continue; if (x[2] === 'd') d = 'd'; if (x[2] === 'm') m = 'm'; if (VIT_RX.test(x[0])) v = 'v'; }
  return d + m + v;
}
function card(c) {
  const g = GRP[c.grp[0]] || GRP.med, L = logsOf(c.id)[0], won = L && boughtAfter(L), edit = ROLE === 'admin' || ROLE === 'emp';
  const ow = owner(c.id), me = ROLE === 'emp' && isMe(ow);
  const when = c.camp ? `🛒 آخر ${c.camp === 'soc' ? 'زيارة' : 'شراء'} من ${days(ago(c.last))}` : c.status === 'قرّب' ? (c.late === 0 ? '⏰ محتاج يشتري النهارده' : `⏰ محتاج يشتري بعد ${days(-c.late)}`)
             : c.status === 'اتأخر' ? `⚠️ كان المفروض يشتري من ${days(c.late)}` : `💔 مجاش الصيدلية من ${days(c.visit || c.late)}`;
  const seen = c.visit == null ? '' : c.visit === 0 ? '🛒 جه الصيدلية النهارده' : `🛒 آخر مرة جه الصيدلية: من ${days(c.visit)}`;
  const its = c.items.map(([lb, ev, src, dose, due, lk]) => ev == null ? `<li><span>${esc(lb)}${stk(lb)}</span><span class="s">${esc(src)} · آخر مرة ${String(due).slice(0, 10).split('-').reverse().map(Number).join('/')}</span></li>` : `<li><span>${esc(lb)}${lk ? ' <span class="bd lk">من برا؟</span>' : ''}${stk(lb)}</span>
      <span class="s">كل ${ev} يوم (${esc(src)})${src === 'عادته' && dose ? ` · الجرعة ${dose}` : ''} · <b>يخلص حوالي ${D(due)}</b></span></li>`).join('');
  const last = L ? `<div class="last ${won ? 'win' : ''}">${won ? `✅ اشترى بعد التواصل: ${M(won.amt)} يوم ${D(won.day)} — ` : ''}
      آخر تواصل: ${esc(L.result)} يوم ${D(L.day)}${L.byName ? ' (' + esc(L.byName) + ')' : ''}${L.note ? ' — ' + esc(L.note) : ''}</div>` : '';
  const no = noInt(c.id);
  return `<div class="cc ${(c.camp === 'top' ? no || topSent(c.id) : contactedRecently(c)) ? 'done' : ''}" style="--g:${g[1]}" data-id="${c.id}">
    <div class="top"><div><h4 class="prof" data-prof="${c.id}" title="ملف العميل">${esc(nm(c.name))} <span class="meta">ⓘ</span></h4>
      <div class="meta">${c.grp.map(x => `<span class="bd" style="background:${(GRP[x] || GRP.med)[1]}">${(GRP[x] || GRP.med)[0]}</span>`).join('')}
        ${c.deliv ? '<span class="bd dl">عميل توصيل</span>' : ''}${hasDisc(c.name) ? '<span class="bd" style="background:#C2417A">عميل خصم</span>' : ''}${c.leak ? '<span class="bd lk">غالباً بيجيب جزء من برا</span>' : ''}
        <div class="when">${when}</div>${no ? `<div class="when" style="color:#B91C1C">🙅 مش مهتم — متبعتلوش لحد ${D(no)}</div>` : ''}${remindDue(c) ? `<div class="when" style="color:#B0761F">⏰ فكّرني النهارده${(logsOf(c.id)[0] || {}).note ? ' — ' + esc(logsOf(c.id)[0].note) : ''}</div>` : ''}${c.status !== 'بعد' && seen ? `<div>${seen}</div>` : ''}${c.area && c.area !== 'مش متسجل' ? `<div>📍 ${esc(c.area)}</div>` : ''}</div></div>
      ${c.camp ? (c.v90 ? `<div class="val">${M(c.v90)}<div class="meta" style="text-align:left">${c.camp === 'top' ? 'في السنة' : 'آخر 90 يوم'}</div></div>` : '')
        : `<div class="val">${M(c.monthly)}<div class="meta" style="text-align:left">${c.grp[0] === 'lapsed' ? 'كان بيدفع في الشهر' : 'في الشهر'}</div></div>`}</div>
    <ul class="its">${its}</ul>
    <div class="ph">${c.phones.length ? c.phones.map(phBtn).join('') : '<span class="meta">مفيش رقم متسجل</span>'}</div>
    <details class="msg"><summary>الرسالة</summary><pre>${esc(msgOf(c))}</pre></details>
    <div class="act"><button class="ghost" data-copy="${c.id}">📋 نسخ الرسالة</button>${c.camp === 'top' ? topImgBtn() : ''}${noteBtn(c.id)}
      ${TIPS_ON && tkOf(c) ? `<button class="ghost" data-newtip="${c.id}">🔄 غيّر النصيحة</button><button class="ghost" data-notip="${c.id}">${NOTIP[c.id] ? '💡 بنصيحة' : '🚫 من غير نصيحة'}</button>` : ''}
      ${ROLE === 'emp' && !ow ? `<button data-claim="${c.id}">✋ أنا هتابعه</button>` : ''}
      ${edit && (ROLE !== 'emp' || me || c.camp === 'top') ? RES.map(([k, t, cl]) => `<button class="r-${cl}" data-res="${k}" data-id="${c.id}">${t}</button>`).join('') : ''}</div>
    ${ow ? `<div class="asg">👤 ${me ? 'معاك' : `مع <b>${esc(ow.name)}</b>`} من ${ow.at === today() ? 'النهارده' : D(ow.at)}
        ${ROLE === 'admin' || me ? `<button class="ghost sm" data-unclaim="${c.id}">${me ? 'سيبه لحد تاني' : 'شيل الاسم'}</button>` : ''}</div>` : ''}
    ${last}${noteBox(c.id)}</div>`;
}
function listView() {
  const L = LISTS.find(x => x[0] === ST.tab), rows = filtered();
  const grps = Object.entries(GRP).map(([k, [t]]) => `<button class="chip ${ST.grp === k ? 'on' : ''}" data-grp="${k}">${t}</button>`).join('');
  $('#cbody', ROOT).innerHTML = `<p class="why"><b>${L[1]}</b> — ${L[2]}. مترتبين بقيمة العميل في الشهر.</p>
    <div class="ctl"><input type="search" id="cq" placeholder="دوّر في القايمة دي: اسم العميل أو التليفون أو الصنف" value="${esc(ST.q)}"></div>
    <div class="ctl chips"><button class="chip ${!ST.grp ? 'on' : ''}" data-grp="">الكل</button>${grps}</div>
    <div id="clist">${rows.slice(0, ST.shown).map(card).join('') || '<div class="banner">مفيش حد في القايمة دي بالفلاتر دي.</div>'}</div>
    ${rows.length > ST.shown ? `<button class="ghost more" id="cmore">عرض المزيد (${rows.length - ST.shown})</button>` : ''}`;
  const b = $('#cbody', ROOT);
  $('#cq', b).oninput = e => { ST.q = e.target.value; ST.shown = 40; const p = e.target.selectionStart; listView(); const i = $('#cq', ROOT); i.focus(); i.setSelectionRange(p, p); };
  b.querySelectorAll('[data-grp]').forEach(x => x.onclick = () => { ST.grp = x.dataset.grp; ST.shown = 40; listView(); });
  if ($('#cmore', b)) $('#cmore', b).onclick = () => { ST.shown += 40; listView(); };
  hooks(b);
}
// رقم التليفون + زرار نسخ جنبه
const phBtn = p => `<a href="tel:${p}">📞 ${p}</a><button type="button" class="ghost cpn" data-cpn="${p}" aria-label="نسخ الرقم" title="نسخ الرقم">📋</button>`;
const wireCpn = b => b.querySelectorAll('[data-cpn]').forEach(x => x.onclick = () => copy(x.dataset.cpn, 'الرقم اتنسخ ✓'));
// أزرار الكارت (القوايم + عملائي)
function hooks(b) {
  b.querySelectorAll('[data-prof]').forEach(x => x.onclick = () => openProfile(+x.dataset.prof));
  b.querySelectorAll('[data-img]').forEach(x => x.onclick = copyImg);
  b.querySelectorAll('[data-copy]').forEach(x => x.onclick = () => { const c = cardFor(+x.dataset.copy), t = tipFor(c); if (t) TIPSENT[c.id] = t.id; else delete TIPSENT[c.id]; copy(msgOf(c)); });
  b.querySelectorAll('[data-newtip]').forEach(x => x.onclick = () => { const id = +x.dataset.newtip; TIPSHIFT[id] = (TIPSHIFT[id] || 0) + 1; delete NOTIP[id]; refreshMsg(id, x);
    const nb = x.parentElement.querySelector('[data-notip]'); if (nb) nb.textContent = '🚫 من غير نصيحة'; });
  b.querySelectorAll('[data-notip]').forEach(x => x.onclick = () => { const id = +x.dataset.notip; NOTIP[id] = !NOTIP[id]; x.textContent = NOTIP[id] ? '💡 بنصيحة' : '🚫 من غير نصيحة'; refreshMsg(id, x); });
  // على الكمبيوتر مفيش تليفون يتصل: الدوسة على الرقم بتنسخه بدل ما تفتح برنامج اتصال
  if (!matchMedia('(pointer:coarse)').matches) b.querySelectorAll('.ph a').forEach(x => x.onclick = e => { e.preventDefault(); copy(x.href.replace('tel:', ''), 'الرقم اتنسخ ✓'); });
  wireCpn(b); wireNotes(b);
  b.querySelectorAll('[data-res]').forEach(x => x.onclick = () => record(+x.dataset.id, x.dataset.res, x));
  b.querySelectorAll('[data-claim]').forEach(x => x.onclick = async () => {
    x.disabled = true;
    try { await claim(+x.dataset.claim); toast('العميل ده بقى معاك ✓ — تلاقيه في «عملائي»'); render(); }
    catch (e) { x.disabled = false; toast(e.code === 'permission-denied' ? 'زميلك سبقك عليه' : 'متسجلش: ' + (e.code || e.message)); }
  });
  b.querySelectorAll('[data-unclaim]').forEach(x => x.onclick = async () => {
    try { await unclaim(+x.dataset.unclaim); toast('اتشال الاسم'); render(); } catch (e) { toast('متشالش: ' + (e.code || e.message)); }
  });
}
// الكارت من قايمة النهارده، ولو العميل خرج منها: النسخة اللي اتحفظت لما الموظف حط اسمه
const CUSTOM = {};                                        // كروت تبويبات الحملات (حفاضات ولبن / سوشيال) — مش في القوايم اليومية
const cardFor = id => (['baby', 'soc', 'vit', 'ivz', 'top', 'price', 'find', 'cust'].includes(ST.tab) && CUSTOM[id]) || cardOf(id);
const cardOf = id => CARDS.find(c => c.id === id) || (CLAIM[id] && CLAIM[id].d ? JSON.parse(CLAIM[id].d) : null);
function myCards() {
  return Object.keys(CLAIM).filter(id => mine(+id)).map(id => cardOf(+id)).filter(Boolean);
}
/* ---------- 🎯 هدف اليوم (18/11، طلبه): 20 عميل لكل موظف، بترتيب ذكي ----------
   الترتيب = قيمة العميل في الشهر × احتمال إنه يشتري بعد المكالمة (مقاس من سجلنا — stWeights)؛ اللي «فكّرني» النهارده الأول، وبعدهم المحجوزين للموظف، وبعدهم الباقي.
   العملاء من غير تليفون أو اللي عليهم اسم زميل مش بيظهروا. الهدف رقم ثابت (DAILY_TARGET) مش بيتغير بساعات الشغل. */
const DAILY_TARGET = 20;
/* (8/12) الأوزان بقت مقاسة مش تخمين: نسبة اللي اشتروا بعد ما اتكلمنا معاهم لكل قايمة (أول تواصل لكل عميل، المدة المقفولة بس = أقدم من 14 يوم).
   البداية = اللي اتقاس 7/12 (قرّب 46٪ · اتأخر 31٪ · بعد عننا 4٪) وبتتعدّل مع كل تواصل جديد (K=20 كأنه 20 مكالمة من القيمة الأولى). دي نسبة خام — لسه فيها اللي كان هيشتري لوحده؛
   لما المجموعة الضابطة تنضج (~21/12) نبدّلها بالفرق الحقيقي. */
const W_PRIOR = { 'قرّب': 0.46, 'اتأخر': 0.31, 'بعد': 0.04 };
let WCACHE = null;
function stWeights() {
  const key = LOG.length + '|' + today();
  if (WCACHE && WCACHE.k === key) return WCACHE;
  const cut = addDays(today(), -WINDOW), first = new Map(), by = {};
  for (const r of [...LOG].sort((a, b) => a.day.localeCompare(b.day)))
    if (OK_RES.includes(r.result) && r.day <= cut && W_PRIOR[r.list] != null) { const k = r.list + '|' + r.cust; if (!first.has(k)) first.set(k, r); }
  for (const r of first.values()) { const p = by[r.list] || (by[r.list] = { n: 0, w: 0 }); p.n++; if (boughtAfter(r)) p.w++; }
  const w = {}, K = 20;
  for (const st of Object.keys(W_PRIOR)) { const p = by[st] || { n: 0, w: 0 }; w[st] = (p.w + K * W_PRIOR[st]) / (p.n + K); }
  WCACHE = { k: key, w, by };
  return WCACHE;
}
const TD = { shown: 20 };
const todayDone = () => new Set(LOG.filter(x => x.day === today() && (ROLE !== 'emp' || x.byName === MY.name)).map(x => x.cust)).size;
function queue() {
  const seen = new Set(), out = [], ok = c => c && !contactedRecently(c) && (c.phones || []).length;
  const add = c => { if (ok(c) && !seen.has(c.id)) { seen.add(c.id); out.push(c); } };
  if (ROLE === 'emp') myCards().forEach(add);
  CARDS.forEach(c => { if (!(ROLE === 'emp' && owner(c.id))) add(c); });
  const W = stWeights().w;
  const sc = c => (c.monthly || 0) * (W[c.status] || 0.2) + (remindDue(c) ? 1e7 : 0) + (ROLE === 'emp' && mine(c.id) ? 1e5 : 0);
  return out.sort((a, b) => sc(b) - sc(a));
}
function todayView() {
  const done = todayDone(), q = queue(), left = Math.max(0, DAILY_TARGET - done), pct = Math.min(100, Math.round(done / DAILY_TARGET * 100));
  const due = q.filter(remindDue).length;
  $('#cbody', ROOT).innerHTML = `<div class="card" style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center">
      <b style="font-size:16px">🎯 ${ROLE === 'emp' ? 'هدفك النهارده' : 'الفريق النهارده'}: ${done} ${ROLE === 'emp' ? 'من ' + DAILY_TARGET : 'عميل'}</b>
      <span class="meta">${ROLE !== 'emp' ? '' : done >= DAILY_TARGET ? '🎉 خلّصت هدف اليوم — كمّل لو تقدر' : `فاضل ${left} عميل`}${due ? ` · ⏰ ${due} فكّرني النهارده` : ''}</span></div>
      ${ROLE === 'emp' ? `<div style="height:10px;border-radius:99px;background:var(--line);margin-top:8px;overflow:hidden"><div style="height:100%;width:${pct}%;background:${done >= DAILY_TARGET ? '#1B7F3B' : '#FFC83D'};border-radius:99px"></div></div>` : ''}</div>
    <p class="why">اللي مرتبين لك: <b>⏰ فكّرني النهارده</b> الأول، وبعدهم عملاءك المحجوزين، وبعدهم الأعلى قيمة. الترتيب = قيمة العميل في الشهر × احتمال إنه يشتري بعد المكالمة: ${Object.entries(stWeights().w).map(([k, v]) => `${k} ${Math.round(v * 100)}٪`).join(' · ')} (مقاسة من تواصلنا الفعلي). من غير تليفون أو عليه اسم زميل مش بيظهر.</p>
    <div id="clist">${q.slice(0, TD.shown).map(card).join('') || '<div class="banner">مفيش عملاء متاحين دلوقتي.</div>'}</div>
    ${q.length > TD.shown ? `<button class="ghost more" id="tmore">عرض المزيد (${q.length - TD.shown})</button>` : ''}`;
  const b = $('#cbody', ROOT);
  if ($('#tmore', b)) $('#tmore', b).onclick = () => { TD.shown += 20; todayView(); };
  hooks(b);
}
function mineView() {
  const all = myCards(), todo = all.filter(c => !contactedRecently(c)).sort((a, b) => String(a.due).localeCompare(String(b.due))), fin = all.filter(c => contactedRecently(c));
  $('#cbody', ROOT).innerHTML = `<p class="why">${all.length ? `فاضل <b>${todo.length}</b> من ${all.length} · ابعت الرسالة واتصل، وبعدين دوس النتيجة` : 'لسه محطتش اسمك على حد — افتح «ميعاده قرّب» أو «اتأخر» أو «بعد عننا» ودوس «✋ أنا هتابعه».'}</p>
    <div id="clist">${todo.map(card).join('')}${fin.length ? `<h3 style="margin:16px 4px 8px">خلصتهم (${fin.length})</h3>${fin.map(card).join('')}` : ''}</div>`;
  hooks($('#cbody', ROOT));
}
function askNote(c, result) {
  return new Promise(resolve => {
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:90;display:flex;align-items:center;justify-content:center;padding:16px';
    const opts = [[0, 'من غير فكّرني'], [1, 'بكرة'], [3, 'بعد 3 أيام'], [7, 'بعد أسبوع'], [14, 'بعد أسبوعين']];
    let pick = 0;
    ov.innerHTML = `<div class="card" style="max-width:420px;width:100%"><h3 style="margin:0 0 8px">${result === 'تم' ? '✅ اتكلمنا' : '💬 بعتنا واتس'} — ${esc(nm(c.name))}</h3>
      <input id="askNote" type="text" placeholder="ملاحظة (اختياري) — مثلاً: هيعدّي بكرة / عايز توصيل" style="width:100%;margin-bottom:10px">
      <div class="meta" style="margin-bottom:6px">⏰ فكّرني أرجع له:</div>
      <div class="ctl chips" style="flex-wrap:wrap">${opts.map(([d, t], i) => `<button type="button" class="chip ${i === 0 ? 'on' : ''}" data-d="${d}">${t}</button>`).join('')}</div>
      <div class="act" style="margin-top:12px"><button type="button" id="askOk">حفظ</button><button type="button" class="ghost" id="askNo">إلغاء</button></div></div>`;
    ROOT.appendChild(ov);
    const done = v => { ov.remove(); resolve(v); };
    ov.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { pick = +b.dataset.d; ov.querySelectorAll('[data-d]').forEach(x => x.classList.toggle('on', x === b)); });
    $('#askOk', ov).onclick = () => done({ note: $('#askNote', ov).value.trim(), remind: pick ? addDays(today(), pick) : null });
    $('#askNo', ov).onclick = () => done(null);
    setTimeout(() => $('#askNote', ov).focus(), 50);
  });
}
async function record(id, result, btn) {
  const c = cardFor(id); let note = '', remind = null;
  if (result === 'تم' || result === 'بعتنا واتس') { const a = await askNote(c, result); if (!a) return; note = a.note; remind = a.remind; }
  const me = LOCAL ? { uid: 'local' } : getAuth(getApp()).currentUser;
  const rec = { cust: id, name: c.name, result, note, list: c.status, monthly: c.monthly, day: today(), at: new Date().toISOString(),
                by: me.uid, byName: ROLE === 'emp' ? MY.name : 'مدير الفرع' };
  if (remind) rec.remind = remind;
  const tkk = tkOf(c); if (tkk) rec.tk = tkk;                 // العميل ده كان مؤهل لنصيحة (حفاضات/لبن/فيتامينات)
  if (TIPSENT[id]) rec.tip = TIPSENT[id];                      // والموظف نسخ نصيحة ليه
  btn.disabled = true;
  try { await saveLog(rec); toast('اتسجّل: ' + result); render(); }
  catch (e) { btn.disabled = false; toast('متسجلش: ' + (e.code || e.message)); }
}
function results(days, src = LOG) {
  const from = addDays(today(), -days), recs = src.filter(x => x.day >= from);
  const won = [], seen = new Set();
  for (const r of recs.filter(x => x.result === 'تم' || x.result === 'بعتنا واتس').sort((a, b) => a.day.localeCompare(b.day))) {
    if (seen.has(r.cust)) continue; const w = boughtAfter(r); if (w) { won.push({ ...r, w }); seen.add(r.cust); }
  }
  return { recs, won, rev: won.reduce((a, x) => a + x.w.amt, 0), same: won.filter(x => x.w.sameOnly).length };
}
/* ---------- تقرير الأثر الأسبوعي (18/11، طلبه) — للمدير وصاحب الصيدلية: كلمنا كام، اشتروا كام، وكام جنيه رجع بسبب المتابعة ---------- */
const OK_RES = ['تم', 'بعتنا واتس'];
// أول تواصل لكل عميل في المجموعة ← هل اشترى بعده؟ وهل كل مشترياته كانت نفس يوم المكالمة؟ (7/12)
function firstWins(recs) {
  const seen = new Map();
  for (const r of [...recs].sort((a, b) => a.day.localeCompare(b.day))) if (!seen.has(r.cust)) seen.set(r.cust, r);
  let won = 0, same = 0, rev = 0;
  for (const r of seen.values()) { const b = boughtAfter(r); if (b) { won++; rev += b.amt; if (b.sameOnly) same++; } }
  return { n: seen.size, won, same, rev };
}
function weeklyHtml() {
  const rows = [], pc = (a, b) => b ? Math.round(a / b * 100) + '٪' : '—';
  for (let w = 0; w < Math.floor(LOG_DAYS / 7); w++) {   // السجل المحمّل LOG_DAYS يوم بس — أكتر من كده كان بيطلع أصفار غلط
    const to = addDays(today(), -7 * w), from = addDays(to, -6);
    const recs = LOG.filter(x => x.day >= from && x.day <= to), talked = recs.filter(x => OK_RES.includes(x.result));
    const tset = new Set(talked.map(x => x.cust));
    const A = firstWins(recs), T = firstWins(talked), NA = firstWins(recs.filter(x => !tset.has(x.cust)));
    rows.push({ from, to, A, T, NA, open: to > addDays(today(), -WINDOW) });
  }
  const byList = {}, from30 = addDays(today(), -30);
  for (const r of LOG.filter(x => x.day >= from30)) {
    const k = r.list || '—', p = byList[k] || (byList[k] = { n: new Set(), w: new Set(), a: new Set(), aw: new Set() }), ok = OK_RES.includes(r.result), won = !!boughtAfter(r);
    p.a.add(r.cust); if (won) p.aw.add(r.cust);
    if (ok) { p.n.add(r.cust); if (won) p.w.add(r.cust); }
  }
  for (const k of Object.keys(byList)) if (!byList[k].n.size && !byList[k].a.size) delete byList[k];
  return `<div class="card" style="margin-bottom:12px"><h3 style="margin:0 0 8px">📊 الأثر الأسبوعي — كل أسبوع 7 أيام</h3><div class="tw"><table>
    <tr><th>الأسبوع</th><th>اتكلمنا / بعتنا واتس</th><th>اشتروا بعدها</th><th>نسبة الشراء</th><th>منهم نفس اليوم بس</th><th>اشتروا من كل اللي اتواصلنا معاهم</th><th>مردوش بس — اشتروا</th><th>مبيعاتهم</th></tr>
    ${rows.map(r => `<tr${r.open ? ' style="opacity:.7"' : ''}><td>${D(r.from)} – ${D(r.to)}${r.open ? ' ⏳' : ''}</td><td>${N(r.T.n)}</td><td><b>${N(r.T.won)}</b></td><td>${pc(r.T.won, r.T.n)}</td><td>${r.T.same ? N(r.T.same) : '—'}</td><td>${N(r.A.won)} من ${N(r.A.n)} · ${pc(r.A.won, r.A.n)}</td><td>${r.NA.n ? N(r.NA.won) + ' من ' + N(r.NA.n) : '—'}</td><td>${M(r.T.rev)}</td></tr>`).join('')}</table></div>
    <p class="why" style="margin:8px 0 0">«اشتروا بعدها» = فاتورة للعميل من يوم التواصل لحد ${WINDOW} يوم بعده (من السيستم) — للي اتكلمنا أو بعتنا لهم واتس. الأسابيع اللي عليها ⏳ لسه بتكمّل (ممكن عملاء تانيين يشتروا). «مبيعاتهم» = كل اللي اشتروه في الفترة دي.<br>
      <b>«منهم نفس اليوم بس»</b> = عملاء كل مشترياتهم كانت في يوم المكالمة نفسه — الفاتورة بتتسجل بالتاريخ من غير ساعة، فمش عارفين اشتروا قبل المكالمة ولا بعدها (داخلين في «اشتروا بعدها»، بس خدهم بحذر).
      <b>«اشتروا من كل اللي اتواصلنا معاهم»</b> = أي نتيجة (حتى «مردش» و«مش مهتم»). <b>«مردوش بس»</b> = عملاء مردوش ولا مرة في الأسبوع ده، واشتروا خلال ${WINDOW} يوم.</p>
    ${Object.keys(byList).length ? `<div class="tw" style="margin-top:8px"><table><tr><th>حسب القايمة — آخر 30 يوم</th><th>اتكلمنا معاهم</th><th>اشتروا</th><th>نسبة الشراء</th><th>كل المتواصل معاهم</th><th>اشتروا منهم</th><th>النسبة</th></tr>
      ${Object.entries(byList).map(([k, p]) => `<tr><td>${esc(k)}</td><td>${p.n.size}</td><td>${p.w.size}</td><td>${pc(p.w.size, p.n.size)}</td><td>${p.a.size}</td><td>${p.aw.size}</td><td>${pc(p.aw.size, p.a.size)}</td></tr>`).join('')}</table></div>` : ''}</div>`;
}
/* ---------- 🧪 مقارنة بمجموعة ضابطة (7/12، قراره) ----------
   السيرفر بيحفظ لقطة يومية لقوايم قرّب/اتأخر/بعد (crm/snaps: {تاريخ: {قايمة: [أكواد]}}). لكل عميل × قايمة بناخد أول يوم ظهر فيه (D1) — بعد 14 يوم نقارن:
   «اتكلمنا» = اتسجل معاه نتيجة تم/بعتنا واتس في أول 3 أيام من ظهوره · «مااتواصلناش» = مفيش أي تواصل (أي نتيجة) في الـ 14 يوم — واشترى ولا لأ بعد D1 بـ 14 يوم.
   اللي اتواصلنا معاه بس بنتيجة تانية (مردش/مش مهتم) أو اتكلمنا معاه بعد اليوم الرابع مش داخل في أي مجموعة (بنعدّه تحت «مش محسوب»). */
const SNAPS = { d: null };
async function loadSnaps() {
  const box = $('#ctlBox', ROOT); if (!box) return;
  if (!SNAPS.d) {
    try {
      if (LOCAL) SNAPS.d = LOCAL.snaps || {};
      else { const d = await getDoc(doc(DB, 'crm', 'snaps')); SNAPS.d = d.exists() && d.data().d ? JSON.parse(d.data().d) : {}; }
    } catch (e) { box.innerHTML = `<p class="sub">مقدرتش أحمّل لقطات القوايم: ${esc(e.code || e.message)}</p>`; return; }
  }
  box.innerHTML = ctlHtml();
}
function controlStats() {
  const S = SNAPS.d || {}, ref = META.ref || today(), minD = addDays(today(), -LOG_DAYS), first = {};
  for (const d of Object.keys(S).sort()) for (const [st, ids] of Object.entries(S[d])) for (const id of ids) { const k = id + '|' + st; if (!first[k]) first[k] = d; }
  const logBy = {}; LOG.forEach(r => (logBy[r.cust] = logBy[r.cust] || []).push(r));
  const G = {}; let skipped = 0;
  for (const [k, D1] of Object.entries(first)) {
    const end14 = addDays(D1, WINDOW);
    if (end14 > ref || D1 < minD) continue;                   // لسه ماخلصتش 14 يوم، أو أقدم من سجل التواصل المحمّل
    const [id, st] = k.split('|'), logs = logBy[id] || [], end3 = addDays(D1, 3);
    const treated = logs.some(r => OK_RES.includes(r.result) && r.day >= D1 && r.day <= end3);
    const control = !logs.some(r => r.day >= D1 && r.day <= end14);
    const bought = (VIS[id] || []).some(([d]) => d > D1 && d <= end14);
    const g = G[st] || (G[st] = { t: { n: 0, w: 0 }, c: { n: 0, w: 0 } });
    if (treated) { g.t.n++; if (bought) g.t.w++; } else if (control) { g.c.n++; if (bought) g.c.w++; } else skipped++;
  }
  return { G, skipped, firstSnap: Object.keys(S).sort()[0] || null, days: Object.keys(S).length };
}
function ctlHtml() {
  const { G, skipped, firstSnap, days: nd } = controlStats(), pc = (a, b) => b ? Math.round(a / b * 100) + '٪' : '—';
  const head = `<h3 style="margin:0 0 6px">🧪 مقارنة بمجموعة ضابطة — هل المتابعة بتفرق فعلاً؟</h3>`;
  const how = `<p class="why" style="margin:8px 0 0"><b>إزاي بيتحسب:</b> السيرفر بيحفظ كل يوم مين في كل قايمة. لكل عميل بناخد أول يوم ظهر فيه، وبعد ${WINDOW} يوم نقارن: <b>اتكلمنا</b> = اتسجل معاه «اتكلمنا/بعتنا واتس» في أول 3 أيام · <b>مااتواصلناش</b> = مفيش أي تواصل في الـ ${WINDOW} يوم — واشترى ولا لأ بعد ظهوره بـ ${WINDOW} يوم.
    الفرق بين النسبتين هو أثر المتابعة (اللي بيشتري لوحده بيطلع في المجموعتين). <b>حدود:</b> اللي مردش بس أو اتكلمنا معاه بعد اليوم الرابع مش محسوب${skipped ? ` (${N(skipped)} عميل)` : ''}؛ والعميل اللي اشترى بسرعة بيختفي من القايمة فمش بيتواصل معاه (ده بيقلّل الفرق — الأرقام متحفظة). خد الفرق كاتجاه لحد ما العينة تكبر (30+ في كل جهة).</p>`;
  const rows = Object.entries(G).filter(([, g]) => g.t.n + g.c.n);
  if (!nd) return `<div class="card" style="margin-bottom:12px">${head}<p class="sub">لسه مفيش لقطات — اللقطة اليومية بتتسجل مع أول تحديث للقوايم من السيرفر بعد التحديث. أول نتيجة بعد ${WINDOW} يوم من أول لقطة.</p>${how}</div>`;
  if (!rows.length) return `<div class="card" style="margin-bottom:12px">${head}<p class="sub">اللقطات بدأت يوم ${D(firstSnap)} (${nd} يوم لحد دلوقتي) — أول مقارنة كاملة يوم <b>${D(addDays(firstSnap, WINDOW))}</b>، لأن لازم ${WINDOW} يوم يعدّوا على كل عميل.</p>${how}</div>`;
  const tot = { t: { n: 0, w: 0 }, c: { n: 0, w: 0 } };
  rows.forEach(([, g]) => { tot.t.n += g.t.n; tot.t.w += g.t.w; tot.c.n += g.c.n; tot.c.w += g.c.w; });
  const row = (name, g) => {
    const pt = g.t.n ? g.t.w / g.t.n : 0, pk = g.c.n ? g.c.w / g.c.n : 0, d = pt - pk;
    const se = Math.sqrt((g.t.n ? pt * (1 - pt) / g.t.n : 0) + (g.c.n ? pk * (1 - pk) / g.c.n : 0)), ci = 1.96 * se, small = g.t.n < 30 || g.c.n < 30;
    const verdict = !g.t.n || !g.c.n ? '—' : small ? 'عينة صغيرة' : d - ci > 0 ? '✅ فرق حقيقي' : d + ci < 0 ? '⚠️ المتابعة مش بتفرق' : 'مش واضح';
    return `<tr><td>${esc(name)}</td><td>${N(g.t.n)}</td><td>${N(g.t.w)}</td><td><b>${pc(g.t.w, g.t.n)}</b></td><td>${N(g.c.n)}</td><td>${N(g.c.w)}</td><td><b>${pc(g.c.w, g.c.n)}</b></td>
      <td>${g.t.n && g.c.n ? (d >= 0 ? '+' : '') + Math.round(d * 100) + ' نقطة (±' + Math.round(ci * 100) + ')' : '—'}</td><td>${g.t.n && g.c.n && d > 0 ? '≈ ' + N(Math.round(d * g.t.n)) : '—'}</td><td>${verdict}</td></tr>`;
  };
  const names = { 'قرّب': '⏰ ميعاده قرّب', 'اتأخر': '⚠️ اتأخر', 'بعد': '💔 بعد عننا' };
  return `<div class="card" style="margin-bottom:12px">${head}<div class="tw"><table>
    <tr><th>القايمة</th><th>اتكلمنا</th><th>اشتروا</th><th>النسبة</th><th>مااتواصلناش</th><th>اشتروا</th><th>النسبة</th><th>الفرق</th><th>عملاء رجعوا بسبب المتابعة</th><th>الحكم</th></tr>
    ${rows.map(([k, g]) => row(names[k] || k, g)).join('')}${rows.length > 1 ? row('الكل', tot) : ''}</table></div>
    <p class="why" style="margin:8px 0 0">لقطات من ${D(firstSnap)} (${nd} يوم). المقارنة بتشمل عملاء ظهروا لأول مرة قبل ${D(addDays(META.ref || today(), -WINDOW))} على الأقل.</p>${how}</div>`;
}
/* ---------- أثر النصايح (18/11، طلبه) — بنصيحة ولا من غير؟ وأنهي نصايح أحسن؟ (مدير + صاحب الصيدلية) ---------- */
function tipsHtml() {
  const from = addDays(today(), -60), seen = { y: new Set(), n: new Set() }, G = { y: { n: 0, w: 0 }, n: { n: 0, w: 0 } }, byId = {}, byCat = {};
  const recs = LOG.filter(x => x.day >= from && OK_RES.includes(x.result) && x.tk).sort((a, b) => a.day.localeCompare(b.day));
  for (const r of recs) {
    const g = r.tip ? 'y' : 'n', key = g + r.cust; if (seen[g].has(r.cust)) continue; seen[g].add(r.cust);
    const won = !!boughtAfter(r); G[g].n++; if (won) G[g].w++;
    if (r.tip) { const cat = r.tip.replace(/\d+$/, ''), t = byId[r.tip] || (byId[r.tip] = { n: 0, w: 0 }), c = byCat[cat] || (byCat[cat] = { n: 0, w: 0 }); t.n++; c.n++; if (won) { t.w++; c.w++; } }
  }
  if (!G.y.n && !G.n.n) return `<div class="card" style="margin-bottom:12px"><h3 style="margin:0 0 6px">💡 أثر النصايح</h3><p class="sub">لسه مفيش بيانات: لما الموظفين ينسخوا نصيحة لعميل (حفاضات/لبن/فيتامينات) ويسجلوا النتيجة، هنقارن هنا.</p></div>`;
  const pc = x => x.n ? Math.round(x.w / x.n * 100) + '٪' : '—', CAT = { diaper: 'حفاضات', baby: 'طفل', mom: 'أم', vit: 'فيتامينات', dm: 'سكر', bp: 'ضغط', chol: 'كوليسترول' };
  const top = Object.entries(byId).filter(([, v]) => v.n >= 3).sort((a, b) => b[1].w / b[1].n - a[1].w / a[1].n || b[1].n - a[1].n).slice(0, 12);
  return `<div class="card" style="margin-bottom:12px"><h3 style="margin:0 0 8px">💡 أثر النصايح — آخر 60 يوم</h3><div class="tw"><table>
    <tr><th>عملاء مؤهلين (حفاضات/لبن/فيتامينات)</th><th>اتكلمنا معاهم</th><th>اشتروا</th><th>نسبة الشراء</th></tr>
    <tr><td>بنصيحة</td><td>${G.y.n}</td><td>${G.y.w}</td><td><b>${pc(G.y)}</b></td></tr><tr><td>من غير نصيحة</td><td>${G.n.n}</td><td>${G.n.w}</td><td><b>${pc(G.n)}</b></td></tr></table></div>
    ${Object.keys(byCat).length ? `<div class="tw" style="margin-top:8px"><table><tr><th>نوع النصيحة</th><th>اتبعتت</th><th>اشتروا</th><th>النسبة</th></tr>${Object.entries(byCat).map(([k, v]) => `<tr><td>${CAT[k] || k}</td><td>${v.n}</td><td>${v.w}</td><td>${pc(v)}</td></tr>`).join('')}</table></div>` : ''}
    ${top.length ? `<div class="tw" style="margin-top:8px"><table><tr><th>النصيحة (اتبعتت 3 مرات أو أكتر)</th><th>اتبعتت</th><th>اشتروا</th><th>النسبة</th></tr>${top.map(([id, v]) => `<tr><td>${esc(((tipById(id) || {}).t || id).slice(0, 90))}</td><td>${v.n}</td><td>${v.w}</td><td>${pc(v)}</td></tr>`).join('')}</table></div>` : ''}
    <p class="why" style="margin:8px 0 0">المقارنة بين نفس نوع العملاء (اللي كان ينفع ياخدوا نصيحة): اللي الموظف نسخلهم نصيحة قصاد اللي لأ. العينة صغيرة في الأول، فخد الأرقام كاتجاه مش حكم — ما تقارنش نصيحة بنصيحة غير بعد ما يبقى عددهم أكبر. الأرقام بتتحسب من التسجيلات الجديدة بس (من 18/11).</p></div>`;
}
function resView() {
  const blocks = [7, 30].map(d => {
    const R = results(d), by = k => R.recs.filter(x => x.result === k).length;
    return `<div class="card" style="margin-bottom:12px"><h3 style="margin:0 0 8px">آخر ${d} يوم</h3>
      <div class="ck"><div><div class="l">تواصل</div><div class="v">${N(R.recs.length)}</div><div class="l">اتكلمنا ${by('تم')} · واتس ${by('بعتنا واتس')} · مردش ${by('مردش')} · مش مهتم ${by('مش مهتم')}</div></div>
        <div style="border-color:#1B7F3B"><div class="l">اشتروا بعد التواصل</div><div class="v">${N(R.won.length)}</div><div class="l">من ${by('تم') + by('بعتنا واتس')} اتكلمنا/بعتنا لهم${R.same ? ` · منهم ${R.same} نفس يوم المكالمة بس` : ''}</div></div>
        <div style="border-color:#1B7F3B"><div class="l">مبيعاتهم بعد التواصل</div><div class="v">${M(R.rev)}</div><div class="l">خلال ${WINDOW} يوم من المكالمة</div></div></div>
      ${R.won.length ? `<div class="tw"><table><tr><th>العميل</th><th>اتكلمنا</th><th>اشترى</th><th>بكام</th><th>القايمة</th></tr>
        ${R.won.map(x => `<tr><td>${esc(x.name)}</td><td>${D(x.day)}</td><td>${D(x.w.day)}${x.w.sameOnly ? ' (نفس اليوم)' : ''}</td><td>${M(x.w.amt)}</td><td>${esc(x.list)}</td></tr>`).join('')}</table></div>` : ''}</div>`;
  }).join('');
  // (12/11، طلبه) تقرير كل موظف: كلّم كام عميل النهارده / 7 / 30 يوم (عملاء مختلفين) + اشتروا بعدها
  const R30 = results(30), people = {};
  const P = k => people[k] || (people[k] = { d0: new Set(), d7: new Set(), d30: new Set(), ok: 0, won: 0, rev: 0 });
  const t0 = today(), t7 = addDays(t0, -7);
  for (const r of R30.recs) {
    const p = P(r.byName || '—'); p.d30.add(r.cust); if (r.day >= t7) p.d7.add(r.cust); if (r.day >= t0) p.d0.add(r.cust);
    if (r.result === 'تم') p.ok++;
  }
  for (const w of R30.won) { const p = people[w.byName || '—']; if (p) { p.won++; p.rev += w.w.amt; } }
  const byEmp = Object.keys(people).length ? `<div class="card" style="margin-bottom:12px"><h3 style="margin:0 0 8px">تقرير الموظفين — كلّم كام عميل</h3><div class="tw"><table>
      <tr><th>الموظف</th><th>النهارده</th><th>آخر 7 أيام</th><th>آخر 30 يوم</th><th>اتكلم معاهم (30)</th><th>اشتروا بعدها</th><th>مبيعاتهم</th></tr>
      ${Object.entries(people).sort((a, b) => b[1].d30.size - a[1].d30.size).map(([k, p]) => `<tr><td>${esc(k)}</td><td>${p.d0.size}</td><td>${p.d7.size}</td><td><b>${p.d30.size}</b></td><td>${p.ok}</td><td>${p.won}</td><td>${M(p.rev)}</td></tr>`).join('')}
      </table></div><p class="why" style="margin:8px 0 0">الأرقام = عدد العملاء المختلفين اللي الموظف سجّل معاهم تواصل (أي نتيجة). «اتكلم معاهم» = اللي ردّوا.</p></div>` : '';
  $('#cbody', ROOT).innerHTML = `<p class="why">"اشترى بعد التواصل" بيتحسب لوحده: أي فاتورة للعميل من يوم المكالمة لحد ${WINDOW} يوم بعدها (من السيستم، مش بالزرار).
    الفلوس = كل اللي اشتراه في الفترة دي.</p>${weeklyHtml()}<div id="ctlBox"><div class="card" style="margin-bottom:12px"><p class="sub">جاري تحميل المقارنة بمجموعة ضابطة…</p></div></div>${tipsHtml()}${byEmp}<div id="wonBox" class="card" style="margin-bottom:12px"><p class="sub">جاري تحميل تقرير «اتكلمنا واشتروا»…</p></div>${blocks}`;
  loadWon(); loadSnaps();
}
/* ---------- «اتكلمنا واشتروا» (17/11، طلبه — للمدير وصاحب الصيدلية بس) ----------
   السيرفر بيحسبه مع كل تحديث للقوايم ويرفعه على reports/crm_won (القواعد: الأدمن وصاحب الصيدلية بس). لكل عميل: مين كلّمه وإمتى،
   اشترى إمتى وبكام، وأصنافه مقارنةً بعادته (120 يوم قبل): نفس الأصناف (زادت/قلّت كميتها) · أصناف جديدة · أصناف كان بيشتريها ومجاش بيها. */
const WON = { rows: null, at: '', q: '', shown: 30 };
async function loadWon() {
  const box = $('#wonBox', ROOT); if (!box) return;
  if (LOCAL) { if (LOCAL.won) { WON.rows = LOCAL.won; WON.at = 'تجربة'; wonView(); } else box.innerHTML = ''; return; }
  if (!WON.rows) {
    try {
      const d = await getDoc(doc(DB, 'reports', 'crm_won'));
      if (!d.exists()) { box.innerHTML = '<p class="sub">تقرير «اتكلمنا واشتروا» لسه مترفعش — هيظهر بعد أول تحديث للقوايم من السيرفر.</p>'; return; }
      const j = JSON.parse(d.data().d); WON.rows = j.rows || []; WON.at = j.at || '';
    } catch (e) { box.innerHTML = `<p class="sub">مقدرتش أحمّل التقرير: ${esc(e.code || e.message)}</p>`; return; }
  }
  wonView();
}
function wonView() {
  const box = $('#wonBox', ROOT); if (!box) return;
  const q = WON.q.trim().toLowerCase(), rows = WON.rows.filter(r => !q || String(r.name).toLowerCase().includes(q) || String(r.by).toLowerCase().includes(q) || (r.ph || []).join(' ').includes(q));
  const tot = rows.reduce((a, r) => a + (r.amt || 0), 0);
  const qtxt = x => x == null ? '' : (Math.round(x * 100) / 100).toString();
  const sameLi = x => `${esc(x.n)} <span class="s">× ${qtxt(x.q)}${x.w === 'زاد' ? ` · ⬆️ زاد (عادته ${qtxt(x.b)})` : x.w === 'قلّ' ? ` · ⬇️ قلّ (عادته ${qtxt(x.b)})` : ' · نفس كميته'}</span>`;
  box.innerHTML = `<h3 style="margin:0 0 6px">✅ اتكلمنا واشتروا — التفاصيل</h3>
    <p class="why">كل عميل اتسجل إننا كلمناه (اتكلمنا / بعتنا واتس) واشترى خلال ${WINDOW} يوم بعدها — آخر ${'30'} يوم. المقارنة بعادة العميل في 120 يوم قبل التواصل.
      آخر حساب: ${esc(WON.at)}. <b>${N(rows.length)}</b> عميل · ${M(tot)}.</p>
    <div class="ctl"><input type="search" id="wq" placeholder="دوّر: اسم العميل أو التليفون أو الموظف" value="${esc(WON.q)}"></div>
    <div>${rows.slice(0, WON.shown).map(r => `<div class="hr">
      <div class="hn prof" data-prof="${r.c}">${esc(nm(r.name))} ${(r.ph || []).map(p => `<a class="bd dl" href="tel:${p}" style="text-decoration:none">${p}</a>`).join(' ')}</div>
      <div class="hs">👤 كلّمه <b>${esc(r.by)}</b> يوم ${D(r.cd)} (${esc(r.res === 'تم' ? 'اتكلمنا' : r.res)})${r.note ? ' — ' + esc(r.note) : ''}</div>
      <div class="hs">🛒 اشترى يوم <b>${D(r.pd)}</b> (${r.after ? 'بعدها بـ ' + days(r.after) : 'نفس يوم التواصل'}) بـ <b>${M(r.amt)}</b>${r.more ? ` · + ${r.more} زيارة تانية في الفترة` : ''}</div>
      ${r.first ? '<div class="hs">🆕 مفيش مشتريات قبلها في آخر 120 يوم — مفيش عادة نقارن بيها.</div>' : ''}
      ${r.same && r.same.length ? `<div class="hs">✔ <b>نفس أصنافه:</b><ul class="its" style="margin:4px 0">${r.same.map(x => `<li>${sameLi(x)}</li>`).join('')}</ul></div>` : ''}
      ${r.added && r.added.length ? `<div class="hs">➕ <b>أصناف جديدة عليه:</b> ${r.added.map(x => esc(x.n) + ' × ' + qtxt(x.q)).join(' · ')}</div>` : ''}
      ${r.missing && r.missing.length ? `<div class="hs">⬇️ <b>كان بيشتريها ومجاش بيها المرة دي:</b> ${r.missing.map(x => esc(x.n)).join(' · ')}</div>` : ''}
    </div>`).join('') || '<div class="banner">مفيش عملاء بالبحث ده.</div>'}</div>
    ${rows.length > WON.shown ? `<button class="ghost more" id="wmore">عرض المزيد (${rows.length - WON.shown})</button>` : ''}`;
  $('#wq', box).oninput = e => { WON.q = e.target.value; WON.shown = 30; const p = e.target.selectionStart; wonView(); const i = $('#wq', ROOT); i.focus(); i.setSelectionRange(p, p); };
  if ($('#wmore', box)) $('#wmore', box).onclick = () => { WON.shown += 30; wonView(); };
  box.querySelectorAll('[data-prof]').forEach(x => x.onclick = () => openProfile(+x.dataset.prof));
}
/* ---------- 💰 أسعار اتغيرت (18/11، طلبه) ----------
   د. يحيى بيبعت أصناف سعرها زاد عند الموردين (من برنامج تحديثات الأسعار) وأنا بحطها في price_alerts.json. السيرفر مع كل تحديث للقوايم بيقارن بسعر السيستم:
   لو لسه القديم ← بيطلّع العملاء اللي اشتروا الصنف آخر 180 يوم في crm/prices؛ ولو السيستم اتحدّث الصنف بيتشال لوحده. هنا: عميل واحد = كارت واحد بكل أصنافه. */
const PR = { rows: null, items: [], at: '' };
async function loadPrices() {
  try {
    let j = null;
    if (LOCAL) j = LOCAL.prices || null;
    else { const d = await getDoc(doc(DB, 'crm', 'prices')); j = d.exists() ? JSON.parse(d.data().d) : null; }
    if (j) { PR.rows = j.rows || []; PR.items = j.items || []; PR.at = j.at || ''; }
  } catch (e) { /* مفيش تبويب لو القراية فشلت */ }
}
const priceMax = r => r.items.reduce((m, x) => x.date > m ? x.date : m, '');
// اللي اتبلّغ بعد تاريخ آخر تنبيه بيختفي (نتيجة التواصل بتتسجل بقايمة «سعر اتغير»)
const priceDone = r => { const L = logsOf(r.c)[0]; return !!(L && L.list === 'سعر اتغير' && L.day >= priceMax(r)); };
const priceRows = () => (PR.rows || []).filter(r => !priceDone(r) && !noInt(r.c) && !(ROLE === 'emp' && owner(r.c)));
function priceView() {
  if (!PR.rows) { $('#cbody', ROOT).innerHTML = '<div class="banner">مفيش أصناف أسعارها اتغيرت دلوقتي. لما د. يحيى يبعت أصناف جديدة وتتحدّث القوايم هتظهر هنا.</div>'; return; }
  const rows = priceRows(), q = (PRQ.q || '').trim().toLowerCase();
  const list = rows.filter(r => !q || String(r.name).toLowerCase().includes(q) || (r.ph || []).join(' ').includes(q) || r.items.some(x => String(x.name).toLowerCase().includes(q)));
  const html = `<p class="why"><b>💰 أسعار اتغيرت</b> — أصناف سعرها زاد عند الموردين وسعرها في السيستم عندنا <b>لسه القديم</b> — والعملاء اللي اشتروها آخر 180 يوم، علشان نبلّغهم إنها لسه متاحة بالسعر القديم. لما السيستم يتحدّث بالسعر الجديد الصنف بيتشال لوحده. آخر حساب: ${esc(PR.at)}. <b>${N(rows.length)}</b> عميل.</p>
    ${PR.items.length ? `<div class="card tw" style="margin-bottom:10px"><table><tr><th>الصنف</th><th>سعره عندنا (قديم)</th><th>السعر الجديد</th><th>عملاء</th></tr>
      ${PR.items.map(x => `<tr><td>${esc(x.name)}${stk(x.name)}</td><td>${N(x.old)} ج</td><td><b>${N(x.new)} ج</b></td><td>${N(x.n_custs)}</td></tr>`).join('')}</table></div>` : ''}
    <div class="ctl"><input type="search" id="prq" placeholder="اسم العميل أو التليفون أو الصنف" value="${esc(PRQ.q || '')}"></div>
    <div id="clist">${list.slice(0, PRQ.shown).map(r => {
      const lines = r.items.map(x => `• ${nm(x.name)} — لسه عندنا بـ ${N(x.old)} ج (السعر الجديد ${N(x.new)} ج)`).join('\n');
      const msg = `أهلاً ${greetA(r.name)} 🌿\nمعاك صيدلية أنس نحيلة 💚\nحبينا نبلّغ حضرتك إن سعر ${r.items.length > 1 ? 'الأصناف دي' : 'الصنف ده'} اتغيّر:\n${lines}\nولسه متوفر عندنا بالسعر القديم لو محتاج منه — ونوصّله لحد باب بيتك لو تحب.`;
      const keep = r.items.map(x => [`${nm(x.name)} — ${N(x.old)} ← ${N(x.new)} ج`, x.last]);
      return campCard({ c: r.c, name: r.name, ph: r.ph || [], deliv: false, keep, last: keep.length ? keep[0][1] : '', area: r.area || '', street: '' }, 'price', ['price'], msg);
    }).join('') || '<div class="banner">مفيش عملاء بالبحث ده.</div>'}</div>
    ${list.length > PRQ.shown ? `<button class="ghost more" id="prmore">عرض المزيد (${list.length - PRQ.shown})</button>` : ''}`;
  campShell(html, b => {
    $('#prq', b).oninput = e => { PRQ.q = e.target.value; PRQ.shown = 40; const pp = e.target.selectionStart; priceView(); const i = $('#prq', ROOT); i.focus(); i.setSelectionRange(pp, pp); };
    if ($('#prmore', b)) $('#prmore', b).onclick = () => { PRQ.shown += 40; priceView(); };
  });
}
const PRQ = { q: '', shown: 40 };
/* ---------- 🪪 ملف العميل (19/11، طلبه): دوسة على الاسم = كل حاجة عنه في مكان واحد ----------
   من نفس بيانات «بحث بصنف» (crm_hist: كل مشترياته من 2024 — عدد المرات وآخر مرة) + مشتريات آخر 90 يوم بالفلوس (crm/visits) + سجل التواصل + أصنافه المتابعة (لو في القوايم).
   ملحوظة: الموظف بيشوف تواصله هو بس (قواعد crm_log)، والمدير بيشوف الكل. مفيش ملاحظات دايمة (قراره). */
async function openProfile(id) {
  ROOT.querySelectorAll('.profOv').forEach(x => x.remove());
  const ov = document.createElement('div'); ov.className = 'profOv';
  ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:95;display:flex;align-items:flex-start;justify-content:center;padding:16px;overflow:auto';
  ov.onclick = e => { if (e.target === ov) ov.remove(); };
  ov.innerHTML = '<div class="card" style="max-width:760px;width:100%;margin-top:20px"><p class="sub">جاري تحميل ملف العميل…</p></div>';
  ROOT.appendChild(ov);
  try { await loadHist(); } catch (e) { ov.firstChild.innerHTML = `<div class="banner bad">مقدرتش أحمّل المشتريات: ${esc(e.code || e.message)}</div><button class="ghost" id="pfX">إغلاق</button>`; $('#pfX', ov).onclick = () => ov.remove(); return; }
  const info = (H && H.cust && H.cust[id]) || ['', [], null, false, '', ''], card = cardOf(id) || CUSTOM[id] || null;
  const name = nm(info[0] || (card && card.name) || String(id)), phones = (info[1] && info[1].length ? info[1] : (card && card.phones) || []);
  const area = [info[4], info[5]].filter(Boolean).join(' — ') || (card && card.area && card.area !== 'مش متسجل' ? card.area : '');
  const buys = (H && H.buys ? H.buys : []).filter(b => b[0] === id).map(b => ({ n: nm((H.items && H.items[b[1]]) || ''), times: b[2], last: String(b[3]).slice(0, 10) })).filter(x => x.n).sort((a, b) => b.last.localeCompare(a.last));
  const vis = (VIS[String(id)] || []).slice().sort((a, b) => b[0].localeCompare(a[0])), vTot = vis.reduce((a, x) => a + x[1], 0);
  const logs = logsOf(id), ow = owner(id);
  const badges = [(info[3] || (card && card.deliv)) ? '<span class="bd dl">عميل توصيل</span>' : '', hasDisc(info[0] || name) ? '<span class="bd" style="background:#C2417A">عميل خصم</span>' : '',
    SOC_RX.test(info[0] || '') ? '<span class="bd" style="background:#C2417A">سوشيال</span>' : '', ...(card && card.grp ? card.grp.map(x => `<span class="bd" style="background:${(GRP[x] || GRP.med)[1]}">${(GRP[x] || GRP.med)[0]}</span>`) : [])].join('');
  const chron = card && card.items && card.camp == null && card.status !== 'بعد' ? card.items.filter(i => i[1] != null) : [];
  const showAll = !!ov._all;
  const section = (t, body) => `<h4 style="margin:14px 0 6px">${t}</h4>${body}`;
  const draw = () => {
    const rows = ov._all ? buys : buys.slice(0, 25);
    ov.firstChild.innerHTML = `<div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div><h3 style="margin:0">🪪 ${esc(name)}</h3><div class="meta" style="margin-top:4px">${badges}</div></div><button class="ghost" id="pfX" style="min-height:40px">✕ إغلاق</button></div>
      <div class="ph" style="margin-top:8px">${phones.length ? phones.map(phBtn).join('') : '<span class="meta">مفيش رقم متسجل</span>'}</div>
      ${area ? `<div class="meta">📍 ${esc(area)}</div>` : ''}${ow ? `<div class="meta">👤 مع <b>${esc(ow.name)}</b> من ${D(ow.at)}</div>` : ''}
      ${info[2] ? `<div class="meta">🛒 آخر زيارة للصيدلية: ${D(info[2])} (من ${days(ago(info[2]))})</div>` : ''}
      ${chron.length ? section('⏰ أصناف بنتابعها معاه', `<ul class="its">${chron.map(i => `<li><span>${esc(nm(i[0]))}${stk(i[0])}</span><span class="s">كل ${i[1]} يوم (${esc(i[2])}) · <b>يخلص حوالي ${D(i[4])}</b></span></li>`).join('')}</ul>`) : ''}
      ${section(`🧾 آخر 90 يوم (${vis.length} فاتورة — ${M(vTot)})`, vis.length ? `<div class="tw"><table><tr><th>اليوم</th><th>قيمة الفواتير</th></tr>${vis.slice(0, 12).map(x => `<tr><td>${D(x[0])} (${days(ago(x[0]))})</td><td>${M(x[1])}</td></tr>`).join('')}</table></div>${vis.length > 12 ? `<div class="meta">+ ${vis.length - 12} أقدم</div>` : ''}` : '<div class="meta">مفيش فواتير في آخر 90 يوم.</div>')}
      ${section('📝 ملاحظات', noteBox(id) + `<div class="act">${noteBtn(id)}</div>`)}
      ${section(`💊 الأصناف اللي اشتراها (${buys.length}) — من أول 2024`, buys.length ? `<div class="tw"><table><tr><th>الصنف</th><th>اشتراه</th><th>آخر مرة</th></tr>${rows.map(x => `<tr><td>${esc(x.n)}${stk(x.n)}</td><td>${times(x.times)}</td><td>${D(x.last)} · من ${days(ago(x.last))}</td></tr>`).join('')}</table></div>${buys.length > 25 && !ov._all ? '<button class="ghost more" id="pfAll">عرض كل الأصناف</button>' : ''}` : '<div class="meta">مفيش مشتريات متسجلة.</div>')}
      ${section(`📞 التواصل معاه (${logs.length})`, `${ROLE === 'emp' && !MY.dev ? '<div class="meta">بتشوف التواصل اللي سجّلته إنت بس.</div>' : ''}${logs.length ? `<div class="tw"><table><tr><th>اليوم</th><th>النتيجة</th><th>الموظف</th><th>ملاحظة</th><th>اشترى بعدها؟</th></tr>${logs.slice(0, 12).map(r => { const w = boughtAfter(r); return `<tr><td>${D(r.day)}</td><td>${esc(r.result)}${r.remind ? ' ⏰' : ''}</td><td>${esc(r.byName || '')}</td><td>${esc(r.note || '')}</td><td>${w ? '✅ ' + M(w.amt) : ''}</td></tr>`; }).join('')}</table></div>` : '<div class="meta">لسه محدش سجّل تواصل معاه.</div>'}`)}`;
    $('#pfX', ov).onclick = () => ov.remove();
    if ($('#pfAll', ov)) $('#pfAll', ov).onclick = () => { ov._all = true; draw(); };
    wireCpn(ov); wireNotes(ov);
    if (!matchMedia('(pointer:coarse)').matches) ov.querySelectorAll('.ph a').forEach(x => x.onclick = e => { e.preventDefault(); copy(x.href.replace('tel:', ''), 'الرقم اتنسخ ✓'); });
  };
  draw();
}
function logView() {
  const rows = [...LOG].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  $('#cbody', ROOT).innerHTML = `<p class="why">كل تواصل اتسجل. لو اتسجل غلط، امسحه.</p><div class="card tw"><table>
    <tr><th>اليوم</th><th>العميل</th><th>النتيجة</th><th>ملاحظة</th><th>اشترى بعدها؟</th><th></th></tr>
    ${rows.map(r => { const w = boughtAfter(r); return `<tr><td>${D(r.day)}</td><td>${esc(r.name)}</td><td>${esc(r.result)}</td><td>${esc(r.note || '')}</td>
      <td>${w ? '✅ ' + M(w.amt) : ''}</td><td>${ROLE === 'admin' ? `<button class="ghost sm" data-del="${r._id}">مسح</button>` : ''}</td></tr>`; }).join('')
      || '<tr><td colspan="6">لسه مفيش تواصل متسجل.</td></tr>'}</table></div>`;
  $('#cbody', ROOT).querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm('تمسح التسجيل ده؟')) return;
    try { await delLog(b.dataset.del); render(); } catch (e) { toast('متمسحش: ' + (e.code || e.message)); }
  });
}
/* ---------- بحث بصنف: مين اشترى صنف معين (أي صنف) من أول 2024 ---------- */
async function loadHist() {
  if (H) return;
  let raw;
  if (LOCAL) raw = LOCAL.hist;
  else {
    const m = await getDoc(doc(DB, 'crm_hist', 'meta'));
    if (!m.exists()) { H = { none: true }; return; }
    const k = JSON.parse(m.data().d), buys = [], cust = {};
    for (let i = 0; i < k.buys; i++) { const c = await getDoc(doc(DB, 'crm_hist', 'buys_' + i)); buys.push(...JSON.parse(c.data().d)); }
    for (let i = 0; i < k.cust; i++) { const c = await getDoc(doc(DB, 'crm_hist', 'cust_' + i)); Object.assign(cust, JSON.parse(c.data().d)); }
    const it = await getDoc(doc(DB, 'crm_hist', 'items'));
    raw = { buys, cust, items: JSON.parse(it.data().d), at: k.at };
  }
  const byItem = {};
  for (const b of raw.buys) (byItem[b[1]] = byItem[b[1]] || []).push(b);
  const list = Object.entries(raw.items).map(([id, n]) => [+id, n, (byItem[id] || []).length]).filter(x => x[2]);
  H = { ...raw, byItem, list };
}
const since = m => m ? addDays(today(), -30 * m) : '';
const times = n => n === 1 ? 'مرة' : n === 2 ? 'مرتين' : n <= 10 ? `${n} مرات` : `${n} مرة`;
function custsFor(ids, from) {
  const per = {};
  for (const id of ids) for (const [c, , n, last] of (H.byItem[id] || [])) {
    if (last < from) continue;
    const p = per[c] || (per[c] = { c, n: 0, last: '', items: new Set() });
    p.n += n; if (last > p.last) p.last = last; p.items.add(H.items[id]);
  }
  return Object.values(per).sort((a, b) => b.last.localeCompare(a.last));
}
/* ---------- 📝 ملاحظات العميل (8/12، طلبه) ----------
   crm_notes/{كود العميل} = {text, byName, uid, at, day} — ملاحظة واحدة مشتركة للفريق (بتظهر على الكارت وفي ملف العميل). المسح = حفظ نص فاضي (علشان الكاش التدريجي يشوفه).
   بتتقرا كاش تدريجي زي سجل التواصل (قراية كاملة أول فتحة في اليوم). لو القواعد لسه متنشرتش: الزرار بيقول كده والباقي شغال عادي. */
const NOTES = {};
let NOTES_ERR = '';
const NOTEC_KEY = 'crm_notes_cache_v1';
async function loadNotes() {
  if (LOCAL) { Object.assign(NOTES, LOCAL.notes || {}); return; }
  const uid = logUid(); let c = null; try { c = JSON.parse(localStorage.getItem(NOTEC_KEY) || 'null'); } catch (e) {}
  const ok = !!(c && c.u && c.u === uid && c.fullDay === today() && c.map);
  try {
    const q = ok ? query(collection(DB, 'crm_notes'), where('at', '>', sinceOf(c.sync, c.fullDay))) : collection(DB, 'crm_notes');
    const map = ok ? c.map : {}, started = new Date().toISOString(), snap = await getDocs(q);
    snap.docs.forEach(d => { map[d.id] = d.data(); });
    Object.assign(NOTES, map); NOTES_ERR = '';
    try { localStorage.setItem(NOTEC_KEY, JSON.stringify({ u: uid, fullDay: ok ? c.fullDay : snap.metadata.fromCache ? '' : today(), sync: snap.metadata.fromCache ? c && c.sync : started, map })); } catch (e) {}
  } catch (e) { NOTES_ERR = e.code || e.message || 'error'; }
}
async function saveNote(id, text) {
  const rec = { text: String(text).trim().slice(0, 500), byName: MY.name || '', uid: logUid(), at: new Date().toISOString(), day: today() };
  if (!LOCAL) await setDoc(doc(DB, 'crm_notes', String(id)), rec);
  NOTES[id] = rec;
  if (!LOCAL) { try { const c = JSON.parse(localStorage.getItem(NOTEC_KEY) || 'null'); if (c && c.map) { c.map[id] = rec; localStorage.setItem(NOTEC_KEY, JSON.stringify(c)); } } catch (e) {} }
}
const noteView = id => { const n = NOTES[id]; return n && n.text ? `<div class="last nt">📝 ${esc(n.text)} <span class="meta">— ${esc(n.byName || '')} · ${D(n.day)}</span></div>` : ''; };
const noteBox = id => `<div data-ntb="${id}">${noteView(id)}</div>`;
const noteBtn = id => ROLE === 'admin' || ROLE === 'emp' ? `<button class="ghost" data-note="${id}">📝 ${NOTES[id] && NOTES[id].text ? 'عدّل الملاحظة' : 'ملاحظة'}</button>` : '';
function wireNotes(b) {
  b.querySelectorAll('[data-note]').forEach(x => x.onclick = () => {
    const id = +x.dataset.note, box = b.querySelector(`[data-ntb="${id}"]`); if (!box) return;
    if (NOTES_ERR) { toast('الملاحظات لسه مش شغالة — القواعد محتاجة نشر (' + NOTES_ERR + ')'); return; }
    box.innerHTML = `<textarea rows="3" maxlength="500" style="width:100%" placeholder="ملاحظة عن العميل — مثلاً: بيفضل التوصيل بعد العصر · الدوا لوالده · بيدفع فيزا">${esc((NOTES[id] || {}).text || '')}</textarea>
      <div class="act"><button data-nsave>حفظ</button><button class="ghost" data-ncancel>إلغاء</button></div>`;
    $('[data-ncancel]', box).onclick = () => { box.innerHTML = noteView(id); };
    $('[data-nsave]', box).onclick = async e => {
      e.target.disabled = true;
      try { await saveNote(id, $('textarea', box).value); box.innerHTML = noteView(id); x.textContent = '📝 ' + (NOTES[id].text ? 'عدّل الملاحظة' : 'ملاحظة'); toast('الملاحظة اتحفظت ✓'); }
      catch (er) { e.target.disabled = false; toast('متحفظتش: ' + (er.code || er.message)); }
    };
  });
}
/* ---------- 🔔 ابلغني لما يوصل (8/12، طلبه) ----------
   من «بحث بصنف/بحث بعميل»: الموظف يسجّل صنف العميل مستنيه ← crm_wait. السيرفر بيقراها كأنها صف في شيت طلبات العملاء (cust_orders.site_rows)،
   فنفس خط السير شغال: تنبيه جروب الفرع لما الصنف يوصل · المتأخر · «🧍 طلب عميل» في الطلبية · وواتساب «الصنف وصل» للعميل (لو اتفعّل). */
function waitBtn(id, item) {
  return ROLE === 'admin' || ROLE === 'emp' ? `<button class="ghost" data-wait="${id}" data-witem="${esc(nm(item || ''))}">🔔 ابلغني لما يوصل</button>` : '';
}
const waitBox = id => `<div data-wtb="${id}"></div>`;
const cairoNow = () => new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 19);
function wireWait(b) {
  b.querySelectorAll('[data-wait]').forEach(x => x.onclick = () => {
    const id = +x.dataset.wait, box = b.querySelector(`[data-wtb="${id}"]`); if (!box) return;
    const info = (H && H.cust && H.cust[id]) || ['', [], null], phone = ((info[1] || [])[0]) || '';
    box.innerHTML = `<div class="last"><b>🔔 تسجيل طلب — هنبلغكم لما الصنف يوصل</b>
      <div class="ctl" style="margin-top:6px"><input type="search" data-wi placeholder="اسم الصنف" value="${esc(x.dataset.witem)}"><input type="number" data-wq min="1" max="50" value="1" style="max-width:90px" aria-label="الكمية"></div>
      ${phone ? '' : '<div class="meta" style="color:#A32E1E">⚠️ العميل ده مفيش له رقم متسجل — التنبيه هيوصل للفرع بس، مش هنقدر نبلّغ العميل.</div>'}
      <div class="act"><button data-wsave>سجّل</button><button class="ghost" data-wcancel>إلغاء</button></div></div>`;
    $('[data-wcancel]', box).onclick = () => { box.innerHTML = ''; };
    $('[data-wsave]', box).onclick = async e => {
      const item = $('[data-wi]', box).value.trim(), qty = String(Math.max(1, Math.min(50, +$('[data-wq]', box).value || 1)));
      if (item.length < 3) { toast('اكتب اسم الصنف'); return; }
      e.target.disabled = true;
      const rec = { item: item.slice(0, 120), qty, cust: nm(info[0] || (cardFor(id) || {}).name || String(id)).slice(0, 80), custId: String(id), phone, emp: MY.name || '', uid: logUid(), at: cairoNow(), st: '' };
      try { if (!LOCAL) await addDoc(collection(DB, 'crm_wait'), rec); box.innerHTML = `<div class="last win">🔔 اتسجّل: ${esc(item)} × ${qty} — هيظهر تنبيه في جروب الفرع أول ما يوصل (بيتفحص كل نص ساعة).</div>`; }
      catch (er) { e.target.disabled = false; toast(er.code === 'permission-denied' ? 'التسجيل لسه مش شغال — القواعد محتاجة نشر' : 'متسجلش: ' + (er.code || er.message)); }
    };
  });
}
/* ---------- رسالة متابعة جنب نتايج البحث (7/12، طلبه — الصنف الناقص اللي رجع، أو متابعة عميل على صنف) ----------
   «بحث بصنف» ← الصنف اللي بتدوّر عليه · «بحث بعميل» ← مربع «الصنف» (اختياري). نوعين: ✅ الصنف متوفر · 🔔 متابعة. من غير جرعات ولا خصومات.
   نسخ الرسالة + أزرار النتيجة (بتتسجل في سجل التواصل بقايمة «بحث صنف/بحث عميل»). */
const FU = { mode: 'ok' };
const itemMsg = (name, item, mode) => addComm(addSite(addAsk(itemMsg0(name, item, mode))));
function itemMsg0(name, item, mode) {
  const hi = `أهلاً ${greetA(name)} 🌿\nمعاك صيدلية أنس نحيلة`, it = nm(item || '');
  if (!it) return `${hi}، بنطمن على حضرتك. ولو احتجت أي حاجة نوصلهالك لحد باب بيتك، وأي استفسار إحنا موجودين 💚`;
  return mode === 'fu'
    ? `${hi}، بنطمن على حضرتك. آخر مرة كنت بتاخد (${it})، ولو قرّب يخلص أو محتاجه نوصله لحد باب بيتك. وأي استفسار إحنا موجودين 💚`
    : `${hi}. الصنف اللي كنت بتاخده (${it}) متوفر عندنا دلوقتي. لو تحب نوصلهولك لحد باب بيتك قولنا، وأي حاجة تانية تحتاجها إحنا موجودين 💚`;
}
const modeChips = () => `<div class="ctl chips"><button class="chip ${FU.mode === 'ok' ? 'on' : ''}" data-fumode="ok">✅ الصنف متوفر</button><button class="chip ${FU.mode === 'fu' ? 'on' : ''}" data-fumode="fu">🔔 متابعة</button></div>`;
function fuBox(id, name, item, status) {
  const msg = itemMsg(name, item, FU.mode), edit = ROLE === 'admin' || ROLE === 'emp';
  CUSTOM[id] = { id, name, status, monthly: 0, msg };
  return `<details class="msg"><summary>الرسالة</summary><pre>${esc(msg)}</pre></details>
    <div class="act"><button class="ghost" data-fucopy="${id}">📋 نسخ الرسالة</button>${edit ? RES.map(([k, t, cl]) => `<button class="r-${cl}" data-res="${k}" data-id="${id}">${t}</button>`).join('') : ''}${waitBtn(id, item)}${noteBtn(id)}</div>${lastBox(id)}${noteBox(id)}${waitBox(id)}`;
}
// النسخ هنا بينسخ النص اللي ظاهر بالظبط (مش msgOf — دي بتضيف نصيحة/سطر سوشيال وبتعيد صياغة رسالة القوايم)
const wireFu = b => { b.querySelectorAll('[data-fucopy]').forEach(x => x.onclick = () => copy(CUSTOM[+x.dataset.fucopy].msg)); wireWait(b); };
function findView() {
  const body = $('#cbody', ROOT);
  if (!H) {
    body.innerHTML = '<div class="card"><p class="sub">جاري تحميل مشتريات العملاء…</p></div>';
    loadHist().then(findView).catch(e => { body.innerHTML = `<div class="banner bad">مقدرتش أحمّل المشتريات: ${esc(e.code || e.message)}</div>`; });
    return;
  }
  if (H.none) { body.innerHTML = '<div class="banner">لسه السيرفر مرفعش سجل المشتريات — هيظهر بعد أول تشغيل بعد التحديث.</div>'; return; }
  const q = HS.q.trim().toLowerCase();
  const hits = q.length < 2 ? [] : H.list.filter(x => x[1].toLowerCase().includes(q)).sort((a, b) => b[2] - a[2]);
  const ids = HS.sel === '*' ? hits.map(x => x[0]) : (HS.sel ? [HS.sel] : []);
  let res = '';
  if (HS.sel) {
    const rows = custsFor(ids, since(HS.months));
    const title = HS.sel === '*' ? `كل الأصناف اللي فيها «${esc(HS.q)}» (${ids.length} صنف)` : esc(H.items[HS.sel]) + stk(H.items[HS.sel]);
    const allPh = rows.map(r => ((H.cust[r.c] || [])[1] || [])[0]).filter(Boolean);
    res = `<div class="hc" style="margin-top:10px"><h3 style="margin:0 0 6px">${title}</h3>
      <p class="why">${N(rows.length)} عميل اشتروه${HS.months ? ` في آخر ${HS.months} شهور` : ' من أول 2024'} — الأحدث الأول.</p>
      ${modeChips()}
      <div class="ctl chips">${[[0, 'الكل'], [3, 'آخر 3 شهور'], [6, 'آخر 6 شهور'], [12, 'آخر سنة']].map(([m, t]) =>
        `<button class="chip ${HS.months === m ? 'on' : ''}" data-m="${m}">${t}</button>`).join('')}
        ${allPh.length ? `<button class="chip" id="hcopy">📋 نسخ كل الأرقام (${allPh.length})</button>` : ''}</div>
      <div class="hl">${rows.slice(0, HS.shown).map(r => {
        const [name, ph, vis, dl] = H.cust[r.c] || ['', [], null, false];
        return `<div class="hr"><div class="hn prof" data-prof="${r.c}">${esc(nm(name))}${dl ? ' <span class="bd dl">توصيل</span>' : ''}${hasDisc(name) ? ' <span class="bd" style="background:#C2417A">خصم</span>' : ''}</div>
          ${HS.sel === '*' ? `<div class="hs">${esc([...r.items].slice(0, 3).join(' · '))}</div>` : ''}
          <div class="ph">${(ph || []).map(phBtn).join('') || '<span class="hs">مفيش رقم</span>'}</div>
          <div class="hs">اشترى ${times(r.n)} · آخر مرة ${D(r.last)} · آخر زيارة للصيدلية ${D(vis)}</div>${fuBox(r.c, name, HS.sel === '*' ? [...r.items].slice(0, 2).join(' + ') : H.items[HS.sel], 'بحث صنف')}</div>`;
      }).join('')}
      </div>${rows.length > HS.shown ? `<button class="ghost more" id="hmore">عرض المزيد (${rows.length - HS.shown})</button>` : ''}</div>`;
  }
  body.innerHTML = `<p class="why">اكتب اسم أي صنف (دوا أو تجميل أو أي حاجة) وتطلعلك كل العملاء المسجلين اللي اشتروه من أول 2024 بأرقامهم — مفيد للعروض.
      آخر تحديث: ${esc(H.at || META.at || '')}.</p>
    <div class="ctl"><input type="search" id="hq" placeholder="اسم الصنف أو جزء منه — مثلاً NEBULA أو MOLFIX" value="${esc(HS.q)}"></div>
    ${!HS.sel && q.length >= 2 ? `<div class="hc">${hits.length ? `
      ${hits.length > 1 ? `<button class="ghost" data-sel="*" style="margin-bottom:8px">كل الأصناف اللي فيها «${esc(HS.q)}» — ${hits.length} صنف</button>` : ''}
      <div class="tw"><table>${hits.slice(0, 25).map(([id, n, k]) => `<tr data-sel="${id}" style="cursor:pointer"><td>${esc(n)}${stk(n)}</td><td>${N(k)} عميل</td></tr>`).join('')}</table></div>`
      : '<p class="sub">مفيش صنف بالاسم ده اتباع لعميل مسجل.</p>'}</div>` : ''}
    ${HS.sel ? `<button class="ghost sm" id="hback">← بحث تاني</button>` : ''}${res}`;
  $('#hq', body).oninput = e => { HS.q = e.target.value; HS.sel = null; HS.shown = 60; const p = e.target.selectionStart; findView(); const j = $('#hq', ROOT); j.focus(); j.setSelectionRange(p, p); };
  body.querySelectorAll('[data-sel]').forEach(x => x.onclick = () => { HS.sel = x.dataset.sel === '*' ? '*' : +x.dataset.sel; HS.shown = 60; findView(); });
  body.querySelectorAll('[data-m]').forEach(x => x.onclick = () => { HS.months = +x.dataset.m; findView(); });
  body.querySelectorAll('[data-fumode]').forEach(x => x.onclick = () => { FU.mode = x.dataset.fumode; findView(); });
  hooks(body); wireFu(body);
  if ($('#hback', body)) $('#hback', body).onclick = () => { HS.sel = null; findView(); };
  body.querySelectorAll('[data-prof]').forEach(x => x.onclick = () => openProfile(+x.dataset.prof));
  if ($('#hmore', body)) $('#hmore', body).onclick = () => { HS.shown += 60; findView(); };
  if ($('#hcopy', body)) $('#hcopy', body).onclick = () => {
    const seen = custsFor(ids, since(HS.months)).map(r => ((H.cust[r.c] || [])[1] || [])[0]).filter(Boolean);
    copy(seen.join('\n'), 'الأرقام اتنسخت ✓');
  };
  if (!matchMedia('(pointer:coarse)').matches) body.querySelectorAll('.ph a').forEach(x => x.onclick = e => { e.preventDefault(); copy(x.href.replace('tel:', ''), 'الرقم اتنسخ ✓'); });
  wireCpn(body);
}


/* ---------- تبويبات الحملات (4/11): حفاضات ولبن + عملاء السوشيال — من نفس بيانات "بحث بصنف" ---------- */
const DIA_RX = /حفاض|PAMPERS|MOLFIX|BABY ?JOY|DIAPER|\bPANTS\b/i, WIPE_RX = /WIP|WET|مناديل|منديل|TISSUE/i, ADULT_RX = /SANI|ADULT|كبار|TENA/i;
const MILK_RX = /\bNAN\b|S-?26|NIDO|NESTOGEN|APTAMIL|BEBELAC|HERO ?BABY|NUTRASENSE|NUTRADEFENSE|SIMILAC|ENFAMIL|CERELAC|LACTOGEN|NUTRILON|ALFAMINO|NEOCATE|ISOMIL|MILUPA|FARLEY|لبن اطفال|لبن أطفال/i;
const FOOD_RX = /CERELAC|فواك|فاكه|خضار|خضروات|مشكل|PUREE|FRUIT/i;     // سيريلاك وبرطمانات الفاكهة أكل مش لبن
const kindOf = n => WIPE_RX.test(n) || ADULT_RX.test(n) ? '' : DIA_RX.test(n) ? 'd' : MILK_RX.test(n) && !FOOD_RX.test(n) ? 'm' : '';
const SOC_RX = /سوشيال|social/i;
let BB = { q: '', kind: '', from: '2026-09-26', shown: 40 }, SO = { q: '', from: '2026-09-01', shown: 40 };
const ago = d => d ? Math.max(0, Math.round((new Date(today() + 'T12:00:00Z') - new Date(String(d).slice(0, 10) + 'T12:00:00Z')) / 864e5)) : null;
// اسم التحية: من غير علامات السيستم وكلمة سوشيال
function greet(name) {
  const s = String(name).replace(/[*•.]/g, ' ').replace(/(خصم|اجل|آجل|نقدي|مؤجل|فيزا)\s*\d*/g, ' ').replace(/سوشيال|social/ig, ' ')
    .replace(/(?<![A-Za-zء-ي])[dDoO](?![A-Za-z])/g, ' ').replace(/^\s*[dDoO](?=[ء-ي])/, '').replace(/\d+/g, ' ');
  return s.replace(/\s+/g, ' ').trim() || 'حضرتك';
}
let IK = null, BYC = null;
function histIndex() {
  if (BYC) return;
  IK = {}; BYC = {};
  for (const [c, it, , last] of H.buys) {
    const nmI = H.items[it] || ''; if (!(it in IK)) IK[it] = kindOf(nmI);
    (BYC[c] = BYC[c] || []).push([nmI, last, IK[it]]);
  }
}
function babyRows() {
  histIndex(); const rows = [];
  for (const [c, arr] of Object.entries(BYC)) {
    const keep = arr.filter(x => x[2] && x[1] >= BB.from); if (!keep.length) continue;
    const hasD = keep.some(x => x[2] === 'd'), hasM = keep.some(x => x[2] === 'm');
    if (BB.kind === 'd' && !hasD || BB.kind === 'm' && !hasM || BB.kind === 'dm' && !(hasD && hasM)) continue;
    const info = H.cust[c] || ['', [], null, false], name = nm(info[0]);
    if (!name || SOC_RX.test(info[0] || '')) continue;            // السوشيال في تبويبهم بس
    if (noInt(c) || (ROLE === 'emp' && owner(c))) continue;          // مش مهتم / عليه اسم موظف (بتاعه في «عملائي»)
    const q = BB.q.trim().toLowerCase();
    if (q && !name.toLowerCase().includes(q) && !(info[1] || []).join(' ').includes(q)) continue;
    keep.sort((a, b) => b[1].localeCompare(a[1]));
    rows.push({ c: +c, name, ph: info[1] || [], deliv: info[3], keep, hasD, hasM, last: keep[0][1], area: info[4] || '', street: info[5] || '' });
  }
  return rows.sort((a, b) => a.last.localeCompare(b.last));         // الأقدم الأول
}
function lastBox(id) {
  const L = logsOf(id)[0], won = L && boughtAfter(L); if (!L) return '';
  return `<div class="last ${won ? 'win' : ''}">${won ? `✅ اشترى بعد التواصل: ${M(won.amt)} يوم ${D(won.day)} — ` : ''}
    آخر تواصل: ${esc(L.result)} يوم ${D(L.day)}${L.byName ? ' (' + esc(L.byName) + ')' : ''}${L.note ? ' — ' + esc(L.note) : ''}</div>`;
}
// (12/11) كروت الحملات بقت نفس الكارت الأساسي (card): زرار «أنا هتابعه»، «عملائي»، النصيحة، وتسجيل النتيجة بعد الحجز.
// camp: 'baby' | 'soc' · grp: مفاتيح GRP · tk: أنواع النصايح ('d' حفاضات / 'm' لبن) · الكارت بيتحفظ كنسخة لما الموظف يحجزه.
function campCard(r, camp, grp, msg, tk) {
  const tk2 = camp === 'price' || camp === 'ivz' || camp === 'top' ? '' : (tkOfCust(r.c) || tk || '');
  CUSTOM[r.c] = { id: r.c, name: r.name, status: camp === 'soc' ? 'سوشيال' : camp === 'vit' ? 'فيتامينات' : camp === 'price' ? 'سعر اتغير' : camp === 'ivz' ? IVZ_LIST : camp === 'top' ? 'أهم العملاء' : 'حفاضات ولبن', monthly: 0, msg, camp, grp, tk: tk2 || undefined,
    phones: r.ph || [], deliv: !!r.deliv, last: r.last, v90: r.v90 || 0, visit: null, late: 0,
    area: [r.area, r.street].filter(Boolean).join(' — '),
    items: r.keep.slice(0, 5).map(x => [x[0], null, 'آخر شراء', null, x[1], null]) };
  return card(CUSTOM[r.c]);
}
function campShell(html, ctl) {
  $('#cbody', ROOT).innerHTML = html;
  const b = $('#cbody', ROOT); ctl(b); hooks(b);
}
function histGate(then) {
  const body = $('#cbody', ROOT);
  if (!H) {
    body.innerHTML = '<div class="card"><p class="sub">جاري تحميل مشتريات العملاء…</p></div>';
    loadHist().then(then).catch(e => { body.innerHTML = `<div class="banner bad">مقدرتش أحمّل المشتريات: ${esc(e.code || e.message)}</div>`; });
    return false;
  }
  if (H.none) { body.innerHTML = '<div class="banner">لسه السيرفر مرفعش سجل المشتريات.</div>'; return false; }
  return true;
}
function babyView() {
  if (!histGate(babyView)) return;
  const rows = babyRows();
  const kinds = [['', 'الكل'], ['d', 'حفاضات'], ['m', 'لبن'], ['dm', 'الاتنين']].map(([k, t]) => `<button class="chip ${BB.kind === k ? 'on' : ''}" data-kind="${k}">${t}</button>`).join('');
  const html = `<p class="why"><b>🍼 حفاضات ولبن</b> — كل عميل مسجل اشترى حفاضات أو لبن أطفال من <b>${D(BB.from)}</b>، الأقدم شراءً الأول (مفيش حد مخفي). المناديل مش محسوبة. <b>${N(rows.length)}</b> عميل.</p>
    <div class="ctl"><input type="search" id="bq" placeholder="اسم العميل أو التليفون" value="${esc(BB.q)}">
      <label class="chip">من <input type="date" id="bfrom" value="${BB.from}" style="width:auto;min-height:0"></label></div>
    <div class="ctl chips">${kinds}</div>
    <div id="clist">${rows.slice(0, BB.shown).map(r => {
      const grp = [r.hasD && 'diaper', r.hasM && 'milk'].filter(Boolean), tk = (r.hasD ? 'd' : '') + (r.hasM ? 'm' : '');
      const its = r.keep.slice(0, 3).map(x => '• ' + nm(x[0])).join('\n');
      const msg = `أهلاً ${greetA(r.name)} 🌿\nمعاك صيدلية أنس نحيلة، بنطمن على حضرتك وعلى البيبي 💚\nآخر مرة حضرتك أخدت من عندنا:\n${its}\nلو محتاج تاني، ابعتلنا ونوصّلهم لحد باب بيتك.`;
      return campCard(r, 'baby', grp, msg, tk);
    }).join('') || '<div class="banner">مفيش عملاء بالفلاتر دي.</div>'}</div>
    ${rows.length > BB.shown ? `<button class="ghost more" id="bmore">عرض المزيد (${rows.length - BB.shown})</button>` : ''}`;
  campShell(html, b => {
    $('#bq', b).oninput = e => { BB.q = e.target.value; BB.shown = 40; const p = e.target.selectionStart; babyView(); const i = $('#bq', ROOT); i.focus(); i.setSelectionRange(p, p); };
    $('#bfrom', b).onchange = e => { if (e.target.value) { BB.from = e.target.value; BB.shown = 40; babyView(); } };
    b.querySelectorAll('[data-kind]').forEach(x => x.onclick = () => { BB.kind = x.dataset.kind; BB.shown = 40; babyView(); });
    if ($('#bmore', b)) $('#bmore', b).onclick = () => { BB.shown += 40; babyView(); };
  });
}
function socRows() {
  histIndex(); const rows = [];
  for (const [c, info] of Object.entries(H.cust)) {
    if (!SOC_RX.test(info[0] || '')) continue;
    if (noInt(c) || (ROLE === 'emp' && owner(c))) continue;          // مش مهتم / عليه اسم موظف (بتاعه في «عملائي»)
    const last = info[2]; if (!last || last < SO.from) continue;
    const q = SO.q.trim().toLowerCase(), name = nm(info[0]);
    if (q && !name.toLowerCase().includes(q) && !(info[1] || []).join(' ').includes(q)) continue;
    const keep = [...(BYC[c] || [])].sort((a, b) => b[1].localeCompare(a[1])).slice(0, 4);
    const v90 = (VIS[c] || []).reduce((a, x) => a + x[1], 0);
    rows.push({ c: +c, name, ph: info[1] || [], deliv: info[3], keep, last, v90, area: info[4] || '', street: info[5] || '' });
  }
  return rows.sort((a, b) => a.last.localeCompare(b.last));         // الأقدم الأول
}
function socView() {
  if (!histGate(socView)) return;
  const rows = socRows();
  const html = `<p class="why"><b>📣 عملاء السوشيال</b> — العملاء اللي اسمهم فيه «سوشيال» (جُم من الإعلانات)، من آخر زيارة <b>${D(SO.from)}</b>، الأقدم الأول. <b>${N(rows.length)}</b> عميل.</p>
    <div class="ctl"><input type="search" id="sq" placeholder="اسم العميل أو التليفون" value="${esc(SO.q)}">
      <label class="chip">من <input type="date" id="sfrom" value="${SO.from}" style="width:auto;min-height:0"></label>
      <button class="chip" id="sall">كل الوقت</button></div>
    <div id="clist">${rows.slice(0, SO.shown).map(r => {
      const msg = `أهلاً ${greetA(r.name)} 🌿 معاك صيدلية أنس نحيلة.\n${SOC_LINE}\nبنطمن على حضرتك، وحابين نفكرك إننا موجودين 24 ساعة والتوصيل لحد البيت.\nوعندنا كمان خصومات على مستحضرات التجميل 💚`;
      return campCard(r, 'soc', ['soc'], msg);
    }).join('') || '<div class="banner">مفيش عملاء بالفلاتر دي.</div>'}</div>
    ${rows.length > SO.shown ? `<button class="ghost more" id="smore">عرض المزيد (${rows.length - SO.shown})</button>` : ''}`;
  campShell(html, b => {
    $('#sq', b).oninput = e => { SO.q = e.target.value; SO.shown = 40; const p = e.target.selectionStart; socView(); const i = $('#sq', ROOT); i.focus(); i.setSelectionRange(p, p); };
    $('#sfrom', b).onchange = e => { if (e.target.value) { SO.from = e.target.value; SO.shown = 40; socView(); } };
    $('#sall', b).onclick = () => { SO.from = '2000-01-01'; SO.shown = 40; socView(); };
    if ($('#smore', b)) $('#smore', b).onclick = () => { SO.shown += 40; socView(); };
  });
}

/* ---------- تبويب الفيتامينات (17/11، طلبه): LIMITLESS بأنواعه + فيتامينات تانية معروفة — بنصايح فيتامينات وسؤال للعميل ---------- */
const LIM_RX = /LIMITL[A-Z]SS/i;
const VIT_RX = /LIMITL[A-Z]SS|CENTRUM|SUPRADYN|BEROCCA|REVITAL|SEVEN ?SEAS|VITAMIN|فيتامين/i;
let VT = { q: '', kind: '', from: '2026-09-01', shown: 40 };
function vitRows() {
  histIndex(); const rows = [];
  for (const [c, arr] of Object.entries(BYC)) {
    const keep = arr.filter(x => VIT_RX.test(x[0]) && x[1] >= VT.from); if (!keep.length) continue;
    const hasL = keep.some(x => LIM_RX.test(x[0]));
    if (VT.kind === 'l' && !hasL || VT.kind === 'o' && keep.every(x => LIM_RX.test(x[0]))) continue;
    const info = H.cust[c] || ['', [], null, false], name = nm(info[0]);
    if (!name || SOC_RX.test(info[0] || '')) continue;
    if (noInt(c) || (ROLE === 'emp' && owner(c))) continue;
    const q = VT.q.trim().toLowerCase();
    if (q && !name.toLowerCase().includes(q) && !(info[1] || []).join(' ').includes(q)) continue;
    keep.sort((a, b) => b[1].localeCompare(a[1]));
    rows.push({ c: +c, name, ph: info[1] || [], deliv: info[3], keep, last: keep[0][1], area: info[4] || '', street: info[5] || '' });
  }
  return rows.sort((a, b) => a.last.localeCompare(b.last));         // الأقدم الأول
}
function vitView() {
  if (!histGate(vitView)) return;
  const rows = vitRows();
  const kinds = [['', 'الكل'], ['l', 'ليميت ليس'], ['o', 'فيتامينات تانية']].map(([k, t]) => `<button class="chip ${VT.kind === k ? 'on' : ''}" data-kind="${k}">${t}</button>`).join('');
  const html = `<p class="why"><b>💊 فيتامينات</b> — كل عميل مسجل اشترى LIMITLESS بأنواعه أو فيتامينات معروفة (Centrum وغيره) من <b>${D(VT.from)}</b>، الأقدم شراءً الأول. الرسالة فيها زرار نصيحة + سؤال يخلّي العميل يرد. <b>${N(rows.length)}</b> عميل.</p>
    <div class="ctl"><input type="search" id="vq" placeholder="اسم العميل أو التليفون" value="${esc(VT.q)}">
      <label class="chip">من <input type="date" id="vfrom" value="${VT.from}" style="width:auto;min-height:0"></label></div>
    <div class="ctl chips">${kinds}</div>
    <div id="clist">${rows.slice(0, VT.shown).map(r => {
      const its = r.keep.slice(0, 3).map(x => '• ' + nm(x[0])).join('\n');
      const msg = `أهلاً ${greetA(r.name)} 🌿\nمعاك صيدلية أنس نحيلة، بنطمن على حضرتك 💚\nآخر مرة أخدت عندنا:\n${its}\nمتوفرين، ولو قرّب يخلص نوصّله لحد باب بيتك لو تحب.`;
      return campCard(r, 'vit', ['vit'], msg, 'v');
    }).join('') || '<div class="banner">مفيش عملاء بالفلاتر دي.</div>'}</div>
    ${rows.length > VT.shown ? `<button class="ghost more" id="vmore">عرض المزيد (${rows.length - VT.shown})</button>` : ''}`;
  campShell(html, b => {
    $('#vq', b).oninput = e => { VT.q = e.target.value; VT.shown = 40; const p = e.target.selectionStart; vitView(); const i = $('#vq', ROOT); i.focus(); i.setSelectionRange(p, p); };
    $('#vfrom', b).onchange = e => { if (e.target.value) { VT.from = e.target.value; VT.shown = 40; vitView(); } };
    b.querySelectorAll('[data-kind]').forEach(x => x.onclick = () => { VT.kind = x.dataset.kind; VT.shown = 40; vitView(); });
    if ($('#vmore', b)) $('#vmore', b).onclick = () => { VT.shown += 40; vitView(); };
  });
}

/* ---------- 🎁 عرض الإيفرزين (27/12، طلبه): مشتريين لوسيون/سبراي إيفرزين من 2024 (الأقراص دوا — برّه). الرسالة معتمدة منه بالنص، من غير أي إضافات ---------- */
const IVZ_RX = /IVERZINE.*(LOTION|SPRAY)/i, IVZ_LIST = 'عرض إيفرزين';
const ivzMsg = name => `أهلاً ${greetA(name)} 🌿\nمعاك صيدلية أنس نحيلة\n\nقبل ما السنة تخلص ✨ حبينا نبدأ معاك الجديدة بنضافة وانتعاش\n\n🎁 *عرض آخر السنة*\n2 لوسيون إيفرزين للشعر + شاور جيل Roses 🌹\n*التلاتة بـ 240 ج بس*\n\nابعتلنا كلمة «العرض» ونوصلهولك لحد باب بيتك 🛵`;
let IV = { q: '', kind: 'new', shown: 40 };
function ivzRows() {
  histIndex(); const rows = [], sent = new Set(LOG.filter(l => l.list === IVZ_LIST).map(l => l.cust));
  for (const [c, arr] of Object.entries(BYC)) {
    const keep = arr.filter(x => IVZ_RX.test(x[0])); if (!keep.length) continue;
    const info = H.cust[c] || ['', [], null, false], name = nm(info[0]);
    if (!name || noInt(c) || (ROLE === 'emp' && owner(c))) continue;
    if (IV.kind === 'new' && sent.has(+c)) continue;
    const q = IV.q.trim().toLowerCase();
    if (q && !name.toLowerCase().includes(q) && !(info[1] || []).join(' ').includes(q)) continue;
    keep.sort((a, b) => b[1].localeCompare(a[1]));
    rows.push({ c: +c, name, ph: info[1] || [], deliv: info[3], keep, last: keep[0][1], area: info[4] || '', street: info[5] || '' });
  }
  return rows.sort((a, b) => b.last.localeCompare(a.last));         // الأحدث شراءً الأول
}
function ivzView() {
  if (!histGate(ivzView)) return;
  const rows = ivzRows();
  const kinds = [['new', 'لسه متبعتلوش'], ['', 'الكل']].map(([k, t]) => `<button class="chip ${IV.kind === k ? 'on' : ''}" data-kind="${k}">${t}</button>`).join('');
  const html = `<p class="why"><b>🎁 عرض الإيفرزين</b> — 2 لوسيون إيفرزين + شاور Roses بـ 240 ج. كل عميل مسجل اشترى لوسيون أو سبراي إيفرزين من 2024، الأحدث الأول. <b>${N(rows.length)}</b> عميل. بعد ما تبعت دوس «💬 بعتنا واتس».</p>
    <div class="ctl"><input type="search" id="iq" placeholder="اسم العميل أو التليفون" value="${esc(IV.q)}"></div>
    <div class="ctl chips">${kinds}</div>
    <div id="clist">${rows.slice(0, IV.shown).map(r => campCard(r, 'ivz', [], ivzMsg(r.name))).join('') || '<div class="banner">مفيش عملاء بالفلاتر دي.</div>'}</div>
    ${rows.length > IV.shown ? `<button class="ghost more" id="imore">عرض المزيد (${rows.length - IV.shown})</button>` : ''}`;
  campShell(html, b => {
    $('#iq', b).oninput = e => { IV.q = e.target.value; IV.shown = 40; const p = e.target.selectionStart; ivzView(); const i = $('#iq', ROOT); i.focus(); i.setSelectionRange(p, p); };
    b.querySelectorAll('[data-kind]').forEach(x => x.onclick = () => { IV.kind = x.dataset.kind; IV.shown = 40; ivzView(); });
    if ($('#imore', b)) $('#imore', b).onclick = () => { IV.shown += 40; ivzView(); };
  });
}

/* ---------- ⭐ أهم 70 عميل (28/12، طلبه): السيرفر بيرتّبهم بصافي مشتريات آخر سنة واللي اشتروا خلال 40 يوم (crm/top) ---------- */
let TOP = null, TP = { q: '', shown: 100, kind: 'new' };
const TOP_OFFER_END = '2027-01-01';   // (28/12) الرسالة معتمدة منه بالنص؛ بعد الجمعة 1/1 سطور العرض بتختفي لوحدها
const topMsg = name => `أهلاً ${greetA(name)} 🌿\nمعاك صيدلية أنس نحيلة\n\nحضرتك مش مجرد عميل، إنت صاحب مكان 🤍\nوثقتك فينا طول السنة شرف كبير لينا.\n\n${today() <= TOP_OFFER_END ? 'علشان كده عاملين لحضرتك حاجة مخصوصة:\n🎁 خصم يصل لـ 15% على كل مشترياتك لحد الجمعة 1/1\n🎟️ ومع أي طلب خلال المدة دي، اسم حضرتك يدخل سحب على فاوتشر مشتريات بـ 500 ج من الصيدلية\n\n' : ''}ابعتلنا طلبك، ونوصلك لحد باب بيتك 🛵\nكل سنة وحضرتك بخير ✨ وبصحة وسعاده`;
const topImgUrl = new URL('../offer-top.png', import.meta.url).href;   // (28/12، طلبه) صورة العرض — wa.me مبيقبلش مرفقات، فبتتنسخ وتتلزق في الشات
let topImg = null;
const loadTopImg = () => topImg || (topImg = fetch(topImgUrl).then(r => { if (!r.ok) throw new Error('img'); return r.blob(); }).catch(e => { topImg = null; throw e; }));
const topImgBtn = () => today() <= TOP_OFFER_END ? '<button class="ghost" data-img>🖼️ انسخ الصورة</button>' : '';
async function copyImg() {
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': loadTopImg() })]); toast('الصورة اتنسخت ✓ الزقها في الشات'); }
  catch (e) {   // متصفح مبيدعمش نسخ الصور: نعرضها ينسخها أو يحفظها بإيده
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.85);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:16px;color:#fff';
    ov.innerHTML = `<p>دوس على الصورة مطوّل (أو كليك يمين) وانسخها — دوس برا للقفل</p><img src="${topImgUrl}" alt="صورة العرض" style="max-width:100%;max-height:80vh">`;
    ov.onclick = e => { if (e.target.tagName !== 'IMG') ov.remove(); };
    document.body.appendChild(ov);
  }
}
async function loadTop() {
  if (TOP) return;
  if (LOCAL) { TOP = LOCAL.top || { none: true }; return; }
  const d = await getDoc(doc(DB, 'crm', 'top'));
  TOP = d.exists() ? JSON.parse(d.data().d) : { none: true };
}
function topView() {
  if (!histGate(topView)) return;
  const body = $('#cbody', ROOT);
  if (!TOP) {
    body.innerHTML = '<div class="card"><p class="sub">جاري التحميل…</p></div>';
    loadTop().then(topView).catch(e => { body.innerHTML = `<div class="banner bad">مقدرتش أحمّل القايمة: ${esc(e.code || e.message)}</div>`; });
    return;
  }
  if (TOP.none) { TOP = null; body.innerHTML = '<div class="banner">لسه السيرفر مرفعش قايمة أهم العملاء — هتظهر بعد أول تحديث.</div>'; return; }
  histIndex(); const q = TP.q.trim().toLowerCase();
  const rows = TOP.rows.map(([c, total, visits, last], i) => {
    const info = H.cust[c] || ['', [], null, false];
    return { c, rank: i + 1, total, visits, last, name: nm(info[0]) || String(c), ph: info[1] || [], deliv: info[3], area: info[4] || '', street: info[5] || '',
      keep: [...(BYC[c] || [])].sort((a, b) => b[1].localeCompare(a[1])).slice(0, 4) };
  }).filter(r => !(/^\d+$/.test(r.name) && !r.ph.length)   // (28/12، طلبه) حساب رقمي من غير تليفون (13071) = مش عميل
    && !noInt(r.c) && !(TP.kind === 'new' && topSent(r.c)) && (!q || r.name.toLowerCase().includes(q) || r.ph.join(' ').includes(q)));
  const html = `<p class="why"><b>⭐ أهم 100 عميل</b> — أعلى صافي مشتريات في آخر 12 شهر، بشرط يكون اشترى في آخر ${TOP.active} يوم (لحد ${D(TOP.ref)}). مرتبين من الأكبر. <b>العرض: أي موظف يبعت لأي عميل ما اتبعتلوش، وبعدها يدوس «💬 بعتنا واتس»</b> حتى لو عليه اسم زميل. <b>${N(rows.length)}</b> عميل.</p>
    <div class="ctl"><input type="search" id="tq" placeholder="اسم العميل أو التليفون" value="${esc(TP.q)}"></div>
    <div class="ctl chips">${[['new', 'لسه متبعتلوش'], ['', 'الكل']].map(([k, t]) => `<button class="chip ${TP.kind === k ? 'on' : ''}" data-kind="${k}">${t}</button>`).join('')}</div>
    <div id="clist">${rows.map(r => campCard({ ...r, v90: r.total }, 'top', [], topMsg(r.name))).join('') || '<div class="banner">مفيش عملاء بالبحث ده.</div>'}</div>`;
  if (today() <= TOP_OFFER_END) loadTopImg().catch(() => {});
  campShell(html, b => {
    b.querySelectorAll('[data-kind]').forEach(x => x.onclick = () => { TP.kind = x.dataset.kind; topView(); });
    $('#tq', b).oninput = e => { TP.q = e.target.value; const p = e.target.selectionStart; topView(); const i = $('#tq', ROOT); i.focus(); i.setSelectionRange(p, p); };
  });
}

// آخر تحديث لبيانات العملاء من السيرفر (زي صفحة الطلبية) — أحمر لو أقدم من يوم ونص
function updBadge() {
  const el = $('#cupd', ROOT); if (!el) return;
  const at = META.at || '', day = at.slice(0, 10), hm = at.slice(11, 16);
  if (!day) { el.textContent = ''; return; }
  const t = today(), diff = ago(day);
  const when = day === t ? 'النهارده' : diff === 1 ? 'امبارح' : D(day);
  el.className = 'cupd' + (diff >= 2 ? ' old' : '');
  el.textContent = `${diff >= 2 ? '⚠️' : '🔄'} آخر تحديث: ${when} ${hm}${META.ref ? ' · مشتريات لحد ' + D(META.ref) : ''}`;
}
/* (17/11، طلبه) زرار «🔄 تحديث»: بيكتب crm_sys/refresh_req والسيرفر (watch.py) بيرفع القوايم (~5 دقايق) — بنستنى crm/meta.at يتغيّر
   ونعيد التحميل. كمان السيرفر بيحدّث لوحده 12ظ و5م و8م. القراية وقت الانتظار: مستندين كل 10 ثواني، ومفيش ضغطة جديدة قبل ما الأولى تخلص. */
const REFR = { busy: false };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function reloadAll() {
  H = null; BYC = null; IK = null; TOP = null; WON.rows = null; PR.rows = null; Object.keys(CUSTOM).forEach(k => delete CUSTOM[k]);
  await load(); ST.shown = 40; render();
}
async function requestRefresh() {
  if (REFR.busy) return;
  const btn = $('#crefresh', ROOT), st = $('#cstat', ROOT); if (!btn) return;
  REFR.busy = true; btn.disabled = true;
  const before = META.at, id = String(Date.now()), by = ROLE === 'emp' ? MY.name : 'مدير الفرع';
  const say = t => { const e = $('#cstat', ROOT); if (e) e.textContent = t; };
  try {
    if (LOCAL) { say('تجربة محلية — مفيش سيرفر'); return; }
    try { await setDoc(doc(DB, 'crm_sys', 'refresh_req'), { id, by }); }
    catch (e) { say('⚠️ الطلب متبعتش: ' + (e.code === 'permission-denied' ? 'القواعد الجديدة لسه متنشرتش' : (e.code || e.message))); return; }
    say('⏳ طلبت التحديث — السيرفر بيحسب القوايم (حوالي 5 دقايق)… متقفلش الصفحة');
    const t0 = Date.now();
    while (Date.now() - t0 < 12 * 60e3) {
      await sleep(20000);
      try {
        const m = await getDoc(doc(DB, 'crm', 'meta'));
        if (m.exists() && JSON.parse(m.data().d).at !== before) { await reloadAll(); say('✅ اتحدّثت القوايم — ' + (META.at || '')); return; }
        const s = await getDoc(doc(DB, 'crm_sys', 'refresh_status')), v = s.exists() ? s.data() : null;
        if (v && v.req === id) {
          if (v.state === 'error') { say('⚠️ التحديث فشل على السيرفر — جرّب تاني بعد شوية، أو كلّم د. يحيى'); return; }
          if (v.state === 'expired') { say('الطلب اتأخر قوي، دوس «تحديث» تاني'); return; }
          if (v.state === 'recent') { await reloadAll(); say('✅ القوايم محدّثة من دقيقتين — ' + (META.at || '')); return; }
          if (v.state === 'busy') say('⏳ فيه تحديث شغال دلوقتي على السيرفر — هيظهر لوحده أول ما يخلص');
          if (v.state === 'done') { await reloadAll(); say('✅ اتحدّثت القوايم — ' + (META.at || '')); return; }
        }
      } catch (e) { /* نحاول تاني بعد 10 ثواني */ }
    }
    say('⌛ السيرفر اتأخر — القوايم هتتحدّث أول ما يخلص، اعمل تحديث للصفحة بعد شوية');
  } finally { REFR.busy = false; const b = $('#crefresh', ROOT); if (b) b.disabled = false; }
}
/* (29/12) الصفحة المفتوحة مكانتش بتجيب شغل الأجهزة التانية ولا تحديث السيرفر — كل 10 دقايق (أو لما ترجعلها) */
let LOADED = 0, AUTO = null;
const idle = () => ROOT && ROOT.isConnected && ROOT.offsetParent && !document.hidden && !REFR.busy
  && !/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '') && !document.querySelector('#askOk');
async function autoRefresh() {
  if (LOCAL || !idle() || Date.now() - LOADED < 10 * 60e3) return;
  LOADED = Date.now();
  try {
    const m = await getDoc(doc(DB, 'crm', 'meta'));
    if (m.exists() && JSON.parse(m.data().d).at !== META.at) { H = null; BYC = null; IK = null; TOP = null; WON.rows = null; PR.rows = null; Object.keys(CUSTOM).forEach(k => delete CUSTOM[k]); await load(); }
    else {
      if (LOG_ALL) await loadAllLog();
      await applyDeleted(); await loadClaims();   // «مش مهتم» الجديد جوه السجل التدريجي نفسه — مفيش داعي نقراه كله كل 10 دقايق
    }
    if (idle()) { const y = window.scrollY; render(); window.scrollTo(0, y); }
  } catch (e) { /* المحاولة الجاية */ }
}
function startAuto() {
  if (AUTO) return;
  AUTO = setInterval(autoRefresh, 60e3);
  document.addEventListener('visibilitychange', autoRefresh);
}
const wireRefresh = () => { const b = $('#crefresh', ROOT); if (b) b.onclick = requestRefresh; };
/* ---------- 🔍 بحث بعميل (7/12، طلبه): اسم أو تليفون في كل العملاء المسجلين — مش بس القايمة المفتوحة ----------
   من نفس بيانات «بحث بصنف» (crm_hist.cust: الاسم + التليفونات + آخر زيارة + العنوان للسوشيال). دوسة على الاسم = ملف العميل كامل (openProfile). */
const CS = { q: '', shown: 30, item: '' };
const normAr = s => String(s || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ـ/g, '')
  .replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\s+/g, ' ').trim();   // الهمزات والتشكيل بيتشالوا في NFD
let CIDX = null;
function custIndex() {
  const n = Object.keys(H.cust || {}).length;
  if (CIDX && CIDX.n === n) return CIDX.rows;
  const seen = new Set(), rows = [];
  for (const [c, info] of Object.entries(H.cust || {})) {
    seen.add(+c); const name = nm(info[0] || ''); if (!name) continue;
    rows.push({ c: +c, name, ph: info[1] || [], last: info[2] || '', deliv: info[3], area: info[4] || '', street: info[5] || '' });
  }
  for (const c of CARDS.concat(SOCREM)) {          // عملاء في القوايم ومش في سجل المشتريات (نادر)
    if (seen.has(c.id) || !nm(c.name)) continue;
    rows.push({ c: c.id, name: nm(c.name), ph: c.phones || [], last: '', deliv: c.deliv, area: c.area && c.area !== 'مش متسجل' ? c.area : '', street: '' });
  }
  rows.forEach(r => { r.k = normAr(r.name); r.p = r.ph.join(' '); });
  CIDX = { n, rows }; return rows;
}
function custRows() {
  const toks = normAr(CS.q).split(' ').filter(Boolean);
  if (!toks.length || toks.join('').length < 2) return null;
  return custIndex().filter(r => toks.every(t => /^\d+$/.test(t) ? r.p.includes(t) : r.k.includes(t))).sort((a, b) => String(b.last).localeCompare(String(a.last)));
}
function custView() {
  if (!histGate(custView)) return;
  const rows = custRows(), inList = {};
  CARDS.forEach(c => { inList[c.id] = c.status; });
  const lbl = s => { const l = LISTS.find(x => x[0] === s); return l ? l[1] : ''; };
  $('#cbody', ROOT).innerHTML = `<p class="why">اكتب جزء من اسم العميل أو تليفونه (حرفين أو أكتر) — بيدوّر في كل العملاء المسجلين. دوس على الاسم يفتح ملفه كامل (مشترياته والتواصل معاه).</p>
    <div class="ctl"><input type="search" id="csq" placeholder="اسم العميل أو التليفون — مثلاً: محمد علي، أو 0128…" value="${esc(CS.q)}" autocomplete="off"></div>
    <div class="ctl"><input type="search" id="csitem" placeholder="الصنف (اختياري) — لو عايز الرسالة تذكره، مثلاً: JANUVIA" value="${esc(CS.item)}" autocomplete="off"></div>${modeChips()}
    ${rows === null ? '<div class="banner">اكتب حرفين أو أكتر للبحث.</div>' : `<p class="why"><b>${N(rows.length)}</b> نتيجة${rows.length > CS.shown ? ` — بعرض أول ${CS.shown}` : ''}.</p>
    <div class="hl">${rows.slice(0, CS.shown).map(r => {
      const L = logsOf(r.c)[0], st = lbl(inList[r.c]), where = [r.area, r.street].filter(Boolean).join(' — ');
      return `<div class="hr"><div class="hn prof" data-prof="${r.c}">${esc(r.name)}${r.deliv ? ' <span class="bd dl">توصيل</span>' : ''}${SOC_RX.test(r.name) ? ' <span class="bd" style="background:#C2417A">سوشيال</span>' : ''}${hasDisc(r.name) ? ' <span class="bd" style="background:#C2417A">خصم</span>' : ''}</div>
        <div class="ph">${r.ph.length ? r.ph.map(phBtn).join('') : '<span class="hs">مفيش رقم</span>'}</div>
        ${where ? `<div class="hs">📍 ${esc(where)}</div>` : ''}
        <div class="hs">${r.last ? `🛒 آخر زيارة ${D(r.last)} (من ${days(ago(r.last))})` : 'مفيش زيارات متسجلة'}${st ? ` · في قايمة ${st}` : ''}${L ? ` · 📞 آخر تواصل: ${esc(L.result)} يوم ${D(L.day)}${L.byName ? ' (' + esc(L.byName) + ')' : ''}` : ''}</div>${fuBox(r.c, r.name, CS.item.trim(), 'بحث عميل')}</div>`;
    }).join('') || '<div class="banner">مفيش عميل بالاسم أو الرقم ده.</div>'}</div>
    ${rows.length > CS.shown ? `<button class="ghost more" id="csmore">عرض المزيد (${rows.length - CS.shown})</button>` : ''}`}`;
  const body = $('#cbody', ROOT), inp = $('#csq', body);
  inp.oninput = e => { CS.q = e.target.value; CS.shown = 30; const p = e.target.selectionStart; custView(); const i = $('#csq', ROOT); i.focus(); i.setSelectionRange(p, p); };
  if (!CS.q && !CS.item) inp.focus();
  const itIn = $('#csitem', body);
  itIn.oninput = e => { CS.item = e.target.value; const p = e.target.selectionStart; custView(); const i = $('#csitem', ROOT); i.focus(); i.setSelectionRange(p, p); };
  body.querySelectorAll('[data-fumode]').forEach(x => x.onclick = () => { FU.mode = x.dataset.fumode; custView(); });
  hooks(body); wireFu(body);
  if ($('#csmore', body)) $('#csmore', body).onclick = () => { CS.shown += 30; custView(); };
  body.querySelectorAll('[data-prof]').forEach(x => x.onclick = () => openProfile(+x.dataset.prof));
  if (!matchMedia('(pointer:coarse)').matches) body.querySelectorAll('.ph a').forEach(x => x.onclick = e => { e.preventDefault(); copy(x.href.replace('tel:', ''), 'الرقم اتنسخ ✓'); });
  wireCpn(body);
}
const custBtn = () => `<button class="${ST.tab === 'cust' ? 'on' : ''}" data-tab="cust">🔍 بحث بعميل</button>`;

function render() { kpis(); updBadge(); bar(); if (ST.tab === 'today') todayView(); else if (ST.tab === 'mine') mineView(); else if (ST.tab === 'baby') babyView(); else if (ST.tab === 'soc') socView(); else if (ST.tab === 'vit') vitView(); else if (ST.tab === 'ivz') ivzView(); else if (ST.tab === 'top') topView(); else if (ST.tab === 'price') priceView(); else if (ST.tab === 'cust') custView(); else if (ST.tab === 'find') findView(); else if (ST.tab === 'res') resView(); else if (ST.tab === 'log') logView(); else listView(); }

/* ---------- أدوات ---------- */
function toast(t) { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 2200); }
async function copy(t, ok_ = 'الرسالة اتنسخت ✓') {
  try { await navigator.clipboard.writeText(t); toast(ok_); return; } catch (e) { /* متصفح جوه واتساب/فيسبوك */ }
  const a = document.createElement('textarea'); a.value = t; a.style.position = 'fixed'; a.style.opacity = '0'; document.body.appendChild(a); a.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch (e) { /* */ }
  a.remove(); if (ok) { toast(ok_); return; }
  prompt('انسخ الرسالة من هنا:', t);
}

export async function mountCustomers(root, role) {
  ROOT = root; ROLE = role; DB = getFirestore(getApp()); LOCAL = null; css(); root.id = 'crmRoot';
  root.innerHTML = '<div class="card"><p class="sub">جاري تحميل العملاء…</p></div>';
  let ok = false;
  try { ok = await load(); } catch (e) {
    root.innerHTML = `<div class="banner bad">مقدرتش أقرا قوايم العملاء: ${esc(e.code || e.message)}${e.code === 'permission-denied' ? ' — حط قواعد Firebase الجديدة الأول' : ''}</div>`; return;
  }
  if (!ok) { root.innerHTML = '<div class="banner">لسه مفيش قوايم — هتظهر بعد أول تشغيل للسيرفر (6 الصبح) بعد التحديث.</div>'; return; }
  shell(); wireRefresh(); render(); startAuto();
}
/* ---------- الموظف: نفس القوايم من حسابه + «عملائي» ---------- */
export async function mountEmployee(root, uid, name, dev = false) {
  ROOT = root; ROLE = 'emp'; DB = getFirestore(getApp()); LOCAL = null; MY = { uid, name, dev }; css(); root.id = 'crmRoot';
  root.innerHTML = '<div class="card"><p class="sub">جاري تحميل العملاء…</p></div>';
  let ok = false;
  try { ok = await load(); } catch (e) {
    root.innerHTML = `<div class="banner bad">مقدرتش أحمّل العملاء: ${esc(e.code || e.message)}</div>`; return;
  }
  if (!ok) { root.innerHTML = '<div class="banner">لسه مفيش قوايم.</div>'; return; }
  ST.tab = 'today'; shell(); wireRefresh(); render(); startAuto();
}

// للتجربة المحلية من غير Firestore
export function mountLocal(root, data, role = 'admin', me = { uid: 'local', name: 'موظف تجربة' }) {
  ROOT = root; ROLE = role; LOCAL = data; MY = me; CLAIM = data.claim || {}; css(); root.id = 'crmRoot'; load(); if (role === 'emp') ST.tab = 'today'; shell(); wireRefresh(); render(); startAuto();
}
