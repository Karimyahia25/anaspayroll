// تبويب «💬 واتساب» (23/11، طلب د. يحيى) — للأدمن بس: تذكير الطلب الشهري من رقم الواتساب الرسمي (+20 10 50822954).
// القايمة: crm/wa_list (السيرفر بيحسبها كل يوم مع قوايم العملاء — سوشيال/مزمن/لبن/حفاضات/فيتامينات، قريبين، ميعادهم قرّب).
// البحث: كل العملاء المسجلين (crm_hist/cust_N) بالاسم أو الموبايل.
// الإرسال والردود: Worker anas-wa مباشرة (POST /send، GET /events، /stats) بمفتاح الأدمن — بيتحفظ على الجهاز ده بس (localStorage).
// الحمايات في الـ Worker نفسه: اللي داس «وقف التذكير» ميتبعتلوش · 3 أسابيع بين تذكيرين لنفس الرقم · حد يومي.
import { getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore, doc, setDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getDoc } from "./rc.js?v=2";

const WORKER = 'https://anas-wa.anasnehila.workers.dev';
let KEY_LS = 'wa_admin_key';
let MODE = 'admin';        // (30/11) 'staff' = وضع الموظف: رد وعرض بس (يوزر crm المشترك) — المنع الحقيقي في الـ Worker، الواجهة بس بتخبّي
const $ = (s, r = document) => r.querySelector(s);
const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const N = n => (n == null || isNaN(n)) ? '—' : Math.round(n).toLocaleString('en-US');
const ls = { get: k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
             set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} } };
const AR = s => String(s || '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').toLowerCase();
const digits = s => AR(s).replace(/\D/g, '');
const dm = s => { const m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}))?/); return m ? `${+m[3]}/${+m[2]}${m[4] ? ' ' + m[4] : ''}` : (s || ''); };

let ROOT, DB = null, LOCAL = null, LIST = null, CUST = null, PHONE_IX = null;
let ST = { tab: 'list', soc: false, sel: new Set(), q: '', shown: 40, busy: false, res: {},
           open: { recent: false, hold: false, held: false, dis: false }, sentAt: null, sentT: 0,
           draft: {}, evCache: null, evAt: 0, inboxAll: false, media: {}, cat: 'all' };   // open = أقسام «اتشالوا/اتبعتلهم…» تفضل مفتوحة بعد أي إعادة رسم

/* ---------- الاسم في الرسالة (نفس قواعد wa_remind.first_name على السيرفر) ---------- */
const TITLES = new Set(['ا', 'أ', 'د', 'م', 'ح', 'دكتور', 'دكتوره', 'دكتورة', 'مدام', 'استاذ', 'أستاذ', 'استاذة', 'أستاذة', 'الحاج', 'الحاجة', 'حاج', 'حاجة', 'سوشيال']);
const DOCTOR = new Set(['د', 'دكتور', 'دكتوره', 'دكتورة']);
const GENERIC = /زائر|زاءر|عميل|walk|^\s*$|^[\d\s+\-]+$|ا\/هاله|ا\/هالة/i;
export function firstName(raw) {
  let s = String(raw || '').split(' · ')[0];
  s = s.replace(/[*•.]/g, ' ').replace(/(خصم|اجل|آجل|نقدي|مؤجل|فيزا)\s*\d*/g, ' ').replace(/(^|[^A-Za-z])[dDoO](?![A-Za-z])/g, '$1 ');
  s = s.replace(/[\/\\\-_()]/g, ' ').replace(/\s+/g, ' ').trim();
  const parts = s.split(' ').filter(Boolean);
  if (GENERIC.test(raw || '')) return 'يا فندم';
  const kin = { 'ام': 'أم', 'أم': 'أم', 'ابو': 'أبو', 'أبو': 'أبو' };
  const ok = w => /^[ء-ي]{2,15}$/.test(w || '');
  if (parts.length >= 2 && kin[parts[0]] && ok(parts[1])) return `${kin[parts[0]]} ${parts[1]}`;
  const doc_ = parts.slice(0, 2).some(w => DOCTOR.has(w));
  const w = parts.find(x => !TITLES.has(x));
  return ok(w) ? `${doc_ ? 'د' : 'أ'}/ ${w}` : 'يا فندم';
}
const waNum = p => '20' + String(p).replace(/^0/, '');
const cairoDay = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
const TEST_TO = new Set(['201004021342']);                // رقم د. يحيى — تجاربه مش بتتحسب في الأثر
// (26/11) قالب «اللي اشتروا مرة» (once_checkin_v1) اتقدم لميتا ومستني الموافقة + رفع الـ Worker الجديد — لحد ما الاتنين يحصلوا الإرسال له واقف (الـ Worker القديم كان هيبعت القالب الغلط)
const ONCE_READY = true;
const GAP_DAYS = 21;                                      // نفس حارس الـ Worker: مفيش تذكير لنفس الرقم قبل 3 أسابيع (25/12: كان 20)
const REM_KINDS = new Set(['chronic', 'baby', 'vitamins', 'once', undefined]);   // التذكيرات اللي الـ Worker بيقفل بيها الرقم (last:<رقم>)
const ECODE = { 131050: 'قفل رسايل التسويق من واتساب نفسه (اتحط في الإيقاف)', 131049: 'ميتا حدّت رسايل التسويق للعميل ده' };

/* ---------- Worker ---------- */
async function api(path, opt = {}) {
  const key = ls.get(KEY_LS);
  const r = await fetch(WORKER + path, { ...opt, headers: { 'x-key': key, 'content-type': 'application/json', ...(opt.headers || {}) } });
  if (r.status === 403) throw new Error('المفتاح غلط');
  if (!r.ok) throw new Error('السيرفر رد ' + r.status);
  return r.json();
}

/* ---------- الداتا ---------- */
async function loadList() {
  if (LIST) return LIST;
  if (LOCAL) return (LIST = LOCAL.list);
  const d = await getDoc(doc(DB, 'crm', 'wa_list'));
  LIST = d.exists() ? JSON.parse(d.data().d) : { rows: [], at: '' };
  return LIST;
}
let HOLD = null;
async function loadHold() {              // crm/wa_hold: مجموعة المقارنة {كود: أول يوم ظهر فيه} — السيرفر بيكتبها مع قايمة الواتساب
  if (HOLD) return HOLD;
  if (LOCAL) return (HOLD = LOCAL.hold || {});
  const d = await getDoc(doc(DB, 'crm', 'wa_hold'));
  return (HOLD = d.exists() ? JSON.parse(d.data().d) : {});
}
async function recentSent() {            // {كود: وقت آخر تذكير} آخر GAP_DAYS يوم — من سجل الـ Worker
  if (!ls.get(KEY_LS)) return {};
  try {
    const { events } = await api('/events?limit=3000'); const m = {}, lim = Date.now() - GAP_DAYS * 86400e3;
    const lost = new Set(events.filter(e => e.dir === 'st' && e.status === 'failed' && ![131026, 131050, 131049, 130472].includes(e.ecode)).map(e => e.id));   // (12/12) اللي موصلتش مش «اتبعتله»
    for (const e of events) if (e.dir === 'out' && !lost.has(e.id) && e.t > lim && !TEST_TO.has(e.to) && e.code && e.kind !== 'intro') {
      m[String(e.code)] = Math.max(m[String(e.code)] || 0, e.t);
      // (25/12) الـ Worker بيقفل بالرقم مش بالكود — عميل ليه كارتين بنفس الرقم كان بيظهر في القايمة ويترفض «اتبعتله قريب»
      if (REM_KINDS.has(e.kind) && e.to) m['p:' + e.to] = Math.max(m['p:' + e.to] || 0, e.t);
    }
    return m;
  } catch { return {}; }
}
let VIS = null;
async function loadVisits() {           // crm/visits: مشتريات كل عميل آخر 90 يوم {كود: [[يوم, قيمة]]} — بتتحدّث كل يوم الصبح
  if (VIS) return VIS;
  if (LOCAL) return (VIS = LOCAL.visits || {});
  const d = await getDoc(doc(DB, 'crm', 'visits'));
  return (VIS = d.exists() ? JSON.parse(d.data().d) : {});
}
const ROI_DAYS = 7;

/* ---------- (26/11، طلبه) شيل عميل من المتابعة 3 أسابيع ----------
   crm/wa_dismiss = {كود: وقت الشيل} — الأدمن بيكتبه (قاعدة crm الحالية: isAdmin يكتب) فبيظهر على كل أجهزته (موبايل/لابتوب). بعد 21 يوم بيرجع لوحده. */
const DISMISS_DAYS = 21;
let DIS = null;
async function loadDis() {
  if (DIS) return DIS;
  if (LOCAL) return (DIS = LOCAL.dis || {});
  const d = await getDoc(doc(DB, 'crm', 'wa_dismiss'));
  return (DIS = d.exists() ? JSON.parse(d.data().d) : {});
}
const isDis = c => !!(DIS && DIS[String(c)] && DIS[String(c)] > Date.now() - DISMISS_DAYS * 86400e3);
async function saveDis() {
  const cut = Date.now() - DISMISS_DAYS * 86400e3;
  for (const k of Object.keys(DIS)) if (DIS[k] < cut) delete DIS[k];                // اللي عدّى 3 أسابيع بيتشال من الملف
  if (!LOCAL) await setDoc(doc(DB, 'crm', 'wa_dismiss'), { d: JSON.stringify(DIS) });
}
const backIn = c => { const days = Math.ceil((DIS[String(c)] + DISMISS_DAYS * 86400e3 - Date.now()) / 86400e3); return Math.max(1, days); };

/* ---------- (26/11) نص الرسالة اللي هتتبعت — بيظهر تحت كل عميل وفي تأكيد الإرسال ----------
   النصوص دي هي نصوص القوالب المعتمدة عند ميتا (من ملفات القوالب)؛ قالب الفيتامينات نصه تقريبي (مبني على قالب الحفاضات). الإيموجي في بعض النسخ ممكن تختلف. */
function tplText(r) {
  const n = r['الاسم في الرسالة'] || 'يا فندم', d = r._date || '', w = r._what || '';
  const head = `السلام عليكم ${n} 👋\nمعاك صيدلية د/أنس نحيلة.\n`, tail = '\nدايماً في خدمتكم 💙';
  let b;
  if (r._kind === 'once') b = `شرفتنا من فترة، وحبينا نطمّن إن كل حاجة تمام مع حضرتك.
لو احتجت أي حاجة أو عايز تسأل صيدلي، إحنا فاتحين 24 ساعة ونوصلك لحد باب بيتك.`;
  else if (r._kind === 'baby') b = `حسب آخر مرة (يوم ${d})، معاد ${w} البيبي قرّب.\nتحب نجهزهوملك ونوصلهوملك لحد البيت؟\nولو محتاج مقاس أو نوع تاني، صيدلي متخصص هيرد على حضرتك.`;
  else if (r._kind === 'vitamins') b = `حسب آخر مرة (يوم ${d})، معاد ${w || 'الفيتامينات'} قرّب.\nتحب نجهزهالك ونوصلهالك لحد البيت؟\nولو حابب تستفسر أكتر، صيدلي متخصص هيرد على حضرتك.\n(نص تقريبي)`;
  else if (r._kind === 'chronic') b = `بنفكّر حضرتك إن معاد طلبك الشهري المعتاد قرّب — آخر مرة كانت يوم ${d}.\nتحب نجهزهولك ونوصلهولك لحد البيت؟\nولو حابب تستفسر أكتر، صيدلي متخصص هيرد على حضرتك.`;
  else b = `بنفكّر حضرتك إن معاد تجديد طلبك الشهري قرّب.\nتحب نجهزهولك ونوصلهولك لحد البيت؟\nولو حابب تستفسر أكتر، صيدلي متخصص هيرد على حضرتك.`;
  return `🖼 صورة واجهة الصيدلية\n${head}${b}${tail}\n— صيدلية د/أنس نحيلة · فاتحين 24 ساعة\n${r._kind === 'once' ? '[اطلب دلوقتي]' : '[جهزوا طلبي]'}  [اسأل الصيدلي]  [وقف التذكير]`;
}

async function getSent(force) {                      // (26/11) كان بيسأل الـ Worker مع كل علامة — دلوقتي مرة كل دقيقتين أو بعد إرسال
  if (!force && ST.sentAt && Date.now() - ST.sentT < 120000) return ST.sentAt;
  ST.sentAt = await recentSent(); ST.sentT = Date.now();
  return ST.sentAt;
}

async function loadCust() {
  if (CUST) return CUST;
  if (LOCAL) { CUST = LOCAL.cust; }
  else {
    const m = await getDoc(doc(DB, 'crm_hist', 'meta'));
    const k = m.exists() ? JSON.parse(m.data().d) : { cust: 0 };
    CUST = {};
    for (let i = 0; i < k.cust; i++) { const c = await getDoc(doc(DB, 'crm_hist', 'cust_' + i)); if (c.exists()) Object.assign(CUST, JSON.parse(c.data().d)); }
  }
  PHONE_IX = {};
  for (const [id, c] of Object.entries(CUST)) for (const p of (c[1] || [])) PHONE_IX[waNum(p)] = { id, name: c[0] };
  return CUST;
}

