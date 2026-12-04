/* لوحة التحكم (4/12) — المرحلة 1: تشغيل/إيقاف الخواص.
   الإعدادات في panel/config = {features: {مفتاح: true/false}, at, by}. مفتاح مش موجود = شغّال.
   كل حفظ بيتسجل في panel_log (قبل/بعد/مين/إمتى) — بيتكتب بس، ومنه زرار «رجّع».
   الإيقاف = التبويب بيختفي من الشاشات (المدير/الموظف/جهاز الكاشير). البيانات نفسها مبتتمسحش. */
import { getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, addDoc, collection, getDocs, query, orderBy, limit, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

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
@media (prefers-reduced-motion:reduce){.pnl .sw span,.pnl .sw span:after{transition:none}}`;

let ROOT, ROLE, DEF, CUR = {}, LOG = [];
const db = () => getFirestore(getApp());
const who = () => { const u = getAuth(getApp()).currentUser; return u ? String(u.email || '').split('@')[0] : '?'; };
const isOn = (f, k) => f[k] !== false;
const nameOf = k => (DEF.find(d => d.k === k) || { label: k }).label;
const fmt = ts => { try { return ts.toDate().toLocaleString('ar-EG', { day: 'numeric', month: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (e) { return '—'; } };

function diffText(before, after) {
  const ch = DEF.filter(d => isOn(before || {}, d.k) !== isOn(after || {}, d.k));
  return ch.length ? ch.map(d => `${d.label}: ${isOn(after, d.k) ? 'اتشغّل' : 'اتقفل'}`).join(' · ') : 'من غير تغيير';
}

async function load() {
  try { const s = await getDoc(doc(db(), 'panel', 'config')); CUR = (s.exists() && s.data().features) || {}; }
  catch (e) { CUR = {}; }
  try { LOG = (await getDocs(query(collection(db(), 'panel_log'), orderBy('at', 'desc'), limit(20)))).docs.map(d => d.data()); }
  catch (e) { LOG = []; }
}

function render() {
  const adm = ROLE === 'admin';
  const groups = [...new Set(DEF.map(d => d.g))];
  ROOT.innerHTML = `<div class="card pnl"><h2 style="margin:0">⚙ لوحة التحكم</h2>
    <p class="sub" style="margin:4px 0 0">${adm ? 'شغّل أو اقفل أي خاصية. المقفولة بتختفي من الشاشات عند الكل (إنت، والموظفين، وجهاز الكاشير) — والبيانات بتفضل زي ما هي، ولو رجّعتها بترجع بكل اللي فيها.'
      : 'اطلاع بس — مدير الفرع هو اللي بيغيّر.'}</p>
    ${groups.map(g => `<div class="grp">${esc(g)}</div>` + DEF.filter(d => d.g === g).map(d => `
      <label class="row" data-k="${d.k}"><div><b>${esc(d.label)}</b><small>${esc(d.desc)}</small></div>
        <span class="sw"><input type="checkbox" data-k="${d.k}" ${isOn(CUR, d.k) ? 'checked' : ''} ${adm ? '' : 'disabled'} aria-label="${esc(d.label)}"><span></span></span></label>`).join('')).join('')}
    ${adm ? `<div class="bar"><button id="pnlSave" disabled>حفظ التغييرات</button><button class="ghost" id="pnlReset" disabled>إلغاء</button><span class="sub" id="pnlMsg"></span></div>` : ''}
  </div>
  <div class="card pnl"><h2 style="margin:0 0 6px">🕘 السجل</h2>
    ${LOG.length ? `<div class="log">${LOG.map((x, i) => `<div class="it"><div><b>${esc(diffText(x.before, x.after))}</b><br>
      <span class="sub">${fmt(x.at)} · ${esc(x.by || '')}${x.note ? ' · ' + esc(x.note) : ''}</span></div>
      ${adm ? `<button class="sm ghost" data-undo="${i}">رجّع اللي قبله</button>` : ''}</div>`).join('')}</div>`
      : '<p class="sub">مفيش تغييرات لسه.</p>'}
  </div>`;
  if (!adm) return;
  const pending = () => { const f = {}; ROOT.querySelectorAll('input[data-k]').forEach(i => { f[i.dataset.k] = i.checked; }); return f; };
  const changed = () => DEF.filter(d => isOn(CUR, d.k) !== pending()[d.k]);
  const refresh = () => {
    const ch = changed();
    ROOT.querySelectorAll('.row').forEach(r => r.classList.toggle('chg', ch.some(d => d.k === r.dataset.k)));
    ROOT.querySelector('#pnlSave').disabled = !ch.length; ROOT.querySelector('#pnlReset').disabled = !ch.length;
    ROOT.querySelector('#pnlMsg').textContent = ch.length ? `${ch.length} تغيير مستني الحفظ` : '';
  };
  ROOT.querySelectorAll('input[data-k]').forEach(i => i.onchange = refresh);
  ROOT.querySelector('#pnlReset').onclick = render;
  ROOT.querySelector('#pnlSave').onclick = async () => {
    const after = pending(), ch = changed();
    const off = ch.filter(d => !after[d.k]).map(d => d.label);
    if (off.length && !confirm(`هتقفل: ${off.join('، ')}.\nالتبويب هيختفي عند الكل (البيانات مش هتتمسح). متأكد؟`)) return;
    await save(after, '');
  };
  ROOT.querySelectorAll('[data-undo]').forEach(b => b.onclick = async () => {
    const x = LOG[+b.dataset.undo];
    if (!confirm(`هرجّع الإعدادات زي ما كانت قبل التغيير ده:\n${diffText(x.before, x.after)}\nمتأكد؟`)) return;
    await save(x.before || {}, 'رجوع');
  });
}

async function save(after, note) {
  const msg = ROOT.querySelector('#pnlMsg'), btn = ROOT.querySelector('#pnlSave');
  if (btn) btn.disabled = true; if (msg) msg.textContent = 'بحفظ…';
  const clean = {}; DEF.forEach(d => { clean[d.k] = after[d.k] !== false; });
  try {
    await setDoc(doc(db(), 'panel', 'config'), { features: clean, at: serverTimestamp(), by: who() });
    await addDoc(collection(db(), 'panel_log'), { at: serverTimestamp(), by: who(), before: { ...CUR }, after: clean, note });
    await load(); render();
    const m = ROOT.querySelector('#pnlMsg'); if (m) m.textContent = '✔ اتحفظ — هيتطبّق عندك دلوقتي، وعند الباقيين أول ما يفتحوا الصفحة تاني';
    window.applyFeatures && window.applyFeatures(CUR);
  } catch (e) {
    if (msg) msg.textContent = '⚠ مااتحفظش: ' + (e.code === 'permission-denied' ? 'قواعد Firebase الجديدة لسه متنشرتش' : (e.code || e.message));
    if (btn) btn.disabled = false;
  }
}

export async function mountPanel(root, role, def) {
  ROOT = root; ROLE = role; DEF = def;
  if (!document.getElementById('pnlCss')) { const s = document.createElement('style'); s.id = 'pnlCss'; s.textContent = CSS; document.head.appendChild(s); }
  ROOT.innerHTML = '<div class="card"><p class="sub">جاري التحميل…</p></div>';
  await load(); render();
}
