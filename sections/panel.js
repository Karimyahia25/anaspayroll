/* لوحة التحكم (4/12)
   المرحلة 1 — الخواص: panel/config = {features: {مفتاح: true/false}, at, by}. مفتاح مش موجود = شغّال. الإيقاف = إخفاء التبويب (البيانات باقية).
   المرحلة 2 — الدليفري: panel/delivery (المناطق والعمولة ووعد الوقت والتنبيه وبداية اليوم وأسماء الموظفين والصفارة) — شوف sections/dcfg.js.
   كل حفظ بيتسجل في panel_log {sec, before, after, by, at} — بيتكتب بس، ومنه زرار «رجّع». */
import { getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, addDoc, collection, getDocs, query, orderBy, limit, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { DCFG_DEFAULT, loadDcfg } from "./dcfg.js?v=1";

const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const CSS = `
.pnl .grp{margin:14px 0 6px;font-weight:700;color:var(--muted);font-size:13px}
.pnl .row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 4px;border-bottom:1px solid var(--line)}
.pnl .row b{display:block}
.pnl .row small{color:var(--muted);font-size:12.5px}
.pnl .sw{position:relative;flex:0 0 auto;width:52px;height:30px}
.pnl .sw input{opacity:0;width:100%;height:100%;margin:0;cursor:pointer;position:absolute;inset:0;z-index:1}
.pnl .sw span{position:absolute;inset:0;border-radius:99px;background:#cbd5e1;transition:.2s}
.pnl .sw span:after{content:"";position:absolute;top:3px;right:3px;width:24px;height:24px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.25);transition:.2s}
.pnl .sw input:checked+span{background:var(--green)}
.pnl .sw input:checked+span:after{right:25px}
.pnl .sw input:disabled{cursor:not-allowed}
.pnl .row.chg{background:var(--amber-soft)}
.pnl .bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:14px}
.pnl .log{font-size:13px}
.pnl .log .it{padding:9px 0;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;gap:10px;align-items:center}
.pnl .secs{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px}
.pnl .secs button{min-height:44px}
.pnl .zn{border:1px solid var(--line);border-radius:12px;padding:10px;margin:8px 0;display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;align-items:end}
.pnl .zn.off{opacity:.6}
.pnl .zn label{font-size:12.5px;color:var(--muted);display:block;margin-bottom:3px}
.pnl .zn input[type=text],.pnl .zn input[type=number],.pnl .num input,.pnl textarea{width:100%;min-height:42px}
.pnl .zn .wide{grid-column:1/-1}
.pnl .ck{display:flex;align-items:center;gap:6px;min-height:42px;font-size:14px}
.pnl .num{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:8px 0}
.pnl .num label{font-size:13px;color:var(--muted);display:block;margin-bottom:3px}
.pnl .err{color:var(--red);font-weight:600}
@media (prefers-reduced-motion:reduce){.pnl .sw span,.pnl .sw span:after{transition:none}}`;

let ROOT, ROLE, DEF, CUR = {}, DCUR = null, DRAW = null, LOG = [], SEC = 'feat';
const db = () => getFirestore(getApp());
const who = () => { const u = getAuth(getApp()).currentUser; return u ? String(u.email || '').split('@')[0] : '?'; };
const isOn = (f, k) => f[k] !== false;
const fmt = ts => { try { return ts.toDate().toLocaleString('ar-EG', { day: 'numeric', month: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (e) { return '—'; } };
const adm = () => ROLE === 'admin';

/* ---------- السجل ---------- */
function featDiff(before, after) {
  const ch = DEF.filter(d => isOn(before || {}, d.k) !== isOn(after || {}, d.k));
  return ch.length ? ch.map(d => `${d.label}: ${isOn(after, d.k) ? 'اتشغّل' : 'اتقفل'}`).join(' · ') : 'من غير تغيير';
}
function delDiff(b, a) {
  b = b || DCFG_DEFAULT; a = a || {}; const out = [];
  const zb = new Map((b.zones || []).map(z => [z.n, z])), za = new Map((a.zones || []).map(z => [z.n, z]));
  (a.zones || []).forEach(z => { const o = zb.get(z.n) || (z.a || []).map(x => zb.get(x)).find(Boolean) || [...zb.values()].find(x => (x.a || []).includes(z.n));
    if (!o) out.push(`منطقة جديدة: ${z.n}`);
    else { if (o.n !== z.n) out.push(`«${o.n}» بقت «${z.n}»`); if (+o.c !== +z.c) out.push(`عمولة ${z.n}: ${o.c} ← ${z.c} ج`);
      if (!!o.off !== !!z.off) out.push(`${z.n}: ${z.off ? 'اتوقفت' : 'رجعت'}`); if (!!o.late !== !!z.late) out.push(`${z.n}: وعد الوقت ${z.late ? 'اتشغّل' : 'اتقفل'}`);
      if (String(o.w || []) !== String(z.w || [])) out.push(`كلمات ${z.n}`); if ((o.s || '') !== (z.s || '')) out.push(`الاسم القصير لـ ${z.n}`); } });
  (b.zones || []).forEach(z => { if (!za.has(z.n) && !(a.zones || []).some(x => (x.a || []).includes(z.n) || (z.a || []).includes(x.n))) out.push(`اتشالت: ${z.n}`); });
  [['promiseMin', 'وعد التوصيل', 'د'], ['lateMin', 'تنبيه التأخير', 'د'], ['dayStart', 'بداية اليوم', 'الساعة']].forEach(([k, l, u]) => { if (+b[k] !== +a[k]) out.push(`${l}: ${b[k]} ← ${a[k]} ${u}`); });
  if (String(b.sellers || []) !== String(a.sellers || [])) out.push('أسماء الموظفين');
  if ((b.siren !== false) !== (a.siren !== false)) out.push(`الصفارة ${a.siren !== false ? 'اتشغّلت' : 'اتقفلت'}`);
  return out.join(' · ') || 'من غير تغيير';
}
const diffText = x => x.sec === 'delivery' ? '🛵 ' + delDiff(x.before, x.after) : featDiff(x.before, x.after);

async function load() {
  try { const s = await getDoc(doc(db(), 'panel', 'config')); CUR = (s.exists() && s.data().features) || {}; } catch (e) { CUR = {}; }
  try { const s = await getDoc(doc(db(), 'panel', 'delivery')); DCUR = s.exists() ? s.data() : null; } catch (e) { DCUR = null; }
  try { LOG = (await getDocs(query(collection(db(), 'panel_log'), orderBy('at', 'desc'), limit(20)))).docs.map(d => d.data()); }
  catch (e) { LOG = []; }
}

function render() {
  ROOT.innerHTML = `<div class="card pnl"><h2 style="margin:0">⚙ لوحة التحكم</h2>
    <p class="sub" style="margin:4px 0 10px">${adm() ? 'أي تغيير هنا بيتسجل في السجل تحت، وتقدر ترجّعه بدوسة.' : 'اطلاع بس — مدير الفرع هو اللي بيغيّر.'}</p>
    <div class="secs"><button class="${SEC === 'feat' ? '' : 'ghost'}" data-sec="feat">🧩 الخواص</button><button class="${SEC === 'delivery' ? '' : 'ghost'}" data-sec="delivery">🛵 الدليفري</button></div>
    <div id="pnlBody"></div></div>
  <div class="card pnl"><h2 style="margin:0 0 6px">🕘 السجل</h2>
    ${LOG.length ? `<div class="log">${LOG.map((x, i) => `<div class="it"><div><b>${esc(diffText(x))}</b><br>
      <span class="sub">${fmt(x.at)} · ${esc(x.by || '')}${x.note ? ' · ' + esc(x.note) : ''}</span></div>
      ${adm() ? `<button class="sm ghost" data-undo="${i}">رجّع اللي قبله</button>` : ''}</div>`).join('')}</div>`
      : '<p class="sub">مفيش تغييرات لسه.</p>'}
  </div>`;
  ROOT.querySelectorAll('[data-sec]').forEach(b => b.onclick = () => { SEC = b.dataset.sec; render(); });
  ROOT.querySelectorAll('[data-undo]').forEach(b => b.onclick = async () => {
    const x = LOG[+b.dataset.undo];
    if (!confirm(`هرجّع الإعدادات زي ما كانت قبل التغيير ده:\n${diffText(x)}\nمتأكد؟`)) return;
    if (x.sec === 'delivery') await saveDel(x.before || DCFG_DEFAULT, 'رجوع'); else await saveFeat(x.before || {}, 'رجوع');
  });
  if (SEC === 'delivery') renderDel(); else renderFeat();
}

/* ---------- الخواص ---------- */
function renderFeat() {
  const B = ROOT.querySelector('#pnlBody'), groups = [...new Set(DEF.map(d => d.g))];
  B.innerHTML = `<p class="sub" style="margin:0">شغّل أو اقفل أي خاصية. المقفولة بتختفي من الشاشات عند الكل (إنت، والموظفين، وجهاز الكاشير) — والبيانات بتفضل زي ما هي، ولو رجّعتها بترجع بكل اللي فيها.</p>
    ${groups.map(g => `<div class="grp">${esc(g)}</div>` + DEF.filter(d => d.g === g).map(d => `
      <label class="row" data-k="${d.k}"><div><b>${esc(d.label)}</b><small>${esc(d.desc)}</small></div>
        <span class="sw"><input type="checkbox" data-k="${d.k}" ${isOn(CUR, d.k) ? 'checked' : ''} ${adm() ? '' : 'disabled'} aria-label="${esc(d.label)}"><span></span></span></label>`).join('')).join('')}
    ${adm() ? `<div class="bar"><button id="pnlSave" disabled>حفظ التغييرات</button><button class="ghost" id="pnlReset" disabled>إلغاء</button><span class="sub" id="pnlMsg"></span></div>` : ''}`;
  if (!adm()) return;
  const pending = () => { const f = {}; B.querySelectorAll('input[data-k]').forEach(i => { f[i.dataset.k] = i.checked; }); return f; };
  const changed = () => DEF.filter(d => isOn(CUR, d.k) !== pending()[d.k]);
  const refresh = () => {
    const ch = changed();
    B.querySelectorAll('.row').forEach(r => r.classList.toggle('chg', ch.some(d => d.k === r.dataset.k)));
    B.querySelector('#pnlSave').disabled = !ch.length; B.querySelector('#pnlReset').disabled = !ch.length;
    B.querySelector('#pnlMsg').textContent = ch.length ? `${ch.length} تغيير مستني الحفظ` : '';
  };
  B.querySelectorAll('input[data-k]').forEach(i => i.onchange = refresh);
  B.querySelector('#pnlReset').onclick = render;
  B.querySelector('#pnlSave').onclick = async () => {
    const after = pending(), off = changed().filter(d => !after[d.k]).map(d => d.label);
    if (off.length && !confirm(`هتقفل: ${off.join('، ')}.\nالتبويب هيختفي عند الكل (البيانات مش هتتمسح). متأكد؟`)) return;
    await saveFeat(after, '');
  };
}

async function saveFeat(after, note) {
  const clean = {}; DEF.forEach(d => { clean[d.k] = after[d.k] !== false; });
  await persist(async () => {
    await setDoc(doc(db(), 'panel', 'config'), { features: clean, at: serverTimestamp(), by: who() });
    await addDoc(collection(db(), 'panel_log'), { at: serverTimestamp(), by: who(), sec: 'features', before: { ...CUR }, after: clean, note });
  });
  window.applyFeatures && window.applyFeatures(CUR);
}

/* ---------- الدليفري ---------- */
const cfgNow = () => {   // المحفوظ، ولو مفيش = الافتراضي (اللي كان مكتوب في الكود)
  const d = DCUR || DCFG_DEFAULT;
  return { zones: (d.zones || DCFG_DEFAULT.zones).map(z => ({ s: '', c: 0, late: true, w: [], a: [], off: false, ...z })),
    promiseMin: d.promiseMin ?? DCFG_DEFAULT.promiseMin, lateMin: d.lateMin ?? DCFG_DEFAULT.lateMin, dayStart: d.dayStart ?? DCFG_DEFAULT.dayStart,
    sellers: d.sellers || DCFG_DEFAULT.sellers, siren: d.siren !== false };
};

function renderDel() {
  const B = ROOT.querySelector('#pnlBody'), ro = adm() ? '' : 'disabled';
  if (!DRAW) DRAW = JSON.parse(JSON.stringify(cfgNow()));
  const D = DRAW;
  B.innerHTML = `<p class="sub" style="margin:0">المناطق والعمولة والوقت لشاشة الدليفري وتطبيق المندوب. <b>إضافة مندوب أو حساب دخول ليه</b> من تبويب <a href="#" data-go12>🛵 الدليفري</a> نفسه.</p>
    <div class="grp">المناطق</div>
    ${D.zones.map((z, i) => `<div class="zn ${z.off ? 'off' : ''}" data-zi="${i}">
      <div><label>اسم المنطقة</label><input type="text" maxlength="60" data-f="n" value="${esc(z.n)}" ${ro}></div>
      <div><label>اسم قصير (للشارة)</label><input type="text" maxlength="15" data-f="s" value="${esc(z.s)}" ${ro}></div>
      <div><label>عمولة المندوب (ج)</label><input type="number" min="0" max="50" step="0.5" data-f="c" value="${z.c}" ${ro}></div>
      <label class="ck"><input type="checkbox" data-f="late" ${z.late ? 'checked' : ''} ${ro}> عليها وعد الوقت وتنبيه التأخير</label>
      <label class="ck"><input type="checkbox" data-f="off" ${z.off ? 'checked' : ''} ${ro}> متوقفة (مش بتظهر في الاختيار)</label>
      <div class="wide"><label>كلمات في عنوان العميل بتقترح المنطقة دي (افصل بـ ،)</label><input type="text" data-f="w" value="${esc((z.w || []).join('، '))}" ${ro}></div>
    </div>`).join('')}
    ${adm() ? '<button class="ghost sm" id="zAdd">+ منطقة جديدة</button>' : ''}
    <p class="sub" style="font-size:12.5px">لو العنوان فيه كلمات من منطقتين، اللي تحت في القايمة بتكسب. تغيير اسم منطقة مش بيبوّظ الأوردرات القديمة (الاسم القديم بيتحفظ معاها).</p>
    <div class="grp">الوقت</div>
    <div class="num">
      <div><label>وعد التوصيل (دقيقة من الفاتورة)</label><input type="number" min="5" max="180" data-n="promiseMin" value="${D.promiseMin}" ${ro}></div>
      <div><label>تنبيه: أوردر من غير مندوب بعد (دقيقة)</label><input type="number" min="1" max="120" data-n="lateMin" value="${D.lateMin}" ${ro}></div>
      <div><label>اليوم التشغيلي بيبدأ الساعة (0–23)</label><input type="number" min="0" max="23" data-n="dayStart" value="${D.dayStart}" ${ro}></div>
    </div>
    <div class="grp">«الموظف المسئول» في الأوردر اليدوي</div>
    <textarea id="dSel" rows="4" ${ro} placeholder="اسم في كل سطر">${esc(D.sellers.join('\n'))}</textarea>
    <label class="row"><div><b>🔔 صفارة فاتورة توصيل جديدة</b><small>صوت لما فاتورة توصيل تنزل من السيستم ومحدش أخدها</small></div>
      <span class="sw"><input type="checkbox" id="dSiren" ${D.siren ? 'checked' : ''} ${ro}><span></span></span></label>
    ${adm() ? `<div class="bar"><button id="dSave">حفظ إعدادات الدليفري</button><button class="ghost" id="dReset">إلغاء التعديلات</button>
      <button class="ghost" id="dDef">رجّع الإعدادات الأصلية</button><span class="sub" id="pnlMsg"></span></div>` : ''}`;
  B.querySelector('[data-go12]').onclick = e => { e.preventDefault(); window.atab && window.atab(12); };
  if (!adm()) return;
  const read = () => {
    B.querySelectorAll('[data-zi]').forEach(box => { const z = D.zones[+box.dataset.zi];
      box.querySelectorAll('[data-f]').forEach(i => { const f = i.dataset.f;
        z[f] = i.type === 'checkbox' ? i.checked : f === 'c' ? +i.value : f === 'w' ? i.value.split(/[،,]/).map(x => x.trim()).filter(Boolean) : i.value.trim(); }); });
    B.querySelectorAll('[data-n]').forEach(i => { D[i.dataset.n] = +i.value; });
    D.sellers = B.querySelector('#dSel').value.split('\n').map(x => x.trim()).filter(Boolean);
    D.siren = B.querySelector('#dSiren').checked;
  };
  B.querySelector('#zAdd').onclick = () => { read(); D.zones.push({ n: '', s: '', c: 0, late: true, w: [], a: [], off: false }); renderDel(); };
  B.querySelector('#dReset').onclick = () => { DRAW = null; renderDel(); };
  B.querySelector('#dDef').onclick = () => { DRAW = JSON.parse(JSON.stringify({ ...DCFG_DEFAULT, zones: DCFG_DEFAULT.zones.map(z => ({ s: '', c: 0, late: true, w: [], a: [], off: false, ...z })) })); renderDel();
    B.querySelector('#pnlMsg').textContent = 'اترجّعت القيم الأصلية في الخانات — دوس «حفظ» علشان تتطبق'; };
  B.querySelector('#dSave').onclick = async () => {
    read();
    const before = cfgNow(), err = validate(D, before);
    if (err) { B.querySelector('#pnlMsg').innerHTML = `<span class="err">⚠ ${esc(err)}</span>`; return; }
    // اسم اتغيّر ← الاسم القديم يتحفظ مع المنطقة (الأوردرات القديمة بتفضل تتعرف عليها)
    D.zones.forEach((z, i) => { const o = before.zones[i]; if (o && o.n && o.n !== z.n) z.a = [...new Set([...(z.a || []), o.n, ...(o.a || [])])].filter(x => x !== z.n); });
    const offN = D.zones.filter((z, i) => z.off && !(before.zones[i] || {}).off).map(z => z.n);
    if (offN.length && !confirm(`هتوقف: ${offN.join('، ')} — مش هتظهر في الاختيار (الأوردرات القديمة بتفضل). متأكد؟`)) return;
    await saveDel(D, '');
  };
}

function validate(D, before) {
  const act = D.zones.filter(z => !z.off);
  if (!act.length) return 'لازم منطقة واحدة على الأقل شغالة';
  if (D.zones.length > 30) return 'أقصى عدد 30 منطقة';
  const names = D.zones.map(z => z.n);
  if (names.some(n => !n)) return 'فيه منطقة من غير اسم';
  if (names.some(n => n.length > 60)) return 'اسم المنطقة أطول من 60 حرف';
  if (new Set(names).size !== names.length) return 'فيه اسمين مناطق متكررين';
  if (D.zones.some(z => !(z.c >= 0 && z.c <= 50))) return 'العمولة لازم تكون من 0 لـ 50 ج';
  if (!(D.promiseMin >= 5 && D.promiseMin <= 180)) return 'وعد التوصيل لازم من 5 لـ 180 دقيقة';
  if (!(D.lateMin >= 1 && D.lateMin <= 120)) return 'تنبيه التأخير لازم من 1 لـ 120 دقيقة';
  if (!(Number.isInteger(D.dayStart) && D.dayStart >= 0 && D.dayStart <= 23)) return 'بداية اليوم لازم ساعة من 0 لـ 23';
  if (D.sellers.length > 60) return 'أقصى عدد 60 اسم';
  return '';
}

async function saveDel(D, note) {
  const before = cfgNow();
  const clean = { zones: D.zones.map(z => ({ n: z.n, s: z.s || '', c: +z.c || 0, late: !!z.late, w: z.w || [], a: z.a || [], off: !!z.off })),
    promiseMin: +D.promiseMin, lateMin: +D.lateMin, dayStart: +D.dayStart, sellers: D.sellers || [], siren: D.siren !== false };
  await persist(async () => {
    await setDoc(doc(db(), 'panel', 'delivery'), { ...clean, at: serverTimestamp(), by: who() });
    await addDoc(collection(db(), 'panel_log'), { at: serverTimestamp(), by: who(), sec: 'delivery', before, after: clean, note });
    DRAW = null;                                   // اتحفظ ← الخانات تتملي من المحفوظ
  });
}

async function persist(fn) {
  const msg = () => ROOT.querySelector('#pnlMsg');
  if (msg()) msg().textContent = 'بحفظ…';
  try {
    await fn(); await load(); render();
    if (msg()) msg().textContent = '✔ اتحفظ — بيتطبّق عند كل جهاز أول ما يفتح الشاشة تاني';
  } catch (e) {
    if (msg()) msg().innerHTML = `<span class="err">⚠ مااتحفظش: ${esc(e.code === 'permission-denied' ? 'قواعد Firebase الجديدة لسه متنشرتش' : (e.code || e.message))}</span>`;
  }
}

export async function mountPanel(root, role, def) {
  ROOT = root; ROLE = role; DEF = def; DRAW = null;
  if (!document.getElementById('pnlCss')) { const s = document.createElement('style'); s.id = 'pnlCss'; s.textContent = CSS; document.head.appendChild(s); }
  ROOT.innerHTML = '<div class="card"><p class="sub">جاري التحميل…</p></div>';
  await load(); render();
}