/* ---------- ستايل ---------- */
function css() {
  if ($('#waCss')) return;
  const s = document.createElement('style'); s.id = 'waCss';
  s.textContent = `
#waRoot .wtop{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;margin-bottom:10px}
#waRoot .wstat{display:flex;gap:8px;flex-wrap:wrap}
#waRoot .wstat b{font-size:18px}
#waRoot .pill{background:var(--card);border-radius:999px;padding:8px 14px;box-shadow:0 1px 3px rgba(0,0,0,.08);font-size:13px}
#waRoot .wtabs{display:flex;gap:6px;margin:6px 0 12px;flex-wrap:wrap}
#waRoot .wtabs button{border-radius:999px;padding:10px 16px;min-height:44px;background:var(--card);color:var(--muted);border:0;box-shadow:0 1px 3px rgba(0,0,0,.08);font-weight:600}
#waRoot .wtabs button.on{background:var(--navy);color:#fff}
#waRoot .wchips{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 10px}
#waRoot .wchips button{border-radius:999px;padding:8px 14px;min-height:40px;background:var(--card);color:var(--muted);border:0;box-shadow:0 1px 3px rgba(0,0,0,.08);font-weight:600;font-size:14px}
#waRoot .wchips button.on{background:var(--navy);color:#fff}
#waRoot .wchips .cn{background:rgba(0,0,0,.08);border-radius:999px;padding:0 7px;margin-inline-start:4px;font-size:12px}
#waRoot .wchips button.on .cn{background:rgba(255,255,255,.25)}
#waRoot .wrow{display:flex;gap:10px;align-items:flex-start;background:var(--card);border-radius:14px;padding:12px;margin-bottom:8px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
#waRoot .wrow.sel{outline:2px solid var(--green)}
#waRoot .wrow input[type=checkbox]{width:22px;height:22px;margin-top:3px;flex:0 0 auto}
#waRoot .wmain{flex:1;min-width:0}
#waRoot .wname{font-weight:700}
#waRoot .wsub{color:var(--muted);font-size:13px;margin-top:3px;line-height:1.6}
#waRoot .tag{display:inline-block;border-radius:6px;padding:1px 7px;font-size:12px;margin-inline-end:4px;background:#EEF6F4;color:#0B6E66}
#waRoot .tag.soc{background:#FFF4D6;color:#8A5A00}
#waRoot .tag.late{background:#FDECEC;color:#A12B2B}
#waRoot .res{font-size:13px;margin-top:4px}
#waRoot .bar{position:sticky;bottom:0;background:color-mix(in srgb,var(--paper,#f5f6f1) 92%,transparent);backdrop-filter:blur(8px);padding:10px 0;display:flex;gap:8px;flex-wrap:wrap;align-items:center;z-index:3}
#waRoot .bar button{min-height:44px}
#waRoot input.wq{width:100%;min-height:44px;font-size:16px;border-radius:12px;padding:10px 12px;border:1px solid #d7dde0;background:var(--card)}
#waRoot .ev{display:flex;gap:10px;padding:10px 12px;background:var(--card);border-radius:12px;margin-bottom:6px;font-size:14px}
#waRoot .ev .t{color:var(--muted);font-size:12px;min-width:70px}
#waRoot .wmain label{display:block;cursor:pointer}
#waRoot .wact{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-start;margin-top:6px}
#waRoot .wbtn{min-height:40px;border-radius:10px;padding:6px 12px;font-size:13px;background:var(--card);color:var(--muted);border:1px solid #d7dde0}
#waRoot details.wtpl{flex:1 1 100%}
#waRoot details.wtpl summary{cursor:pointer;color:var(--muted);font-size:13px;min-height:40px;display:flex;align-items:center}
#waRoot details.wtpl pre{white-space:pre-wrap;font:inherit;font-size:13px;line-height:1.7;background:#EAF7EE;border-radius:12px;padding:10px 12px;margin:4px 0 0}
#waRoot .msgname{width:130px;min-height:36px;border-radius:8px;border:1px solid #d7dde0;padding:4px 8px;font-size:14px}
`;
  document.head.appendChild(s);
}

/* ---------- الهيكل ---------- */
function shell() {
  if (MODE === 'staff') {
    ROOT.innerHTML = `
  <div class="card">
    <div class="wtop"><h2 style="margin:0">💬 ردود واتساب الصيدلية</h2></div>
    <p class="sub" style="margin:0 0 8px">وضع الموظف: ردّ على العملاء وشوف بياناتهم ومشترياتهم. الرد بيتبعت من الرقم الرسمي ولازم يكون خلال 24 ساعة من آخر رسالة منه.</p>
    <div class="wtabs">
      <button data-t="inbox">💬 صندوق الردود<span id="waInboxN"></span></button>
      <button data-t="search">🔎 بحث عن عميل</button>
    </div>
    <div id="waBody"></div>
  </div>`;
    ROOT.querySelectorAll('.wtabs button').forEach(b => b.onclick = () => { ST.tab = b.dataset.t; render(); });
    return;
  }
  ROOT.innerHTML = `
  <div class="card">
    <div class="wtop">
      <h2 style="margin:0">💬 تذكير واتساب</h2>
      <div class="wstat" id="waStat"><span class="pill">…</span></div>
    </div>
    <p class="sub" style="margin:0 0 6px">3 رسايل حسب العميل (مزمن · حفاضات/لبن · فيتامينات) فيها آخر مرة اشترى + زراير «جهزوا طلبي» و«اسأل الصيدلي» و«وقف التذكير».
      «جهزوا طلبي» بيفتح واتساب الفرع 012 وأصناف العميل مكتوبة في الرسالة (والفرع بيسجّله برقم موبايله). أي رد كتابي على الرقم ده بيتبلّغ لجروب الفرع. ~3.2 ج للرسالة.</p>
    <div id="waKey"></div>
    <div class="wtabs">
      <button data-t="list">📋 قايمة النهارده</button>
      <button data-t="inbox">💬 صندوق الردود<span id="waInboxN"></span></button>
      <button data-t="arrived">📦 طلبات العملاء</button>
      <button data-t="search">🔎 بحث بالاسم أو الرقم</button>
      <button data-t="events">📥 الردود واللي اتبعت</button>
      <button data-t="auto">⚙️ الأوتوماتيك</button>
    </div>
    <div id="waBody"></div>
  </div>`;
  ROOT.querySelectorAll('.wtabs button').forEach(b => b.onclick = () => { ST.tab = b.dataset.t; render(); });
  keyBox();
}

/* (30/11، طلبه) وضع الموظف: يوزر واحد مشترك (crm) على كمبيوتر الصيدلية — الأدمن بيولّد مفتاح محدود (رد وعرض بس) من هنا وبيتحفظ في crm/wa_staff
   فالتطبيق بياخده تلقائي بعد دخول الموظف. التجديد بيبطّل القديم فوراً. */
async function staffKeyBox() {
  const el = $('#waStaff', ROOT); if (!el || MODE === 'staff') return;
  let st = null; try { const d = await getDoc(doc(DB, 'crm', 'wa_staff')); if (d.exists()) st = d.data(); } catch { /* مفيش صلاحية/مفيش مستند */ }
  el.innerHTML = `<details style="margin:4px 0 8px"><summary class="sub" style="cursor:pointer;min-height:36px;display:flex;align-items:center">👥 وضع الموظفين (يوزر crm على كمبيوتر الصيدلية) — ${st ? `✅ مفعّل (اتحدّث ${esc(dm(new Date(st.at || 0).toISOString().slice(0, 10)))})` : '⚪ لسه مش مفعّل'}</summary>
    <p class="sub" style="font-size:12px;margin:6px 0">الموظفين يدخلوا بيوزر <b>crm</b> المشترك على <b>karimyahia25.github.io/anaspayroll/wa/</b> ويردّوا على العملاء ويشوفوا بياناتهم، <b>من غير</b> إرسال تذكيرات ولا إحصائيات ولا إعدادات.
      الزرار بيولّد مفتاح محدود جديد (القديم بيبطل فوراً) وبينشره للتطبيق لوحده — محدش بيلزق حاجة.</p>
    <button type="button" class="wbtn" id="waStaffGen">${st ? '🔄 جدّد مفتاح الموظفين' : '✅ فعّل وضع الموظفين'}</button> <span class="sub" id="waStaffMsg"></span></details>`;
  $('#waStaffGen', ROOT).onclick = async () => {
    const m = $('#waStaffMsg', ROOT); m.textContent = '⏳…';
    try {
      const j = await api('/staff-key', { method: 'POST', body: '{}' });
      if (!j.ok || !j.key) throw new Error('السيرفر مردّش بمفتاح');
      await setDoc(doc(DB, 'crm', 'wa_staff'), { k: j.key, at: Date.now() });
      m.textContent = '✅ اتفعّل — الموظفين يقدروا يدخلوا دلوقتي'; staffKeyBox();
    } catch (e) { m.textContent = '⚠️ ' + (e.code || e.message); }
  };
}

function keyBox() {
  const box = $('#waKey', ROOT);
  if (MODE === 'staff') { box.innerHTML = ''; return; }
  if (ls.get(KEY_LS)) { box.innerHTML = `<p class="sub" style="font-size:12px">🔑 مفتاح الإرسال محفوظ على الجهاز ده · <a href="#" id="waKeyOff">شيله</a></p>`;
    $('#waKeyOff', ROOT).onclick = e => { e.preventDefault(); if (confirm('أشيل مفتاح الإرسال من الجهاز ده؟')) { ls.set(KEY_LS, ''); keyBox(); stats(); } };
    box.insertAdjacentHTML('beforeend', '<div id="waStaff"></div>'); staffKeyBox();
    return; }
  box.innerHTML = `<div class="banner">🔑 علشان تبعت وتشوف الردود من الجهاز ده: الصق <b>مفتاح الإرسال</b> (من ملف admin_key.txt على اللابتوب) مرة واحدة.
    <div style="display:flex;gap:8px;margin-top:8px"><input id="waKeyIn" type="password" class="wq" placeholder="مفتاح الإرسال" autocomplete="off"><button id="waKeySave">حفظ</button></div></div>`;
  $('#waKeySave', ROOT).onclick = async () => {
    const v = $('#waKeyIn', ROOT).value.replace(/\s+/g, ''); if (!v) return;   // (25/12) النسخ من QR/واتساب بيزوّد مسافات وسطور
    ls.set(KEY_LS, v);
    try { await api('/stats'); keyBox(); stats(); }
    catch (e) { ls.set(KEY_LS, '');
      // (25/12) مفتاح الإرسال 32 حرف؛ مفتاح لوحة التحكم (بوت الكومنتات) أطول — كان بيتلزق هنا غلط
      alert(v.length > 36 ? 'ده شكله مفتاح لوحة التحكم (بوت الكومنتات) — هنا محتاج «مفتاح الإرسال» بتاع الواتساب (32 حرف). اطلب QR مفتاح الواتساب من اللابتوب.'
                          : 'المفتاح ده مشتغلش: ' + e.message); }
  };
}

async function stats() {
  const el = $('#waStat', ROOT); if (!el || MODE === 'staff') return;
  if (!ls.get(KEY_LS)) { el.innerHTML = ''; return; }
  try {
    const [s, h] = await Promise.all([api('/stats'), api('/health').catch(() => null)]);
    const Q = { GREEN: ['🟢', 'الرقم سليم'], YELLOW: ['🟡', 'صفرا — الإرسال واقف لوحده، ناس كتير عملت بلوك'], RED: ['🔴', 'حمرا — الإرسال واقف'],
                UNKNOWN: ['⚪', 'لسه بتتحسب (بعد أول رسايل)'] };
    const q = h ? (Q[h.quality] || ['⚪', h.quality]) : ['⚪', 'مقدرتش أجيب الجودة'];
    el.innerHTML = `<span class="pill" title="جودة الرقم عند ميتا">${q[0]} ${q[1]}</span>
      <span class="pill">النهارده <b>${s.sent}</b> من ${s.max}</span>${s.remMax != null ? `<span class="pill">تذكيرات <b>${s.rem}</b> من ${s.remMax}</span>` : ''}<span class="pill">الشهر <b>${s.month}</b> ≈ ${N(s.month * 3.2)} ج</span>`;
    ST.left = Math.max(0, Math.min((s.max || 30) - s.sent, s.remMax != null ? s.remMax - s.rem : Infinity));
  } catch (e) { el.innerHTML = `<span class="pill">⚠️ ${esc(e.message)}</span>`; }
}

