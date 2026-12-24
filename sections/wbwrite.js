/* معالج المرتبات — الخطوة 3 (4/12): كتابة الأيام المتراجعة + الطلبات المعتمدة في إكسل المرتبات نفسه.
   بنعدّل خانات الإدخال بس جوه ملفات XML بتاعة الإكسل (A B E F G H I J K L في «البصمة_اليومية» + شيت «الطلبات_المعتمدة» و«مراجعة_الطلبات»)
   وكل حاجة تانية (المعادلات، التنسيق، الشيتات، القوائم) بتفضل زي ما هي بالحرف — مفيش مكتبة بتعيد كتابة الملف.
   منطق الطلبات = requests_to_payroll.py بالظبط (الإضافي بمعادلة من شيت الطلبات، الإذن ← «نعم»، الأجازة الاستثنائية ← غياب بإذن).
   Excel بيعيد الحساب أول ما الملف يتفتح (fullCalcOnLoad) ← لازم يتحفظ من Excel قبل الرفع على الموقع.
   ملف صافي من غير DOM ولا Firebase — بيتجرب بـ node (JSZip بيتبعت من بره). */

const ATT = 'البصمة_اليومية', REQ = 'الطلبات_المعتمدة', REV = 'مراجعة_الطلبات', GUIDE = 'دليل_وافتراضات';
const FIRST = 3, LAST = 802;
const COLS = ['A', 'B', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
const LEAVE = 'أجازة استثنائية', OT = 'وقت إضافي', ABS_OK = 'غياب بإذن (بدون أجر)';
const REPLACEABLE = ['غياب بدون إذن', 'محتاج مراجعة', ''];
const D0 = Date.UTC(1899, 11, 30), DAY = 86400000;

const xesc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const xun = t => String(t).replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()]
  ?? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))));
export const serialOf = ymd => { const [y, m, d] = ymd.split('-').map(Number); return (Date.UTC(y, m - 1, d) - D0) / DAY; };
export const ymdOf = s => new Date(D0 + Math.round(s) * DAY).toISOString().slice(0, 10);
const timeOf = hm => { if (!hm) return ''; const [h, m] = hm.split(':').map(Number); return (h * 60 + m) / 1440; };
const colNum = L => [...L].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0);

