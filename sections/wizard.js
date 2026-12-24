/* معالج المرتبات (4/12) — للصيدليات اللي بتطلّع المرتبات بنفسها (صيدلية أنس بتكمّل بالطريقة اليدوية).
   الخطوة 1: إكسل المرتبات (شيت «الموظفين» = المواعيد، «دليل_وافتراضات» = الفترة، «قوائم» = حالات اليوم) + ملف جهاز البصمة
   الخطوة 2: التحويل (sections/punch.js — نفس قواعد السكريبت) ← جدول مراجعة لكل موظف ويوم
   الخطوة 3: الكتابة في «البصمة_اليومية» + الطلبات المعتمدة (sections/wbwrite.js) ← تحميل الإكسل ← يتفتح في Excel ويتحفظ ← يترفع عادي.
   المراجعة بتتحفظ على الجهاز (localStorage) علشان تكمّل بعدين. مفيش أي كتابة في Firebase هنا. */
import { punchesFromGrid, empsFromGrid, convert, dayKey } from "./punch.js?v=1";
import { writePayroll, newMonth } from "./wbwrite.js?v=3";

const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LS = 'wiz_v1';
const DEF_STATUS = ['يوم عمل', 'وردية مرنة', 'راحة أسبوعية', 'أجازة (غير مدفوعة)', 'غياب بإذن (بدون أجر)', 'غياب بدون إذن', 'مأمورية / تدريب', 'خارج فترة التعاقد', 'محتاج مراجعة', 'يوم عمل كامل (بدون بصمة)'];
const CSS = `
.wiz .steps2{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0 12px}
.wiz .steps2 span{padding:6px 12px;border-radius:99px;background:var(--line);font-size:13px;font-weight:600}
.wiz .steps2 span.on{background:var(--green);color:var(--on-green)}
.wiz .up{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px}
.wiz .up label{display:block;border:2px dashed var(--line);border-radius:12px;padding:14px;cursor:pointer;min-height:44px}
.wiz .up label.ok{border-color:var(--green);background:var(--green-soft)}
.wiz .up input{display:none}
.wiz .bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:10px 0}
.wiz .bar input[type=date]{min-height:42px}
.wiz .sum{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:10px 0}
.wiz .sum div{border:1px solid var(--line);border-radius:10px;padding:8px 10px;text-align:center}
.wiz .sum b{display:block;font-size:20px}
.wiz .emp{border:1px solid var(--line);border-radius:12px;margin:10px 0;overflow:hidden}
.wiz .emp>h3{margin:0;padding:10px 12px;background:var(--paper);font-size:15px;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}
.wiz table{width:100%;border-collapse:collapse;font-size:13.5px}
.wiz td,.wiz th{padding:5px 6px;border-top:1px solid var(--line);text-align:center;vertical-align:middle}
.wiz tr.warn{background:var(--red-soft)} .wiz tr.empty{background:var(--paper)} .wiz tr.done{background:var(--green-soft)}
.wiz td input[type=time]{min-height:38px;width:108px}
.wiz td select{min-height:38px;max-width:170px}
.wiz td input[type=text]{min-height:38px;width:100%;min-width:120px}
.wiz .nt{font-size:12px;color:var(--muted);text-align:right}
.wiz .ex{font-size:12px;color:var(--red)}
.wiz .scroll{overflow-x:auto}`;

let ROOT, S = null;   // S = {from, to, emps, statuses, rows:[{code,name,date,day,cin,cout,notes,extras,flag,status,permit,note}], files:{pay, dev}}
const save = () => { try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { } };
const load = () => { try { return JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) { return null; } };
const hrs = (a, b) => { if (!a || !b) return null; const [h1, m1] = a.split(':').map(Number), [h2, m2] = b.split(':').map(Number); let d = (h2 * 60 + m2) - (h1 * 60 + m1); if (d <= 0) d += 1440; return d / 60; };
const gridOf = (wb, name) => wb.Sheets[name] ? XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' }) : null;
const readFile = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = async e => { try { await window.loadXlsx(); ok(XLSX.read(new Uint8Array(e.target.result), { type: 'array', cellDates: true })); } catch (x) { no(x); } }; r.onerror = no; r.readAsArrayBuffer(f); });
const ymd = v => v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : '';
// اليوم الأحمر (بصمة ناقصة/ساعات غريبة/بصمات زيادة) لازم حد يبص عليه: أي تعديل فيه أو «✔ تمام» = اتراجع
const isDone = r => !!r.status && r.status !== 'محتاج مراجعة' && (r.status !== 'يوم عمل' || (r.cin && r.cout)) && (r.flag !== 'warn' || r.ok);