/* ---------- العرض ---------- */
async function render(quiet) {                    // quiet = إعادة رسم من غير «جاري التحميل» ومن غير ما الصفحة تقفز لفوق
  if (MODE === 'staff' && ST.tab !== 'inbox' && ST.tab !== 'search') ST.tab = 'inbox';
  ROOT.querySelectorAll('.wtabs button').forEach(b => b.classList.toggle('on', b.dataset.t === ST.tab));
  const body = $('#waBody', ROOT);
  const y = window.scrollY;
  if (!quiet) body.innerHTML = '<p class="sub">جاري التحميل…</p>';
  try {
    if (ST.tab === 'list') await renderList(body);
    else if (ST.tab === 'inbox') await renderInbox(body);
    else if (ST.tab === 'search') await renderSearch(body);
    else if (ST.tab === 'arrived') await renderArrived(body);
    else if (ST.tab === 'auto') await renderAuto(body);
    else await renderEvents(body);
  } catch (e) { body.innerHTML = `<div class="banner bad">مقدرتش أحمّل: ${esc(e.code || e.message)}</div>`; }
  if (quiet) window.scrollTo(0, y);
}

function rowHtml(r, why, act, extra) {     // why: لو متحدد، الصف مش قابل للاختيار (اتبعتله قريب / مجموعة المقارنة) — وده سببه
  // act: 'dis' = زرار «شيله 3 أسابيع» · 'undo' = «رجّعه» (القسم بتاع المشيلين)
  const late = /اتأخر/.test(r['الحالة'] || '');
  const res = ST.res[r['الكود']];
  const off = typeof why === 'string' && why.startsWith('!');
  const note = off ? why.slice(1) : (why || '');
  const c = r['الكود'], sel = ST.sel.has(c);
  const btn = act === 'dis' ? `<button type="button" class="wbtn" data-dis="${c}">✖ شيله من المتابعة 3 أسابيع</button>`
            : act === 'undo' ? `<button type="button" class="wbtn" data-undo="${c}">↩️ رجّعه (هيرجع تلقائي بعد ${backIn(c)} يوم)</button>` : '';
  const tpl = r._kind !== undefined ? `<details class="wtpl"><summary>👁 شوف الرسالة اللي هتتبعت</summary><pre>${esc(tplText(r))}</pre></details>` : '';
  return `<div class="wrow${sel ? ' sel' : ''}"${off ? ' style="opacity:.6"' : ''} data-row="${c}">
    <input type="checkbox" id="wc${c}" data-c="${c}" ${sel ? 'checked' : ''} ${off ? 'disabled' : ''}>
    <div class="wmain">
      <label for="wc${c}">
        <div class="wname">${esc(String(r['العميل']).replace(/\*/g, ''))} ${r['سوشيال'] ? '<span class="tag soc">سوشيال</span>' : ''}${ST.neg && ST.neg.has(waNum(r['الموبايل'])) ? ' <span class="tag late">🔴 عمل تفاعل سلبي على رسالة — فكّر قبل ما تبعتله</span>' : ''}${note ? ` <span class="tag late">${esc(note)}</span>` : ''}</div>
        <div class="wsub">
          <span class="tag">${esc(r['المجموعة'])}</span><span class="tag ${late ? 'late' : ''}">${esc(r['الحالة'])}</span>
          <br>${esc(r['الأصناف'])}
          <br>📍 ${esc(r['المنطقة'])} · اشترى ${r['مرات الشرا']} مرة · ${r._kind === 'once' ? `فاتورته ~${N(r['قيمته في الشهر'])} ج` : `~${N(r['قيمته في الشهر'])} ج/شهر`} · الكود ${c}
          <br>في الرسالة: <b>${esc(r['الاسم في الرسالة'])}</b> · 📱 ${esc(r['الموبايل'])}
        </div>
      </label>
      ${res ? `<div class="res">${esc(res)}</div>` : ''}
      ${extra ? `<div class="res" style="color:#0B6E66;font-weight:600">${extra}</div>` : ''}
      <div class="wact">${tpl}${btn}</div>
    </div></div>`;
}

function barUpdate(body) {                    // تحديث زرار الإرسال من غير إعادة رسم
  const n = ST.sel.size, s = $('#waSend', body), c = $('#waClr', body);
  if (s) { s.disabled = !n; s.textContent = `📤 ابعت للمحددين (${n})`; }
  if (c) c.disabled = !n;
}

async function renderList(body) {
  const L = await loadList();
  const sentAt = await getSent();                                       // {كود/p:رقم: وقت آخر تذكير} — آخر 3 أسابيع (متخزن دقيقتين)
  await loadDis();
  const vis = await loadVisits().catch(() => ({}));                       // مشتريات آخر 90 يوم — لنتيجة كل رسالة اتبعتت
  ST.neg = await negReactNumbers();                                       // 🔴 اللي عملوا تفاعل سلبي — علامة في الصف وتحذير في التأكيد
  const kindOf = r => r._kind || 'chronic';
  const flt = r => (!ST.soc || r['سوشيال']) && (ST.cat === 'all' || kindOf(r) === ST.cat);
  const sentT = r => sentAt[String(r['الكود'])] || sentAt['p:' + waNum(r['الموبايل'])] || 0;
  const isSent = r => !!sentT(r);
  const all = (L.rows || []).filter(flt);
  const recent = all.filter(isSent);
  const dismissed = []; { const seen = new Set();                        // المشيلين 3 أسابيع (من القايمة الأساسية و«اتشالوا»)
    for (const r of [...(L.rows || []), ...(L.held || [])].filter(flt)) if (!seen.has(r['الكود']) && isDis(r['الكود']) && !isSent(r)) { seen.add(r['الكود']); dismissed.push(r); } }
  const live = r => !isSent(r) && !isDis(r['الكود']);
  const hold = all.filter(r => live(r) && r._hold);
  // (30/11) ترتيب: مزمن (الأكتر تأخير الأول) ← حفاضات/لبن ← فيتامينات ← «اشترى مرة»؛ والسوشيال الأول جوه كل نوع
  const KRANK = { chronic: 0, baby: 1, vitamins: 2, once: 3 };
  const lateN = r => { const st = String(r['الحالة'] || ''), a = st.match(/اتأخر\s+(\d+)/), b = st.match(/باقي\s+(\d+)/); return a ? +a[1] : b ? -(+b[1]) : 0; };
  const rows = all.filter(r => live(r) && !r._hold).sort((a, b) => (KRANK[kindOf(a)] ?? 9) - (KRANK[kindOf(b)] ?? 9)
    || (b['سوشيال'] ? 1 : 0) - (a['سوشيال'] ? 1 : 0) || lateN(b) - lateN(a) || (b['قيمته في الشهر'] || 0) - (a['قيمته في الشهر'] || 0));
  const CATS = [['all', 'الكل'], ['chronic', '🩺 مزمن'], ['baby', '🍼 حفاضات ولبن'], ['vitamins', '💊 فيتامينات'], ['once', '🆕 اشتروا مرة']];
  const cnt = {}; for (const r of (L.rows || [])) if (!isSent(r) && !isDis(r['الكود']) && !r._hold && (!ST.soc || r['سوشيال'])) cnt[kindOf(r)] = (cnt[kindOf(r)] || 0) + 1;
  const outcome = r => {                                                      // اشترى بعد الرسالة؟ (من crm/visits — بتتحدّث كل صبح، فاليوم مش داخل)
    const t = sentT(r), d0 = cairoDay(t), v = ((vis || {})[String(r['الكود'])] || []).filter(([d]) => d >= d0);
    return v.length ? `🛒 اشترى بعد الرسالة: ${N(v.reduce((a, x) => a + x[1], 0))} ج (${v.length} ${v.length > 1 ? 'مرات' : 'مرة'})` : `⏳ لسه ما اشتراش بعد الرسالة (${agoTxt(t)})`;
  };
  const held = (L.held || []).filter(flt).filter(live);
  const skip = Object.entries(L.skip || {}).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(' · ');
  const when = r => dm(new Date(sentT(r)).toISOString().slice(0, 10));
  const op = k => ST.open[k] ? ' open' : '';
  body.innerHTML = `
    <p class="sub">${L.at ? `اتحسبت ${esc(dm(L.at))} (آخر فاتورة ${esc(dm(L.ref))})` : 'لسه مفيش قايمة — بتتعمل مع قوايم العملاء كل يوم الصبح.'} — <b>${rows.length}</b> عميل جاهز${recent.length ? ` · ${recent.length} اتبعتلهم قريب` : ''}${dismissed.length ? ` · ${dismissed.length} مشيلين` : ''}${hold.length ? ` · ${hold.length} مجموعة مقارنة` : ''}${skip ? ` · اتشال: ${esc(skip)}` : ''}</p>
    <div class="wchips">${CATS.map(([k, l]) => `<button type="button" data-cat="${k}" class="${ST.cat === k ? 'on' : ''}">${l}${k === 'all' ? '' : `<span class="cn">${cnt[k] || 0}</span>`}</button>`).join('')}</div>
    <label style="display:inline-flex;gap:6px;align-items:center;margin-bottom:8px"><input type="checkbox" id="waSoc" ${ST.soc ? 'checked' : ''}> سوشيال بس</label>
    <div id="waRows">${rows.slice(0, ST.shown).map(r => rowHtml(r, '', 'dis')).join('') || '<p class="sub">مفيش عملاء جاهزين دلوقتي بالشروط دي.</p>'}</div>
    ${rows.length > ST.shown ? `<button class="ghost" id="waMore">اعرض ${Math.min(40, rows.length - ST.shown)} كمان</button>` : ''}
    ${dismissed.length ? `<details data-k="dis" style="margin-top:10px"${op('dis')}><summary class="sub">⏸️ مشيلين من المتابعة (${dismissed.length}) — بيرجعوا لوحدهم بعد ${DISMISS_DAYS} يوم من الشيل</summary>${dismissed.map(r => rowHtml(r, '!مشيل', 'undo')).join('')}</details>` : ''}
    ${recent.length ? `<details data-k="recent" style="margin-top:10px"${op('recent')}><summary class="sub">✅ اتبعتلهم آخر ${GAP_DAYS} يوم (${recent.length}) — مش هيتبعتلهم تاني قبل ما تعدّي</summary>${recent.map(r => rowHtml(r, '!اتبعتله ' + when(r), '', outcome(r))).join('')}</details>` : ''}
    ${hold.length ? `<details data-k="hold" style="margin-top:10px"${op('hold')}><summary class="sub">🧪 مجموعة المقارنة (${hold.length}) — محدش بيبعتلهم الشهر ده علشان نقيس أثر التذكير بجد</summary>${hold.map(r => rowHtml(r, '!🧪 مقارنة')).join('')}</details>` : ''}
    ${held.length ? `<details data-k="held" style="margin-top:10px"${op('held')}><summary class="sub">📋 اتشالوا (${held.length}) — بعيد / عنوان مش متسجل / مرات شرا قليلة / <b>فات ميعاده أكتر من 14 يوم</b>. <b>اختار منهم بإيدك</b> لو انت عارفهم</summary><p class="sub" style="font-size:12px">⚠️ اللي اشترى مرة بس: رسالة «معاد طلبك الشهري المعتاد» مش دقيقة معاه (مفيش «معتاد» لسه) — الأنسب ليه الحفاضات/اللبن أو الفيتامينات. وأي واحد عنوانه مش متسجل ممكن يكون بعيد. واللي «فات ميعاده»: الرسالة بتقول «قرّب» وهو اتأخر — اختار بمزاجك.</p>${held.map(r => rowHtml(r, r['سبب الاستبعاد'], 'dis')).join('')}</details>` : ''}
    <div class="bar"><button id="waSend" ${ST.sel.size ? '' : 'disabled'}>📤 ابعت للمحددين (${ST.sel.size})</button>
      <button class="ghost" id="waClr" ${ST.sel.size ? '' : 'disabled'}>إلغاء التحديد</button>
      <span class="sub" id="waProg"></span></div>`;
  $('#waSoc', body).onchange = e => { ST.soc = e.target.checked; ST.shown = 40; render(true); };
  body.querySelectorAll('button[data-cat]').forEach(b => b.onclick = () => { ST.cat = b.dataset.cat; ST.shown = 40; render(true); });
  const more = $('#waMore', body); if (more) more.onclick = () => { ST.shown += 40; render(true); };
  // (26/11) العلامة بتتحدّث مكانها: من غير إعادة رسم ولا سؤال للسيرفر ولا قفل للأقسام ولا قفزة لفوق
  body.querySelectorAll('input[data-c]').forEach(cb => cb.onchange = () => {
    const c = +cb.dataset.c; cb.checked ? ST.sel.add(c) : ST.sel.delete(c);
    const row = cb.closest('.wrow'); if (row) row.classList.toggle('sel', cb.checked);
    barUpdate(body); });
  body.querySelectorAll('details[data-k]').forEach(d => d.addEventListener('toggle', () => { ST.open[d.dataset.k] = d.open; }));
  $('#waClr', body).onclick = () => { ST.sel.clear(); body.querySelectorAll('input[data-c]').forEach(cb => { cb.checked = false; const row = cb.closest('.wrow'); if (row) row.classList.remove('sel'); }); barUpdate(body); };
  body.querySelectorAll('button[data-dis]').forEach(b => b.onclick = async () => {      // شيله 3 أسابيع
    const c = b.dataset.dis; DIS[c] = Date.now(); ST.sel.delete(+c); b.disabled = true; b.textContent = '⏳…';
    try { await saveDis(); } catch (e) { delete DIS[c]; alert('مقدرتش أحفظ الشيل: ' + (e.code || e.message)); }
    render(true); });
  body.querySelectorAll('button[data-undo]').forEach(b => b.onclick = async () => {     // رجّعه
    const c = b.dataset.undo; const was = DIS[c]; delete DIS[c]; b.disabled = true; b.textContent = '⏳…';
    try { await saveDis(); } catch (e) { DIS[c] = was; alert('مقدرتش أحفظ: ' + (e.code || e.message)); }
    render(true); });
  const heldCodes = new Set((L.held || []).map(r => r['الكود']));
  const pick = new Map();                                              // الاسم القديم/الجديد لنفس الكود: الصف الأول يكسب (القايمة الأساسية قبل «اتشالوا»)
  for (const r of [...(L.rows || []), ...(L.held || [])]) if (!pick.has(r['الكود'])) pick.set(r['الكود'], r);
  $('#waSend', body).onclick = () => sendMany([...ST.sel].map(c => pick.get(c)).filter(r => r && !r._hold && !isSent(r)).map(r => ({
    code: r['الكود'], label: String(r['العميل']).replace(/\*/g, ''), name: r['الاسم في الرسالة'], phone: r['الموبايل'],
    kind: r._kind, date: r._date, what: r._what, items: r._items, tpl: tplText(r), held: heldCodes.has(r['الكود']) && !(L.rows || []).some(x => x['الكود'] === r['الكود']) })));
}