async function sheetPaths(zip) {
  const wb = await zip.file('xl/workbook.xml').async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const out = {};
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = xun((m[0].match(/\bname="([^"]*)"/) || [])[1] || ''), rid = (m[0].match(/\br:id="([^"]*)"/) || [])[1];
    const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map(x => x[0]).find(x => x.includes(`Id="${rid}"`));
    let t = rel && (rel.match(/Target="([^"]*)"/) || [])[1];
    if (t) out[name] = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
  }
  return out;
}
async function sharedStrings(zip) {
  const f = zip.file('xl/sharedStrings.xml'); if (!f) return [];
  const x = await f.async('string');
  return [...x.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => xun([...m[1].replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join('')));
}
// خانة واحدة جوه صف: <c r="E3" .../> أو <c r="E3" ...>...</c>
const cellRe = ref => new RegExp(`<c r="${ref}"(?=[\\s/>])[^>]*?(?:/>|>[\\s\\S]*?</c>)`);
function cellVal(xml, sst) {
  if (!xml || xml.endsWith('/>')) return '';
  const t = (xml.match(/^<c[^>]*\bt="(\w+)"/) || [])[1], v = (xml.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
  if (t === 's') return v == null ? '' : sst[+v] ?? '';
  if (t === 'inlineStr') return xun([...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join(''));
  if (t === 'str' || t === 'e') return v == null ? '' : xun(v);
  if (t === 'b') return v === '1';
  return v == null || v === '' ? '' : +v;
}
function cellXml(ref, s, v) {
  const sa = s ? ` s="${s}"` : '';
  if (v === '' || v == null) return `<c r="${ref}"${sa}/>`;
  if (typeof v === 'number') return `<c r="${ref}"${sa}><v>${v}</v></c>`;
  return `<c r="${ref}"${sa} t="inlineStr"><is><t xml:space="preserve">${xesc(v)}</t></is></c>`;
}
// يحط الخانة مكانها في الصف (بيبدّلها لو موجودة، أو يدخلها بترتيب الأعمدة)
function putCell(rowXml, ref, v) {
  const re = cellRe(ref), m = rowXml.match(re);
  if (m) { const s = (m[0].match(/^<c[^>]*\bs="(\d+)"/) || [])[1]; return rowXml.replace(re, () => cellXml(ref, s, v)); }
  if (v === '' || v == null) return rowXml;
  const n = colNum(ref.replace(/\d+/g, ''));
  const after = [...rowXml.matchAll(/<c r="([A-Z]+)\d+"/g)].find(x => colNum(x[1]) > n);
  const c = cellXml(ref, null, v);
  if (after) return rowXml.slice(0, after.index) + c + rowXml.slice(after.index);
  return rowXml.replace(/<\/row>$/, c + '</row>');
}
const rowsOf = xml => { const m = new Map(); for (const x of xml.matchAll(/<row r="(\d+)"[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g)) m.set(+x[1], x); return m; };

/* (14/12) شهر جديد: نفس وورك بوك الشهر اللي فات ← الموظفين والقواعد فاضلين، وخانات الشهر بتتفضى، والفترة = الشهر الجديد.
   القيم المحسوبة القديمة بتتشال من كل الشيتات — علشان لو الملف اترفع من غير ما يتفتح في Excel مايطلعش أرقام الشهر اللي فات. */
const MONTH_SHEETS = [ATT, 'الجزاءات', 'الحوافز', 'المسحوبات', 'ساعات_مرحلة', 'مرجع_من_البصمة', REQ, REV];
export async function newMonth(JSZip, buf, ym) {
  const zip = await JSZip.loadAsync(buf), P = await sheetPaths(zip), sst = await sharedStrings(zip);
  for (const n of [ATT, GUIDE]) if (!P[n] || !zip.file(P[n])) throw new Error(`مش لاقي شيت «${n}» — ده مش إكسل المرتبات`);
  const [y, m] = ym.split('-').map(Number), from = `${ym}-01`, to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const guide = await zip.file(P[GUIDE]).async('string'), c3 = guide.match(cellRe('C3'));
  const old = c3 ? cellVal(c3[0], sst) : '';
  let cleared = 0;
  for (const [name, path] of Object.entries(P)) {
    if (!zip.file(path)) continue;
    const wipe = MONTH_SHEETS.includes(name);
    let x = await zip.file(path).async('string');
    x = x.replace(/<c r="([A-Z]+)(\d+)"(?=[\s/>])[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g, (cell, col, row) => {
      if (/<f[\s/>]/.test(cell)) return cell.replace(/^<c[^>]*>/, t => t.replace(/\st="[^"]*"/, '')).replace(/<v>[\s\S]*?<\/v>|<v\/>|<is>[\s\S]*?<\/is>/g, '');
      if (!wipe || +row < FIRST || cell.endsWith('/>')) return cell;
      cleared++;
      const s = (cell.match(/^<c[^>]*\bs="(\d+)"/) || [])[1];
      return cellXml(col + row, s, '');
    });
    if (name === GUIDE) x = x.replace(/<row r="(3|4)"[^>]*?>[\s\S]*?<\/row>/g, (row, n) => putCell(row, 'C' + n, serialOf(n === '3' ? from : to)));
    zip.file(path, x);
  }
  await calcOnOpen(zip);
  const data = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return { data, from, to, cleared, sameMonth: typeof old === 'number' && ymdOf(old).slice(0, 7) === ym };
}

// Excel يحسب كله أول ما يتفتح
async function calcOnOpen(zip) {
  let wbx = await zip.file('xl/workbook.xml').async('string');
  wbx = /<calcPr\b/.test(wbx) ? wbx.replace(/<calcPr\b([^>]*?)(\/?)>/, (m, at, sl) => `<calcPr${at.replace(/\sfullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"${sl}>`)
    : wbx.replace('</workbook>', '<calcPr fullCalcOnLoad="1"/></workbook>');
  zip.file('xl/workbook.xml', wbx);
}

/* rows = صفوف المعالج بعد المراجعة {code,date,cin,cout,status,permit,note,notes[],extras[]}
   reqs = صفوف «تحميل الطلبات المعتمدة» [تاريخ، كود، اسم، نوع، ساعات، دقائق، أيام، سبب، رقم] (أو [] لو مش عايز)
   ← {data: Uint8Array, report: {written, kept, replaced, period, review: [[تاريخ،كود،اسم،نوع،مقدار،اللي اتعمل،تم/راجعه]]}} */
export async function writePayroll(JSZip, buf, { rows, from, to, reqs = [] }) {
  const zip = await JSZip.loadAsync(buf), P = await sheetPaths(zip), sst = await sharedStrings(zip);
  for (const n of [ATT, GUIDE]) if (!P[n] || !zip.file(P[n])) throw new Error(`مش لاقي شيت «${n}» — ده مش إكسل المرتبات`);
  let att = await zip.file(P[ATT]).async('string');
  const head = att.match(/<c r="AF2"[^>]*?(?:\/>|>[\s\S]*?<\/c>)/);
  if (!head || cellVal(head[0], sst) !== 'ساعات البصمة الفعلية') throw new Error('الإكسل ده نسخة قديمة (من غير سقف الوردية) — استخدم الوورك بوك الجديد');

  // فترة المرتب من الدليل (C3 / C4)
  let guide = await zip.file(P[GUIDE]).async('string'); const gv = ref => { const m = guide.match(cellRe(ref)); return m ? cellVal(m[0], sst) : ''; };
  const p0 = typeof gv('C3') === 'number' ? gv('C3') : null; let p1 = typeof gv('C4') === 'number' ? gv('C4') : null;

  // الصفوف اللي موجودة: اللي برّا فترة المعالج بتفضل، واللي جوّاها بتتبدّل
  const R = rowsOf(att), a = serialOf(from), b = serialOf(to), kept = [];
  let replaced = 0;
  for (let r = FIRST; r <= LAST; r++) {
    const x = R.get(r); if (!x) throw new Error(`صف ${r} مش موجود في «${ATT}» — الشيت متغير`);
    const rec = {}; for (const c of COLS) { const m = x[0].match(cellRe(c + r)); rec[c] = m ? cellVal(m[0], sst) : ''; }
    if (rec.B === '' || rec.B == null) continue;
    if (typeof rec.A === 'number' && rec.A >= a && rec.A <= b) { replaced++; continue; }
    kept.push(rec);
  }
  const fresh = rows.map(w => ({
    A: serialOf(w.date), B: /^\d+$/.test(w.code) ? +w.code : w.code, E: w.status || '', F: '', G: '',
    H: timeOf(w.cin), I: timeOf(w.cout), J: w.permit ? 'نعم' : '', K: w.permit ? 'المعالج' : '',
    L: [w.note, ...(w.notes || []), w.extras && w.extras.length ? 'بصمات زيادة: ' + w.extras.join('، ') : ''].filter(Boolean).join(' · ')
  }));
  const all = [...kept, ...fresh].sort((x, y) => (x.A - y.A) || (+x.B - +y.B));
  if (all.length > LAST - FIRST + 1) throw new Error(`عدد الأيام (${all.length}) أكبر من صفوف الشيت (${LAST - FIRST + 1})`);

  // (24/12) نهاية الدورة = آخر يوم مكتوب فعلاً ← كشف نص الشهر يطلع «لحد 15» ويتعلّم مبدئي لوحده، والأسبوع اللي بعده يمدّها تاني
  const wasEnd = p1;
  const cap = p0 == null || p1 == null ? null : Math.max(p1, serialOf(new Date(Date.UTC(+ymdOf(p0).slice(0, 4), +ymdOf(p0).slice(5, 7), 0)).toISOString().slice(0, 10)));
  if (cap != null && a <= cap && b >= p0) {
    const last = Math.max(...all.filter(x => typeof x.A === 'number' && x.A >= p0 && x.A <= cap).map(x => x.A));
    if (isFinite(last) && last !== p1) {
      p1 = last;
      guide = guide.replace(/<row r="4"[^>]*?>[\s\S]*?<\/row>/, row => putCell(row, 'C4', p1));
      zip.file(P[GUIDE], guide);
    }
  }

  // الطلبات المعتمدة (نفس requests_to_payroll.py)
  const idx = new Map(all.map((x, i) => [x.A + '|' + x.B, i])), review = [];
  const Q = reqs.map(q => ({ date: q[0] ? serialOf(String(q[0]).slice(0, 10).replace(/\//g, '-')) : null, code: /^\d+$/.test(String(q[1]).trim()) ? +q[1] : null,
    name: q[2] || '', kind: String(q[3] || '').trim(), hours: +q[4] || 0, minutes: +q[5] || 0, days: parseInt(q[6]) || 0, reason: q[7] || '', id: q[8] || '' }));
  const inP = d => p0 == null || p1 == null || (d >= p0 && d <= p1);
  const note = (q, d, what, ok) => review.push([d == null ? '' : ymdOf(d), q.code ?? '', q.name, q.kind, q.hours || q.minutes || q.days || '', what, ok ? 'تم' : 'راجعه']);
  for (const q of Q) {
    if (q.date == null || isNaN(q.date) || q.code == null) { note(q, null, 'تاريخ أو كود ناقص في الطلب', false); continue; }
    if (q.kind !== LEAVE && !inP(q.date)) continue;
    const at = d => idx.get(d + '|' + q.code);
    if (q.kind === OT) {
      at(q.date) == null ? note(q, q.date, 'مفيش صف بصمة لليوم ده — الإضافي مش هيتحسب', false)
        : note(q, q.date, `${q.hours} ساعة إضافي معتمدة (بتتدفع بحد أقصى اللي اتشغل فعلاً بعد الوردية)`, true);
    } else if (q.kind === LEAVE) {
      for (let k = 0; k < Math.max(1, q.days); k++) {
        const d = q.date + k; if (!inP(d)) continue;
        const i = at(d); if (i == null) { note(q, d, 'أجازة استثنائية — مفيش صف لليوم ده', false); continue; }
        const st = all[i].E || '';
        if (REPLACEABLE.includes(st)) { all[i].E = ABS_OK; all[i].L = [all[i].L, 'أجازة استثنائية معتمدة (الموقع)'].filter(Boolean).join(' · '); note(q, d, `اليوم اتحول من (${st || 'فاضي'}) لـ ${ABS_OK} — من غير جزاء`, true); }
        else if (st === ABS_OK) note(q, d, 'اليوم أصلاً غياب بإذن', true);
        else note(q, d, `حالة اليوم (${st}) — متغيرتش، الموظف شكله اشتغل أو اليوم متصنف`, false);
      }
    } else {
      const i = at(q.date);
      if (i == null) note(q, q.date, 'إذن — مفيش صف بصمة لليوم ده', false);
      else if (all[i].J === 'نعم') note(q, q.date, 'الإذن متسجل أصلاً', true);
      else { all[i].J = 'نعم'; all[i].K = 'طلب على الموقع'; note(q, q.date, 'اتكتب (نعم) في الإذن الاستثنائي — تأخير اليوم ده مش هيتحسب', true); }
    }
  }

  // الكتابة في «البصمة_اليومية»: صف صف، خانات الإدخال بس
  const dateS = ((att.match(cellRe('A' + FIRST)) || [''])[0].match(/\bs="(\d+)"/) || [])[1];
  att = att.replace(/<row r="(\d+)"[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g, (row, n) => {
    n = +n; if (n < FIRST || n > LAST) return row;
    if (row.endsWith('/>')) row = row.slice(0, -2) + '></row>';
    const rec = all[n - FIRST] || {};
    for (const c of COLS) row = putCell(row, c + n, rec[c] ?? '');
    return row;
  });
  zip.file(P[ATT], att);

  // شيت الطلبات (الإضافي بيتحسب منه بمعادلة) + شيت المراجعة — العناوين (صف 1 و 2) زي ما هي
  const fill = async (name, lines, dateCol) => {
    if (!P[name] || !zip.file(P[name])) return false;
    let x = await zip.file(P[name]).async('string');
    const keep = [...x.matchAll(/<row r="(\d+)"[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g)].filter(m => +m[1] <= 2).map(m => m[0]).join('');
    const body = lines.map((L, i) => { const r = i + 3;
      return `<row r="${r}">` + L.map((v, j) => { const ref = String.fromCharCode(65 + j) + r;
        return j === dateCol && typeof v === 'number' ? cellXml(ref, dateS, v) : cellXml(ref, null, v === 0 ? '' : v); }).join('') + '</row>'; }).join('');
    x = x.replace(/<sheetData\s*\/>|<sheetData>[\s\S]*?<\/sheetData>/, `<sheetData>${keep}${body}</sheetData>`)
      .replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="A1:${String.fromCharCode(64 + Math.max(1, ...lines.map(l => l.length), 9))}${Math.max(2, lines.length + 2)}"/>`);
    zip.file(P[name], x); return true;
  };
  await fill(REQ, Q.map(q => [q.date ?? '', q.code ?? '', q.name, q.kind, q.hours, q.minutes, q.days, q.reason, q.id]), 0);
  await fill(REV, review.map(l => [l[0] ? serialOf(l[0]) : '', ...l.slice(1)]), 0);

  await calcOnOpen(zip);
  const data = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return { data, report: { written: all.length, kept: kept.length, replaced, fresh: fresh.length, period: [p0 == null ? '' : ymdOf(p0), p1 == null ? '' : ymdOf(p1)], endChanged: p1 !== wasEnd, review } };
}