function defStatus(r) {
  if (r.notes.includes('قبل التعيين')) return 'خارج فترة التعاقد';
  if (r.cin && r.cout) return 'يوم عمل';
  if (r.cin || r.cout) return 'محتاج مراجعة';
  return '';                                     // يوم فاضي = لازم يتصنّف (مش غياب تلقائي)
}

/* (23/12) «اعتمد المقترحات»: اللي ملوش لازمة يتراجع بإيد. مفيش حاجة بتتغير من نفسها — الزرار بس.
   ١) يوم راحة أسبوعي: يوم في الأسبوع الموظف مبصمش فيه ولا مرة في الفترة (مرتين أو أكتر) ← «راحة أسبوعية».
   ٢) بصمة واحدة (دخول بس أو خروج بس) ← الناقصة تتكمّل من ميعاد الوردية بتاعه، واليوم يبقى «يوم عمل» وملاحظة بتقول كده. */
const wd = date => new Date(date + 'T00:00:00Z').getUTCDay();
function suggestions() {
  const REST = 'راحة أسبوعية', rest = [], fix = [];
  const emps = new Map((S.emps || []).map(e => [String(e.code), e]));
  const by = new Map();
  S.rows.forEach((r, i) => { if (!by.has(r.code)) by.set(r.code, []); by.get(r.code).push(i); });
  for (const [code, idx] of by) {
    const days = {};
    idx.forEach(i => { const r = S.rows[i]; if (r.notes.includes('قبل التعيين')) return; (days[wd(r.date)] = days[wd(r.date)] || []).push(i); });
    for (const k in days) {
      const g = days[k];
      if (g.length >= 2 && g.every(i => !S.rows[i].cin && !S.rows[i].cout)) g.forEach(i => { if (!S.rows[i].status) rest.push(i); });
    }
    const e = emps.get(String(code));
    if (e) idx.forEach(i => { const r = S.rows[i]; if (!r.status || r.status === 'محتاج مراجعة') { if (r.cin && !r.cout && e.out) fix.push(i); else if (r.cout && !r.cin && e.in) fix.push(i); } });
  }
  return { rest: S.statuses.includes(REST) ? rest : [], fix, REST };
}
// الناقصة اتكمّلت ← ملاحظة «مفيش خروج/دخول» مابقتش صح
const HALF = /^بصمة (دخول|خروج) بس/;
function closeHalf(r, how) {
  if (!r.cin || !r.cout || !r.notes.some(n => HALF.test(n))) return;
  const side = r.notes.some(n => n.startsWith('بصمة دخول بس')) ? 'الخروج' : 'الدخول';
  r.notes = r.notes.filter(n => !HALF.test(n));
  r.note = [r.note, `${side} ${how}`].filter(Boolean).join(' · ');
}
function applySuggestions() {
  const { rest, fix, REST } = suggestions();
  rest.forEach(i => { const r = S.rows[i]; r.status = REST; r.ok = true; });
  const emps = new Map((S.emps || []).map(e => [String(e.code), e]));
  fix.forEach(i => { const r = S.rows[i], e = emps.get(String(r.code));
    if (r.cin && !r.cout) r.cout = e.out; else r.cin = e.in;
    closeHalf(r, 'اتكمّل من ميعاد الوردية');
    r.status = 'يوم عمل'; r.ok = true; });
  save();
}

let PAY = null, DEV = null, PAYNAME = '', DEVNAME = '', PAYBUF = null, DEVLAST = '', PAYEND = '';
let JZ_P = null;
const loadJSZip = () => window.JSZip ? Promise.resolve() : (JZ_P = JZ_P || new Promise((ok, no) => {
  const sc = document.createElement('script'); sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
  sc.onload = ok; sc.onerror = () => { JZ_P = null; no(new Error('مقدرتش أحمّل مكتبة الملفات — اتأكد من النت')); }; document.head.appendChild(sc); }));