async function sendMany(list) {
  if (!ls.get(KEY_LS)) { alert('حط مفتاح الإرسال الأول (فوق).'); return; }
  if (!ONCE_READY && list.some(x => x.kind === 'once')) { alert('رسالة «اللي اشتروا مرة» لسه مستنية موافقة ميتا ورفع الـ Worker — شيل الناس دي من التحديد وابعت الباقي.'); return; }
  if (!list.length || ST.busy) return;
  if (list.length > 20) { alert('الحد 20 عميل في المرة.'); return; }
  const cost = Math.round(list.length * 3.2);
  const nh = list.filter(x => x.held).length;
  const negs = list.filter(x => ST.neg && ST.neg.has(waNum(x.phone)));
  const samples = []; const seenK = new Set();                          // نموذج الرسالة لكل نوع قالب في الدفعة
  for (const x of list) if (x.tpl && !seenK.has(x.kind || '')) { seenK.add(x.kind || ''); samples.push(x.tpl); }
  if (!confirm(`هبعت تذكير لـ ${list.length} عميل (≈ ${cost} ج):\n\n` + list.map(x => `• ${x.label} — «${x.name}»${x.held ? ' ⚠️ (من اللي اتشالوا)' : ''}`).join('\n') +
    (nh ? `\n\n⚠️ ${nh} منهم من قسم «اتشالوا» (بعيد / عنوان مجهول / اشترى مرة بس) — انت اللي اخترتهم بإيدك.` : '') +
    (negs.length ? `\n\n🔴 ${negs.length} منهم عمل تفاعل سلبي على رسالة قبل كده (ممكن يكون مزعوج):\n` + negs.map(x => '• ' + x.label).join('\n') : '') +
    (samples.length ? '\n\n— الرسالة (نموذج' + (samples.length > 1 ? ' لكل نوع' : '') + ') —\n' + samples.join('\n\n———\n') : '') + '\n\nمتأكد؟')) return;
  ST.busy = true; let ok = 0;
  for (const [i, x] of list.entries()) {
    const p = $('#waProg', ROOT); if (p) p.textContent = `⏳ ${i + 1} من ${list.length}…`;
    try {
      // (24/11) القالبين الجداد: kind (chronic/baby) + date (آخر مرة d/m) + what (حفاضات/لبن) + items (بتظهر للفرع برقم عشوائي، مش في اللينك)
      const msg = { to: waNum(x.phone), name: x.name, code: String(x.code) };
      if (x.kind && x.date) Object.assign(msg, { kind: x.kind, date: x.date }, x.what ? { what: x.what } : {}, x.items && x.items.length ? { items: x.items } : {});
      const j = await api('/send', { method: 'POST', body: JSON.stringify(msg) });
      ST.res[x.code] = j.ok ? '✅ اتبعت' : '⚠️ ' + ({ optout: 'داس «وقف التذكير» قبل كده', 'recently reminded': 'اتبعتله تذكير من أقل من 3 أسابيع', 'bad input': 'الرقم أو الكود مش مظبوط', 'quality YELLOW': 'وقفت: جودة الرقم صفرا', 'quality RED': 'وقفت: جودة الرقم حمرا' }[j.error] || j.error);
      if (j.ok) { ok++; ST.sel.delete(x.code); }
    } catch (e) { ST.res[x.code] = '⚠️ ' + e.message; }
  }
  ST.busy = false;
  alert(`اتبعت ${ok} من ${list.length}. النتيجة جنب كل اسم.`);
  ST.sentAt = null;                                                   // اتبعت دلوقتي ← اسأل الـ Worker من جديد
  stats(); render(true);
}

/* ---------- (7/12، طلبه) «📦 وصل لهم» — صنف طلبه عميل في شيت الطلبات ووصل في فاتورة شرا ----------
   السيرفر بيكتب crm/wa_arrived {rows:[{id, ph, cust, name, item, sure, arrived, sup, stock, ask, asked, emp, note}]} (آخر 7 أيام) مع تنبيه جروب الفرع.
   د. يحيى بيدوس «ابعت» يدوي ← تمبلت item_arrived_v1 (Utility، من غير اسم دوا — الصنف بيظهر هنا بس) ← الـ Worker بيحجز لحد النهارده + يومين.
   «تم/مش محتاج» بيتسجل في crm/wa_arr_done {id: [وقت, 'sent'|'skip']}. مفيش أي إرسال أوتوماتيك. */
const AR_DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
export function holdDate(now = new Date(), days = 2) {            // نفس حساب الـ Worker (توقيت القاهرة)
  const [y, m, d] = cairoDay(now).split('-').map(Number), t = new Date(Date.UTC(y, m - 1, d + days));
  return `${AR_DAYS[t.getUTCDay()]} ${t.getUTCDate()}/${t.getUTCMonth() + 1}`;
}
const arrivedText = name => `أهلاً ${name} 👋 الصنف اللي طلبته من صيدلية د/أنس نحيلة وصل، وهنحجزه لحضرتك لحد ${holdDate()}. تقدر تعدّي علينا أو نوصله لحد باب بيتك. للتواصل 01288827555.\n— صيدلية د/أنس نحيلة · فاتحين 24 ساعة`;
let ARR = null, ARR_DONE = null, ARR_CFG = null;
async function loadArrived() {
  if (LOCAL) { ARR = LOCAL.arrived || { rows: [] }; ARR_DONE = ARR_DONE || LOCAL.arrDone || {}; ARR_CFG = ARR_CFG || LOCAL.arrCfg || {}; return; }
  if (!ARR_CFG) { const c = await getDoc(doc(DB, 'crm', 'wa_arr_cfg')); ARR_CFG = c.exists() ? c.data() : {}; }
  const d = await getDoc(doc(DB, 'crm', 'wa_arrived')); ARR = d.exists() ? JSON.parse(d.data().d) : { rows: [] };
  if (!ARR_DONE) { const x = await getDoc(doc(DB, 'crm', 'wa_arr_done')); ARR_DONE = x.exists() ? JSON.parse(x.data().d) : {}; }
}
async function saveArrDone() {
  const cut = Date.now() - 14 * 86400e3; for (const k of Object.keys(ARR_DONE)) if (ARR_DONE[k][0] < cut) delete ARR_DONE[k];
  if (!LOCAL) await setDoc(doc(DB, 'crm', 'wa_arr_done'), { d: JSON.stringify(ARR_DONE) });
}
const ARR_ERR = { optout: 'داس «وقف التذكير» قبل كده', 'already sent today': 'اتبعتله النهارده خلاص', 'bad input': 'الرقم مش مظبوط', 'quality YELLOW': 'وقفت: جودة الرقم صفرا', 'quality RED': 'وقفت: جودة الرقم حمرا' };

async function renderArrived(body) {
  ARR = null; await loadArrived();
  const isAuto = r => r.auto === 'sent' || r.auto === 'dup';                      // السيرفر بعت أوتوماتيك (sent) أو العميل اتبعتله النهارده على صنف تاني (dup)
  const rows = ARR.rows || [], pend = rows.filter(r => !ARR_DONE[r.id] && !isAuto(r)), done = rows.filter(r => ARR_DONE[r.id] || isAuto(r));
  const card = (r, fin) => {
    const d = ARR_DONE[r.id] || (isAuto(r) ? [Date.parse((r.autoAt || r.at || '').replace(' ', 'T')) || Date.now(), r.auto === 'dup' ? 'dup' : 'auto'] : null), phOk = /^01[0125]\d{8}$/.test(r.ph || '');
    const rec = r.stock > 0 ? `${r.stock} علبة دلوقتي` : '⚠️ الرصيد صفر دلوقتي';
    return `<div class="wrow" data-arr="${esc(r.id)}"><div class="wmain">
      <div class="wname">${esc(r.cust || 'عميل')} ${r.sure ? '' : '<span class="tag late">❓ اتأكد إنه نفس الصنف</span>'}${fin ? `<span class="tag">${{ sent: '✅ اتبعتله', auto: '🤖 اتبعتله أوتوماتيك', dup: '🤖 اتبعتله النهارده على صنف تاني' }[d[1]] || '⏭ تخطّيته'} ${esc(dm(new Date(d[0]).toISOString().slice(0, 16).replace('T', ' ')))}</span>` : ''}</div>
      <div class="wsub"><b>${esc(r.item)}</b> — وصل ${esc(dm(r.arrived))}${r.sup ? ' من ' + esc(r.sup) : ''} · ${rec}
        <br>طلبه «${esc(r.ask)}» يوم ${esc(dm(r.asked))} · ${esc(r.emp)}${r.note ? ' · ' + esc(r.note) : ''}
        <br>📱 ${phOk ? esc(r.ph) : '<span class="tag late">مفيش رقم — كلّموه يدوي</span>'} · في الرسالة: <b>${esc(r.name)}</b></div>
      ${!fin && /^fail:/.test(r.auto || '') ? `<div class="res">⚠️ الإرسال الأوتوماتيك فشل (${esc(r.auto.slice(5))}) — ابعت بإيدك أو كلّمه</div>` : ''}${fin ? '' : `<div class="wact"><details class="wtpl"><summary>👁 شوف الرسالة اللي هتتبعت</summary><pre>${esc(arrivedText(r.name))}</pre></details>
        <button type="button" class="wbtn" data-asend="${esc(r.id)}" ${phOk ? '' : 'disabled'}>📤 ابعت «الصنف وصل»</button>
        <button type="button" class="wbtn" data-askip="${esc(r.id)}">⏭ كلّمته بنفسي / مش محتاج</button></div>`}
      ${ST.res['a' + r.id] ? `<div class="res">${esc(ST.res['a' + r.id])}</div>` : ''}</div></div>`;
  };
  const autoOn = String(ARR_CFG && ARR_CFG.auto) === 'true';
  body.innerHTML = `<label class="banner" style="display:flex;gap:8px;align-items:flex-start;margin-bottom:8px"><input type="checkbox" id="waAuto" ${autoOn ? 'checked' : ''}><span>🤖 <b>إرسال أوتوماتيك</b> لما الصنف يوصل — ${autoOn ? '<b>شغّال</b>' : 'مقفول'}. السيرفر بيبعت لوحده بس: الأصناف <b>المؤكدة</b> (مش ❓) · العميل ليه رقم · الصنف لسه عليه رصيد · وصل من أقل من 36 ساعة · من 10ص لـ 9م. الباقي بيفضل هنا للإرسال اليدوي.</span></label>
    <p class="sub">أصناف وصلت لطلبات عملاء آخر 7 أيام (بتتحدّث مع تنبيه جروب الفرع كل نص ساعة). «ابعت» = رسالة معاملاتية قصيرة من الرقم الرسمي (≈ نص جنيه لو ميتا قبلتها Utility) من غير اسم الدوا — <b>${pend.length}</b> مستني.</p>
    ${pend.map(r => card(r, false)).join('') || '<p class="sub">مفيش أصناف جديدة وصلت لطلبات عملاء.</p>'}
    ${done.length ? `<details style="margin-top:10px"><summary class="sub">✔ اتعالجوا (${done.length})</summary>${done.map(r => card(r, true)).join('')}</details>` : ''}`;
  try {                                                                            // (25/12، طلبه) «🔔 بلّغني لما يوصل» من الموقع — السيرفر بيبعت «وصل» لوحده أول ما الرصيد يدخل (كل نص ساعة)
    const W = (LOCAL ? { wants: LOCAL.wants || [] } : await api('/wants')).wants || [];
    const by = {}; for (const w of W) (by[w.code] = by[w.code] || []).push(w);
    const box = document.createElement('details'); box.style.marginTop = '10px'; box.open = W.length > 0 && W.length <= 10;
    box.innerHTML = `<summary class="sub">🔔 مستنيين صنف يوصل من الموقع (${W.length}) — بيتبعتلهم «وصل» أوتوماتيك أول ما الرصيد يدخل</summary>` +
      (Object.entries(by).map(([code, ws]) => `<div class="wrow"><div class="wmain"><div class="wname">${esc(ws[0].i || 'صنف')} <span class="sub">كود ${esc(code)} · ${ws.length} عميل</span></div>
        ${ws.map(w => `<div class="wsub">📱 ${esc('0' + String(w.to).slice(2))}${w.n ? ' · ' + esc(w.n) : ''} · من ${esc(dm(new Date(w.t || Date.now()).toISOString().slice(0, 10)))}
          <button type="button" class="wbtn" data-wdel="${esc(code)}|${esc(w.to)}" style="min-height:30px;padding:2px 10px">✖ شيله</button></div>`).join('')}</div></div>`).join('') || '<p class="sub">محدش مستني دلوقتي.</p>');
    body.appendChild(box);
    box.querySelectorAll('button[data-wdel]').forEach(b => b.onclick = async () => {
      const [code, to] = b.dataset.wdel.split('|');
      if (!confirm('أشيله من المستنيين؟ مش هيتبعتله «وصل» لما الصنف يدخل.')) return;
      b.disabled = true;
      try { const j = await api('/wants/done', { method: 'POST', body: JSON.stringify({ code, to }) }); if (!j.ok) throw new Error(j.error); b.closest('.wsub').remove(); }
      catch (e) { b.disabled = false; alert('مقدرتش أشيله: ' + e.message); }
    });
  } catch (e) { console.warn('wants', e); }
  $('#waAuto', body).onchange = async e => {
    const on = e.target.checked;
    if (on && !confirm('أشغّل الإرسال الأوتوماتيك؟\nكل صنف مؤكد يوصل لطلب عميل هيتبعتله رسالة «الصنف وصل» لوحدها (≈ نص جنيه للرسالة) من الرقم الرسمي، من 10ص لـ 9م.\nتقدر تقفله في أي وقت من هنا.')) { e.target.checked = false; return; }
    ARR_CFG = { auto: on ? 'true' : 'false', at: String(Date.now()) };
    try { if (!LOCAL) await setDoc(doc(DB, 'crm', 'wa_arr_cfg'), ARR_CFG); } catch (er) { alert('مقدرتش أحفظ: ' + (er.code || er.message)); ARR_CFG = {}; }
    render(true); };
  body.querySelectorAll('button[data-askip]').forEach(b => b.onclick = async () => {
    ARR_DONE[b.dataset.askip] = [Date.now(), 'skip']; b.disabled = true;
    try { await saveArrDone(); } catch (e) { delete ARR_DONE[b.dataset.askip]; alert('مقدرتش أحفظ: ' + (e.code || e.message)); }
    render(true); });
  body.querySelectorAll('button[data-asend]').forEach(b => b.onclick = async () => {
    const r = rows.find(x => x.id === b.dataset.asend); if (!r || ST.busy) return;
    if (!ls.get(KEY_LS)) { alert('حط مفتاح الإرسال الأول (في تبويب القايمة).'); return; }
    if (ST.neg === undefined) ST.neg = await negReactNumbers();
    const neg = ST.neg && ST.neg.has(waNum(r.ph)) ? '\n\n🔴 العميل ده عمل تفاعل سلبي على رسالة قبل كده.' : '';
    if (!confirm(`هبعت «الصنف وصل» لـ ${r.cust} (${r.ph}):\n\n${arrivedText(r.name)}\n\n(الصنف «${r.item}» مش مكتوب في الرسالة)${neg}\n\nمتأكد؟`)) return;
    ST.busy = true; b.disabled = true; b.textContent = '⏳…';
    try {
      const j = await api('/send', { method: 'POST', body: JSON.stringify({ to: waNum(r.ph), name: r.name, code: '0', kind: 'arrived' }) });
      if (j.ok) { ARR_DONE[r.id] = [Date.now(), 'sent']; ST.res['a' + r.id] = ''; try { await saveArrDone(); } catch (e) { alert('اتبعتت بس مقدرتش أسجّلها: ' + (e.code || e.message)); } }
      else ST.res['a' + r.id] = '⚠️ ' + (ARR_ERR[j.error] || j.error);
    } catch (e) { ST.res['a' + r.id] = '⚠️ ' + e.message; }
    ST.busy = false; stats(); render(true); });
}

async function renderSearch(body) {
  const staff = MODE === 'staff';
  body.innerHTML = `<input class="wq" id="waQ" placeholder="اكتب اسم العميل أو رقم موبايله" value="${esc(ST.q)}" autocomplete="off">
    <p class="sub" id="waQInfo">بيدوّر في كل العملاء المسجلين اللي اشتروا من 2024.</p><div id="waQRes"></div>
    ${staff ? '' : `<div class="wrow" style="display:block;margin-top:14px">
      <div class="wname">📲 رقم مش مسجل عندنا (انت عارفه ووافق)</div>
      <p class="sub" style="font-size:12px;margin:4px 0 8px">بيتبعتله رسالة تعريف: «معاك صيدلية د/أنس نحيلة… فاتحين 24 ساعة ونوصلك لحد باب بيتك» + زراير اطلب / اسأل / وقف. ابعت بس لحد وافق إنك تبعتله — لو حد عمل بلوك جودة الرقم بتقع.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <input class="wq" id="waNewPh" placeholder="الموبايل 01xxxxxxxxx" inputmode="numeric" style="max-width:190px" autocomplete="off">
        <input class="wq" id="waNewNm" placeholder="الاسم زي ما هيظهر: أ/ محمد" style="max-width:220px" autocomplete="off">
        <button id="waNewGo">📤 ابعت رسالة التعريف</button>
      </div>
      <div class="res" id="waNewRes"></div>
    </div>`}`;
  if (!staff) $('#waNewGo', body).onclick = async () => {
    const ph = digits($('#waNewPh', body).value), nm = $('#waNewNm', body).value.trim(), out = $('#waNewRes', body);
    if (!/^01[0125]\d{8}$/.test(ph)) { out.textContent = '⚠️ الموبايل لازم 11 رقم يبدأ بـ 010 أو 011 أو 012 أو 015'; return; }
    if (!nm) { out.textContent = '⚠️ اكتب الاسم'; return; }
    if (!ls.get(KEY_LS)) { out.textContent = '⚠️ حط مفتاح الإرسال الأول (فوق)'; return; }
    if (!confirm(`هبعت رسالة تعريف لـ «${nm}» على ${ph} (≈ 3.2 ج).

متأكد إنه وافق يستقبل رسايل منك؟`)) return;
    out.textContent = '⏳…';
    try {
      const j = await api('/send', { method: 'POST', body: JSON.stringify({ to: waNum(ph), name: nm, code: '0', kind: 'intro' }) });
      out.textContent = j.ok ? '✅ اتبعتت' : '⚠️ ' + ({ optout: 'الرقم ده داس «وقف» قبل كده', 'recently reminded': 'اتبعتله من أقل من 3 أسابيع', 'bad input': 'الرقم أو الاسم مش مظبوط', 'quality YELLOW': 'وقفت: جودة الرقم صفرا', 'quality RED': 'وقفت: جودة الرقم حمرا' }[j.error] || j.error);
      if (j.ok) { $('#waNewPh', body).value = ''; $('#waNewNm', body).value = ''; stats(); }
    } catch (e) { out.textContent = '⚠️ ' + e.message; }
  };
  const q = $('#waQ', body);
  q.oninput = () => { ST.q = q.value; clearTimeout(q._t); q._t = setTimeout(search, 250); };
  q.focus();
  if (ST.q) search();
}

async function search() {
  const out = $('#waQRes', ROOT), info = $('#waQInfo', ROOT); if (!out) return;
  const raw = ST.q.trim();
  if (raw.length < 2) { out.innerHTML = ''; return; }
  info.textContent = 'جاري تحميل العملاء…';
  await loadCust();
  const dq = digits(raw), tq = AR(raw);
  const hits = [];
  for (const [id, c] of Object.entries(CUST)) {
    const phones = c[1] || [];
    const m = dq.length >= 4 ? phones.some(p => p.includes(dq.replace(/^20/, '0')) || p.includes(dq)) || id === dq
                             : AR(c[0]).includes(tq);
    if (m) hits.push([id, c]);
    if (hits.length >= 30) break;
  }
  info.textContent = hits.length ? `${hits.length >= 30 ? 'أول 30' : hits.length} نتيجة` : 'مفيش عميل بالاسم أو الرقم ده.';
  out.innerHTML = hits.map(([id, c]) => {
    const ph = (c[1] || [])[0], nm = firstName(c[0]), res = ST.res[id];
    return `<div class="wrow"><div class="wmain">
      <div class="wname">${esc(String(c[0]).replace(/\*/g, ''))}</div>
      <div class="wsub">📱 ${esc((c[1] || []).join(' / ') || 'مفيش موبايل')} · آخر زيارة ${esc(dm(c[2]) || '—')}${c[3] ? ' · عميل توصيل' : ''}${c[4] ? ' · 📍 ' + esc(c[4]) : ''} · الكود ${id}</div>
      <div class="wact"><button type="button" class="wbtn" data-prof="${id}">🪪 ملف العميل</button></div>
      ${ph && MODE !== 'staff' ? `<div style="display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap">
        <span class="sub">الاسم في الرسالة:</span><input class="msgname" data-n="${id}" value="${esc(nm)}">
        <button data-s="${id}">📤 ابعت تذكير</button></div>` : ''}
      ${res ? `<div class="res">${esc(res)}</div>` : ''}
    </div></div>`;
  }).join('');
  out.querySelectorAll('button[data-prof]').forEach(b => b.onclick = () => openProfile(b.dataset.prof));
  out.querySelectorAll('button[data-s]').forEach(b => b.onclick = () => {
    const id = b.dataset.s, c = CUST[id], name = $(`input[data-n="${id}"]`, out).value.trim() || 'يا فندم';
    const d = (dm(c[2]) || '').split(' ')[0];   // آخر زيارة d/m — للقالب الجديد
    sendMany([{ code: +id, label: String(c[0]).replace(/\*/g, ''), name, phone: c[1][0], kind: /^\d{1,2}\/\d{1,2}$/.test(d) ? 'chronic' : '', date: d }]).then(search);
  });
}