function renderStart() {
  const old = load();
  ROOT.innerHTML = `<div class="card wiz"><h2 style="margin:0">🧮 معالج المرتبات</h2>
    <p class="sub" style="margin:4px 0 0">بيحوّل ملف جهاز البصمة لأيام كل موظف بنفس قواعد الربط (الوردية بتتنسب ليوم الدخول، والبصمات الزيادة مبتختفيش)، وبعدين تراجع الأيام اللي فيها مشكلة.</p>
    <div class="steps2"><span class="on">١. الملفات</span><span>٢. المراجعة</span><span>٣. الكتابة في الإكسل</span></div>
    ${old && old.rows ? `<div class="banner" style="margin-bottom:10px">فيه مراجعة متحفظة على الجهاز للفترة ${esc(old.from)} → ${esc(old.to)} (${old.rows.filter(isDone).length}/${old.rows.length} يوم متراجع).
      <button class="sm" id="wResume">كمّل المراجعة</button> <button class="sm ghost" id="wDrop">امسحها وابدأ من جديد</button></div>` : ''}
    <div class="up">
      <label id="lPay"><b>١) إكسل المرتبات (.xlsx)</b><br><small class="sub">منه مواعيد الموظفين والفترة وحالات اليوم</small><input type="file" accept=".xlsx,.xlsm" id="fPay"><div class="sub" id="nPay"></div></label>
      <label id="lDev"><b>٢) ملف جهاز البصمة (.xls / .xlsx)</b><br><small class="sub">زي ما بيطلع من الجهاز — الشيت اللي فيه AC-No. و Time</small><input type="file" accept=".xls,.xlsx" id="fDev"><div class="sub" id="nDev"></div></label>
    </div>
    <div class="bar"><label>من <input type="date" id="wFrom"></label><label>إلى <input type="date" id="wTo"></label>
      <button id="wGo" disabled>حوّل البصمة</button><span class="sub" id="wMsg"></span></div>
    <details style="margin-top:14px;border-top:1px solid var(--line);padding-top:10px"><summary style="cursor:pointer;min-height:44px;font-weight:700">🗓️ شهر جديد — جهّز إكسل الشهر من إكسل الشهر اللي فات</summary>
      <p class="sub">الموظفين ومواعيدهم والقواعد بيفضلوا. البصمة والجزاءات والحوافز والمسحوبات والساعات المرحّلة والطلبات بتتفضى في النسخة الجديدة بس — ملفك القديم مش بيتلمس.</p>
      <div class="bar"><input type="file" accept=".xlsx,.xlsm" id="nmFile" aria-label="إكسل الشهر اللي فات"><label>الشهر الجديد <input type="month" id="nmMonth"></label>
        <button id="nmGo" disabled>اعمل ملف الشهر ⬇</button></div><div class="sub" id="nmMsg"></div></details></div>`;
  const q = s => ROOT.querySelector(s);
  if (q('#wResume')) q('#wResume').onclick = () => { S = old; renderReview(); };
  if (q('#wDrop')) q('#wDrop').onclick = () => { try { localStorage.removeItem(LS); } catch (e) { } renderStart(); };
  const ready = () => { q('#wGo').disabled = !(PAY && DEV && q('#wFrom').value && q('#wTo').value); };
  // «إلى» = آخر يوم عليه بصمة (مش آخر الشهر) ← ملف نص الشهر مايطلعش عليه أيام فاضية لسه ماجتش
  const autoTo = () => { const from = q('#wFrom').value; if (!DEVLAST || !from) return;
    const [y, m] = from.split('-').map(Number), end = [PAYEND, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)].sort().pop();
    if (DEVLAST >= from) q('#wTo').value = DEVLAST < end ? DEVLAST : end; };
  q('#fPay').onchange = async e => { const f = e.target.files[0]; if (!f) return; q('#nPay').textContent = 'بقرا…';
    try { PAY = await readFile(f); PAYNAME = f.name; PAYBUF = await f.arrayBuffer(); const g = gridOf(PAY, 'دليل_وافتراضات') || [];
      g.forEach(r => (r || []).forEach((c, j) => { if (String(c).includes('تاريخ بداية الدورة') && r[j + 1] instanceof Date) q('#wFrom').value = ymd(r[j + 1]);
        if (String(c).includes('تاريخ نهاية الدورة') && r[j + 1] instanceof Date) PAYEND = q('#wTo').value = ymd(r[j + 1]); }));
      autoTo();
      const emps = empsFromGrid(gridOf(PAY, 'الموظفين') || []);
      if (!emps) throw new Error('مش لاقي شيت «الموظفين» بعمود «كود الموظف» — ده مش إكسل المرتبات');
      q('#nPay').textContent = `✔ ${f.name} — ${emps.length} موظف`; q('#lPay').classList.add('ok');
    } catch (x) { PAY = null; q('#nPay').textContent = '⚠ ' + (x.message || x); }
    ready(); };
  q('#fDev').onchange = async e => { const f = e.target.files[0]; if (!f) return; q('#nDev').textContent = 'بقرا…';
    try { DEV = await readFile(f); DEVNAME = f.name; DEVLAST = ''; let n = 0;
      for (const sn of DEV.SheetNames) { const p = punchesFromGrid(XLSX.utils.sheet_to_json(DEV.Sheets[sn], { header: 1, raw: true, defval: '' })); if (p && p.length) { n = p.length; DEVLAST = dayKey(p.reduce((x, z) => Math.max(x, z.t), 0) - 6 * 3600000); break; } }
      if (!n) throw new Error('مش لاقي شيت فيه عمود AC-No. و Time — ده مش ملف البصمات الخام');
      q('#nDev').textContent = `✔ ${f.name} — ${n} بصمة`; q('#lDev').classList.add('ok'); autoTo();
    } catch (x) { DEV = null; q('#nDev').textContent = '⚠ ' + (x.message || x); }
    ready(); };
  const nmReady = () => { q('#nmGo').disabled = !(q('#nmFile').files[0] && q('#nmMonth').value); };
  q('#nmFile').onchange = nmReady; q('#nmMonth').onchange = nmReady;
  q('#nmGo').onclick = async () => {
    const b = q('#nmGo'), ym = q('#nmMonth').value, msg = q('#nmMsg'); b.disabled = true; msg.textContent = 'بجهّز…';
    try {
      await loadJSZip();
      const R = await newMonth(window.JSZip, await q('#nmFile').files[0].arrayBuffer(), ym);
      if (R.sameMonth && !confirm('الملف ده أصلاً بتاع نفس الشهر — النسخة الجديدة هتطلع فاضية من البصمة والجزاءات. تكمّل؟')) { msg.textContent = ''; }
      else {
        const name = `نظام_المرتبات_${ym}.xlsx`, a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([R.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
        a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        msg.textContent = `✔ اتحمّل ${name} (من ${R.from} إلى ${R.to}). افتحه في Excel واحفظه (Ctrl+S)، واستخدمه هو من هنا ورايح.`;
      }
    } catch (x) { msg.textContent = '⚠ ' + (x.message || x); }
    nmReady();
  };
  ['#wFrom', '#wTo'].forEach(s => q(s).onchange = ready);
  q('#wGo').onclick = () => {
    const from = q('#wFrom').value, to = q('#wTo').value;
    if (from > to) { q('#wMsg').textContent = '⚠ «من» بعد «إلى»'; return; }
    let punches = null;
    for (const sn of DEV.SheetNames) { punches = punchesFromGrid(XLSX.utils.sheet_to_json(DEV.Sheets[sn], { header: 1, raw: true, defval: '' })); if (punches && punches.length) break; }
    const emps = empsFromGrid(gridOf(PAY, 'الموظفين'));
    const lists = gridOf(PAY, 'قوائم') || [], hi = lists.findIndex(r => String(r[0]).trim() === 'حالة اليوم');
    const statuses = hi >= 0 ? lists.slice(hi + 1).map(r => String(r[0] || '').trim()).filter(Boolean) : DEF_STATUS;
    const res = convert({ punches, emps, from, to });
    const known = new Set(emps.map(e => e.code)), unknown = [...new Set(punches.filter(p => !known.has(p.code)).map(p => p.code))];
    S = { from, to, emps, statuses, files: { pay: PAYNAME, dev: DEVNAME }, missing: res.missing, unknown,
      rows: res.rows.map(r => ({ ...r, status: defStatus(r), permit: false, note: '' })) };
    save(); renderReview();
  };
}

function renderReview() {
  const by = new Map(); S.rows.forEach((r, i) => { if (!by.has(r.code)) by.set(r.code, []); by.get(r.code).push(i); });
  const st = S.rows.reduce((a, r) => (a[r.flag] = (a[r.flag] || 0) + 1, a), {}), todo = S.rows.filter(r => !isDone(r)).length;
  const F = S.filter || 'todo';
  ROOT.innerHTML = `<div class="card wiz"><h2 style="margin:0">🧮 معالج المرتبات — المراجعة</h2>
    <div class="steps2"><span>١. الملفات</span><span class="on">٢. المراجعة</span><span>٣. الكتابة في الإكسل</span></div>
    <p class="sub" style="margin:0">${esc(S.files.dev)} · من ${esc(S.from)} إلى ${esc(S.to)} — كل تعديل بيتحفظ على الجهاز لوحده.</p>
    ${S.unknown.length ? `<div class="banner" style="margin-top:8px">أكواد في الجهاز مش في شيت الموظفين (مش هتدخل المرتبات): <b>${esc(S.unknown.join('، '))}</b></div>` : ''}
    ${S.missing.length ? `<div class="banner bad" style="margin-top:8px">موظفين في الشيت ومالهمش ولا بصمة في الملف: <b>${esc(S.missing.join('، '))}</b> — اتأكد إن ملف الجهاز صح.</div>` : ''}
    <div class="sum"><div><b>${S.rows.length}</b><small>يوم-موظف</small></div><div><b>${st.ok || 0}</b><small>كامل</small></div>
      <div style="border-color:var(--red)"><b>${st.warn || 0}</b><small>محتاج نظرة</small></div><div><b>${st.empty || 0}</b><small>فاضي (يتصنّف)</small></div>
      <div style="border-color:${todo ? 'var(--amber)' : 'var(--green)'}"><b>${todo}</b><small>لسه مش متراجع</small></div></div>
    ${(() => { const g = suggestions(), n = g.rest.length + g.fix.length; return n ? `<div class="banner" style="margin-top:8px">فيه <b>${n}</b> يوم ليهم حل واضح: ${g.rest.length ? `<b>${g.rest.length}</b> يوم راحة أسبوعية (نفس اليوم كل أسبوع من غير بصمة)` : ''}${g.rest.length && g.fix.length ? ' · ' : ''}${g.fix.length ? `<b>${g.fix.length}</b> يوم بصمة واحدة (الناقصة بتتكمّل من ميعاد الوردية)` : ''}. <button class="sm" id="wAuto">✨ اعتمد المقترحات</button></div>` : ''; })()}
    <div class="bar"><select id="wF"><option value="todo" ${F === 'todo' ? 'selected' : ''}>اللي لسه مش متراجع بس</option><option value="all" ${F === 'all' ? 'selected' : ''}>كل الأيام</option></select>
      <button class="ghost sm" id="wBack">⬅ رجوع للملفات</button>
      <button id="wNext" ${todo ? 'disabled' : ''} title="${todo ? 'لسه فيه أيام مش متراجعة' : ''}">الخطوة ٣: الكتابة في الإكسل ⬅</button></div>
    <p class="sub" style="font-size:12.5px">الأحمر = بصمة ناقصة أو ساعات غريبة أو بصمات زيادة · الرمادي = يوم من غير بصمة (اختار: راحة / أجازة / غياب…) · «يوم عمل» محتاج دخول وخروج. الخروج قبل الدخول = اليوم اللي بعده.</p>
    <div id="wList"></div></div>`;
  const list = ROOT.querySelector('#wList');
  list.innerHTML = [...by.entries()].map(([code, idx]) => {
    const show = idx.filter(i => F === 'all' || !isDone(S.rows[i])); if (!show.length) return '';
    const r0 = S.rows[idx[0]], left = idx.filter(i => !isDone(S.rows[i])).length;
    return `<div class="emp"><h3><span>${esc(r0.name)} <small class="sub">(${esc(code)})</small></span><small class="sub">${left ? left + ' يوم لسه' : '✔ متراجع'}</small></h3><div class="scroll"><table>
      <tr><th>اليوم</th><th>دخول</th><th>خروج</th><th>ساعات</th><th>الحالة</th><th>إذن</th><th>ملاحظة</th></tr>
      ${show.map(i => { const r = S.rows[i], h = hrs(r.cin, r.cout);
        return `<tr data-i="${i}" class="${isDone(r) ? 'done' : r.flag}"><td><b>${esc(r.day)}</b><br><small>${esc(r.date.slice(8))}/${esc(r.date.slice(5, 7))}</small></td>
          <td><input type="time" data-k="cin" value="${esc(r.cin)}"></td><td><input type="time" data-k="cout" value="${esc(r.cout)}"></td>
          <td>${h == null ? '—' : h.toFixed(1)}</td>
          <td><select data-k="status"><option value="">— اختار —</option>${S.statuses.map(s => `<option ${r.status === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></td>
          <td><input type="checkbox" data-k="permit" ${r.permit ? 'checked' : ''} aria-label="إذن استثنائي">${r.flag === 'warn' && !r.ok ? '<br><button class="sm ghost" data-ok>✔ تمام</button>' : ''}</td>
          <td><input type="text" data-k="note" value="${esc(r.note)}" placeholder="ملاحظة"><div class="nt">${esc(r.notes.join(' · '))}</div>${r.extras.length ? `<div class="ex">بصمات زيادة: ${esc(r.extras.join('، '))}</div>` : ''}</td></tr>`; }).join('')}
    </table></div></div>`;
  }).join('') || '<p class="sub">✔ كل الأيام متراجعة.</p>';
  list.querySelectorAll('[data-i] [data-k]').forEach(el => el.onchange = () => {
    const i = +el.closest('[data-i]').dataset.i, r = S.rows[i], k = el.dataset.k;
    r[k] = el.type === 'checkbox' ? el.checked : el.value; r.ok = true;
    if ((k === 'cin' || k === 'cout') && r.cin && r.cout && (!r.status || r.status === 'محتاج مراجعة')) r.status = 'يوم عمل';
    if (k === 'cin' || k === 'cout') closeHalf(r, 'اتكتب في المراجعة');
    save();
    const tr = el.closest('tr'); tr.className = isDone(r) ? 'done' : r.flag;
    const h = hrs(r.cin, r.cout); tr.children[3].textContent = h == null ? '—' : h.toFixed(1);
    if (k === 'cin' || k === 'cout') { tr.querySelector('[data-k="status"]').value = r.status; tr.querySelector('[data-k="note"]').value = r.note; tr.querySelector('.nt').textContent = r.notes.join(' · '); }
    const todo = S.rows.filter(x => !isDone(x)).length, nx = ROOT.querySelector('#wNext'); nx.disabled = !!todo;
  });
  list.querySelectorAll('[data-ok]').forEach(b => b.onclick = () => { const r = S.rows[+b.closest('[data-i]').dataset.i]; r.ok = true; save(); renderReview(); });
  ROOT.querySelector('#wF').onchange = e => { S.filter = e.target.value; save(); renderReview(); };
  const au = ROOT.querySelector('#wAuto'); if (au) au.onclick = () => { applySuggestions(); renderReview(); };
  ROOT.querySelector('#wBack').onclick = renderStart;
  ROOT.querySelector('#wNext').onclick = renderWrite;
}

function renderWrite() {
  ROOT.innerHTML = `<div class="card wiz"><h2 style="margin:0">🧮 معالج المرتبات — الكتابة في الإكسل</h2>
    <div class="steps2"><span>١. الملفات</span><span>٢. المراجعة</span><span class="on">٣. الكتابة في الإكسل</span></div>
    <p class="sub" style="margin:0">${S.rows.length} يوم-موظف متراجعين (${esc(S.from)} → ${esc(S.to)}) هيتكتبوا في شيت «البصمة_اليومية». الأيام اللي برّا الفترة دي في الإكسل بتفضل زي ما هي، واللي جوّاها بتتبدّل. الحسابات والتنسيق مش بيتلمسوا.</p>
    <div class="up" style="margin-top:10px"><label id="lPay2" class="${PAYBUF ? 'ok' : ''}"><b>إكسل المرتبات اللي هنكتب فيه</b><br>
      <small class="sub">${PAYBUF ? '✔ ' + esc(PAYNAME) + ' (من الخطوة ١) — دوس هنا لو عايز ملف تاني' : 'ارفع نفس إكسل المرتبات (.xlsx)'}</small><input type="file" accept=".xlsx,.xlsm" id="fPay2"></label></div>
    <label style="display:flex;gap:8px;align-items:center;margin:10px 0;min-height:44px"><input type="checkbox" id="wReq" checked style="width:22px;height:22px">
      طبّق الطلبات المعتمدة من الموقع (وقت إضافي · أذونات تأخير · أجازات استثنائية)</label>
    <div class="bar"><button class="ghost sm" id="wBack2">⬅ رجوع للمراجعة</button><button id="wWrite" ${PAYBUF ? '' : 'disabled'}>اكتب وحمّل الإكسل ⬇</button><span class="sub" id="wMsg2"></span></div>
    <div id="wOut"></div></div>`;
  const q = s => ROOT.querySelector(s);
  q('#fPay2').onchange = async e => { const f = e.target.files[0]; if (!f) return; PAYBUF = await f.arrayBuffer(); PAYNAME = f.name;
    q('#lPay2').classList.add('ok'); q('#lPay2 small').textContent = '✔ ' + f.name; q('#wWrite').disabled = false; };
  q('#wBack2').onclick = renderReview;
  q('#wWrite').onclick = async () => {
    const b = q('#wWrite'); b.disabled = true; q('#wMsg2').textContent = 'بكتب…'; q('#wOut').innerHTML = '';
    try {
      await loadJSZip();
      let reqs = [];
      if (q('#wReq').checked) { if (!window.reqRows) throw new Error('الطلبات المعتمدة مش متاحة هنا'); reqs = await window.reqRows(); }
      const { data, report: R } = await writePayroll(window.JSZip, PAYBUF, { rows: S.rows, from: S.from, to: S.to, reqs });
      const name = PAYNAME.replace(/\.xls[xm]?$/i, '') + '_بصمة_لحد_' + S.to + '.xlsx';
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      const bad = R.review.filter(x => x[6] === 'راجعه'), outP = R.period[0] && (S.from < R.period[0] || S.to > R.period[1]);
      q('#wMsg2').textContent = '';
      q('#wOut').innerHTML = `<div class="banner" style="margin-top:10px">✔ اتحمّل <b style="overflow-wrap:anywhere">${esc(name)}</b> — ${R.written} يوم في الشيت (${R.fresh} من المعالج + ${R.kept} كانوا موجودين برّا الفترة${R.replaced ? ` · اتبدّل ${R.replaced} يوم قديم جوّا الفترة` : ''}).</div>
        ${outP ? `<div class="banner bad" style="margin-top:8px">⚠ فترة المعالج (${esc(S.from)} → ${esc(S.to)}) خارجة عن فترة المرتب في الإكسل (${esc(R.period[0])} → ${esc(R.period[1])}) — الأيام اللي برّاها مش هتتحسب في الكشف.</div>` : ''}
        ${R.endChanged ? `<div class="banner" style="margin-top:8px">نهاية الدورة في الإكسل بقت <b>${esc(R.period[1])}</b> (آخر يوم فيه بصمة متراجعة)، فالكشف هيظهر للموظف لحد اليوم ده.</div>` : ''}
        <ol style="line-height:1.9;margin:10px 0">
          <li>افتح الملف في <b>Excel</b> (مش من الموبايل) — هيحسب كل حاجة لوحده.</li>
          <li>راجع عمود «تنبيه» في «البصمة_اليومية»${bad.length ? ' وشيت «مراجعة_الطلبات»' : ''}.</li>
          <li>احفظ (Ctrl+S) — من غير الحفظ ده الموقع مش هيشوف الأرقام الجديدة.</li>
          <li>ارفعه من تبويب المرتبات وانشر زي العادة.</li></ol>
        ${R.review.length ? `<h3 style="margin:12px 0 6px">الطلبات المعتمدة (${R.review.length}) ${bad.length ? `<small style="color:var(--red)">— ${bad.length} محتاج تبص عليه</small>` : ''}</h3>
        <div class="scroll"><table><tr><th>التاريخ</th><th>الموظف</th><th>النوع</th><th>المقدار</th><th>اللي اتعمل</th></tr>
        ${R.review.map(x => `<tr class="${x[6] === 'راجعه' ? 'warn' : ''}"><td>${esc(x[0])}</td><td>${esc(x[2] || x[1])}</td><td>${esc(x[3])}</td><td>${esc(x[4])}</td><td style="text-align:right">${esc(x[5])}</td></tr>`).join('')}</table></div>` : ''}`;
    } catch (x) { q('#wMsg2').textContent = '⚠ ' + (x.message || x); }
    b.disabled = false;
  };
}

export async function mountWizard(root) {
  ROOT = root;
  if (!document.getElementById('wizCss')) { const s = document.createElement('style'); s.id = 'wizCss'; s.textContent = CSS; document.head.appendChild(s); }
  renderStart();
}