async function renderEvents(body) {
  if (!ls.get(KEY_LS)) { body.innerHTML = '<div class="banner">حط مفتاح الإرسال الأول (فوق) علشان تشوف الردود.</div>'; return; }
  const [{ events }] = await Promise.all([api('/events?limit=300'), loadCust().catch(() => null), loadVisits().catch(() => null)]);
  const who = n => { const x = PHONE_IX && PHONE_IX[n]; return x ? `${String(x.name).replace(/\*/g, '')} (${x.id})` : '0' + String(n).replace(/^20/, ''); };
  const st = {};
  for (const e of events) if (e.dir === 'st') { const rank = { sent: 1, delivered: 2, read: 3, failed: 9 }; if (!st[e.id] || rank[e.status] > rank[st[e.id].status]) st[e.id] = e; }
  const tm = t => new Date(t).toLocaleString('ar-EG', { day: 'numeric', month: 'numeric', hour: 'numeric', minute: '2-digit' });
  const KIND = { stop: '🛑 وقف التذكير', start: '🔔 رجّع التذكير', other: '💬 رد', thanks: '🙏 شكر' };
  const ST_AR = { sent: '✓ اتبعت', delivered: '✓✓ وصلت', read: '👁️ اتقرت', failed: '⚠️ موصلتش' };
  const rows = events.filter(e => e.dir !== 'st');
  const replies = rows.filter(e => e.dir === 'in' && !isReact(e)).length, sent = rows.filter(e => e.dir === 'out' && !TEST_TO.has(e.to) && e.kind !== 'intro' && e.kind !== 'reply' && e.kind !== 'auto');   // تجارب د. يحيى على رقمه مش بتتحسب
  const read = sent.filter(e => st[e.id] && st[e.id].status === 'read').length;
  // اشترى بعد التذكير؟ فاتورة لنفس العميل من يوم الإرسال لحد ROI_DAYS يوم بعده (من crm/visits — بتتحدّث كل يوم الصبح)
  const day = cairoDay;
  const plus = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const HOLDLOG = await loadHold().catch(() => ({}));
  const today = day(Date.now()), matureBy = plus(today, -(ROI_DAYS + 1));       // الأيام اللي استنينا فيها ROI_DAYS كاملة وفاتورة آخر يوم فيهم اتحدّثت
  const bought = {};
  for (const e of sent) {
    const d0 = day(e.t), d1 = plus(d0, ROI_DAYS);
    const v = ((VIS || {})[String(e.code)] || []).filter(([d]) => d >= d0 && d <= d1);
    if (v.length) bought[e.id || e.t] = v.reduce((a, x) => a + x[1], 0);
  }
  const nb = Object.keys(bought).length, rev = Object.values(bought).reduce((a, x) => a + x, 0), cost = sent.length * 3.2;
  // المقارنة: اللي اتبعتلهم (اتجاب بإيد د. يحيى) قصاد مجموعة المقارنة العشوائية (محدش بعتلهم). بس اللي استنينا لهم ROI_DAYS+1 يوم كاملين.
  const rate = (pairs) => {                       // pairs: [[كود، يوم البداية]] — كل عميل مرة واحدة
    const seen = new Map(); for (const [c, d0] of pairs) if (!seen.has(c) || d0 < seen.get(c)) seen.set(c, d0);
    let n = 0, b = 0, v = 0;
    for (const [c, d0] of seen) { if (d0 > matureBy) continue; n++;
      const hit = ((VIS || {})[String(c)] || []).filter(([d]) => d >= d0 && d <= plus(d0, ROI_DAYS)); if (hit.length) { b++; v += hit.reduce((a, x) => a + x[1], 0); } }
    return { n, b, v, p: n ? b / n : 0 };
  };
  const rs = rate(sent.filter(e => !TEST_TO.has(e.to) && e.code).map(e => [String(e.code), day(e.t)]));
  const rh = rate(Object.entries(HOLDLOG));
  const pc = x => Math.round(x * 100);
  let cmp = '';
  if (rs.n < 10 || rh.n < 10) {
    cmp = `<div class="sub" style="font-size:12px;margin-top:6px">🧪 المقارنة قصاد مجموعة محدش بعتلهم: لسه بدري — محتاجين 10 عملاء على الأقل في كل جهة، واستنى ${ROI_DAYS + 1} يوم بعد كل تذكير (دلوقتي: اتبعتلهم ${rs.n} · المقارنة ${rh.n}).</div>`;
  } else {
    const avgT = rs.b ? rs.v / rs.b : 0, extra = (rs.p - rh.p) * rs.n * avgT * 0.28 - rs.n * 3.2;
    cmp = `<div style="margin-top:8px">🧪 <b>الأثر الحقيقي:</b> اتبعتلهم: <b>${rs.b}</b> من ${rs.n} اشتروا (${pc(rs.p)}%) · مجموعة المقارنة (محدش بعتلهم): <b>${rh.b}</b> من ${rh.n} (${pc(rh.p)}%)
      → الفرق <b>${pc(rs.p - rh.p) >= 0 ? '+' : ''}${pc(rs.p - rh.p)}</b> نقطة · الربح الإضافي التقريبي بعد التكلفة ≈ <b>${N(extra)}</b> ج
      <div class="sub" style="font-size:12px">مؤشر مش دليل قاطع: اللي اتبعتلهم انت اخترتهم بإيدك (بتختار الأحسن)، ومجموعة المقارنة عشوائية.</div></div>`;
  }
  const roi = sent.length ? `<div class="banner" style="background:#EAF7F1">💰 مشتريات اللي اتبعتلهم: <b>${nb}</b> من ${sent.length} اشتروا خلال ${ROI_DAYS} أيام بـ <b>${N(rev)}</b> ج · التكلفة ≈ ${N(cost)} ج
      <div class="sub" style="font-size:12px">ده مش كله بسبب التذكير — جزء منهم كان هيشتري لوحده لأن ميعاده قرّب. المشتريات بتتحدّث كل يوم الصبح (فاتورة النهارده بتظهر بكره).</div>${cmp}</div>` : '';
  const byId = {}; for (const e of events) if (e.dir === 'out' && e.id) byId[e.id] = e;
  const CLS = { pos: ['🟢', '#0B6E66'], neg: ['🔴', '#A12B2B'], neu: ['⚪', '#5b6b73'], unk: ['⚪', '#5b6b73'] };
  const reactRow = e => {
    const { em, cls } = reactOf(e), src = e.rmid && byId[e.rmid];
    const on = src ? (src.kind === 'reply' ? 'رد منّا' : `تذكير يوم ${dm(new Date(src.t).toISOString().slice(0, 10))}`) : 'رسالة منّا';
    return `<div class="ev"><div class="t">${tm(e.t)}</div><div><b style="color:${CLS[cls][1]}">${CLS[cls][0]} تفاعل ${em ? esc(em) : '(الإيموجي مش متسجل — قبل 30/11)'}</b> من ${esc(who(e.from))} على ${on}${cls === 'neg' ? ' — <b>ممكن يكون مزعوج</b>' : ''}</div></div>`;
  };
  const rc = rows.filter(isReact).map(reactOf), rcPos = rc.filter(x => x.cls === 'pos').length, rcNeg = rc.filter(x => x.cls === 'neg').length;
  const reactLine = rc.length ? `<div class="sub" style="margin:4px 0">تفاعلات إيموجي: ${rc.length} — 🟢 ${rcPos} إيجابي · 🔴 ${rcNeg} سلبي · ⚪ ${rc.length - rcPos - rcNeg} محايد/مش واضح</div>` : '';
  body.innerHTML = `<p class="sub">آخر 30 يوم: اتبعت <b>${sent.length}</b> · اتقرى <b>${read}</b> · ردود على الرقم <b>${replies}</b>.
    دوسة «جهزوا طلبي» بتفتح واتساب 012 والأصناف مكتوبة في رسالة العميل — بتوصل الفريق هناك ومش بتظهر هنا. والردود الكتابية على الرقم ده بتتبلّغ لجروب الفرع كمان.</p>${roi}
    ${reactLine}
    ${rows.map(e => isReact(e) ? reactRow(e) : e.dir === 'in'
      ? `<div class="ev"><div class="t">${tm(e.t)}</div><div><b>${KIND[e.kind] || '💬'}</b> من ${esc(who(e.from))}${e.text && (e.kind === 'other' || e.kind === 'thanks') ? `<div class="sub">«${esc(e.text)}»</div>` : ''}</div></div>`
      : e.kind === 'auto' ? `<div class="ev"><div class="t">${tm(e.t)}</div><div>🤖 رد أوتوماتيك على ${esc(who(e.to))}<div class="sub">«${esc(e.text || '')}»</div></div></div>`
      : e.kind === 'reply' ? `<div class="ev"><div class="t">${tm(e.t)}</div><div>↩️ رديت على ${esc(who(e.to))}<div class="sub">«${esc(e.text || '')}»</div></div></div>`
      : `<div class="ev"><div class="t">${tm(e.t)}</div><div>📤 تذكير لـ ${esc(who(e.to))} «${esc(e.name)}» — ${esc(ST_AR[st[e.id] && st[e.id].status] || '✓ اتبعت')}${st[e.id] && (st[e.id].err || st[e.id].ecode) ? ` (${esc(ECODE[st[e.id].ecode] || st[e.id].err)})` : ''}${bought[e.id || e.t] ? ` · <b style="color:#0B6E66">🛒 اشترى بـ ${N(bought[e.id || e.t])} ج</b>` : ''}</div></div>`).join('') || '<p class="sub">لسه مفيش حاجة.</p>'}`;
}

/* ---------- 🪪 ملف العميل (30/11، طلبه): بياناته ومشترياته للموظف وهو بيرد ----------
   من نفس بيانات «بحث بصنف» (crm_hist: كل مشترياته من 2024) + آخر 90 يوم بالفلوس (crm/visits) + عنوانه وأرقامه. بيتحمّل مرة واحدة أول ما حد يفتح ملف (~3 ميجا). */
let HIST = null;
async function loadHistFull() {
  if (HIST) return HIST;
  if (LOCAL) return (HIST = LOCAL.hist || { buys: [], items: {} });
  const m = await getDoc(doc(DB, 'crm_hist', 'meta'));
  if (!m.exists()) return (HIST = { buys: [], items: {} });
  const k = JSON.parse(m.data().d), buys = [];
  for (let i = 0; i < k.buys; i++) { const c = await getDoc(doc(DB, 'crm_hist', 'buys_' + i)); buys.push(...JSON.parse(c.data().d)); }
  const it = await getDoc(doc(DB, 'crm_hist', 'items'));
  return (HIST = { buys, items: JSON.parse(it.data().d) });
}
async function openProfile(id) {
  ROOT.querySelectorAll('.profOv').forEach(x => x.remove());
  const ov = document.createElement('div'); ov.className = 'profOv';
  ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:95;display:flex;align-items:flex-start;justify-content:center;padding:12px;overflow:auto';
  ov.onclick = e => { if (e.target === ov) ov.remove(); };
  ov.innerHTML = '<div class="card" style="max-width:720px;width:100%;margin-top:12px;background:var(--card);border-radius:16px;padding:16px"><p class="sub">جاري تحميل ملف العميل…</p></div>';
  ROOT.appendChild(ov);
  const box = ov.firstChild, close = () => ov.remove();
  try { await Promise.all([loadCust(), loadVisits().catch(() => ({})), loadHistFull()]); }
  catch (e) { box.innerHTML = `<div class="banner bad">مقدرتش أحمّل: ${esc(e.code || e.message)}</div><button class="wbtn" id="pfX">إغلاق</button>`; $('#pfX', box).onclick = close; return; }
  const c = (CUST || {})[id] || ['', [], null, false, '', ''], name = String(c[0] || id).replace(/\*/g, '');
  const vis = ((VIS || {})[String(id)] || []).slice().sort((a, b) => b[0].localeCompare(a[0])), vTot = vis.reduce((a, x) => a + x[1], 0);
  const buys = (HIST.buys || []).filter(b => String(b[0]) === String(id)).map(b => ({ n: String(HIST.items[b[1]] || '').trim(), times: b[2], last: String(b[3]).slice(0, 10) }))
    .filter(x => x.n).sort((a, b) => b.last.localeCompare(a.last));
  const addr = [c[4], c[5]].filter(Boolean).join(' — ');
  const draw = () => {
    const rows = ov._all ? buys : buys.slice(0, 25);
    box.innerHTML = `<div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div><h3 style="margin:0">🪪 ${esc(name)}</h3>${c[3] ? '<span class="tag">عميل توصيل</span>' : ''}</div><button type="button" class="wbtn" id="pfX">✕ إغلاق</button></div>
      <div class="wsub" style="margin-top:8px">${(c[1] || []).length ? c[1].map(p => `<a href="tel:${esc(p)}" style="margin-inline-end:10px">📱 ${esc(p)}</a>`).join('') : 'مفيش رقم متسجل'}</div>
      ${addr ? `<div class="wsub">📍 ${esc(addr)}</div>` : '<div class="wsub">📍 عنوان مش متسجل</div>'}
      ${c[2] ? `<div class="wsub">🛒 آخر زيارة للصيدلية: ${esc(dm(c[2]))} (${agoTxt(new Date(c[2]).getTime())})</div>` : ''}
      <h4 style="margin:14px 0 6px">🧾 آخر 90 يوم (${vis.length} فاتورة — ${N(vTot)} ج)</h4>
      ${vis.length ? `<table style="width:100%;border-collapse:collapse;font-size:14px">${vis.slice(0, 12).map(x => `<tr><td style="padding:4px 0">${esc(dm(x[0]))}</td><td style="padding:4px 0">${N(x[1])} ج</td></tr>`).join('')}</table>${vis.length > 12 ? `<div class="sub">+ ${vis.length - 12} أقدم</div>` : ''}` : '<div class="sub">مفيش فواتير في آخر 90 يوم.</div>'}
      <h4 style="margin:14px 0 6px">💊 الأصناف اللي اشتراها (${buys.length}) — من أول 2024</h4>
      ${buys.length ? `<table style="width:100%;border-collapse:collapse;font-size:14px">${rows.map(x => `<tr><td style="padding:4px 0">${esc(x.n)}</td><td style="padding:4px 8px">${x.times === 1 ? 'مرة' : x.times === 2 ? 'مرتين' : x.times + ' مرات'}</td><td style="padding:4px 0;color:var(--muted)">${esc(dm(x.last))}</td></tr>`).join('')}</table>${buys.length > 25 && !ov._all ? '<button type="button" class="wbtn" id="pfAll" style="margin-top:6px">عرض كل الأصناف</button>' : ''}` : '<div class="sub">مفيش مشتريات متسجلة.</div>'}`;
    $('#pfX', box).onclick = close;
    if ($('#pfAll', box)) $('#pfAll', box).onclick = () => { ov._all = true; draw(); };
  };
  draw();
}

/* ---------- (30/11، طلبه) صندوق الردود: العملاء اللي كتبوا على الرقم الرسمي ولسه محدش رد عليهم ----------
   مصدر الردود = سجل الـ Worker (/events، 30 يوم). «اتردّ عليه» = رديت من هنا (حدث kind=reply) أو داس «تم الرد» (crm/wa_done، الأدمن بيكتبه).
   الرد الحر ممكن بس لو آخر رسالة من العميل أقل من 24 ساعة (قاعدة ميتا) — غير كده زرار «افتح على 012». */
let DONE = null;
async function loadDone() {                        // (30/11) «تم الرد» بقى على الـ Worker (KV) علشان الموظفين والأدمن يشوفوا نفس الحاجة؛ والأدمن بيدمج القديم من Firestore
  if (LOCAL) return (DONE = DONE || LOCAL.done || {});
  let d = {}; try { d = (await api('/done')).done || {}; } catch { d = DONE || {}; }
  if (MODE !== 'staff') { try { const f = await getDoc(doc(DB, 'crm', 'wa_done')); if (f.exists()) { const old = JSON.parse(f.data().d); for (const k of Object.keys(old)) if (!d[k] || d[k] < old[k]) d[k] = old[k]; } } catch { /* مش مهم */ } }
  return (DONE = d);
}
async function saveDone(n) {
  if (LOCAL) return;
  await api('/done', { method: 'POST', body: JSON.stringify({ n: String(n), t: DONE[n] }) });
}
/* ---------- ⚙️ الرسايل الأوتوماتيك (17/12، طلبه): مفتاح لكل نوع — بيشتغل على طول من غير «تحديث» ولا Claude ----------
   الترحيب/التقييم/الكلمات/فين طلبي = Worker (KV auto:cfg) وسيرفر الصيدلية بيقرا نفس المفتاح · «الصنف وصل» = crm/wa_arr_cfg (نفس مفتاح تبويب «وصل لهم»). */
const AUTO_ROWS = [
  { k: 'welcome', ic: '👋', t: 'ترحيب العملاء الجداد', d: 'رسالة ترحيب للعميل اللي بيتسجل لأول مرة على الكاشير (من غير السوشيال)، بعد 20 دقيقة، من 10ص لـ 9:30م.', paid: true, ev: e => e.kind === 'welcome' },
  { k: 'feedback', ic: '⭐', t: 'تقييم التوصيل', d: '«رأيك في التوصيل» بعد ما الكاشير يدوس «اتمام التوصيل» بساعة. «عندي ملاحظة» بتتبلّغ لجروب الفرع.', paid: true, ev: e => e.kind === 'feedback' },
  { k: 'arrived', ic: '📦', t: 'الصنف وصل', d: 'لما صنف طلبه عميل يوصل الفرع (المؤكد بس، عليه رصيد، من 10ص لـ 9م). الباقي بيفضل يدوي في تبويب «وصل لهم».', paid: true, ev: e => e.kind === 'arrived' },
  { k: 'want', ic: '🔔', t: 'بلّغني لما يوصل (من الموقع)', d: 'العميل بيدوس الزرار على صنف رصيده صفر ← بيتسجل ويترد عليه على طول (ببلاش). أول ما الصنف يدخل الرصيد بيتبعتله «الصنف وصل» (بفلوس) وجروب الفرع بيتبلّغ يحجزه. المستنيين في تبويب «وصل لهم». «النهارده» = عدد اللي سجّلوا.', paid: true, ev: e => e.kind === 'auto' && e.intent === 'want' },
  { k: 'keywords', ic: '🤖', t: 'الردود بالكلمات المفتاحية', d: 'رد على العميل اللي بيكتب: شكر، طلب، شكوى، سؤال طبي، العنوان، صورة… (مش بيرد لو موظف بيكلّمه من آخر 6 ساعات).', paid: false, ev: e => e.kind === 'auto' && e.intent !== 'track' },
  { k: 'track', ic: '🛵', t: 'الرد على «فين طلبي؟»', d: '«ثواني بنشوف طلبك» وبعدها حالة الأوردر من الفاتورة والدليفري (بيتجهز / خرج / اتسلّم / متأخر + تنبيه الفرع).', paid: false, ev: e => e.kind === 'auto' && e.intent === 'track' },
];
async function renderAuto(body) {
  const [cfg, events] = await Promise.all([api('/auto-cfg'), getEvents().catch(() => []), loadArrived().catch(() => null)]);
  const on = { ...cfg, arrived: String(ARR_CFG && ARR_CFG.auto) === 'true' };
  const today = cairoDay(Date.now());
  const tm = t => new Date(t).toLocaleString('ar-EG', { day: 'numeric', month: 'numeric', hour: 'numeric', minute: '2-digit' });
  const row = r => {
    const ev = events.filter(e => e.dir === 'out' && r.ev(e)), last = ev.reduce((m, e) => Math.max(m, e.t || 0), 0), nToday = ev.filter(e => cairoDay(e.t) === today).length;
    return `<label class="banner" style="display:flex;gap:10px;align-items:flex-start;margin:0 0 8px;cursor:pointer;background:${on[r.k] ? '#EAF7F1' : '#F4F5F7'}">
      <input type="checkbox" data-ak="${r.k}" ${on[r.k] ? 'checked' : ''} style="width:22px;height:22px;margin-top:2px;flex:none">
      <span style="flex:1"><b>${r.ic} ${r.t}</b> — ${on[r.k] ? '<b style="color:#0B6E66">شغّال</b>' : '<b style="color:#A12B2B">مقفول</b>'}${r.paid ? ' <span class="sub">(بفلوس من ميتا)</span>' : ' <span class="sub">(ببلاش — رد جوه الـ 24 ساعة)</span>'}
        <div class="sub" style="font-size:12px;margin-top:2px">${r.d}</div>
        <div class="sub" style="font-size:12px;margin-top:2px">النهارده: <b>${nToday}</b> · آخر واحدة: ${last ? tm(last) : 'مفيش في آخر 300 حدث'}</div></span></label>`;
  };
  body.innerHTML = `<p class="sub">كل مفتاح بيشتغل أول ما تدوس عليه — من غير «تحديث» ولا أي خطوة تانية. التذكيرات مش هنا: بتتبعت بإيدك من «قايمة النهارده».</p>
    ${AUTO_ROWS.map(row).join('')}
    <p class="sub" style="font-size:12px">${cfg.at ? 'آخر تغيير: ' + tm(cfg.at) + ' · ' : ''}أوامر البوت القديمة («ترحيب جدد وقف»، «تقييم توصيل فعّل») بتغيّر نفس المفاتيح دي.</p>`;
  body.querySelectorAll('input[data-ak]').forEach(i => i.onchange = async e => {
    const k = i.dataset.ak, v = e.target.checked, r = AUTO_ROWS.find(x => x.k === k);
    if (v && r.paid && !confirm(`أشغّل «${r.t}»؟\nكل رسالة بتتحسب من ميتا. تقدر تقفله من هنا في أي وقت.`)) { e.target.checked = false; return; }
    if (!v && !confirm(`أقفل «${r.t}»؟`)) { e.target.checked = true; return; }
    i.disabled = true;
    try {
      if (k === 'arrived') { ARR_CFG = { auto: v ? 'true' : 'false', at: String(Date.now()) }; if (!LOCAL) await setDoc(doc(DB, 'crm', 'wa_arr_cfg'), ARR_CFG); }
      else { const j = await api('/auto-cfg', { method: 'POST', body: JSON.stringify({ kind: k, on: v }) }); if (!j.ok) throw new Error(j.error || 'مترفضش من غير سبب'); }
    } catch (er) { alert('مقدرتش أغيّر المفتاح: ' + (er.code || er.message)); ARR_CFG = null; }
    render(true);
  });
}

async function getEvents(force) {                  // كاش دقيقة — كل طلب events = list على KV (الحصة المجانية 1000 في اليوم)
  if (!force && ST.evCache && Date.now() - ST.evAt < 60000) return ST.evCache;
  const { events } = await api('/events?limit=300');
  ST.evCache = events; ST.evAt = Date.now();
  return events;
}
/* (30/11، طلبه) تفاعلات الإيموجي: 🟢 إيجابي / 🔴 سلبي / ⚪ محايد — علامة بس (مفيش إيقاف تلقائي). التفاعل السلبي على تذكير = ممكن العميل مزعوج. */
const normEmoji = s => String(s || '').replace(/[\u{1F3FB}-\u{1F3FF}\uFE0F\u200D]/gu, '').trim();
const POS = new Set(['👍', '❤', '😍', '🙏', '👌', '😊', '🔥', '💙', '💚', '💜', '🥰', '😘', '👏', '✅', '😁', '🤩', '💪', '🌹', '😇', '🤝'].map(normEmoji));
const NEG = new Set(['👎', '😡', '😠', '🤬', '😤', '😞', '😒', '😢', '😭', '🙄', '💔', '😖', '😣', '😩', '😫', '🖕', '🤮', '😑', '😔'].map(normEmoji));
const isReact = e => e.dir === 'in' && (e.kind === 'react' || e.type === 'reaction');
const reactOf = e => { const em = normEmoji(String(e.text || '').replace(/^\[reaction\]\s*/, '')); return { em, cls: !em ? 'unk' : POS.has(em) ? 'pos' : NEG.has(em) ? 'neg' : 'neu' }; };
async function negReactNumbers() {                  // أرقام العملاء اللي عملوا تفاعل سلبي (آخر 30 يوم)
  if (!ls.get(KEY_LS)) return new Set();
  const ev = await getEvents().catch(() => []);
  return new Set(ev.filter(e => isReact(e) && reactOf(e).cls === 'neg').map(e => e.from));
}
function buildThreads(events, done) {
  const m = new Map();
  for (const e of events) {
    const n = e.dir === 'in' ? e.from : (e.dir === 'out' && (e.kind === 'reply' || e.kind === 'auto') ? e.to : null);
    if (!n || TEST_TO.has(n)) continue;
    if (e.dir === 'in' && ((e.kind !== 'other' && e.kind !== 'thanks') || e.type === 'reaction')) continue;   // «وقف/اشتراك» والتفاعلات بالإيموجي مش محتاجين رد
    let t = m.get(n); if (!t) m.set(n, t = { n, ins: [], outs: [], autos: [], lastIn: 0, lastAsk: 0, lastReply: 0 });
    if (e.dir === 'in') { t.ins.push(e); t.lastIn = Math.max(t.lastIn, e.t); if (e.kind !== 'thanks') t.lastAsk = Math.max(t.lastAsk, e.t); } else if (e.kind === 'auto') { t.autos.push(e); } else { t.outs.push(e); t.lastReply = Math.max(t.lastReply, e.t); }
  }
  const out = [];
  for (const t of m.values()) {
    if (!t.lastIn) continue;                                    // رديت بس من غير رسالة منه في الـ 300 حدث الأخيرين
    t.ins.sort((a, b) => a.t - b.t); t.outs.sort((a, b) => a.t - b.t);
    t.answered = t.lastAsk <= Math.max(t.lastReply, done[t.n] || 0);   // الشكر والرد الأوتوماتيك مبيغيّروش حالة «مستني رد»
    t.autos.sort((a, b) => a.t - b.t);
    out.push(t);
  }
  return out.sort((a, b) => b.lastIn - a.lastIn);
}
async function inboxBadge() {                      // العدد اللي لسه محدش رد عليه جنب اسم التبويب
  const el = $('#waInboxN', ROOT); if (!el) return;
  if (!ls.get(KEY_LS)) { el.textContent = ''; return; }
  try {
    const [ev, done] = await Promise.all([getEvents(), loadDone()]);
    const n = buildThreads(ev, done).filter(t => !t.answered).length;
    el.innerHTML = n ? ` <span class="n" style="background:#C0392B;color:#fff;border-radius:999px;padding:1px 8px;font-size:12px">${n}</span>` : '';
  } catch { el.textContent = ''; }
}
const agoTxt = t => { const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 60 ? `من ${m} دقيقة` : m < 1440 ? `من ${Math.round(m / 60)} ساعة` : `من ${Math.round(m / 1440)} يوم`; };

/* (30/11) صور/صوت/ملفات العملاء: بتتسحب من ميتا (عن طريق الـ Worker) لما تدوس «اعرض» — مش بتتخزن في أي مكان. ميتا بتحتفظ بيها 30 يوم. */
const MEDIA_AR = { image: ['📷', 'صورة'], sticker: ['🙂', 'ستيكر'], audio: ['🎤', 'رسالة صوتية'], video: ['🎬', 'فيديو'], document: ['📎', 'ملف'] };
function mediaEl(u, ty, fname) {
  if (ty === 'image' || ty === 'sticker') return `<a href="${u}" target="_blank" rel="noopener"><img src="${u}" alt="" style="max-width:100%;max-height:320px;border-radius:12px;display:block;margin-top:4px"></a>`;
  if (ty === 'audio') return `<audio controls src="${u}" style="width:100%;margin-top:4px"></audio> <a class="wbtn" href="${u}" download="${esc(fname || 'voice')}" style="text-decoration:none;display:inline-flex;align-items:center">⬇️ تحميل</a>`;
  if (ty === 'video') return `<video controls src="${u}" style="max-width:100%;max-height:320px;border-radius:12px;margin-top:4px"></video>`;
  return `<a class="wbtn" href="${u}" download="${esc(fname || 'file')}" style="text-decoration:none;display:inline-flex;align-items:center;margin-top:4px">⬇️ تحميل ${esc(fname || 'الملف')}</a>`;
}
function msgLine(e) {
  const when = `<span style="color:var(--muted)">${agoTxt(e.t)}:</span>`;
  if (e.mid) {
    const [ic, nm] = MEDIA_AR[e.type] || ['📎', 'ملف'], c = ST.media[e.mid];
    return `<div>💬 ${when} ${ic} ${nm}${e.cap ? ` «${esc(e.cap)}»` : ''}
      <div class="wmedia" data-type="${esc(e.type)}" data-fname="${esc(e.fname || '')}">${c ? mediaEl(c, e.type, e.fname) : `<button type="button" class="wbtn" data-media="${esc(e.mid)}">${ic} اعرض ${nm}</button>`}</div></div>`;
  }
  const txt = e.text && !e.text.startsWith('[') ? e.text : null;
  if (txt) return `<div>💬 ${when} «${esc(txt)}»</div>`;
  const OTHER = { location: '📍 بعت لوكيشن', contacts: '👤 بعت جهة اتصال', reaction: '👍 تفاعل بإيموجي', unsupported: '⚠️ رسالة نوعها مش مدعوم', button: '🔘 داس زرار', interactive: '🔘 رد على زرار' };
  if (OTHER[e.type]) return `<div>💬 ${when} ${OTHER[e.type]}</div>`;
  return `<div>💬 ${when} بعت صورة/ملف/صوت قبل التحديث — مش متاح هنا (اطلب منه يبعتها تاني)</div>`;
}
async function loadMedia(btn) {
  const box = btn.closest('.wmedia'), mid = btn.dataset.media; btn.disabled = true; const old = btn.textContent; btn.textContent = '⏳…';
  try {
    const r = await fetch(WORKER + '/media/' + mid, { headers: { 'x-key': ls.get(KEY_LS) } });
    if (!r.ok) throw new Error(r.status === 404 ? 'الملف مش متاح (ميتا بتحتفظ بيه 30 يوم بس)' : 'السيرفر رد ' + r.status);
    const u = URL.createObjectURL(await r.blob()); ST.media[mid] = u;
    box.innerHTML = mediaEl(u, box.dataset.type, box.dataset.fname);
  } catch (e) { btn.disabled = false; btn.textContent = '⚠️ ' + e.message + ' — جرّب تاني'; setTimeout(() => { btn.textContent = old; }, 4000); }
}

/* ردود جاهزة (بتتحط في مربع الكتابة وانت بتعدّل وتبعت — مش بتتبعت لوحدها). من غير أسماء أدوية ولا أسعار. */
const CANNED = [
  'أهلاً بحضرتك 👋 تحت أمرك. تحب نجهزلك الطلب ونوصلهولك لحد باب بيتك؟',
  'ثواني ونرد على حضرتك بالتفاصيل 🙏',
  'ممكن حضرتك تبعتلنا اسم الصنف أو صورة العلبة علشان نتأكد؟',
  'شكراً لتواصل حضرتك 💙 لو احتجت أي حاجة إحنا فاتحين 24 ساعة.',
  'العفو، تحت أمر حضرتك 💙 ويشرفنا خدمتكم.\n\n📢 وللانضمام لمجتمعنا على واتساب:\nhttps://chat.whatsapp.com/DJ3ycZRVnpiHuI4J1g0gp0',   // (29/12، طلبه)
  '📢 لو تحب توصلك عروضنا أول بأول، انضم لمجتمعنا على واتساب 👇\nhttps://chat.whatsapp.com/DJ3ycZRVnpiHuI4J1g0gp0',   // (28/12، طلبه)
];
/* (13/12) «ده رد على إيه؟» — الـ Worker بيرجّع مع كل رسالة من عميل آخر رسالة قالب مننا قبلها (re) */
const RE_AR = { welcome: '👋 رسالة الترحيب', feedback: '⭐ رسالة تقييم التوصيل', arrived: '📦 رسالة «الصنف وصل»', chronic: '🩺 تذكير المزمن', baby: '🍼 تذكير حفاضات/لبن', vitamins: '💊 تذكير الفيتامينات', once: '🆕 متابعة أول زيارة', intro: 'ℹ️ رسالة التعريف', '': '🔔 تذكير' };
const reLine = e => e.re === undefined ? '' : `<div style="margin-top:4px;font-weight:700">📌 ${e.re ? `رد بعد ${RE_AR[e.re.kind] || 'رسالة مننا'} <span class="sub">(اتبعتتله ${agoTxt(e.re.t)})</span>` : 'كلّمنا من نفسه — مفيش رسالة مننا قبلها'}</div>`;
async function renderInbox(body) {
  if (!ls.get(KEY_LS)) { body.innerHTML = '<div class="banner">حط مفتاح الإرسال الأول (فوق) علشان تشوف الردود.</div>'; return; }
  const [events, done, vis] = await Promise.all([getEvents(), loadDone(), loadVisits().catch(() => ({})), loadCust().catch(() => null)]);
  const all = buildThreads(events, done);
  const todo = all.filter(t => !t.answered), shown = ST.inboxAll ? all : todo;
  const nameOf = n => { const x = PHONE_IX && PHONE_IX[n]; return x ? String(x.name).replace(/\*/g, '') : null; };
  const hist = n => {                                                                    // سجل العميل: عنوانه وآخر زيارة ومشترياته آخر 90 يوم
    const x = PHONE_IX && PHONE_IX[n]; if (!x) return 'مش عميل مسجل عندنا';
    const c = (CUST || {})[x.id] || [], v = (vis || {})[String(x.id)] || [], tot = v.reduce((a, y) => a + y[1], 0);
    return `📍 ${esc(c[4] || 'عنوان مش متسجل')} · آخر زيارة ${esc(dm(c[2]) || '—')}${c[3] ? ' · عميل توصيل' : ''} · 🛒 آخر 90 يوم: ${v.length ? `${v.length} مرات بـ ${N(tot)} ج` : 'مفيش مشتريات'}`;
  };
  body.innerHTML = `
    <p class="sub"><b>${todo.length}</b> عميل كتبوا ومحدش رد عليهم${all.length - todo.length ? ` · ${all.length - todo.length} اتردّ عليهم` : ''} (آخر 30 يوم).
      الرد من الرقم الرسمي ممكن بس لو آخر رسالة منه <b>أقل من 24 ساعة</b> (قاعدة ميتا). الأقدم: «افتح على 012» وردّ من واتساب الصيدلية.</p>
    <label style="display:inline-flex;gap:6px;align-items:center;margin-bottom:8px"><input type="checkbox" id="waInAll" ${ST.inboxAll ? 'checked' : ''}> اعرض اللي اتردّ عليهم كمان</label>
    <div id="waInRows">${shown.map(t => {
      const nm = nameOf(t.n), left = 24 - (Date.now() - t.lastIn) / 3.6e6, open = left > 0;
      const ph = '0' + t.n.replace(/^20/, '');
      const greet = `السلام عليكم ${firstName(nm || '')} 👋\nمعاك صيدلية د/أنس نحيلة.`;
      return `<div class="wrow${t.answered ? '' : ' sel'}" data-n="${t.n}" style="display:block">
        <div class="wname">${esc(nm || ph)} ${nm ? `<span class="sub">· ${ph}</span>` : '<span class="tag">مش مسجل عندنا</span>'} ${t.answered ? '<span class="tag">اتردّ عليه ✅</span>' : ''}</div>
        ${reLine(t.ins[t.ins.length - 1])}
        <div class="wsub" style="margin-top:4px">${t.ins.slice(-3).map(msgLine).join('')}${t.autos.slice(-2).map(e => `<div>🤖 <span style="color:var(--muted)">${agoTxt(e.t)}:</span> رد أوتوماتيك «${esc(e.text || '')}»</div>`).join('')}${t.outs.slice(-2).map(e => `<div>↩️ <span style="color:var(--muted)">${agoTxt(e.t)}:</span> ${e.by === 'staff' ? 'رد موظف' : 'رديت'} «${esc(e.text || '')}»</div>`).join('')}</div>
        <div class="sub" style="font-size:12px;margin-top:2px">${hist(t.n)}</div>
        <div class="sub" style="margin:6px 0">${open ? `🟢 نافذة الرد مفتوحة (باقي ~${left >= 1 ? Math.floor(left) + ' ساعة' : Math.max(1, Math.round(left * 60)) + ' دقيقة'})` : '🔴 خارج الـ 24 ساعة — الرد من الرقم الرسمي مش متاح'}</div>
        ${open ? `<div class="wact" style="margin:0 0 6px">${CANNED.map((c, i) => `<button type="button" class="wbtn" style="min-height:34px;font-size:12px" data-canned="${i}" data-for="${t.n}">${esc(c.length > 22 ? c.slice(0, 22) + '…' : c)}</button>`).join('')}</div>` : ''}
        ${open ? `<textarea class="wq" data-draft="${t.n}" rows="2" placeholder="اكتب ردك (بيتبعت من الرقم الرسمي)…" style="width:100%;font-size:16px;border-radius:12px;padding:10px 12px;border:1px solid #d7dde0;background:var(--card);min-height:64px">${esc(ST.draft[t.n] || '')}</textarea>` : ''}
        <div class="wact">${PHONE_IX && PHONE_IX[t.n] ? `<button type="button" class="wbtn" data-prof="${esc(PHONE_IX[t.n].id)}">🪪 ملف العميل</button>` : ''}${open ? `<button type="button" class="wbtn" style="background:var(--navy);color:#fff;border:0" data-reply="${t.n}">📤 ابعت</button>` : ''}
          <a class="wbtn" style="text-decoration:none;display:inline-flex;align-items:center" target="_blank" rel="noopener" href="https://wa.me/${t.n}?text=${encodeURIComponent(greet)}">📱 افتح على 012</a>
          ${t.answered ? '' : `<button type="button" class="wbtn" data-done="${t.n}">✅ تم الرد</button>`}</div>
        <div class="res" data-res="${t.n}">${esc(ST.res['r' + t.n] || '')}</div></div>`;
    }).join('') || '<p class="sub">مفيش ردود لسه محدش رد عليها 🎉</p>'}</div>`;
  $('#waInAll', body).onchange = e => { ST.inboxAll = e.target.checked; render(true); };
  body.querySelectorAll('textarea[data-draft]').forEach(ta => ta.oninput = () => { ST.draft[ta.dataset.draft] = ta.value; });
  body.querySelectorAll('button[data-media]').forEach(b => b.onclick = () => loadMedia(b));
  body.querySelectorAll('button[data-prof]').forEach(b => b.onclick = () => openProfile(b.dataset.prof));
  body.querySelectorAll('button[data-canned]').forEach(b => b.onclick = () => {                  // رد جاهز ← مربع الكتابة (تعدّله وتبعت)
    const n = b.dataset.for, ta = body.querySelector(`textarea[data-draft="${n}"]`), c = CANNED[+b.dataset.canned];
    ST.draft[n] = ST.draft[n] ? ST.draft[n] + '\n' + c : c; if (ta) { ta.value = ST.draft[n]; ta.focus(); } });
  body.querySelectorAll('button[data-done]').forEach(b => b.onclick = async () => {
    const n = b.dataset.done; DONE[n] = Date.now(); b.disabled = true; b.textContent = '⏳…';
    try { await saveDone(n); } catch (e) { delete DONE[n]; alert('مقدرتش أحفظ: ' + (e.code || e.message)); }
    inboxBadge(); render(true); });
  body.querySelectorAll('button[data-reply]').forEach(b => b.onclick = async () => {
    const n = b.dataset.reply, text = (ST.draft[n] || '').trim();
    if (!text) { ST.res['r' + n] = '⚠️ اكتب الرد الأول'; render(true); return; }
    b.disabled = true; b.textContent = '⏳…';
    try {
      const j = await api('/reply', { method: 'POST', body: JSON.stringify({ to: n, text }) });
      if (j.ok) { delete ST.draft[n]; ST.res['r' + n] = '✅ اتبعت'; DONE[n] = Date.now(); saveDone(n).catch(() => {}); ST.evCache = null; }
      else ST.res['r' + n] = '⚠️ ' + (j.code === 131047 ? 'النافذة اتقفلت (أكتر من 24 ساعة) — استخدم «افتح على 012»' : (j.error || 'فشل'));
    } catch (e) { ST.res['r' + n] = '⚠️ ' + e.message; }
    inboxBadge(); render(true); });
}

/* ---------- الدخول ---------- */
export async function mountWhatsApp(root, opts = {}) {
  ROOT = root; root.id = 'waRoot'; DB = getFirestore(opts.appName ? getApp(opts.appName) : getApp()); LOCAL = null; if (opts.keyLs) KEY_LS = opts.keyLs; MODE = opts.mode || 'admin';
  if (opts.startTab) ST.tab = opts.startTab; css(); shell(); stats(); render(); inboxBadge();
  window.addEventListener('wa-inbox-new', () => { ST.evCache = null; inboxBadge(); if (ST.tab === 'inbox') render(true); });   // (30/11) وصل رد جديد وانت فاتح الموقع
}
// للتجربة المحلية من غير Firestore
export function mountLocal(root, data, opts = {}) {
  ROOT = root; root.id = 'waRoot'; LOCAL = data; MODE = opts.mode || 'admin'; if (opts.startTab) ST.tab = opts.startTab; css(); shell(); stats(); render(); inboxBadge();
}
