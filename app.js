'use strict';
// 내 커피 레시피 — 코만단테 기준 핸드드립 레시피 관리
// 표준 레시피(로스팅별) → 원두별 맞춤 레시피 → 추출 타이머 → 맛 평가 → 자동 보정 제안

const APP_VERSION = '2.15.1';
const STORE_KEY = 'coffee-recipe-v1';
const SYNC_KEY = 'coffee-recipe-sync2';  // 동기화 상태 (서버로 보내지 않음)
const AUTH_KEY = 'coffee-recipe-auth';   // 로그인 정보 { token, loginId, nickname }

// ───────── 기본 데이터 ─────────

// 분쇄도는 내부적으로 '코만단테 C40 클릭' 단위로 저장하고, 그라인더별로 환산해 표시한다.
// (배포 시 다른 그라인더는 여기에 µm/클릭 값만 추가하면 된다)
const GRINDERS = {
  c40:     { name: '코만단테 C40 MK4', micron: 30 },
  redclix: { name: '코만단테 C40 + Red Clix', micron: 15 },
};

const ROASTS = ['light', 'mlight', 'medium', 'mdark', 'dark'];
const ROAST_LABEL = { light: '라이트', mlight: '미디엄라이트', medium: '미디엄', mdark: '미디엄다크', dark: '다크' };
const STD_ROASTS = ['light', 'medium', 'dark'];

// 표준 레시피 (범위값). 미디엄라이트·미디엄다크는 양옆 평균으로 계산.
// 추천(v2): SCA 골든컵(55g/L ≈ 1:18, 93±3°C)과 로스팅별 일반 권장(라이트 1:16~17·미디엄 1:15~16·다크 1:14~15,
//   온도 라이트↑ 다크↓), 코만단테 V60 권장 20~28클릭을 기준으로 정리. 뜸 물은 원두의 2~2.7배.
const STANDARD_PRESETS = {
  recommended: {
    label: '추천 표준',
    light:  { dose: 15, ratioMin: 16, ratioMax: 17, clicksMin: 22, clicksMax: 24, tempMin: 94, tempMax: 97, bloomWater: 40, bloomTime: 45, pours: 3, timeMin: 165, timeMax: 210, taste: '산미, 향 선명' },
    medium: { dose: 15, ratioMin: 15, ratioMax: 16, clicksMin: 24, clicksMax: 26, tempMin: 91, tempMax: 94, bloomWater: 35, bloomTime: 40, pours: 3, timeMin: 150, timeMax: 190, taste: '균형, 단맛' },
    dark:   { dose: 15, ratioMin: 14, ratioMax: 15, clicksMin: 26, clicksMax: 28, tempMin: 86, tempMax: 90, bloomWater: 30, bloomTime: 30, pours: 2, timeMin: 130, timeMax: 160, taste: '묵직함, 단쓴맛' },
  },
  // 처음 쓰던 표 (전체적으로 진한 편)
  strong: {
    label: '처음 표(진하게)',
    light:  { dose: 15, ratioMin: 15, ratioMax: 16, clicksMin: 22, clicksMax: 24, tempMin: 93, tempMax: 96, bloomWater: 30, bloomTime: 40, pours: 3, timeMin: 160, timeMax: 210, taste: '산미, 향 선명' },
    medium: { dose: 15, ratioMin: 14, ratioMax: 15, clicksMin: 24, clicksMax: 26, tempMin: 90, tempMax: 93, bloomWater: 30, bloomTime: 35, pours: 3, timeMin: 150, timeMax: 180, taste: '균형, 단맛' },
    dark:   { dose: 15, ratioMin: 12, ratioMax: 13, clicksMin: 26, clicksMax: 28, tempMin: 85, tempMax: 88, bloomWater: 30, bloomTime: 30, pours: 2, timeMin: 120, timeMax: 150, taste: '묵직함, 쓴맛' },
  },
};
const presetStd = k => { const { label, ...std } = STANDARD_PRESETS[k]; return structuredClone(std); };
const DEFAULT_STANDARD = presetStd('recommended');
const STD_VERSION = 2;

// 가공방식별 시작점 보정 (원두 등록 시 1회 적용)
const PROCESS = {
  washed:    { label: '워시드',         temp: 0,  clicks: 0, note: '' },
  natural:   { label: '내추럴',         temp: -1, clicks: 0, note: '과일향·단맛이 쉽게 나와 온도 1°C 낮춤' },
  honey:     { label: '허니',           temp: -1, clicks: 0, note: '단맛이 쉽게 나와 온도 1°C 낮춤' },
  anaerobic: { label: '무산소·특수발효', temp: -2, clicks: 1, note: '발효향이 과하게 나오지 않게 온도 2°C 낮추고 1클릭 굵게' },
  decaf:     { label: '디카페인',       temp: -3, clicks: 1, note: '추출이 빠르고 미분이 많아 온도 3°C 낮추고 1클릭 굵게' },
  etc:       { label: '기타',           temp: 0,  clicks: 0, note: '' },
};

// 레시피 편집 항목
const FIELDS = [
  { k: 'dose',       label: '원두',       unit: 'g',   step: 0.5, min: 5,  max: 40 },
  { k: 'water',      label: '물',         unit: 'g',   step: 5,   min: 50, max: 700, virtual: true },
  { k: 'ratio',      label: '비율',       unit: '',    step: 0.5, min: 5,  max: 20, sub: '원두 1 : 물' },
  { k: 'clicks',     label: '분쇄',       unit: '클릭', step: 'grind', min: 5, max: 45 },
  { k: 'temp',       label: '물 온도',    unit: '°C',  step: 1,   min: 75, max: 100 },
  { k: 'bloomWater', label: '뜸 물',      unit: 'g',   step: 5,   min: 10, max: 100 },
  { k: 'bloomTime',  label: '뜸 시간',    unit: '초',  step: 5,   min: 10, max: 90 },
  { k: 'pours',      label: '뜸 후 붓기', unit: '회',  step: 1,   min: 1,  max: 5 },
  { k: 'timeMin',    label: '목표 시간',  unit: '',    step: 10,  min: 60, max: 420, time: true, sub: '최소' },
  { k: 'timeMax',    label: '목표 시간',  unit: '',    step: 10,  min: 60, max: 480, time: true, sub: '최대' },
];
const FIELD = Object.fromEntries(FIELDS.map(f => [f.k, f]));

// ───────── 유틸 ─────────

const $ = sel => document.querySelector(sel);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r1 = n => Math.round(n * 10) / 10;
const r2 = n => Math.round(n * 100) / 100;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fmtTime = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const water = r => Math.round(r.dose * r.ratio);
const ratioTxt = r => `1:${r1(r.ratio)}`;

// 원두 갈기 시간: 원두 1g당 초(grindPerG). 레시피에 따로 없으면 설정의 내 갈기 속도(기본 1g당 2.5초 ≈ 15g 38초)를 쓴다.
// 원두량을 바꾸면 갈기 시간도 같이 바뀐다.
const DEF_GRIND_PER_G = 2.5;
const grindPerG = r => r.grindPerG > 0 ? r.grindPerG : (state?.settings?.grindPerG > 0 ? state.settings.grindPerG : DEF_GRIND_PER_G);
const grindSec = r => Math.round(r.dose * grindPerG(r));

// 물 붓기 계획: [뜸 물, 2차, 3차 …] (g). pourAmts 가 있으면 그 비율대로, 없으면 뜸 뒤 물을 같은 양으로 나눈다.
// 합계는 언제나 전체 물(원두×비율)과 같게 맞춘다 — 비율·원두량이 바뀌면 각 붓기가 같은 비율로 늘고 준다.
function pourPlan(r) {
  const W = water(r), bloom = Math.min(r.bloomWater, W), rest = W - bloom;
  const n = Math.max(1, r.pours | 0);
  const a = Array.isArray(r.pourAmts) && r.pourAmts.length === n && r.pourAmts.every(v => v > 0) ? r.pourAmts : null;
  const sum = a ? a.reduce((x, y) => x + y, 0) : 0;
  const out = [bloom];
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const v = i === n - 1 ? rest - acc : Math.round(a ? a[i] * rest / sum : rest / n);
    out.push(v); acc += v;
  }
  return out;
}
const pourTxt = r => pourPlan(r).join('-') + 'g';
// 레시피의 선택 값: ice = 서버에 담는 얼음 g(없으면 잔 가득), pourAt = 뜸 뒤 붓기마다 시작 시각(초, 0 = 자동), dripper·grindNote·method = 글
const patOf = r => Array.isArray(r.pourAt) && r.pourAt.length === (r.pours | 0) && r.pourAt.slice(1).some(v => v > 0) ? r.pourAt : null;
// 붓기별 메모: pourNotes[0] = 뜸, [1] = 2차 붓기 … (없는 칸은 빈 글)
const pourNote = (r, i) => String((Array.isArray(r.pourNotes) && r.pourNotes[i]) || '').trim();
const pourNotesOf = r => Array.from({ length: (r.pours | 0) + 1 }, (_, i) => pourNote(r, i));
const pourName = i => i ? `${i + 1}차` : '뜸';
// 물 종류·사용 기물 (레시피마다 글로 저장). 물은 맛을, 드리퍼·필터는 물 빠지는 속도를 바꾼다
const GEAR = [
  { k: 'waterKind', label: '물 종류', ico: ':i-drop: ', tip: '백산수 1 : 딥스그린 1' },
  { k: 'kettle', label: '드립포트', tip: '브뤼스타 전기드립포트' },
  { k: 'dripper', label: '드리퍼', tip: '하리오 네오' },
  { k: 'filter', label: '필터', tip: '하리오 V60 01 기본필터' },
  { k: 'server', label: '서버', tip: '' },
];
const gearVal = (r, k) => String(r?.[k] || '').trim();
const gearOf = r => GEAR.filter(g => gearVal(r, g.k));
const gearHtml = r => gearOf(r).length ? `<div class="gear">${gearOf(r).map(g => `<span>${g.ico || ''}${g.label}</span><b>${esc(gearVal(r, g.k))}</b>`).join('')}</div>` : '';
// 노트 카드용 한 줄: 맛·속도에 영향을 주는 것만
const gearLine = r => { const v = ['waterKind', 'dripper', 'filter'].map(k => gearVal(r, k)).filter(Boolean); return v.length ? `<div class="summary">${gearVal(r, 'waterKind') ? ':i-drop: ' : ''}${esc(v.join(' · '))}</div>` : ''; };
// from 의 물·기물을 그대로 옮긴 레시피 (빈 칸도 그대로)
function keepGear(r, from) { const o = { ...r }; if (from) for (const { k } of GEAR) { if (from[k]) o[k] = from[k]; else delete o[k]; } return o; }
// 한쪽에만 적힌 칸은 '다르게 내린 것'이 아니라 '적지 않은 것'으로 본다
function alignGear(a, p) { const o = { ...a }; for (const { k } of GEAR) if (!gearVal(a, k) || !gearVal(p, k)) { if (p[k]) o[k] = p[k]; else delete o[k]; } return o; }
// 가장 최근에 적은 물·기물 (새 레시피를 만들 때 미리 채움)
function lastGear() {
  const src = [...state.brews.map(x => ({ t: x.at, r: x.recipe })), ...state.beans.map(b => ({ t: b.history.find(h => h.recipe)?.at || b.created, r: b.recipe }))].filter(x => gearOf(x.r).length).sort((a, b) => b.t - a.t)[0];
  return src ? Object.fromEntries(gearOf(src.r).map(g => [g.k, gearVal(src.r, g.k)])) : {};
}
const gearChoices = g => [...new Set([...state.brews.map(x => gearVal(x.recipe, g.k)), ...state.beans.map(b => gearVal(b.recipe, g.k)), g.tip])].filter(Boolean).slice(0, 4);
function gearEditorHtml(ctx, r) {
  const last = lastGear();
  return `<div class="gear-ed">${GEAR.some(g => last[g.k] && !gearVal(r, g.k)) ? `<button class="btn-block btn-sm" data-act="gx-last" data-ctx="${ctx}">지난번에 쓴 것으로 빈칸 채우기</button>` : ''}
    ${GEAR.map(g => `<label class="f" for="gx-${g.k}">${g.ico || ''}${g.label}</label><input class="f" id="gx-${g.k}" data-gx="${ctx}" data-k="${g.k}" maxlength="80" value="${esc(r[g.k] || '')}" placeholder="${g.tip ? '예: ' + g.tip : '예: 하리오 유리 서버'}">
      <div class="gx-chips">${gearChoices(g).filter(v => v !== gearVal(r, g.k)).map(v => `<button data-act="gx-pick" data-ctx="${ctx}" data-k="${g.k}" data-v="${esc(v)}">${esc(v)}</button>`).join('')}</div>`).join('')}</div>`;
}
// 접는 칸: 접혀 있을 때도 지금 값이 보인다
const gearFoldHtml = (ctx, r) => `<details class="card gear-more" ${view.gearOpen ? 'open' : ''}><summary>물 · 사용 기물${gearOf(r).length ? '' : ' <span class="muted small">(적어 두기)</span>'}${view.gearOpen ? '' : gearHtml(r)}</summary>${gearEditorHtml(ctx, r)}</details>`;
function gearRec(ctx) { return ctx === 'form' ? view.form?.rec[view.form.serve] : ctx === 'ac' ? actualCtx()?.a : ctxRecipe(ctx); }   // form: 기물만 적었을 때는 '손댄 레시피'로 보지 않음
function setGear(ctx, k, v) { const r = gearRec(ctx); if (!r) return; if (v) r[k] = v; else delete r[k]; }
const noteKey = r => { const n = pourNotesOf(r); return n.some(Boolean) ? JSON.stringify(n) : ''; };
function setPourNote(rec, i, v) {
  const n = Array.from({ length: (rec.pours | 0) + 1 }, (_, k) => k === i ? String(v) : String(rec.pourNotes?.[k] || ''));   // 다른 레시피와 배열을 같이 쓰지 않게 늘 새로 만듦
  if (n.some(x => x.trim())) rec.pourNotes = n; else delete rec.pourNotes;
}
const pourNotesHtml = r => !noteKey(r) ? '' : `<div class="method"><div class="sub-h">붓기 메모</div>${pourNotesOf(r).map((x, i) => x ? `<div class="pn-line"><b>${pourName(i)}</b> ${esc(x)}</div>` : '').join('')}</div>`;
const patTxt = r => patOf(r) ? pourTimes(r).map(fmtTime).join(' · ') : '';
// 뜸 뒤 붓기 시작 시각: 첫 붓기는 뜸이 끝날 때, 그다음은 적힌 시각(없으면 목표 시간에 맞춰 고르게)
function pourGap(r) { return clamp(Math.round((Math.round((r.timeMin + r.timeMax) / 2) - r.bloomTime - 50) / Math.max(1, r.pours | 0) / 5) * 5, 15, 45); }
function pourTimes(r) {
  const at = patOf(r), gap = pourGap(r), out = [r.bloomTime];
  for (let i = 1; i < Math.max(1, r.pours | 0); i++) out.push(at && at[i] > out[i - 1] ? at[i] : out[i - 1] + gap);
  return out;
}
// 붓기 한 칸(i=0 뜸 물)을 v g 으로: 나머지 칸은 그대로 두고 전체 물(비율)이 바뀐다
// 물 붓기 입력 방식: 각각(그 회차에 붓는 양) / 누적(저울 숫자). 화면 입력만 다르고 저장은 늘 각각으로 한다.
const pourCum = () => state.settings.pourMode === 'cum';
const cumOf = plan => { let s = 0; return plan.map(v => s += v); };
// i 번째 누적을 v 로: 뒤 회차의 누적(저울 숫자)은 그대로 두고, v 가 넘어선 칸만 최소량(min)으로 밀어 둔다(차례로 넣으면 곧 채워짐). 넣을 수 없으면 null
function cumPlan(plan, i, v, min) {
  const cum = cumOf(plan), out = [...plan], prev = i ? cum[i - 1] : 0;
  v = Math.round(v);
  if (!isFinite(v)) return null;
  if (i === 0) v = clamp(v, FIELD.bloomWater.min, FIELD.bloomWater.max);
  else if (v < prev + min) { toast(`${i + 1}차 누적은 앞 누적 ${prev}g보다 커야 해요`); return null; }
  else if (v - prev > 400) { toast('한 번에 400g까지 부을 수 있어요'); return null; }
  out[i] = v - prev;
  for (let k = i + 1, at = v; k < plan.length; k++) { out[k] = clamp(cum[k] - at, min, 400); at += out[k]; }
  return out;
}
const pourModeHtml = () => `<div class="seg pour-mode" role="group" aria-label="물 붓기 입력 방식"><button data-act="pour-mode" data-v="each" class="${pourCum() ? '' : 'on'}" aria-pressed="${!pourCum()}">각각 <small>그때 붓는 양</small></button><button data-act="pour-mode" data-v="cum" class="${pourCum() ? 'on' : ''}" aria-pressed="${pourCum()}">누적 <small>저울 숫자</small></button></div>`;
// 합계가 원두량에 맞는 범위를 벗어나면 다른 칸까지 줄어들므로, 넣지 않고 알려 준다
function applyPlan(rec, plan) {
  const sum = plan.reduce((x, y) => x + y, 0), lo = Math.ceil(rec.dose * FIELD.ratio.min), hi = Math.floor(rec.dose * FIELD.ratio.max);
  if (sum > hi || sum < lo) { toast(`원두 ${rec.dose}g에는 물 ${lo}~${hi}g까지 넣을 수 있어요. 원두량을 먼저 맞춰 주세요`); return; }
  rec.bloomWater = plan[0]; rec.pourAmts = plan.slice(1); rec.ratio = r2(sum / rec.dose);
}
function setPourCum(rec, i, v) { const plan = cumPlan(pourPlan(rec), i, v, 5); if (plan) applyPlan(rec, plan); }
function setPour(rec, i, v) {
  const plan = pourPlan(rec);
  plan[i] = i === 0 ? clamp(Math.round(v), FIELD.bloomWater.min, FIELD.bloomWater.max) : clamp(Math.round(v), 5, 400);
  applyPlan(rec, plan);
}
function setPourCount(rec, dir) {
  const n = clamp((rec.pours | 0) + dir, FIELD.pours.min, FIELD.pours.max);
  if (n === rec.pours) return;
  rec.pours = n; delete rec.pourAmts; delete rec.pourAt; if (rec.pourNotes) rec.pourNotes = rec.pourNotes.slice(0, n + 1);   // 횟수를 바꾸면 같은 양으로 다시 나눔 (그 뒤 칸마다 고치기)
}
// 아이스: 얼음을 가득 채운 잔 위로 추출. 실제 시음(미디엄 15g·물 233g + 얼음 가득 = 농도 적당) 기준으로 물은 핫과 같게 시작하고,
// 맛 평가로 바꾸면 원두의 iceRecipe 에 따로 저장한다. 없으면 핫 레시피를 따라간다.
const beanRecipe = (b, serve) => (serve === 'ice' && b.iceRecipe) || b.recipe;
function setBeanRecipe(b, serve, rec) {
  if (serve !== 'ice') { b.recipe = rec; return; }
  if (sameRecipe(rec, b.recipe)) delete b.iceRecipe; else b.iceRecipe = rec;
}
// 레시피를 바꾸고, 이력에 바뀌기 전·후 레시피 전체를 함께 남긴다 (나중에 그 시점으로 되돌리기용)
function changeRecipe(b, serve, rec, text, extra = {}) {
  const prev = { ...beanRecipe(b, serve) };
  setBeanRecipe(b, serve, { ...rec });
  b.history.unshift({ at: Date.now(), text, serve, prev, recipe: { ...beanRecipe(b, serve) }, ...extra });
}
// 완성량 추정: 원두가 머금는 물(원두의 약 2배)을 뺀 커피 + 그 커피를 식히며 녹는 얼음(커피의 약 0.7배, 열량 계산값)
const iceFinal = r => Math.round((r.ice > 0 ? water(r) - 2 * r.dose + r.ice : (water(r) - 2 * r.dose) * 1.7) / 10) * 10;
const iceText = r => `물 ${water(r)}g + 얼음 ${r.ice > 0 ? r.ice + 'g' : '가득'} · 완성 약 ${iceFinal(r)}g(추정)`;
// 기본 레시피 = 등록하거나 원두 편집·캡처로 정한 값. '레시피 수정'(맛 조정)·되돌리기는 기본을 바꾸지 않아, 기본에서 얼마나 조정됐는지 볼 수 있다.
const isBaseStep = h => !!(h.base || h.restart || /^(아이스 )?(직접 수정:|캡처한 레시피로 맞춤|사진 속 레시피로 맞춤)/.test(h.text || ''));
function baseRecipe(b, serve) {
  const steps = b.history.filter(h => h.recipe && (h.serve || 'hot') === serve);
  if (serve === 'ice') {
    if (!b.iceRecipe) return baseRecipe(b, 'hot');
    const h = steps.find(x => isBaseStep(x) || /^아이스 레시피를 핫과 같게/.test(x.text || ''));
    return h ? h.recipe : steps.length ? steps[steps.length - 1].prev || b.recipe : b.iceRecipe;
  }
  return steps.find(isBaseStep)?.recipe || beanStart(b).recipe;
}
// 레시피 웹페이지 주소: 앱에서 '공유'로 복사하면 제목까지 붙어 오므로 주소만 뽑고, http·https 만 허용 (공유받은 원두의 링크도 이걸 거침)
function safeUrl(v) {
  const t = String(v || '').trim();
  const u = t.match(/https?:\/\/[^\s<>"']+/i)?.[0] || (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(t) ? 'https://' + t : '');
  try { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : ''; } catch (e) { return ''; }
}
function urlHost(u) { try { return new URL(u).hostname.replace(/^(www|m)\./, ''); } catch (e) { return ''; } }
const recipeLink = (u, cls = 'btn btn-block') => safeUrl(u) ? `<a class="${cls}" href="${esc(safeUrl(u))}" target="_blank" rel="noopener noreferrer">:i-link: 레시피 페이지 열기 <span class="muted small">${esc(urlHost(safeUrl(u)))}</span></a>` : '';
const localDate = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const fmtDate = ts => { const d = new Date(ts); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
function daysSince(dateStr) {
  if (!dateStr) return null;
  return Math.floor((Date.now() - new Date(dateStr + 'T00:00:00').getTime()) / 86400000);
}
function parseTime(str) {
  str = String(str).trim();
  if (str.includes(':')) { const [m, s] = str.split(':'); return (+m || 0) * 60 + (+s || 0); }
  return +str || 0;
}

const grinder = () => GRINDERS[state.settings.grinderId] || GRINDERS.c40;
const grindStep = () => grinder().micron / 30;            // C40 클릭 단위 1스텝
const clicksDisp = c => { const v = c * 30 / grinder().micron; return Number.isInteger(v) ? v : r1(v); };
const clicksFromDisp = v => v * grinder().micron / 30;
// µm 환산: 기본 C40 1클릭 ≈ 30µm, 사진 분석 등으로 측정한 값(settings.calib)이 있으면 그 비율로 보정
// (같은 그라인더도 0점·마모에 따라 같은 클릭이 다른 분쇄도가 됨)
function umPerClick() {
  const c = state.settings.calib;
  return c && c.clicks > 0 && c.micron > 0 ? c.micron / c.clicks : 30;
}
const clicksToUm = c => Math.round(c * umPerClick() / 10) * 10;
const umToClicks = um => { const s = grindStep(); return Math.round(um / umPerClick() / s) * s; };
// 레시피에 적힌 분쇄도 문구 읽기. 예: "콤팍 PK100 기준 다이얼 400 / 미크론 수치 900㎛ ±80 / 구연산 보다 약간 굵은 정도"
// 콤팍 PK100 다이얼·구연산 느낌은 같은 로스터리 레시피 두 개(다이얼 400 = 900µm, 300 = 750µm)에 맞춘 어림값
const pkToUm = dial => Math.round((dial * 1.5 + 300) / 10) * 10;
function readGrind(text) {
  let s = String(text || '').replace(/,(?=\d{3})/g, '').replace(/[〜∼–—]/g, '~');
  const pk = /pk\s*-?\s*100|콤팍|컴팍|compak/i.test(s);
  s = s.replace(/pk\s*-?\s*100/ig, ' ').replace(/c\s*-?\s*40/ig, ' 코만단테 ');
  const tol = +(s.match(/(?:±|\+\s*\/?\s*-)\s*(\d{1,3})/) || [])[1] || 0;
  const okUm = v => v >= 150 && v <= 2000, two = (a, b) => b > a ? [Math.round((a + b) / 2), Math.round((b - a) / 2)] : [a, 0];
  const U = '(?:㎛|[µμu]m|미크론|마이크론|microns?)';
  let m = s.match(new RegExp(`(\\d{3,4})(?:\\s*~\\s*(\\d{3,4}))?\\s*${U}`, 'i')) || s.match(new RegExp(`${U}[^\\d±/]{0,8}(\\d{3,4})(?:\\s*~\\s*(\\d{3,4}))?`, 'i'));
  if (m) { const [um, t] = two(+m[1], +m[2] || 0); if (okUm(um)) return { um, tol: tol || t, from: 'um' }; }
  m = /코만단테|comandante/i.test(s) && s.match(/(\d{1,2}(?:\.\d)?)(?:\s*~\s*(\d{1,2}(?:\.\d)?))?\s*(?:클릭|clicks?)/i);
  if (m) return { clicks: m[2] ? (+m[1] + +m[2]) / 2 : +m[1], from: 'clicks' };
  m = s.match(/(?:다이얼|dial)[^\d]{0,6}(\d{2,3})/i) || (pk && s.match(/(\d{2,3})/));
  if (m && (pk || +m[1] >= 150)) return { um: pkToUm(+m[1]), tol, dial: +m[1], from: 'dial' };
  m = s.trim().match(/^(\d{3,4})(?:\s*~\s*(\d{3,4}))?(?:\s*(?:±|\+\s*\/?\s*-)\s*\d{1,3})?$/);
  if (m) { const [um, t] = two(+m[1], +m[2] || 0); if (okUm(um)) return { um, tol: tol || t, from: 'um' }; }
  if (/구연산/.test(s)) {
    const um = !/굵/.test(s) ? (/가늘|곱/.test(s) ? 600 : 750) : 900;
    return { um, tol: 0, from: 'feel' };
  }
  return null;
}
// 읽은 분쇄도 → 내 그라인더 클릭(C40 클릭 단위로 돌려줌)
function grindResult(g) {
  if (!g) return null;
  if (g.clicks) return { clicks: g.clicks, um: clicksToUm(g.clicks) };
  return { clicks: umToClicks(g.um), um: g.um, ...(g.tol ? { lo: umToClicks(g.um - g.tol), hi: umToClicks(g.um + g.tol) } : {}) };
}
function grindResultHtml(text) {
  const g = readGrind(text), r = grindResult(g);
  if (!r) return `<div class="muted small">${String(text || '').trim() ? '숫자를 찾지 못했어요. 900㎛ 처럼 미크론 값이나 콤팍 PK100 다이얼 값을 넣어 주세요.' : '위에 붙여 넣으면 여기에 클릭 수가 나와요.'}</div>`;
  const n = clicksDisp(r.clicks), per = 360 / grinder().micron, turn = Math.floor(n / per), rest = r1(n - turn * per);   // C40 은 한 바퀴 12클릭, Red Clix 는 24클릭
  const from = { um: '적힌 미크론 값으로 계산했어요.', clicks: '코만단테 클릭 수가 적혀 있어 그대로 썼어요.', dial: `미크론 값이 없어 콤팍 PK100 다이얼 ${g.dial}을 약 ${g.um}µm로 어림했어요.`, feel: `숫자가 없어 '구연산' 표현만으로 어림했어요. 차이가 클 수 있어요.` }[g.from];
  return `<div class="grind-big"><b>${n}</b>클릭<small>${grinder().name} · 약 ${r.um}µm</small></div>
    ${r.lo ? `<div class="stats three"><div class="stat"><b>${clicksDisp(r.lo)}</b><span>가늘게 ${g.um - g.tol}µm</span></div><div class="stat"><b>${n}</b><span>기준 ${g.um}µm</span></div><div class="stat"><b>${clicksDisp(r.hi)}</b><span>굵게 ${g.um + g.tol}µm</span></div></div>` : ''}
    <div class="summary">완전히 조인 0점에서 ${turn ? `<b>${turn}바퀴${rest ? ` + ${rest}클릭` : ''}</b>` : `<b>${rest}클릭</b>`} 풀어요.</div>
    <div class="muted small">${from}</div>`;
}
// 레시피 편집기의 '분쇄' 줄 아래에 펼치는 계산기: 문구 → 클릭 → 넣기
function grindHelpHtml(ctx) {
  return `<div class="gc-box" id="gc-box">
    <label class="f" style="margin-top:0">레시피에 적힌 분쇄도</label>
    <textarea class="f" id="gc-text" rows="2" placeholder="예: 900㎛ ±80 또는 콤팍 PK100 다이얼 400">${esc(view.gc.text)}</textarea>
    <div id="gc-out">${grindResultHtml(view.gc.text)}</div>
    <div class="btns"><button data-act="gc-open" data-ctx="${ctx}">닫기</button><button class="btn-primary" data-act="gc-apply" data-ctx="${ctx}" id="gc-apply" ${gcClicks() ? '' : 'disabled'}>${gcLabel()}</button></div>
  </div>`;
}
const gcClicks = () => { const r = grindResult(readGrind(view.gc?.text)); return r ? clamp(r.clicks, FIELD.clicks.min, FIELD.clicks.max) : 0; };
const gcLabel = () => gcClicks() ? `${clicksDisp(gcClicks())}클릭 넣기` : '클릭 넣기';
function viewGrind() {
  const t = view.gtext || '';
  return `
    <h1><a href="#/" class="btn-ghost">‹</a>분쇄도 계산기</h1>
    <div class="card">
      <label class="f" style="margin-top:0">레시피에 적힌 분쇄도</label>
      <textarea class="f" id="grind-text" rows="3" placeholder="예: 콤팍 PK100 기준 다이얼 400 / 미크론 수치 900㎛ ±80">${esc(t)}</textarea>
      <div class="muted small">문구를 그대로 붙여 넣거나 900처럼 숫자만 적어도 돼요.</div>
    </div>
    <div class="card" id="grind-out">${grindResultHtml(t)}</div>
    <h2>클릭 → 미크론</h2>
    <div class="card"><div class="row"><input class="f" id="grind-rev" inputmode="decimal" placeholder="클릭 수" value="${esc(view.grev || '')}" style="flex:1"><span class="muted">클릭 ≈</span><b id="grind-rev-out" style="flex:1">${grindRevTxt(view.grev)}</b></div></div>
    <div class="muted small">지금 기준은 1클릭 ≈ ${r1(umPerClick() * grinder().micron / 30)}µm${state.settings.calib ? '(내 측정값)' : '(기본값)'}이에요. 그라인더마다 0점과 재는 방법이 달라 시작점으로 쓰고, 맛이 시거나 싱거우면 1~2클릭 가늘게, 쓰거나 떫으면 1~2클릭 굵게 맞추세요. <a href="#/settings">설정에서 내 그라인더로 보정 ›</a></div>`;
}
const grindRevTxt = v => { const c = parseFloat(String(v || '').replace(',', '.')); return c > 0 ? `${clicksToUm(clicksFromDisp(c))}µm` : '—'; };
const roastLabel = b => ROAST_LABEL[b.roast] + (b.roastKnown === false ? '(추정)' : '');

function fmtVal(k, v, rec) {
  const f = FIELD[k];
  if (k === 'clicks') return `${clicksDisp(v)}클릭`;
  if (k === 'ratio') return `1:${r1(v)}`;
  if (k === 'water') return `${water(rec)}g`;
  if (f && f.time) return fmtTime(v);
  return `${v}${f ? f.unit : ''}`;
}
// 물 붓기 띠: 붓는 양만큼 너비를 차지한다 (첫 칸은 뜸)
function pourBar(r) {
  return `<div class="pbar" role="img" aria-label="물 붓기 ${pourTxt(r)}">${pourPlan(r).map((g, i) => `<i class="pb${Math.min(i, 4)}" style="flex-grow:${g}">${g}</i>`).join('')}</div>`;
}
const factRow = (r, sv) => `<div class="facts">${sv === 'ice' ? '<span>:i-snowflake: <b>아이스</b></span>' : ''}<span>원두 <b>${r.dose}g</b></span><span>물 <b>${water(r)}g</b></span>${r.ice > 0 ? `<span>얼음 <b>${r.ice}g</b></span>` : ''}<span><b>${ratioTxt(r)}</b></span><span><b>${clicksDisp(r.clicks)}</b>클릭</span><span><b>${r.temp}°</b></span><span><b>${fmtTime(r.timeMin)}~${fmtTime(r.timeMax)}</b></span></div>`;
// 타이머 띠: 단계마다 걸리는 시간만큼 너비를 차지하고, 지난 만큼 차오른다
const timeStrip = (steps, r) => `<div class="tstrip" id="t-strip" aria-hidden="true">${steps.map((s, i) => { const d = Math.max(1, (steps[i + 1] ? steps[i + 1].at : r.timeMax) - s.at); return `<span data-at="${s.at}" data-d="${d}" class="tb${Math.min(i, 4)}" style="flex-grow:${d}"><i></i><em>${s.final ? '' : s.to + 'g'}</em></span>`; }).join('')}</div>`;
function summary(r) {
  return `${r.dose}g · ${water(r)}g (${ratioTxt(r)})${r.ice > 0 ? ` · 얼음 ${r.ice}g` : ''} · ${clicksDisp(r.clicks)}클릭 · ${r.temp}°C · 붓기 ${pourTxt(r)} · ${fmtTime(r.timeMin)}~${fmtTime(r.timeMax)}`;
}
function diffText(a, b) {
  const parts = [];
  for (const f of FIELDS) {
    if (f.virtual || a[f.k] === b[f.k]) continue;
    if (f.k === 'ratio' && r1(a.ratio) === r1(b.ratio)) continue;
    const lbl = f.sub && f.time ? `${f.label}(${f.sub})` : f.label;
    parts.push(`${lbl} ${fmtVal(f.k, a[f.k], a)}→${fmtVal(f.k, b[f.k], b)}`);
  }
  if (water(a) !== water(b) && a.ratio === b.ratio) parts.push(`물 ${water(a)}g→${water(b)}g`);
  if (JSON.stringify(a.pourAmts || null) !== JSON.stringify(b.pourAmts || null) && pourTxt(a) !== pourTxt(b)) parts.push(`붓기 ${pourTxt(a)}→${pourTxt(b)}`);
  if (grindSec(a) !== grindSec(b) && a.dose === b.dose) parts.push(`갈기 ${fmtTime(grindSec(a))}→${fmtTime(grindSec(b))}`);
  if ((a.ice || 0) !== (b.ice || 0)) parts.push(`얼음 ${a.ice ? a.ice + 'g' : '가득'}→${b.ice ? b.ice + 'g' : '가득'}`);
  if (patTxt(a) !== patTxt(b)) parts.push(`붓는 시각 ${patTxt(a) || '자동'}→${patTxt(b) || '자동'}`);
  for (const g of GEAR) if (gearVal(a, g.k) !== gearVal(b, g.k)) parts.push(`${g.label} ${gearVal(a, g.k) || '없음'}→${gearVal(b, g.k) || '없음'}`);
  if ((a.method || '') !== (b.method || '') || (a.grindNote || '') !== (b.grindNote || '')) parts.push('내리는 방법 메모');
  if (noteKey(a) !== noteKey(b)) parts.push('붓기 메모');
  return parts.join(', ');
}
const extraKey = r => JSON.stringify([r.ice || 0, patTxt(r), ...GEAR.map(g => gearVal(r, g.k)), r.method || '', r.grindNote || '', noteKey(r)]);
const sameRecipe = (a, b) => extraKey(a) === extraKey(b) && FIELDS.every(f => f.virtual || a[f.k] === b[f.k]) && pourTxt(a) === pourTxt(b) && grindPerG(a) === grindPerG(b);

// ───────── 상태 ─────────

let state = load();

function defaultState() {
  return { version: 1, stdVersion: STD_VERSION, settings: { grinderId: 'c40' }, standard: structuredClone(DEFAULT_STANDARD), beans: [], brews: [], notes: [], compares: [], cafes: [], memos: [], deleted: {} };
}
// 표준을 손대지 않고 옛 기본값 그대로 쓰던 경우에만 새 추천 표준으로 올림 (직접 고친 표준은 유지)
function upgradeStandard(s) {
  if ((s.stdVersion || 1) >= STD_VERSION) return s;
  const same = JSON.stringify(STD_ROASTS.map(r => s.standard?.[r])) === JSON.stringify(STD_ROASTS.map(r => STANDARD_PRESETS.strong[r]));
  return { ...s, stdVersion: STD_VERSION, standard: same ? presetStd('recommended') : s.standard, stdUpgraded: same };
}
function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const s = upgradeStandard(JSON.parse(raw)), d = defaultState();
      return { ...d, ...s, settings: { ...d.settings, ...s.settings }, standard: { ...d.standard, ...s.standard } };
    }
  } catch (e) { console.error(e); }
  return defaultState();
}
function save(touch = true) {
  if (touch) { state.updatedAt = Date.now(); stampChanges(); }
  localStorage.setItem(STORE_KEY, JSON.stringify(state));
  if (touch) scheduleSync();
}

// ───────── 변경 표시 (폰·웹 동시 사용 대비) ─────────
// 저장할 때마다 직전 저장본과 비교해 바뀐 원두·기록·노트에 mt(수정 시각)를, 지운 것은 deleted 에 시각을 남긴다.
// 동기화 때 같은 항목은 mt 가 늦은 쪽을 고르므로, 다른 기기에서 고친 다른 항목을 덮어쓰지 않는다.
const KINDS = ['beans', 'brews', 'notes', 'compares', 'cafes', 'memos'];
let snap = new Map(), cfgSnap = '';
const itemJson = x => { const { mt, ...rest } = x; return JSON.stringify(rest); };
const cfgJson = s => JSON.stringify([s.settings, s.standard, s.stdVersion]);
function resetSnap() {
  snap = new Map();
  for (const k of KINDS) for (const x of state[k] || []) snap.set(`${k}:${x.id}`, itemJson(x));
  cfgSnap = cfgJson(state);
}
function stampChanges() {
  const now = Date.now(), seen = new Set();
  state.deleted = state.deleted || {};
  for (const k of KINDS) {
    state[k] = state[k] || [];
    for (const x of state[k]) {
      const key = `${k}:${x.id}`, j = itemJson(x);
      seen.add(key);
      if (snap.get(key) !== j) { x.mt = now; snap.set(key, j); }
    }
  }
  for (const key of [...snap.keys()]) if (!seen.has(key)) { state.deleted[key] = now; snap.delete(key); }
  const c = cfgJson(state);
  if (c !== cfgSnap) { state.cfgAt = now; cfgSnap = c; }
}
resetSnap();

function stdFor(roast) {
  const s = state.standard;
  if (s[roast]) return s[roast];
  const [a, b] = roast === 'mlight' ? ['light', 'medium'] : ['medium', 'dark'];
  const out = {};
  for (const k of Object.keys(s[a])) out[k] = typeof s[a][k] === 'number' ? (s[a][k] + s[b][k]) / 2 : s[a][k];
  out.taste = roast === 'mlight' ? '산미와 단맛' : '단맛, 바디감';
  return out;
}
// 표준(범위) → 단일 목표 레시피 (범위의 가운데)
function recipeFromStd(roast, process = 'washed') {
  const s = stdFor(roast), p = PROCESS[process] || PROCESS.washed;
  return {
    dose: s.dose,
    ratio: Math.round((s.ratioMin + s.ratioMax)) / 2,
    clicks: Math.round((s.clicksMin + s.clicksMax) / 2) + p.clicks,
    temp: Math.round((s.tempMin + s.tempMax) / 2) + p.temp,
    bloomWater: Math.round(s.bloomWater / 5) * 5,
    bloomTime: Math.round(s.bloomTime / 5) * 5,
    pours: Math.round(s.pours),
    timeMin: Math.round(s.timeMin / 10) * 10,
    timeMax: Math.round(s.timeMax / 10) * 10,
  };
}

const beanById = id => state.beans.find(b => b.id === id);
function beanStats(id) {
  const list = state.brews.filter(x => x.beanId === id);
  const rated = list.filter(x => x.rating);
  return {
    count: list.length,
    avg: rated.length ? r1(rated.reduce((a, x) => a + x.rating, 0) / rated.length) : null,
    last: list.length ? Math.max(...list.map(x => x.at)) : 0,
  };
}

// ───────── 원두 상태 (로스팅 날짜로 자동, '다 마심'만 직접) ─────────
// 디개싱: 로스팅 직후 가스가 빠지는 기간 (밝은 로스팅일수록 길다) → 맛있을 때 → 오래된 원두
// [디개싱 끝나는 날, 맛있을 때 마지막 날] (로스팅 후 일수)
const AGE_RANGE = { light: [7, 35], mlight: [6, 32], medium: [5, 28], mdark: [4, 25], dark: [3, 21] };
const STATUS = {
  rest:   { label: '디개싱 중',   ico: ':i-plant:', desc: '로스팅 직후 가스가 빠지는 중이에요' },
  peak:   { label: '맛있을 때',   ico: ':i-sparkle:', desc: '맛이 가장 좋은 시기예요' },
  old:    { label: '오래된 원두', ico: ':i-leaf:', desc: '향이 약해지기 시작했어요' },
  nodate: { label: '날짜 모름',   ico: ':i-question:', desc: '로스팅 날짜를 넣으면 상태가 자동으로 바뀌어요' },
  done:   { label: '다 마심',     ico: ':i-check-circle:', desc: '다 마셔서 보관한 원두' },
};
const STATUS_ORDER = ['peak', 'rest', 'old', 'nodate', 'done'];
function beanStatus(b) {
  if (b.archived) return 'done';
  const d = daysSince(b.roastDate);
  if (d == null || d < 0) return 'nodate';
  const [rest, peak] = AGE_RANGE[b.roast] || AGE_RANGE.medium;
  return d < rest ? 'rest' : d <= peak ? 'peak' : 'old';
}
// 상태 옆에 붙는 짧은 설명 (D+일수 · 다음 상태까지)
function statusSub(b) {
  const st = beanStatus(b), d = daysSince(b.roastDate);
  const [rest, peak] = AGE_RANGE[b.roast] || AGE_RANGE.medium;
  if (st === 'rest') return `D+${d} · ${rest - d}일 뒤 맛있을 때`;
  if (st === 'peak') return `D+${d} · ${peak - d + 1}일 남음`;
  if (st === 'old') return `D+${d}`;
  return '';
}
const statusChip = b => { const st = beanStatus(b), s = STATUS[st], sub = statusSub(b); return `<span class="chip st-${st}">${s.ico} ${s.label}${sub ? ` · ${sub}` : ''}</span>`; };

// 추출 화면의 붓기 단계: 지난번에 체크한 원인의 주의 문구를 해당 단계에 붙인다
function brewSteps(s) {
  const b = s.src.type === 'bean' ? beanById(s.src.id) : null;
  return buildSteps(s.recipe).map((x, i) => ({ ...x, care: careText(b, x.final ? 'end' : i ? 'pour' : 'bloom'), first: i < 2 || x.final }));
}

// 로스팅 경과일 안내 (추출 화면)
function ageHint(bean) {
  const d = daysSince(bean.roastDate), st = beanStatus(bean);
  if (st === 'nodate' || st === 'done') return '';
  const [rest] = AGE_RANGE[bean.roast] || AGE_RANGE.medium;
  if (st === 'rest') return `:i-plant: 디개싱 중 (로스팅 ${d}일차) — 가스가 많아 뜸이 크게 부풀고 맛이 들쭉날쭉할 수 있어요. 뜸 시간 +10초를 고려하세요. ${rest - d}일 뒤부터 맛이 안정돼요.`;
  if (st === 'peak') return d <= 21 ? `:i-sparkle: 맛있을 때 (로스팅 ${d}일차) — 맛이 가장 좋은 시기예요.` : `:i-sparkle: 맛있을 때 (로스팅 ${d}일차) — 향이 조금씩 약해져요. 1클릭 곱게, 온도 +1°C를 고려하세요.`;
  return `:i-leaf: 오래된 원두 (로스팅 ${d}일차) — 1~2클릭 곱게, 온도 +1~2°C로 추출을 높여 보세요.`;
}

// 붓기 일정 생성: 뜸 → n회 균등 분할 → 드로다운
function buildSteps(r) {
  const W = water(r), plan = pourPlan(r), n = plan.length - 1;
  const gap = pourGap(r), ats = pourTimes(r);
  const steps = [{ at: 0, to: plan[0], title: '뜸 들이기', note: pourNote(r, 0), desc: `${plan[0]}g 붓고 ${r.bloomTime}초 기다리기` }];
  let to = plan[0];
  for (let i = 1; i <= n; i++) {
    to += plan[i];
    steps.push({ at: ats[i - 1], to, title: `${i + 1}차 붓기`, note: pourNote(r, i), desc: `${plan[i]}g 부어 누적 ${to}g까지${pourNote(r, i) ? '' : ' · 가운데부터 원을 그리며'}` });
  }
  const lastAt = steps[steps.length - 1].at;
  steps.push({ at: lastAt + Math.max(15, Math.round(gap * 0.6)), to: W, title: '드로다운', desc: `물이 다 빠지면 완료 (목표 ${fmtTime(r.timeMin)}~${fmtTime(r.timeMax)})`, final: true });
  return steps;
}

// 맛 평가 → 보정 제안
// balance: -2(많이 시다)~+2(많이 쓰다), strength: -2(많이 연하다)~+2(많이 진하다)
function suggest(r, fb) {
  const out = [];
  const t = fb.time, long = t && t > r.timeMax + 15, short = t && t < r.timeMin - 15;
  const b = fb.balance, s = fb.strength;
  if (b < 0) {
    if (long) out.push({ k: 'temp', d: b <= -2 ? 2 : 1, on: true, why: '신맛이 나는데 추출 시간은 이미 길어요 → 분쇄 대신 물 온도를 올립니다' });
    else {
      out.push({ k: 'clicks', d: b, on: true, why: '신맛·밍밍한 끝맛(과소추출) → 더 곱게 갈아 추출을 높입니다' });
      if (b <= -2) out.push({ k: 'temp', d: 1, on: false, why: '신맛이 강하면 온도도 1°C 올려 보세요' });
    }
  } else if (b > 0) {
    if (short) out.push({ k: 'temp', d: b >= 2 ? -2 : -1, on: true, why: '쓴맛이 나는데 추출은 빨라요 → 분쇄 대신 물 온도를 낮춥니다' });
    else {
      out.push({ k: 'clicks', d: b, on: true, why: '쓴맛·떫음(과다추출) → 더 굵게 갈아 추출을 낮춥니다' });
      if (b >= 2) out.push({ k: 'temp', d: -1, on: false, why: '쓴맛이 강하면 온도도 1°C 낮춰 보세요' });
    }
  } else {
    if (long) out.push({ k: 'clicks', d: 1, on: false, why: '맛은 괜찮지만 목표보다 느려요. 시간을 맞추려면 1클릭 굵게' });
    if (short) out.push({ k: 'clicks', d: -1, on: false, why: '맛은 괜찮지만 목표보다 빨라요. 시간을 맞추려면 1클릭 곱게' });
  }
  if (s < 0) out.push({ k: 'ratio', d: 0.5 * s, on: true, why: '연하다 → 물을 줄여 더 진하게' });
  if (s > 0) out.push({ k: 'ratio', d: 0.5 * s, on: true, why: '진하다 → 물을 늘려 더 연하게' });
  return out;
}
function applyDelta(rec, k, d) {
  const f = FIELD[k];
  rec[k] = r1(clamp(rec[k] + d, f.min, f.max));
}

// ───────── 맛 체크리스트 → 레시피 조정 추천 ─────────
// ex: under(덜 추출) / over(과하게 추출) / weak(묽음) / strong(진함) / aroma(향)
const FLAWS = [
  { k: 'sour',       label: '날카로운 신맛',  sub: '침이 고이고 혀끝이 찌릿함',   ex: 'under', w: 1 },
  { k: 'salty',      label: '짠맛',          sub: '짭짤하고 끝맛이 비어 있음',    ex: 'under', w: 2 },
  { k: 'nosweet',    label: '단맛 부족',      sub: '맛이 얇고 단맛이 안 느껴짐',   ex: 'under', w: 1 },
  { k: 'flat',       label: '밍밍한 맛',      sub: '물 탄 듯 묽고 끝맛이 짧음',    ex: 'weak' },
  { k: 'noaroma',    label: '향이 약함',      sub: '향미 노트가 잘 안 느껴짐',     ex: 'aroma' },
  { k: 'bitter',     label: '쓴 맛',          sub: '탄 듯한 쓴맛이 남음',          ex: 'over', w: 1 },
  { k: 'astringent', label: '떫은 맛',        sub: '입안이 마르고 조이는 느낌',     ex: 'over', w: 1 },
  { k: 'muddy',      label: '텁텁한 맛',      sub: '탁하고 뒷맛이 무겁게 깔림',     ex: 'over', w: 1 },
  { k: 'strong',     label: '너무 진함',      sub: '무겁고 부담스러운 농도',       ex: 'strong' },
];
const FLAW = Object.fromEntries(FLAWS.map(f => [f.k, f]));
const flawText = ks => ks.map(k => FLAW[k]?.label).filter(Boolean).join(', ');
// 맛별 설명 (맛을 누르면 체크리스트 위에 나옴)
const FLAW_ABOUT = {
  sour: '커피 성분이 덜 우러났을 때 나는 맛이에요. 신맛은 먼저 나오고 단맛은 나중에 나오는데, 단맛이 나오기 전에 추출이 끝난 거예요. 과일처럼 달콤한 산미라면 원두의 특징이라 고치지 않아도 돼요.',
  salty: '신맛보다 더 많이 덜 우러났을 때 나기 쉬운 맛이에요. 물이 가루와 충분히 만나지 못했는지 살펴보세요.',
  nosweet: '추출이 조금 일찍 끝나 단맛이 다 나오지 못한 상태예요. 신맛이 함께 나면 덜 우러난 것이 거의 맞아요.',
  flat: '원두에 비해 물이 많거나, 물이 가루를 거치지 않고 빠져나간 상태예요.',
  noaroma: '향이 이미 날아갔거나, 물이 향을 충분히 녹이지 못한 상태예요.',
  bitter: '커피 성분이 너무 많이 우러났을 때 나는 맛이에요. 쓴맛은 추출 뒤쪽에 많이 나와요. 진하게 볶은 원두라면 어느 정도의 쓴맛은 원래 있어요.',
  astringent: '지나치게 우러났거나, 물이 한쪽으로만 몰려 그 부분만 많이 우러났을 때 나는 느낌이에요. 가루가 심하게 뒤섞여도 생겨요.',
  muddy: '고운 가루가 커피에 섞이거나 필터를 막았을 때 생기는 느낌이에요.',
  strong: '물에 비해 원두가 많거나, 커피가 다 내려오기 전에 멈춘 상태예요. 쓴맛과는 달라서 물을 조금 타면 괜찮아져요.',
};
// 맛별 원인 체크리스트: t 이번에 이렇게 내렸다 → next 다음 추출 주의 문구, at 주의 문구가 나올 단계, f 이 원인이 나오는 맛
const CAUSES = [
  // 물
  { k: 'tempLow',   t: '물 온도가 낮았다', next: '붓기 직전에 물 온도를 확인하세요', at: 'prep', f: ['sour', 'salty', 'nosweet', 'flat', 'noaroma'] },
  { k: 'tempHigh',  t: '물 온도가 높았다', next: '끓은 물을 목표 온도까지 식힌 뒤 부으세요', at: 'prep', f: ['bitter', 'astringent', 'muddy'] },
  { k: 'cooled',    t: '내리는 동안 주전자 물이 식었다', next: '물을 넉넉히 끓이고, 붓는 사이에는 주전자를 보온해 두세요', at: 'prep', f: ['sour', 'salty', 'nosweet'] },
  { k: 'noHeat',    t: '드리퍼·서버를 예열하지 않았다', next: '드리퍼와 서버를 뜨거운 물로 먼저 데우세요', at: 'prep', f: ['sour', 'nosweet', 'noaroma'] },
  // 원두·갈기
  { k: 'coarse',    t: '레시피보다 굵게 갈았다', next: '갈기 전에 클릭 수를 0점부터 다시 세세요', at: 'grind', f: ['sour', 'salty', 'nosweet', 'flat'] },
  { k: 'fine',      t: '레시피보다 곱게 갈았다', next: '갈기 전에 클릭 수를 0점부터 다시 세세요', at: 'grind', f: ['bitter', 'astringent', 'muddy', 'strong'] },
  { k: 'grindFast', t: '원두를 빠르게 갈았다', next: '힘을 빼고 일정한 속도로 천천히 가세요', at: 'grind', f: ['sour', 'bitter', 'astringent', 'muddy'] },
  { k: 'fines',     t: '고운 가루(미분)가 많았다', next: '갈고 나서 체로 미분을 가볍게 털어 내세요', at: 'grind', f: ['bitter', 'astringent', 'muddy'] },
  { k: 'doseLess',  t: '원두가 적었다', next: '갈고 난 뒤 원두 무게를 한 번 더 재세요', at: 'grind', f: ['flat'] },
  { k: 'doseMore',  t: '원두가 많았다', next: '갈기 전에 원두 무게를 다시 재세요', at: 'grind', f: ['strong'] },
  { k: 'waited',    t: '갈아 놓고 10분 넘게 두었다', next: '물을 먼저 준비하고, 갈자마자 내리세요', at: 'grind', f: ['noaroma', 'flat'] },
  { k: 'beanNew',   t: '볶은 지 며칠 안 된 원두다', next: '뜸을 10초 더 들이거나 며칠 더 두었다가 내리세요', at: 'bloom', f: ['sour', 'salty', 'nosweet'] },
  { k: 'beanOld',   t: '오래된 원두다', next: '향이 많이 빠진 원두예요. 새 원두와 비교해 보세요', at: 'grind', f: ['noaroma', 'flat', 'nosweet'] },
  // 준비
  { k: 'noRinse',   t: '필터를 헹구지 않았다', next: '필터를 뜨거운 물로 충분히 헹구세요', at: 'prep', f: ['muddy', 'noaroma'] },
  // 뜸
  { k: 'bloomShort', t: '뜸 시간이 짧았다', next: '타이머가 울릴 때까지 다음 물을 기다리세요', at: 'bloom', f: ['sour', 'salty', 'nosweet'] },
  { k: 'bloomDry',  t: '뜸 들일 때 마른 가루가 남았다', next: '뜸 물을 부은 뒤 드리퍼를 살짝 돌려 가루를 모두 적시세요', at: 'bloom', f: ['sour', 'salty', 'nosweet', 'flat', 'bitter'] },
  // 붓기
  { k: 'high',      t: '높은 곳에서 부었다', next: '주전자 입구를 수면에서 5cm 정도로 낮춰 부으세요', at: 'pour', f: ['bitter', 'astringent', 'muddy'] },
  { k: 'low',       t: '너무 낮은 곳에서 부었다', next: '물줄기가 끊기지 않을 만큼만 조금 높여 부으세요', at: 'pour', f: ['sour', 'flat'] },
  { k: 'center',    t: '센터푸어로만 내렸다', next: '가운데에서 작은 원으로 넓혔다가 다시 가운데로 돌아오세요', at: 'pour', f: ['sour', 'salty', 'nosweet', 'flat'] },
  { k: 'circle',    t: '서클푸어로만 내렸다', next: '마지막 붓기는 가운데로만 조용히 부으세요', at: 'pour', f: ['bitter', 'astringent', 'strong'] },
  { k: 'wall',      t: '드리퍼 벽(필터)에 물을 부었다', next: '벽에서 1cm 안쪽까지만 원을 그리세요', at: 'pour', f: ['sour', 'flat', 'nosweet', 'astringent'] },
  { k: 'side',      t: '물이 한쪽으로 몰렸다', next: '드리퍼를 위에서 내려다보며 한가운데를 기준으로 부으세요', at: 'pour', f: ['sour', 'salty', 'bitter', 'astringent'] },
  { k: 'thick',     t: '물줄기가 굵고 빨랐다', next: '물줄기를 가늘게 유지하세요 (1초에 4~5g)', at: 'pour', f: ['sour', 'salty', 'nosweet', 'flat', 'astringent'] },
  { k: 'thin',      t: '물줄기가 가늘고 느렸다', next: '물줄기를 조금 굵게 해서 정해진 시간 안에 부으세요', at: 'pour', f: ['bitter', 'strong'] },
  { k: 'few',       t: '레시피보다 적게 나눠 부었다', next: '붓기 일정의 횟수대로 나눠 부으세요', at: 'pour', f: ['sour', 'nosweet'] },
  { k: 'many',      t: '레시피보다 많이 나눠 부었다', next: '붓기 일정의 횟수를 넘기지 마세요', at: 'pour', f: ['bitter', 'astringent', 'muddy'] },
  { k: 'waterMore', t: '물을 많이 부었다', next: '목표보다 5g 앞에서 물줄기를 멈추세요', at: 'pour', f: ['flat'] },
  { k: 'waterLess', t: '물을 적게 부었다', next: '마지막 붓기에서 저울의 목표 숫자까지 채우세요', at: 'pour', f: ['strong'] },
  // 마무리
  { k: 'swirl',     t: '드리퍼를 세게 돌리거나 저었다', next: '젓지 말고 한 번만 부드럽게 돌리세요', at: 'end', f: ['bitter', 'astringent', 'muddy'] },
  { k: 'drainFast', t: '물이 빨리 빠졌다', next: '물줄기를 가늘게 하고, 또 빠르면 1클릭 곱게 가세요', at: 'pour', f: ['sour', 'salty', 'nosweet', 'flat'] },
  { k: 'drainSlow', t: '물이 느리게 빠지거나 막혔다', next: '미분을 털고, 또 느리면 1클릭 굵게 가세요', at: 'grind', f: ['bitter', 'astringent', 'muddy', 'strong'] },
  { k: 'lastDrop',  t: '마지막 방울까지 다 받았다', next: '목표 시간이 되면 물이 조금 남아도 드리퍼를 빼세요', at: 'end', f: ['bitter', 'astringent'] },
  { k: 'early',     t: '드리퍼를 일찍 뺐다', next: '물이 거의 다 빠질 때까지 기다리세요', at: 'end', f: ['sour', 'salty', 'strong'] },
  { k: 'noMix',     t: '서버를 섞지 않고 따랐다', next: '따르기 전에 서버를 두세 번 돌려 섞으세요', at: 'end', f: ['strong', 'flat'] },
];
const CAUSE = Object.fromEntries(CAUSES.map(c => [c.k, c]));
function flawScore(flaws) {
  const ex = e => flaws.some(k => FLAW[k]?.ex === e);
  return { balance: ex('under') && !ex('over') ? -1 : ex('over') && !ex('under') ? 1 : 0, strength: ex('weak') && !ex('strong') ? -1 : ex('strong') && !ex('weak') ? 1 : 0 };
}
const causesOf = (ks, flaws) => CAUSES.filter(c => (ks || []).includes(c.k) && (!flaws || c.f.some(k => flaws.includes(k))));
const TUNE_CAP = { clicks: 2, temp: 2, ratio: 1, bloomWater: 10, bloomTime: 10, pours: 1 };

// flaws: 고른 항목 키 배열, time: 실제 추출 시간(초, 없으면 0)
// 반환: { sugs: [{k, d, on, why}], tips: [문장] } — 같은 항목은 하나로 합침
function tuneSuggest(r, flaws, time) {
  const has = k => flaws.includes(k);
  const names = ex => FLAWS.filter(f => f.ex === ex && has(f.k)).map(f => f.label);
  const under = FLAWS.reduce((a, f) => a + (f.ex === 'under' && has(f.k) ? f.w : 0), 0);
  const over = FLAWS.reduce((a, f) => a + (f.ex === 'over' && has(f.k) ? f.w : 0), 0);
  const long = time && time > r.timeMax + 15, short = time && time < r.timeMin - 15;
  const map = new Map(), tips = [];
  const add = (k, d, on, why) => {
    const x = map.get(k);
    if (!x) { map.set(k, { k, d, on, why: [why] }); return; }
    x.d += d; x.on = x.on || on; x.why.push(why);
  };

  if (under && over) {
    // 신맛 계열과 쓴맛 계열이 함께 → 분쇄는 그대로, 고르게 적시는 쪽으로
    add('bloomWater', 5, true, `${[...names('under'), ...names('over')].join('·')}이 함께 나요 → 고르게 추출되지 않은 신호(물길이 생김). 분쇄는 그대로 두고 뜸 물을 늘려 가루 전체를 먼저 적십니다`);
    add('bloomTime', 5, false, '뜸을 조금 더 길게 두면 가스가 빠져 물이 고르게 스며들어요');
    tips.push('붓기: 가운데부터 작은 원으로 일정하게, 드리퍼 벽에 직접 붓지 않기. 마지막에 드리퍼를 살짝 돌려 바닥을 평평하게.');
  } else if (under) {
    const why = `${names('under').join('·')} = 덜 추출된 맛`;
    if (long) add('temp', Math.min(2, under), true, `${why}인데 추출 시간은 이미 길어요 → 분쇄 대신 물 온도를 올립니다`);
    else {
      add('clicks', -Math.min(2, under), true, `${why} → 더 곱게 갈아 성분을 더 끌어냅니다`);
      add('temp', 1, under >= 2, '온도도 1°C 올리면 단맛이 더 잘 나와요');
    }
  } else if (over) {
    const why = `${names('over').join('·')} = 과하게 추출된 맛`;
    if (short) add('temp', -Math.min(2, over), true, `${why}인데 추출은 빨라요 → 분쇄 대신 물 온도를 낮춥니다`);
    else {
      add('clicks', Math.min(2, over), true, `${why} → 더 굵게 갈아 추출을 줄입니다`);
      add('temp', -1, over >= 2, '온도도 1°C 낮추면 쓴 성분이 덜 나와요');
    }
    if (has('astringent')) {
      if (r.pours > 1) add('pours', -1, false, '떫은맛은 물을 여러 번 세게 부어 가루가 휘저어질 때도 나요 → 붓기 횟수를 1회 줄입니다');
      tips.push('떫은 맛: 물줄기를 가늘고 낮게, 마지막 붓기 후 드리퍼를 흔들지 않기.');
    }
    if (has('muddy')) tips.push('텁텁한 맛: 분쇄 후 체망으로 미분을 털어 내거나, 종이 필터를 뜨거운 물로 충분히 헹구세요.');
  }

  if (has('flat') && !has('strong')) {
    add('ratio', -1, true, '밍밍함 = 물이 많아 묽음 → 물을 줄여 진하게 합니다');
    if (!under && !over && !long) add('clicks', -1, false, '끝맛까지 짧다면 1클릭 곱게 갈아 추출도 조금 높여 보세요');
  }
  if (has('strong') && !has('flat')) add('ratio', 1, true, '너무 진함 → 물을 늘려 연하게 합니다');
  if (has('muddy') && !has('flat') && !has('strong')) add('ratio', 0.5, false, '뒷맛이 무겁게 깔리면 물을 조금 늘려 가볍게 해 보세요');
  if (has('flat') && has('strong')) tips.push('밍밍함과 진함을 같이 골랐어요. 농도(비율)는 그대로 두고 맛 항목부터 맞춰 보세요.');

  if (has('noaroma')) {
    if (over) tips.push('향이 약한데 과한 추출 맛도 나요 → 온도는 올리지 않았어요. 원두가 오래됐다면 새 원두가 가장 효과적이에요.');
    else add('temp', 1, true, '향이 약함 → 물 온도를 1°C 올려 향 성분을 더 끌어냅니다');
  }

  const sugs = [...map.values()].map(x => {
    const cap = TUNE_CAP[x.k] ?? Infinity;
    return { k: x.k, d: clamp(r1(x.d), -cap, cap), on: x.on, why: x.why.join(' / ') };
  }).filter(x => x.d !== 0);
  return { sugs, tips };
}

// 체크리스트 상태 t = { flaws, sugOn, sugKey, manual, computed, edit }
// from: 조정 전 레시피, time: 실제 추출 시간 → 추천안(computed)에 직접 고친 값(manual)을 덮어 edit 를 만든다
function newTune() { return { flaws: [], causes: [], open: '', both: false, sugOn: [], sugKey: '', manual: {}, computed: null, edit: null }; }
// mistake: 이번 추출을 레시피와 다르게 내렸으면 추천 조정을 기본으로 꺼 둔다 (맛이 아쉬운 게 레시피 탓이 아닐 수 있음)
// 원인을 체크했으면 내리는 방법부터 고치도록 레시피 추천은 내지 않는다 ('레시피도 함께 고치기'를 켜면 추천)
function tuneRefresh(t, from, time, mistake = false) {
  const picked = causesOf(t.causes, t.flaws).length > 0, both = picked && t.both;
  const res = picked && !both ? { sugs: [], tips: [] } : tuneSuggest(from, t.flaws, time);
  const key = JSON.stringify([t.flaws, time, from, mistake, picked, both]);
  if (t.sugKey !== key) { t.sugKey = key; t.sugOn = res.sugs.map(x => x.on && (both || !mistake)); }
  const out = { ...from };
  res.sugs.forEach((x, i) => { if (t.sugOn[i]) applyDelta(out, x.k, x.d); });
  if (out.timeMin > out.timeMax) out.timeMax = out.timeMin;
  t.computed = out;
  t.edit = { ...out, ...t.manual };
  return res;
}
// 편집기에서 직접 고친 값만 manual 에 남김 (추천안과 같아지면 지움)
function tuneKeepManual(t) {
  for (const f of FIELDS) {
    if (f.virtual) continue;
    if (t.edit[f.k] !== t.computed[f.k]) t.manual[f.k] = t.edit[f.k]; else delete t.manual[f.k];
  }
  for (const k of ['pourAmts', 'grindPerG', 'ice', 'pourAt', 'pourNotes']) {
    if (JSON.stringify(t.edit[k] ?? null) !== JSON.stringify(t.computed[k] ?? null)) t.manual[k] = t.edit[k]; else delete t.manual[k];
  }
}
function tuneChecklistHtml(t) {
  return `<div class="flaws">${FLAWS.map(f => {
    const on = t.flaws.includes(f.k), open = on && t.open === f.k, n = causesOf(t.causes, [f.k]).length;
    return `<button data-act="flaw" data-k="${f.k}" aria-pressed="${on}" aria-expanded="${open}" class="flaw f-${f.ex}${on ? ' on' : ''}"><b>${on ? '☑' : '☐'} ${f.label}</b><small>${on && !open ? `<span class="flaw-n">원인 ${n}개 체크 · 다시 보기</span>` : f.sub}</small></button>${open ? flawWhyHtml(t, f) : ''}`;
  }).join('')}</div>`;
}
// 고른 맛의 설명 + 원인 체크리스트 (누른 자리에서 열림)
function flawWhyHtml(t, f) {
  return `<div class="flaw-why"><b>${f.label}: 왜 그럴까요?</b><p>${FLAW_ABOUT[f.k]}</p>
    <b>이번에 이렇게 내리지 않았나요?</b><div class="muted small">이런 때 나타나기 쉬워요. 해당하는 것을 모두 체크하세요.</div>
    ${CAUSES.filter(c => c.f.includes(f.k)).map(c => `<label class="cause-row"><input type="checkbox" data-act="cause" data-k="${c.k}" ${t.causes.includes(c.k) ? 'checked' : ''}><span>${c.t}</span></label>`).join('')}
    <div class="btns"><button data-act="flaw-off" data-k="${f.k}">선택 취소</button><button class="btn-primary" data-act="flaw-done">다 골랐어요</button></div></div>`;
}
// 수정안 위쪽: 이번에 이렇게 내렸다 → 다음에는 이렇게
const planFixHtml = list => list.map(c => `<div class="plan-fix"><div class="muted small">이번: ${c.t}</div><b>다음: ${c.next}</b></div>`).join('');
function tuneFixHtml(t) {
  const list = causesOf(t.causes, t.flaws);
  if (!t.flaws.length) return '';
  if (!list.length) return '<div class="muted small">체크한 원인이 없어서 레시피 값을 고쳐요.</div>';
  return `${planFixHtml(list)}
    <label class="sug"><input type="checkbox" data-act="tune-both" ${t.both ? 'checked' : ''}><span><b>레시피도 함께 고치기</b><small>${t.both ? '위 내용과 함께 아래 값도 바꿔요' : '지금은 내리는 방법만 고치고 레시피 값은 그대로 둬요'}</small></span></label>`;
}
// 다음 추출 화면의 주의 문구 (bean.care = { at, flaws, causes }, 다음 노트를 저장하면 새로 바뀜)
function makeCare(t, brewId) {
  const list = t ? causesOf(t.causes, t.flaws) : [];
  return list.length ? { at: Date.now(), flaws: [...t.flaws], causes: list.map(c => c.k), ...(brewId ? { brewId } : {}) } : null;
}
const careFrom = (b, x) => !!b?.care && (b.care.brewId ? b.care.brewId === x.id : Math.abs(b.care.at - x.at) < 5000);   // 이 추출에서 나온 주의 문구인가
function setCare(b, t, brewId) { const c = makeCare(t, brewId); if (c) b.care = c; else delete b.care; }
const careOf = b => b?.care ? causesOf(b.care.causes) : [];
const careText = (b, at) => careOf(b).filter(c => c.at === at).map(c => `:i-warning: ${c.next}`).join('\n');
const careLine = text => text ? `<span class="care-line">${esc(text)}</span>` : '';
function careBoxHtml(b) {
  const list = careOf(b);
  return !list.length ? '' : `<div class="carebox"><div class="row"><b class="grow">:i-warning: 지난번 ${esc(flawText(b.care.flaws || []))} · 이번엔 이렇게</b><button class="btn-ghost small" data-act="care-off" data-id="${b.id}">지우기</button></div>
    <ul>${list.map(c => `<li>${c.next}</li>`).join('')}</ul></div>`;
}
function tunePanelHtml(t, res, cur) {
  const manualKeys = Object.keys(t.manual);
  const picked = causesOf(t.causes, t.flaws).length > 0;
  return `
    ${tuneFixHtml(t)}
    ${picked && !t.both ? '' : !t.flaws.length ? '<div class="muted small">위에서 아쉬운 맛을 고르면 원인 체크리스트와 수정안이 나타나요. 바꿀 값을 정해 두었다면 아래에서 바로 고쳐도 돼요.</div>' : res.sugs.length ? res.sugs.map((x, i) => {
      const after = { ...cur }; applyDelta(after, x.k, x.d);
      return `<label class="sug"><input type="checkbox" data-act="tune-sug" data-i="${i}" ${t.sugOn[i] ? 'checked' : ''}><span><b>${FIELD[x.k].label} ${fmtVal(x.k, cur[x.k], cur)} → ${fmtVal(x.k, after[x.k], after)}${x.k === 'ratio' ? ` (물 ${water(cur)}→${water(after)}g)` : x.k === 'clicks' ? ` (≈${clicksToUm(cur.clicks)}→${clicksToUm(after.clicks)}µm)` : ''}</b><small>${esc(x.why)}</small></span></label>`;
    }).join('') : '<div class="muted small">레시피 숫자보다 붓는 방법을 먼저 바꿔 보세요.</div>'}
    ${res.tips.map(tip => `<div class="hint">${esc(tip)}</div>`).join('')}
    ${t.sugOn.filter(Boolean).length > 2 ? '<div class="hint">한 번에 한두 가지만 바꿔야 어떤 변화가 효과였는지 알 수 있어요.</div>' : ''}
    <details class="tune-ed" ${t.edOpen ? 'open' : ''}><summary>${t.flaws.length ? '추천안 직접 고치기' : '직접 조정하기'}${manualKeys.length ? ` (${manualKeys.length}개 고침)` : ''}</summary>
      <div class="muted small" style="margin:4px 0 6px">테두리가 칠해진 칸이 지금 레시피와 달라지는 값이에요.</div>
      ${editorHtml('tune', t.edit, cur)}
      ${manualKeys.length ? `<div class="btns"><button data-act="tune-unmanual">${t.flaws.length ? '추천안대로' : '처음대로'} 되돌리기</button></div>` : ''}
    </details>
    <div id="tune-next" class="hint${sameRecipe(t.edit, cur) ? '' : ' good'}">${sameRecipe(t.edit, cur) ? '레시피 값은 그대로예요.' : `다음 레시피: ${esc(diffText(cur, t.edit))}`}</div>`;
}

// ───────── 로딩: 돌아가는 커피 원두 ─────────
const BEAN_SVG = '<svg class="bean" viewBox="0 0 64 64" aria-hidden="true"><g transform="rotate(-28 32 32)"><ellipse cx="32" cy="32" rx="19" ry="26" class="bean-body"/><ellipse cx="25" cy="21" rx="6" ry="10" class="bean-gloss"/><path d="M33 7c-9 9-1 17-1 25s-8 16 1 25" class="bean-line"/></g></svg>';
const loaderHtml = text => `<div class="bean-loader" role="status"><div class="bean-hop">${BEAN_SVG}</div><div class="bean-shadow"></div><div class="bean-text">${esc(text)}</div></div>`;
// 화면 전체를 덮는 로딩 (로그인 직후 서버에서 내 기록을 받을 때)
function showLoading(text) { const el = $('#loading'); el.querySelector('.bean-text').textContent = text; el.hidden = false; }
function hideLoading() { $('#loading').hidden = true; }

// ───────── 알림·진동·화면 유지 ─────────

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), 2600);
}
function buzz(ms = 250) {
  try { const H = window.Capacitor?.Plugins?.Haptics; if (H) { H.vibrate({ duration: ms }); return; } } catch (e) {}
  try { navigator.vibrate?.(ms); } catch (e) {}
}
let audioCtx = null;
function beep(freq = 880, ms = 160) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = freq; o.connect(g); g.connect(audioCtx.destination);
    g.gain.setValueAtTime(0.25, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + ms / 1000);
    o.start(); o.stop(audioCtx.currentTime + ms / 1000);
  } catch (e) {}
}
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && !wakeLock && 'wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) {}
}

// ───────── 레시피 편집기 (공용) ─────────

// ctx: 'form'(원두 등록·편집 = 기본 레시피), 'tune'(레시피 수정), 'brew'(이번 추출만), 'std'(표준 추출)
function editorHtml(ctx, rec, base) {
  return FIELDS.map(f => {
    if (f.k === 'pours') return '';
    if (f.k === 'bloomWater') return pourEditorHtml(ctx, rec, base);
    return fieldRowHtml(ctx, rec, base, f) + (f.k === 'clicks' ? grindRowHtml(ctx, rec, base) : f.k === 'water' && (rec.ice > 0 || ctxServe(ctx) === 'ice') ? iceRowHtml(ctx, rec, base) : '');
  }).join('');
}
function iceRowHtml(ctx, rec, base) {
  return `<div class="ed-row${base && (base.ice || 0) !== (rec.ice || 0) ? ' changed' : ''}">
      <div class="lbl">:i-snowflake: 얼음<small>${rec.ice > 0 ? '서버에 담는 양' : '0 = 잔에 가득 (재지 않음)'}</small></div>
      <button data-act="ed-step" data-ctx="${ctx}" data-k="ice" data-dir="-1">−</button>
      <input data-ed="${ctx}" data-k="ice" value="${rec.ice || 0}" inputmode="numeric">
      <button data-act="ed-step" data-ctx="${ctx}" data-k="ice" data-dir="1">+</button>
      <span class="unit">g</span>
    </div>`;
}
function grindRowHtml(ctx, rec, base) {
  const changed = base && grindSec(rec) !== grindSec(base);
  return `<div class="ed-row${changed ? ' changed' : ''}">
      <div class="lbl">원두 갈기<small>1g당 ${r1(grindPerG(rec))}초 · 원두량에 맞춰 바뀜</small></div>
      <button data-act="ed-step" data-ctx="${ctx}" data-k="grind" data-dir="-1">−</button>
      <input data-ed="${ctx}" data-k="grind" value="${fmtTime(grindSec(rec))}" inputmode="text">
      <button data-act="ed-step" data-ctx="${ctx}" data-k="grind" data-dir="1">+</button>
      <span class="unit"></span>
    </div>`;
}
// 물 붓기: 뜸 물 포함 칸마다 g. 칸을 바꾸면 합계(=전체 물)와 비율이 같이 바뀐다.
function pourEditorHtml(ctx, rec, base) {
  const plan = pourPlan(rec), bp = base && pourPlan(base), ats = pourTimes(rec), own = patOf(rec);
  let acc = 0;
  return `<div class="pour-box">
    <div class="pour-head"><div class="grow"><b>물 붓기</b> <span class="muted small">뜸 포함 ${plan.length}번 · 합계 ${water(rec)}g</span></div>
      <button class="btn-sm" data-act="pour-count" data-ctx="${ctx}" data-dir="-1" ${rec.pours <= FIELD.pours.min ? 'disabled' : ''}>− 1번</button>
      <button class="btn-sm" data-act="pour-count" data-ctx="${ctx}" data-dir="1" ${rec.pours >= FIELD.pours.max ? 'disabled' : ''}>+ 1번</button></div>
    ${pourModeHtml()}
    ${plan.map((v, i) => {
      acc += v;
      const cum = pourCum(), changed = bp && (bp.length !== plan.length || bp[i] !== v);
      return `<div class="ed-row pour-row${changed ? ' changed' : ''}">
        <div class="lbl">${i ? `${i + 1}차 붓기` : '1차 · 뜸 물'}<small>${cum ? `이번에 ${v}g` : `누적 ${acc}g`}${i === 1 ? ` · ${fmtTime(ats[0])} 시작` : ''}</small>${i > 1 ? `<small><input class="pt" data-pat="${ctx}" data-i="${i}" value="${own && own[i - 1] > 0 ? fmtTime(ats[i - 1]) : ''}" placeholder="${fmtTime(ats[i - 1])}" aria-label="${i + 1}차 붓기 시작 시각"> 시작</small>` : ''}</div>
        <button data-act="pour-step" data-ctx="${ctx}" data-i="${i}" data-dir="-1">−</button>
        <input data-pour="${ctx}" data-i="${i}" value="${cum ? acc : v}" inputmode="numeric" aria-label="${i + 1}차 ${cum ? '누적' : '붓는 양'}">
        <button data-act="pour-step" data-ctx="${ctx}" data-i="${i}" data-dir="1">+</button>
        <span class="unit">g</span></div>
        <textarea class="f pn" data-pn="${ctx}" data-i="${i}" rows="1" maxlength="200" aria-label="${i + 1}차 메모" placeholder="${i ? '메모 (예: 나선형으로 과감하게)' : '메모 (예: 원두가 고루 젖게)'}">${esc(pourNote(rec, i))}</textarea>`;
    }).join('')}
    <div class="muted small">${pourCum() ? "레시피에 '120g까지'처럼 적힌 숫자를 1차부터 차례로 넣으세요. 마지막 칸이 전체 물이 돼요." : '한 칸을 바꾸면 전체 물·비율이 같이 바뀌어요.'} 원두량·비율을 바꾸면 각 칸이 같은 비율로 늘고 줄어요. 시작 시각을 비우면 목표 시간에 맞춰 자동으로 정해요.</div>
  </div>`;
}
function fieldRowHtml(ctx, rec, base, f) {
  {
    let val;
    if (f.k === 'water') val = water(rec);
    else if (f.k === 'clicks') val = clicksDisp(rec.clicks);
    else if (f.time) val = fmtTime(rec[f.k]);
    else val = rec[f.k];
    const changed = base && (f.k === 'water' ? water(rec) !== water(base) : rec[f.k] !== base[f.k]);
    const sub = f.k === 'clicks' ? `${grinder().name} · ≈${clicksToUm(rec.clicks)}µm` : f.sub;
    return `<div class="ed-row${changed ? ' changed' : ''}">
      <div class="lbl">${f.label}${sub ? `<small>${esc(sub)}</small>` : ''}${f.k === 'clicks' ? `<button class="gc-btn${view.gc?.ctx === ctx ? ' on' : ''}" data-act="gc-open" data-ctx="${ctx}" aria-expanded="${view.gc?.ctx === ctx}">:i-calculator: µm로 계산</button>` : ''}</div>
      <button data-act="ed-step" data-ctx="${ctx}" data-k="${f.k}" data-dir="-1">−</button>
      <input data-ed="${ctx}" data-k="${f.k}" value="${esc(f.k === 'ratio' ? r1(val) : val)}" inputmode="${f.time ? 'text' : 'decimal'}">
      <button data-act="ed-step" data-ctx="${ctx}" data-k="${f.k}" data-dir="1">+</button>
      <span class="unit">${f.k === 'ratio' ? '' : f.time ? '' : f.unit}</span>
    </div>${f.k === 'clicks' && view.gc?.ctx === ctx ? grindHelpHtml(ctx) : ''}`;
  }
}
// 갈기 시간(초)을 정하면 원두 1g당 초로 저장 → 원두량이 바뀌면 같이 바뀜
function setGrindSec(rec, sec) { rec.grindPerG = r2(clamp(sec, 5, 300) / rec.dose); }
// 원두량 변경: 비율은 유지(물 자동), 뜸 물은 비례, 목표 시간은 원두 1g당 3초 가감 — 항상 base 기준으로 계산
function setDose(rec, v, base) {
  base = base || rec;
  rec.dose = r1(clamp(v, FIELD.dose.min, FIELD.dose.max));
  rec.bloomWater = clamp(Math.round(base.bloomWater * rec.dose / base.dose), FIELD.bloomWater.min, FIELD.bloomWater.max);
  if (base.ice > 0) rec.ice = Math.round(base.ice * rec.dose / base.dose);
  const dt = Math.round((rec.dose - base.dose) * 3 / 5) * 5;
  rec.timeMin = clamp(base.timeMin + dt, FIELD.timeMin.min, FIELD.timeMin.max);
  rec.timeMax = clamp(base.timeMax + dt, FIELD.timeMax.min, FIELD.timeMax.max);
}
function setIce(rec, v) { const g = clamp(Math.round(v) || 0, 0, 500); if (g) rec.ice = g; else delete rec.ice; }
// 붓기 시작 시각 (i = 붓기 칸 번호, 0 = 뜸). 0·빈칸이면 자동
function setPourAt(rec, i, sec) {
  const n = rec.pours | 0, at = patOf(rec) ? [...rec.pourAt] : Array(n).fill(0);
  at[i - 1] = sec > 0 ? clamp(Math.round(sec), 5, 600) : 0;
  if (at.slice(1).some(v => v > 0)) rec.pourAt = at; else delete rec.pourAt;
}
function edStep(rec, k, dir, base) {
  if (k === 'ice') { setIce(rec, (rec.ice || 0) + dir * 10); return; }
  if (k === 'grind') { setGrindSec(rec, grindSec(rec) + dir * 5); return; }
  const f = FIELD[k];
  if (k === 'dose') { setDose(rec, rec.dose + dir * f.step, base); return; }
  if (k === 'water') {
    const w = clamp(water(rec) + dir * f.step, f.min, f.max);
    rec.ratio = r2(w / rec.dose);
    return;
  }
  const step = f.step === 'grind' ? grindStep() : f.step;
  rec[k] = r1(clamp(rec[k] + dir * step, f.min, f.max));
  if (k === 'timeMin' && rec.timeMin > rec.timeMax) rec.timeMax = rec.timeMin;
  if (k === 'timeMax' && rec.timeMax < rec.timeMin) rec.timeMin = rec.timeMax;
}
function edSet(rec, k, raw, base) {
  if (k === 'ice') { setIce(rec, parseFloat(raw)); return; }
  if (k === 'grind') { const s = parseTime(raw); if (s > 0) setGrindSec(rec, s); return; }
  const f = FIELD[k];
  let v = f.time ? parseTime(raw) : parseFloat(String(raw).replace(',', '.'));
  if (!isFinite(v)) return;
  if (k === 'dose') { setDose(rec, v, base); return; }
  if (k === 'water') { rec.ratio = r2(clamp(v, f.min, f.max) / rec.dose); return; }
  if (k === 'clicks') v = clicksFromDisp(v);
  rec[k] = r1(clamp(v, f.min, f.max));
}
function ctxRecipe(ctx) {
  if (ctx === 'brew') return session && session.recipe;
  if (ctx === 'form') { const f = view.form; if (!f) return null; f.touched[f.serve] = true; return f.rec[f.serve]; }   // 손댄 쪽은 로스팅을 바꿔도 다시 계산하지 않음
  if (ctx === 'tune') { const t = activeTune(); return t && t.edit; }
  if (ctx === 'std') return view.ss && view.ss.rec;
  return null;
}
function ctxBase(ctx) {
  if (ctx === 'form') return view.form && { ...view.form.rec[view.form.serve] };
  if (ctx === 'brew') return session && session.base;
  if (ctx === 'tune') { const t = activeTune(); return t && t.computed; }
  if (ctx === 'std') return view.ss && recipeFromStd(view.ss.roast, view.ss.process);
  return null;
}
function ctxServe(ctx) {
  if (ctx === 'form') return view.form?.serve;
  if (ctx === 'std') return view.ss?.serve;
  if (ctx === 'tune' && location.hash.startsWith('#/tune')) return view.tuneServe;
  return session?.serve;
}
// 지금 화면의 맛 체크리스트 (맛 평가 화면이면 session, 원두의 '레시피 수정' 화면이면 view)
function activeTune() {
  if (location.hash.startsWith('#/rate')) return session && session.tune;
  if (location.hash.startsWith('#/tune')) return view.tune;
  if (location.hash.startsWith('#/note')) return view.bn && view.bn.tune;
  return null;
}

// ───────── 라우팅 ─────────

let view = {};          // 현재 화면의 임시 상태
let session = null;     // 진행 중인 추출 (타이머·평가)
let timerInt = null;

// 아이콘: 문구 속 :i-이름: 을 index.html 의 Phosphor 그림으로 바꾼다. innerHTML 에 넣기 직전에만 쓴다 (사용자가 적은 이모지는 그대로)
const withIcons = html => html.replace(/:i-([a-z-]+):/g, '<svg class="ei i-$1" aria-hidden="true"><use href="#i-$1"/></svg>');

function render() {
  const h = location.hash.slice(1) || '/';
  const p = h.split('/').filter(Boolean);
  const key = h;
  if (view.key !== key) storeMemo();   // 저장을 안 누르고 다른 메뉴로 가도 메모는 남긴다
  if (view.key !== key) view = { key, notesMode: view.notesMode, rserve: view.rserve, nflt: view.nflt };
  if (p[0] !== 'brew') { clearInterval(timerInt); timerInt = null; }
  if (p[0] !== 'note') { clearInterval(noteTimerInt); noteTimerInt = null; }

  let html = '', tab = 'home';
  document.body.classList.toggle('guest', !auth);
  if (!auth) html = viewLogin();
  else if (!p.length) html = viewHome();
  else if (p[0] === 'share') { tab = 'share'; html = p[1] !== 'bean' && p[1] !== 'note' ? viewShare() : p[4] === 'get' ? viewImport(p[1], p[2], p[3]) : viewShared(p[1], p[2], p[3]); }
  else if (p[0] === 'beans') { tab = 'beans'; html = viewBeans(); }
  else if (p[0] === 'bean' && p[1] === 'new') { tab = 'beans'; html = viewBeanForm(null); }
  else if (p[0] === 'bean' && p[2] === 'edit') { tab = 'beans'; html = viewBeanForm(p[1], p[3]); }
  else if (p[0] === 'bean') { tab = 'beans'; html = viewBean(p[1]); }
  else if (p[0] === 'std') html = viewStdSetup();
  else if (p[0] === 'grind') html = viewGrind();
  else if (p[0] === 'brew') html = viewBrew(p[1], p[2]);
  else if (p[0] === 'rate') html = viewRate();
  else if (p[0] === 'tune') { tab = 'beans'; html = viewTune(p[1], p[2]); }
  else if (p[0] === 'standard') { tab = 'standard'; html = p[1] === 'edit' ? viewStdEdit() : viewStandard(); }
  else if (p[0] === 'log') { tab = 'notes'; html = viewNotes(); }   // 2.6 부터 기록 탭은 컵노트로 합침
  else if (p[0] === 'notes') { tab = 'notes'; html = viewNotes(); }
  else if (p[0] === 'compare' && p[1] === 'new') { tab = 'notes'; html = viewCompareForm('new'); }
  else if (p[0] === 'compare' && p[2] === 'edit') { tab = 'notes'; html = viewCompareForm(p[1]); }
  else if (p[0] === 'compare') { tab = 'notes'; html = viewCompare(p[1]); }
  else if (p[0] === 'note' && p[1] === 'new') { tab = 'notes'; html = viewNoteForm('new'); }
  else if (p[0] === 'note' && p[2] === 'edit') { tab = 'notes'; html = viewNoteForm(p[1]); }
  else if (p[0] === 'note') { tab = 'notes'; html = viewNote(p[1]); }
  else if (p[0] === 'map') { tab = 'map'; html = viewMap(); }
  else if (p[0] === 'cafe') { tab = 'map'; html = p[1] === 'new' || p[2] === 'edit' ? viewCafeForm(p[1]) : viewCafe(p[1]); }
  else if (p[0] === 'settings') { tab = 'settings'; html = viewSettings(); }
  else html = viewHome();

  $('#app').innerHTML = withIcons(html);
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  if (auth) mountMap();
  if (auth && p[0] === 'brew') startTicker();
  if (auth && view.nf?.servedAt && $('#nt-clock')) startNoteTimer();
}
function go(hash, replace) {
  if (replace) { location.replace('#' + hash); }
  else location.hash = hash;
}
function rerender() { const y = window.scrollY; render(); window.scrollTo(0, y); }

// ───────── 메뉴 맨 위에 보이는 메모 ─────────
// 자꾸 하는 실수처럼 계속 봐야 할 것을 적고, 보일 메뉴를 고른다: state.memos = [{ id, text, tabs: ['home', …] }]
// tabs 가 없는 것은 2.13.4 까지 적은 메모(모든 메뉴에 보임). 그때는 'all' 하나만 썼고, 더 전에는 메뉴마다 따로라 'all' 이 있으면 나머지는 옛것이다
const MEMO_TABS = [['home', '추출'], ['beans', '원두'], ['notes', '컵노트'], ['map', '커피지도'], ['share', '공유'], ['settings', '설정']];
const memoTabs = m => m.tabs || MEMO_TABS.map(([k]) => k);
function memoList() {
  const l = state.memos || [], one = l.some(m => m.id === 'all'), seen = new Set();
  return l.filter(m => m.text && (m.tabs || ((!one || m.id === 'all') && !seen.has(m.text) && seen.add(m.text))));
}
function memoHtml(tab) {   // 추출하는 화면도 '추출' 메뉴로 친다
  const ed = view.memo, list = memoList().filter(m => memoTabs(m).includes(tab));
  const form = () => `<div class="memo"><textarea class="f" id="memo-ed" aria-label="메모" rows="3" maxlength="5000" placeholder="예: 습관적으로 물을 빨리 붓는다 → 물줄기 가늘게, 천천히">${esc(ed.text)}</textarea>
    <div class="memo-q">어느 메뉴에 보일까요?</div>
    <div class="seg memo-tabs">${MEMO_TABS.map(([k, n]) => `<button class="${ed.tabs.includes(k) ? 'on' : ''}" aria-pressed="${ed.tabs.includes(k)}" data-act="memo-tab" data-k="${k}">${n}</button>`).join('')}</div>
    <div class="btns"><button class="btn-primary" data-act="memo-done">저장</button>${ed.id ? '<button class="btn-danger" data-act="memo-del">삭제</button>' : '<button data-act="memo-cancel">취소</button>'}</div></div>`;
  return list.map(m => ed && ed.id === m.id ? form() : `<button class="memo" data-act="memo-edit" data-id="${esc(m.id)}"><span class="memo-h">:i-note-pencil: 내 메모 <small>눌러서 고치기</small></span><span class="memo-t">${esc(m.text)}</span></button>`).join('')
    + (ed ? (ed.id ? '' : form()) : `<button class="memo-add" data-act="memo-edit" data-k="${tab}">:i-note-pencil: ${list.length ? '메모 더 적기' : '메모 적기'}</button>`);
}
function storeMemo() {
  const ed = view.memo;
  if (!ed || !auth) return;
  const text = ed.text.trim(), old = ed.id && (state.memos || []).find(m => m.id === ed.id);
  if (!text && !ed.id) return;
  if (old && old.text === text && memoTabs(old).join() === ed.tabs.join()) return;
  state.memos = memoList().filter(m => text || m.id !== ed.id);   // 내용을 비우면 지움
  if (text) {
    const m = state.memos.find(x => x.id === ed.id);
    if (m) { m.text = text; m.tabs = [...ed.tabs]; } else { ed.id = ed.id || uid(); state.memos.push({ id: ed.id, text, tabs: [...ed.tabs] }); }
  }
  save();
}

// ───────── 화면: 홈 ─────────

function viewHome() {
  const sv = state.settings.serve === 'ice' ? 'ice' : 'hot';   // 목록에 보이는 레시피 = 누르면 열리는 레시피
  const beans = state.beans.filter(b => !b.archived)
    .map(b => ({ b, st: beanStats(b.id), stt: beanStatus(b) }))
    .sort((x, y) => STATUS_ORDER.indexOf(x.stt) - STATUS_ORDER.indexOf(y.stt) || (y.st.last || y.b.created) - (x.st.last || x.b.created));
  return `
    <h1>:i-coffee: 추출</h1>
    ${memoHtml('home')}
    ${session && session.running ? `<div class="hint"><a href="#/brew/${session.src.type}/${session.src.id}">추출 진행 중 — 타이머로 돌아가기 ›</a></div>` : ''}
    <a class="btn btn-primary btn-block std-go" href="#/std">:i-clipboard-text: 표준 레시피로 추출<small>로스팅을 고르고 원두량·분쇄·물 붓기를 맞춘 뒤 추출해요</small></a>
    <a class="btn btn-block" href="#/grind" style="text-align:center;margin-top:8px">:i-calculator: 분쇄도 계산기 <small class="muted">미크론 → 클릭</small></a>
    <h2 class="row"><span class="grow">내 원두로 추출</span><a class="small" href="#/beans">원두 관리 ›</a></h2>
    ${beans.length ? beans.map(({ b, st }) => `
      <div class="card">
        <div class="row">
          <div class="grow">
            <div class="title">${esc(b.name)}</div>
            <div class="chips">${statusChip(b)}<span class="chip r-${b.roast}">${roastLabel(b)}</span>${st.count ? `<span class="chip">노트 ${st.count}차까지</span>` : ''}${st.avg ? `<span class="chip">★ ${st.avg}</span>` : ''}</div>
            </div>
          <button class="btn-primary btn-sm" data-act="brew-go" data-id="${b.id}" data-serve="${sv}">${st.count + 1}차 추출</button>
        </div>
        ${pourBar(beanRecipe(b, sv))}${factRow(beanRecipe(b, sv), sv)}
      </div>`).join('') : `<div class="card empty">아직 등록한 원두가 없어요.<br><span class="small">원두 탭에서 원두를 등록하면 여기서 바로 추출할 수 있어요.</span><div class="btns"><a class="btn" href="#/beans">원두 탭으로</a></div></div>`}
  `;
}

// ───────── 화면: 표준 레시피 세부설정 → 추출 ─────────

function viewStdSetup() {
  if (!view.ss) {
    const roast = ROASTS.includes(state.settings.stdRoast) ? state.settings.stdRoast : 'medium';
    view.ss = { roast, process: 'washed', serve: state.settings.serve === 'ice' ? 'ice' : 'hot', rec: { ...recipeFromStd(roast), ...lastGear() } };
  }
  const s = view.ss, std = keepGear(recipeFromStd(s.roast, s.process), s.rec), pnote = PROCESS[s.process]?.note;
  return `
    <h1><a href="#/" class="btn-ghost">‹</a><span class="grow">표준 레시피로 추출</span><a class="small" href="#/standard">:i-clipboard-text: 표준 표 ›</a></h1>
    <div class="muted small">로스팅·가공 방식을 고르면 표준 레시피를 불러와요. 세부 설정을 맞춘 뒤 추출을 시작하세요.</div>
    <label class="f">로스팅</label>
    <div class="seg">${ROASTS.map(r => `<button data-act="ss-pick" data-k="roast" data-v="${r}" class="${s.roast === r ? 'on' : ''}">${ROAST_LABEL[r]}</button>`).join('')}</div>
    <label class="f">가공 방식</label>
    <div class="seg">${Object.entries(PROCESS).map(([k, v]) => `<button data-act="ss-pick" data-k="process" data-v="${k}" class="${s.process === k ? 'on' : ''}">${v.label}</button>`).join('')}</div>
    ${pnote ? `<div class="muted small" style="margin-top:4px">${esc(pnote)}</div>` : ''}
    <label class="f">핫 / 아이스</label>
    <div class="seg"><button data-act="ss-pick" data-k="serve" data-v="hot" class="${s.serve === 'hot' ? 'on' : ''}">:i-coffee: 핫</button><button data-act="ss-pick" data-k="serve" data-v="ice" class="${s.serve === 'ice' ? 'on' : ''}">:i-snowflake: 아이스</button></div>

    <h2>세부 설정</h2>
    <div class="card">
      <div class="seg" style="margin-bottom:8px">${[10, 12, 15, 18, 20, 25].map(g => `<button data-act="ss-dose" data-v="${g}" class="${s.rec.dose === g ? 'on' : ''}">${g}g</button>`).join('')}</div>
      ${editorHtml('std', s.rec, std)}
      ${!sameRecipe(s.rec, std) ? `<div class="summary">표준 대비: ${esc(diffText(std, s.rec))}</div><div class="btns"><button data-act="ss-reset">표준값으로 되돌리기</button></div>` : ''}
    </div>
    ${gearFoldHtml('std', s.rec)}
    ${s.serve === 'ice' ? `<div class="hint">:i-snowflake: ${iceText(s.rec)}</div>` : ''}
    <div class="hint">맛 방향: ${esc(stdFor(s.roast).taste)}</div>
    <button class="btn-primary btn-block" data-act="ss-start">이 설정으로 추출하기 ›</button>
  `;
}
function stdPick(k, v) {
  const s = view.ss;
  s[k] = v;
  if (k === 'serve') return;
  const dose = s.rec.dose, next = keepGear(recipeFromStd(s.roast, s.process), s.rec);
  if (dose !== next.dose) setDose(next, dose, { ...next });
  s.rec = next;
}
function stdStart() {
  const s = view.ss;
  if (session && session.running && !confirm('진행 중인 추출이 있어요. 새로 시작할까요?')) return;
  state.settings.serve = s.serve; state.settings.stdRoast = s.roast; save();
  session = { src: { type: 'std', id: s.roast }, serve: s.serve, process: s.process, base: { ...s.rec }, recipe: { ...s.rec }, acc: 0, startTs: 0, running: false, stepIdx: -1, fb: null };
  go('/brew/std/' + s.roast);
}

// ───────── 화면: 원두 목록·상세·등록 ─────────

// '다 마셨어요' 스위치: 꺼짐 = 마시는 중, 켜짐 = 다 마심
const doneSwitch = b => `<button class="sw ${b.archived ? 'on' : ''}" role="switch" aria-checked="${!!b.archived}" data-act="bean-archive" data-id="${esc(b.id)}"><span>다 마셨어요</span><i></i></button>`;
function viewBeans() {
  const done = view.beanFilter === 'done';   // 큰 탭 둘: 마시는 중 / 다 마심
  const all = state.beans.map(b => ({ b, stt: beanStatus(b) }));
  const count = k => all.filter(x => x.stt === k).length, using = all.length - count('done');
  const card = ({ b, stt }) => {
    const st = beanStats(b.id);
    return `<div class="card tap bean-card ${done ? 'is-done' : 'is-using'}" data-act="open-bean" data-id="${b.id}">
      <div class="row"><div class="grow title">${esc(b.name)}</div>
        ${doneSwitch(b)}</div>
      <div class="muted small">${esc([b.roaster, b.origin].filter(Boolean).join(' · '))}</div>
      <div class="chips">
        ${statusChip(b)}
        <span class="chip r-${b.roast}">${roastLabel(b)}</span>
        <span class="chip">${PROCESS[b.process]?.label || ''}</span>
        ${st.count ? `<span class="chip">노트 ${st.count}차까지</span>` : ''}
        ${st.avg ? `<span class="chip">★ ${st.avg}</span>` : ''}
      </div>
      ${b.roastDate ? `<div class="summary">로스팅 ${b.roastDate}</div>` : ''}
    </div>`;
  };
  const groups = STATUS_ORDER.filter(k => (k === 'done') === done && count(k)).map(k =>
    `${done ? '' : `<h2>${STATUS[k].ico} ${STATUS[k].label} <span class="muted small">${count(k)} · ${STATUS[k].desc}</span></h2>`}${all.filter(x => x.stt === k).map(card).join('')}`).join('');
  return `
    <h1><span class="grow">:i-coffee-bean: 내 원두</span></h1>
    ${memoHtml('beans')}
    <div class="bean-tabs">
      <button data-act="bean-filter" data-v="using" class="${done ? '' : 'on'}" aria-pressed="${!done}"><span>:i-coffee: 마시는 중</span><b>${using}</b></button>
      <button data-act="bean-filter" data-v="done" class="t-done ${done ? 'on' : ''}" aria-pressed="${done}"><span>:i-check-circle: 다 마심</span><b>${count('done')}</b></button>
    </div>
    <div class="muted small" style="margin:8px 2px">${done ? '다 마신 원두예요. 레시피와 노트는 그대로 남아 있고, 추출 탭에는 나오지 않아요.' : '지금 가지고 있는 원두예요. 상태는 로스팅 날짜에 맞춰 자동으로 바뀌어요.'}</div>
    ${groups || `<div class="empty">${done ? '다 마신 원두가 아직 없어요.' : '+ 버튼으로 원두를 등록하세요.<br><span class="small">봉투 사진을 찍으면 이름·로스팅·향미를 자동으로 채워 드려요.</span>'}</div>`}
    <a class="btn fab" href="#/bean/new" style="display:flex;align-items:center;justify-content:center">+</a>
  `;
}

// 레시피 보기 (읽기 전용): 핫/아이스 탭, 기본 레시피에서 조정한 값은 나란히 비교
function myRecipeHtml(b) {
  const sv = view.rserve === 'ice' ? 'ice' : 'hot', own = sv === 'hot' || !!b.iceRecipe, r = beanRecipe(b, sv);
  const rows = recipeRows(baseRecipe(b, sv), r), changed = own ? rows.filter(y => y.changed && y.k !== 'ratio') : [];
  return `<div class="seg rserve"><button data-act="rserve" data-v="hot" class="${sv === 'hot' ? 'on' : ''}">:i-coffee: 핫</button><button data-act="rserve" data-v="ice" class="${sv === 'ice' ? 'on' : ''}">:i-snowflake: 아이스</button></div>
    <div class="card${changed.length ? ' cmp-card' : ''}" id="my-recipe">
      ${own ? '' : '<div class="hint" style="margin-top:0">따로 저장한 아이스 레시피가 없어서 핫과 같은 값으로 내려요. 아래 편집에서 따로 만들 수 있어요.</div>'}
      ${sv === 'ice' ? `<div style="margin-bottom:6px"><b>${iceText(r)}</b></div>` : ''}
      ${changed.length ? `<div><b>기본 레시피에서 ${changed.length}가지 조정했어요</b></div>
        <div class="chips cmp-chips">${changed.map(y => `<span class="chip cmp-chip">${y.label} ${y.diff}</span>`).join('')}</div>
        ${cmpTableHtml({ rows, head: ['기본', '지금', '차이'] })}`
      : `<table class="cmp one"><tbody>${rows.filter(y => !y.gear).map(y => `<tr><th>${y.label}</th><td>${y.act}${y.k === 'clicks' ? ` <span class="muted">≈${clicksToUm(r.clicks)}µm</span>` : ''}</td></tr>`).join('')}</tbody></table>
        ${own ? '<div class="summary">기본 레시피 그대로예요 (조정한 값 없음).</div>' : ''}`}
      <div class="sub-h">붓기 순서</div>
      <ol class="steps">${buildSteps(r).map(x => `<li><span class="at">${fmtTime(x.at)}</span><span>${x.title}${x.note ? `<span class="pn-note">${esc(x.note)}</span>` : ''}</span><span class="to">${x.final ? '' : x.to + 'g'}</span></li>`).join('')}</ol>
      ${methodHtml(r)}
      <div class="btns"><a class="btn" href="#/bean/${b.id}/edit/${sv}" style="text-align:center">:i-pencil-simple: 기본 레시피 편집</a><a class="btn btn-primary" href="#/tune/${b.id}/${sv}" style="text-align:center">😕 레시피 수정</a></div>
      <div class="muted small" style="margin-top:6px"><b>기본 레시피 편집</b>은 기준이 되는 값을 바꾸고, <b>레시피 수정</b>은 맛을 보고 조정해요. 조정한 값은 기본과 나란히 보여 드려요.</div>
      ${sv === 'ice' && b.iceRecipe ? `<button class="btn-ghost small" data-act="ice-reset" data-id="${b.id}">아이스를 핫 레시피와 같게 되돌리기</button>` : ''}
    </div>`;
}
const methodHtml = (r, noGear) => !((!noGear && gearOf(r).length) || r.grindNote || r.method) ? '' : `<div class="method">
    ${noGear ? '' : gearHtml(r)}
    ${r.grindNote ? `<div class="summary">분쇄 표기: ${esc(r.grindNote)}</div>` : ''}
    ${r.method ? `<div class="sub-h">내리는 방법</div><div class="method-t">${esc(r.method)}</div>` : ''}</div>`;
function viewBean(id) {
  const b = beanById(id);
  if (!b) return `<div class="empty">원두를 찾을 수 없어요.</div>`;
  const st = beanStats(id);
  const notes = (state.notes || []).filter(n => n.beanId === id);
  const hint = ageHint(b), sv = view.rserve === 'ice' ? 'ice' : 'hot';   // 아래 '내 레시피'에서 보고 있는 쪽으로 추출
  return `
    <h1><a href="#/beans" class="btn-ghost">‹</a><span class="grow">${esc(b.name)}</span><a class="btn btn-sm" href="#/bean/${id}/edit">편집</a></h1>
    ${b.archived ? '<div class="done-bar">:i-check-circle: 다 마신 원두예요</div>' : ''}
    <div class="card">
      <div class="chips">
        ${statusChip(b)}
        <span class="chip r-${b.roast}">${roastLabel(b)}</span>
        <span class="chip">${PROCESS[b.process]?.label || ''}</span>
        ${b.roaster ? `<span class="chip">${esc(b.roaster)}</span>` : ''}
        ${b.origin ? `<span class="chip">${esc(b.origin)}</span>` : ''}
        ${b.roastDate ? `<span class="chip">로스팅 ${b.roastDate} (D+${daysSince(b.roastDate)})</span>` : ''}
      </div>
      ${b.notes ? `<div class="summary">향미 노트: ${esc(b.notes)}</div>` : ''}
      <div class="summary">추출 ${st.count}번${st.avg ? ` · 평균 ★ ${st.avg}` : ''}</div>
    </div>
    ${hint ? `<div class="hint">${esc(hint)}</div>` : ''}
    ${b.from ? `<div class="hint">:i-share-network: ${esc(b.from.nickname)}님이 공유한 ${b.from.info ? '원두 정보로 등록했어요' : '레시피에서 시작했어요'}.</div>` : ''}
    <button class="btn-primary btn-block" data-act="brew-go" data-id="${id}" data-serve="${sv}">${sv === 'ice' ? ':i-snowflake: 아이스' : ':i-coffee: 핫'} 레시피로 ${st.count + 1}차 추출하기</button>
    <button class="btn-block" data-act="note-direct" data-id="${id}" data-serve="${sv}" style="margin-top:8px">:i-notebook: 타이머 없이 ${st.count + 1}차 노트 쓰기</button>

    <h2>참고한 레시피</h2>
    <div class="card">
      ${recipeLink(b.recipeUrl) || `<div class="muted small">레시피가 나온 웹페이지 주소를 저장해 두면 여기서 바로 열 수 있어요. <a href="#/bean/${id}/edit">링크 넣기 ›</a></div>`}
      <button class="btn-block" data-act="ai-photo" data-kind="recipe" style="margin-top:8px">:i-file-text: 레시피 캡처로 맞추기</button>
      <input type="file" id="ai-file" accept="image/*" multiple hidden data-kind="recipe">
      <div class="muted small" style="margin-top:6px">레시피 화면을 캡처해 올리면 AI가 읽어요. 핫·아이스 캡처를 함께 골라도 각각 나눠 줘요(최대 3장). 비교해 보고 저장할지 정해요. PC에서는 캡처한 뒤 Ctrl+V 도 돼요.</div>
    </div>
    ${view.rcap ? recipeCaptureHtml(b) : ''}

    <h2>내 레시피</h2>
    ${myRecipeHtml(b)}

    <h2>레시피 변경 이력 <span class="muted small">(표준에서 시작 → 지금)</span></h2>
    <div class="card">${historyHtml(b)}</div>

    <h2>컵노트 <span class="muted small">(추출한 기록과 맛, 최근 것부터)</span></h2>
    ${notes.length ? notes.map(n => noteCard(n, true)).join('') : '<div class="muted small">아직 노트가 없어요. 추출을 마치면 1차 노트를 써요.</div>'}

    <h2>:i-share-network: 공유</h2>
    <div class="card">
      <label class="sug" style="margin:0"><input type="checkbox" data-act="bean-share" data-id="${id}" ${b.shared ? 'checked' : ''}><span><b>공유 페이지에 올리기</b><small>다른 사용자가 이 원두의 지금 레시피·변경 이력·컵노트(향미·메모 포함)를 보고 자기 원두로 가져갈 수 있어요. 끄면 바로 내려가요.</small></span></label>
      ${b.shared ? `<div class="muted small" style="margin-top:6px">저장되면 몇 초 뒤 공유 탭에 올라가요.</div>` : ''}
    </div>

    <div class="btns" style="margin-top:24px">
      ${doneSwitch(b)}
      <button class="btn-danger" data-act="bean-delete" data-id="${id}">삭제</button>
    </div>
  `;
}

// 시작점: 원두 등록 때 저장한 표준 레시피. 옛 원두(저장 전)는 지금 표준으로 계산해 보여 준다.
function beanStart(b) {
  return b.start || { at: b.created, recipe: recipeFromStd(b.roast, b.process), label: startLabel(b), guess: true };
}
// 표준 시작점 → 변경 1 → 변경 2 … → 현재 (위에서 아래로 시간순). 각 단계에 그때 레시피 전체와 되돌리기 버튼.
// o.ro: 공유 페이지(읽기 전용) — 되돌리기 없음, o.brews: 그 원두의 추출 기록
function historyHtml(b, o = {}) {
  const start = o.ro && !b.start ? null : beanStart(b);
  const cur = { hot: b.recipe, ice: beanRecipe(b, 'ice') };
  const nowIdx = {};   // 핫·아이스 각각 가장 최근 단계가 지금 레시피면 '현재'
  b.history.forEach((h, i) => { const sv = h.serve || 'hot'; if (h.recipe && nowIdx[sv] === undefined) nowIdx[sv] = i; });
  const isNow = (h, i) => nowIdx[h.serve || 'hot'] === i && sameRecipe(h.recipe, cur[h.serve || 'hot']);
  const brewNote = id => {
    const x = id && (o.brews || state.brews).find(y => y.id === id);
    if (!x) return '';
    const taste = x.flaws?.length ? flawText(x.flaws) : [BAL.find(([v]) => v === x.balance)?.[1], STR.find(([v]) => v === x.strength)?.[1]].filter(Boolean).join(' · ');
    const no = brewNo(x, o.brews || state.brews), mk = mistakeText(x);
    return `<div class="tl-why">${no ? `${no}차 노트 · ` : ''}그때 맛: ${x.rating ? '★'.repeat(x.rating) + ' · ' : ''}${esc(taste)}${x.time ? ` · ${fmtTime(x.time)}` : ''}${mk ? ` · :i-warning: 실수: ${esc(mk)}` : ''}${x.memo ? ` · :i-note-pencil: ${esc(x.memo)}` : ''}</div>`;
  };
  const revertBtn = (sv, i, rec) => o.ro || sameRecipe(rec, cur[sv]) ? '' :
    `<button class="btn-sm" data-act="hist-revert" data-id="${b.id}" data-i="${i}">이 레시피로 되돌리기</button>`;
  const startNow = start && !b.history.some(h => (h.serve || 'hot') === 'hot' && h.recipe) && sameRecipe(start.recipe, b.recipe);
  const rows = !start ? [] : [`<li class="tl-start${startNow ? ' now' : ''}">
      <div class="tl-head"><b>시작 · ${esc(start.label)}</b>${startNow ? '<span class="chip now-chip">현재</span>' : ''}<span class="grow"></span><span class="muted small">${fmtDate(start.at)}</span></div>
      <div class="tl-rec">${summary(start.recipe)}</div>
      ${start.guess ? '<div class="muted small">등록할 때 값이 저장되지 않은 원두라 지금 표준으로 계산한 값이에요.</div>' : ''}
      ${revertBtn('hot', 'start', start.recipe)}
    </li>`];
  b.history.map((h, i) => ({ h, i })).reverse().forEach(({ h, i }) => {
    const sv = h.serve || (/^아이스|아이스 /.test(h.text) ? 'ice' : 'hot'), now = h.recipe && isNow(h, i);
    rows.push(`<li class="${h.restart ? 'tl-start' : ''}${sv === 'ice' ? ' ice' : ''}${now ? ' now' : ''}">
      <div class="tl-head">${sv === 'ice' ? '<span class="chip">:i-snowflake: 아이스</span>' : ''}${isBaseStep(h) ? '<span class="chip">기본 레시피</span>' : ''}${now ? '<span class="chip now-chip">현재</span>' : ''}<span class="grow"></span><span class="muted small">${fmtDate(h.at)}</span></div>
      <div class="tl-text">${esc(h.text)}</div>
      ${brewNote(h.brewId)}
      ${h.recipe ? `<div class="tl-rec">→ ${summary(h.recipe)}</div>${revertBtn(sv, i, h.recipe)}` : '<div class="muted small">이 무렵엔 레시피 전체를 저장하지 않아 되돌리기가 없어요.</div>'}
    </li>`);
  });
  const vs = start && diffText(start.recipe, b.recipe);
  return `<ol class="timeline">${rows.join('')}</ol>
    ${start ? `<div class="summary">시작 대비 지금(핫): ${vs ? esc(vs) : '변경 없음'}</div>` : ''}`;
}
function revertRecipe(b, i) {
  const h = i === 'start' ? { ...beanStart(b), serve: 'hot' } : b.history[+i];
  if (!h || !h.recipe) return;
  const sv = h.serve || 'hot', cur = beanRecipe(b, sv), rec = { ...h.recipe };
  for (const { k } of GEAR) if (!rec[k] && cur[k]) rec[k] = cur[k];   // 물·기물을 적기 전 레시피로 되돌려도 적어 둔 것은 지우지 않음
  const diff = diffText(cur, rec);
  const when = i === 'start' ? '시작(표준)' : fmtDate(h.at);
  if (!diff) { toast('지금 레시피와 같아요'); return; }
  if (!confirm(`${sv === 'ice' ? '아이스 ' : ''}레시피를 ${when} 시점으로 되돌릴까요?\n\n${diff}\n\n(지금까지의 이력은 그대로 남아요)`)) return;
  changeRecipe(b, sv, rec, `${sv === 'ice' ? '아이스 ' : ''}${when} 레시피로 되돌림: ${diff}`, { revertOf: h.at });
  save(); toast('레시피를 되돌렸어요'); rerender();
}

function formRecipeHtml(f, b, pnote) {
  const r = f.rec[f.serve];
  if (!r) return `<div class="card"><div class="muted small">지금은 아이스도 핫 레시피와 같은 값으로 내려요.</div><button class="btn-block btn-primary" data-act="form-ice-own" style="margin-top:8px">:i-snowflake: 아이스 레시피 따로 만들기</button></div>`;
  const orig = f.orig && (f.orig[f.serve] || f.orig.hot), adj = b && (f.serve === 'hot' || b.iceRecipe) ? diffText(baseRecipe(b, f.serve), orig) : '';
  return `<div class="card" id="form-recipe">
      <div class="summary"><b>${f.serve === 'ice' ? ':i-snowflake: 아이스' : ':i-coffee: 핫'}</b> ${summary(r)}</div>
      ${adj ? `<div class="hint">지금 값은 맛을 보고 조정한 값이에요 (${esc(adj)}). 여기서 고쳐 저장하면 그 값이 새 기본 레시피가 돼요.</div>` : ''}
      ${editorHtml('form', r, orig)}
      <div class="sub-h">물 · 사용 기물 <span class="muted small">(선택)</span></div>
      ${gearEditorHtml('form', r)}
      <label class="f">분쇄 표기 <span class="muted">(선택)</span></label>
      <input class="f" data-rx="grindNote" value="${esc(r.grindNote || '')}" placeholder="예: 구연산보다 약간 굵게">
      <label class="f">내리는 방법 <span class="muted">(선택)</span></label>
      <textarea class="f" data-rx="method" rows="5" placeholder="예: 2차는 나선형으로 과감하게, 마지막에 저어서 마무리">${esc(r.method || '')}</textarea>
      ${pnote && f.serve === 'hot' ? `<div class="muted small">${esc(pnote)}</div>` : ''}
      <div class="btns"><button class="btn-sm" data-act="form-std">표준(${ROAST_LABEL[f.roast]})으로 다시 계산</button>${f.serve === 'ice' ? '<button class="btn-sm" data-act="form-ice-same">핫과 같게</button>' : ''}</div>
    </div>`;
}
const cleanRec = r => { const o = { ...r }; for (const k of [...GEAR.map(g => g.k), 'grindNote', 'method']) { o[k] = String(o[k] || '').trim(); if (!o[k]) delete o[k]; } if (noteKey(o)) o.pourNotes = pourNotesOf(o); else delete o.pourNotes; return o; };
function viewBeanForm(id, serve) {
  const b = id ? beanById(id) : null;
  if (!view.form) {
    view.form = b ? { name: b.name, roaster: b.roaster, origin: b.origin, process: b.process, roast: b.roast, roastKnown: b.roastKnown !== false, roastDate: b.roastDate, notes: b.notes, recipeUrl: b.recipeUrl || '' }
                  : { name: '', roaster: '', origin: '', process: 'washed', roast: 'medium', roastKnown: false, roastDate: '', notes: '', recipeUrl: '' };
    Object.assign(view.form, { isNew: !b, serve: serve === 'ice' ? 'ice' : 'hot', touched: {}, ai: [], rec: { hot: b ? { ...b.recipe } : null, ice: b?.iceRecipe ? { ...b.iceRecipe } : null } });
    if (b) view.form.orig = { hot: { ...b.recipe }, ice: b.iceRecipe ? { ...b.iceRecipe } : null };
  }
  const f = view.form;
  if (f.isNew && !f.touched.hot) f.rec.hot = keepGear(startRecipe(f), f.rec.hot);   // 손대기 전에는 로스팅·가공에 맞춰 표준 값
  const pnote = PROCESS[f.process]?.note;
  return `
    <h1><a href="${b ? '#/bean/' + id : '#/beans'}" class="btn-ghost">‹</a>${b ? '원두 편집' : '원두 등록'}</h1>
    ${aiPhotoCard('bean', '원두 봉투 앞·뒷면이나 로스터리 레시피 카드를 찍거나 골라 주세요 (최대 3장). 이름·로스팅·날짜·향미, 레시피가 있으면 레시피까지 채워요. 핫·아이스 레시피 캡처는 함께 골라도 각각 나눠 넣어요.', true)}
    <label class="f">원두 이름 *</label>
    <input class="f" data-form="name" value="${esc(f.name)}" placeholder="예: 에티오피아 예가체프 코체레">
    <label class="f">로스터리</label>
    <input class="f" data-form="roaster" value="${esc(f.roaster)}" placeholder="예: 프릳츠">
    <label class="f">산지·품종</label>
    <input class="f" data-form="origin" value="${esc(f.origin)}" placeholder="예: 에티오피아 / 74110">
    <label class="f">로스팅 정보</label>
    <div class="seg">
      <button data-act="form-known" data-v="0" class="${!f.roastKnown ? 'on' : ''}">모름 (표준부터 시작)</button>
      <button data-act="form-known" data-v="1" class="${f.roastKnown ? 'on' : ''}">봉투에 표기됨</button>
    </div>
    <label class="f">${f.roastKnown ? '로스팅 정도' : '로스팅 추정 (모르면 미디엄 그대로)'}</label>
    <div class="seg">${ROASTS.map(r => `<button data-act="form-pick" data-k="roast" data-v="${r}" class="${f.roast === r ? 'on' : ''}">${ROAST_LABEL[r]}</button>`).join('')}</div>
    ${f.roastKnown ? '' : `<div class="muted small" style="margin-top:4px">원두 색으로 짐작: 밝은 갈색·무광 → 라이트 / 밀크초콜릿색 → 미디엄 / 짙은 갈색·기름기 → 다크.<br>추출 후 맛 평가에 따라 로스팅 분류를 바꾸자고 제안해 드려요.</div>`}
    <label class="f">가공 방식</label>
    <div class="seg">${Object.entries(PROCESS).map(([k, v]) => `<button data-act="form-pick" data-k="process" data-v="${k}" class="${f.process === k ? 'on' : ''}">${v.label}</button>`).join('')}</div>
    <label class="f">로스팅 날짜 <span class="muted">(모르면 비워 두세요)</span></label>
    <input class="f" type="date" data-form="roastDate" value="${esc(f.roastDate)}">
    <label class="f">향미 노트</label>
    <input class="f" data-form="notes" value="${esc(f.notes)}" placeholder="예: 자스민, 레몬, 홍차">
    <label class="f">레시피 웹페이지 링크 <span class="muted">(있으면)</span></label>
    <input class="f" data-form="recipeUrl" value="${esc(f.recipeUrl)}" inputmode="url" autocapitalize="off" placeholder="예: https://로스터리.com/recipe">
    <h2 id="form-rec-h">${b ? '기본 레시피' : '레시피'}</h2>
    ${f.ai.map(x => `<div class="hint good"><b>:i-file-text: ${x.serve === 'ice' ? ':i-snowflake: 아이스' : ':i-coffee: 핫'} 레시피를 읽어 채웠어요</b><br>${esc(aiRecipeText(x))}${aiWarn(x) ? `<br>:i-warning: ${esc(aiWarn(x))}` : ''}</div>`).join('')}
    <div class="seg rserve"><button data-act="form-serve" data-v="hot" class="${f.serve === 'hot' ? 'on' : ''}">:i-coffee: 핫</button><button data-act="form-serve" data-v="ice" class="${f.serve === 'ice' ? 'on' : ''}">:i-snowflake: 아이스${f.rec.ice ? '' : ' (핫과 같음)'}</button></div>
    ${formRecipeHtml(f, b, pnote)}

    <div class="btns"><button class="btn-primary" data-act="form-save">${b ? '저장' : '등록'}</button></div>
  `;
}

// ───────── 화면: 추출 (타이머) ─────────

function newSession(type, id, serve = state.settings.serve === 'ice' ? 'ice' : 'hot') {
  const base = type === 'bean' ? beanRecipe(beanById(id), serve) : { ...recipeFromStd(id), ...lastGear() };
  return { src: { type, id }, serve, base: { ...base }, recipe: { ...base }, acc: 0, startTs: 0, running: false, stepIdx: -1, fb: null };
}
// 이미 손댄 추출인지: 타이머나 갈기를 시작했거나 노트를 쓰던 중
const brewBegun = s => !!(s && (s.running || s.acc > 0 || s.grind || s.fb));
// 추출 버튼: 누른 화면에 보이던 저장 레시피(핫/아이스) 그대로 시작한다. 예전에 열어 두고 시작하지 않은 추출의 값은 쓰지 않는다.
function startBeanBrew(id, serve) {
  const b = beanById(id), s = session, same = s && s.src.type === 'bean' && s.src.id === id;
  if (!b) return;
  if (s && (s.running || (same && brewBegun(s)))) {
    const keep = same && s.serve === serve && sameRecipe(s.base, beanRecipe(b, serve));   // 같은 레시피로 하던 추출이면 이어서
    if (keep || !confirm('하던 추출이 있어요. 저장된 레시피로 새로 시작할까요?\n(취소하면 하던 추출로 돌아가요)')) { go(`/brew/${s.src.type}/${s.src.id}`); return; }
    keepAwake(false);
  }
  state.settings.serve = serve; save();
  session = newSession('bean', id, serve);
  go('/brew/bean/' + id);
}
// 타이머 없이 바로 노트 쓰기 (seed = 컵노트 화면에서 먼저 적던 내용)
function startNoteSession(beanId, seed, serve = seed?.serve) {
  if (session && session.running && !confirm('진행 중인 추출이 있어요. 그만두고 노트를 쓸까요?')) return false;
  session = { ...newSession('bean', beanId, serve), actualTime: 0, nfSeed: seed || null };
  go('/rate'); return true;
}
function viewBrew(type, id) {
  let bean = null, title;
  if (type === 'bean') {
    bean = beanById(id);
    if (!bean) return `<div class="empty">원두를 찾을 수 없어요.</div>`;
    title = bean.name;
  } else {
    if (!ROASTS.includes(id)) id = 'medium';
    title = `표준 · ${ROAST_LABEL[id]}`;
  }
  if (!session || session.src.type !== type || session.src.id !== id) {
    if (session && session.running && !confirm('진행 중인 추출이 있어요. 새로 시작할까요?')) { go(`/brew/${session.src.type}/${session.src.id}`, true); return ''; }
    session = newSession(type, id);
  } else if (bean && !brewBegun(session) && !sameRecipe(session.base, beanRecipe(bean, session.serve))) {
    session = newSession(type, id, session.serve);   // 열어 둔 사이 저장한 레시피가 바뀌었으면(편집·되돌리기·동기화) 새 레시피로
  }
  const r = session.recipe, steps = brewSteps(session);
  const changed = !sameRecipe(r, session.base);
  const hint = bean ? ageHint(bean) : '';
  const no = bean ? state.brews.filter(x => x.beanId === bean.id).length + 1 : 0;
  const gs = grindSec(r), g = session.grind || {};
  const gElapsed = g.start ? (Date.now() - g.start) / 1000 : g.done || 0;
  return `
    <h1><a href="${bean ? '#/bean/' + bean.id : '#/std'}" class="btn-ghost">‹</a><span class="grow">${esc(title)}</span>${no ? `<span class="chip no-chip">${no}차</span>` : ''}</h1>
    ${memoHtml('home')}
    ${careBoxHtml(bean)}
    <div class="seg" style="margin-bottom:10px">
      <button data-act="serve-set" data-v="hot" class="${session.serve === 'hot' ? 'on' : ''}">:i-coffee: 핫</button>
      <button data-act="serve-set" data-v="ice" class="${session.serve === 'ice' ? 'on' : ''}">:i-snowflake: 아이스</button>
    </div>
    <div class="card">
      <div class="row">
        <div class="grow"><b>원두량</b><div class="muted small">물·뜸 물·목표 시간·붓기 일정이 함께 바뀌어요${r.dose !== session.base.dose ? ` (기준 ${session.base.dose}g)` : ''}</div></div>
        <button class="dose-btn" data-act="ed-step" data-ctx="brew" data-k="dose" data-dir="-2">−</button>
        <input class="dose-v" data-ed="brew" data-k="dose" value="${r.dose}" inputmode="decimal">
        <button class="dose-btn" data-act="ed-step" data-ctx="brew" data-k="dose" data-dir="2">+</button>
      </div>
      <div class="seg" style="margin-top:10px">${[10, 12, 15, 18, 20, 25].map(g => `<button data-act="dose-set" data-v="${g}" class="${r.dose === g ? 'on' : ''}">${g}g</button>`).join('')}</div>
    </div>
    <div class="stats">
      <div class="stat"><b>${r.dose}g</b><span>원두</span></div>
      <div class="stat"><b>${water(r)}g</b><span>물 (${ratioTxt(r)})</span></div>
      <div class="stat"><b>${clicksDisp(r.clicks)}</b><span>클릭 ≈${clicksToUm(r.clicks)}µm</span></div>
      <div class="stat"><b>${r.temp}°</b><span>물 온도</span></div>
    </div>
    <div class="card grind-card">
      <div class="row">
        <div class="grow"><b>① 원두 갈기</b> <span class="muted small">${r.dose}g · ${clicksDisp(r.clicks)}클릭</span>
          <div class="muted small" id="g-info">${g.start ? '' : g.done ? `실제 ${fmtTime(g.done)} 걸렸어요 (목표 ${fmtTime(gs)})` : `약 ${fmtTime(gs)} · 원두 1g당 ${r1(grindPerG(r))}초`}</div></div>
        <b class="g-clock" id="g-clock">${g.start ? fmtTime(gElapsed) : fmtTime(gs)}</b>
      </div>
      <div class="btns">
        ${g.start ? `<button class="btn-primary" data-act="g-stop">다 갈았어요</button>` : `<button data-act="g-start">${g.done ? '다시 갈기' : '갈기 타이머 시작'}</button>`}
        ${g.done && Math.abs(g.done - gs) >= 3 ? `<button data-act="g-learn">이 속도로 기억 (1g당 ${r1(g.done / r.dose)}초)</button>` : ''}
      </div>
      ${careLine([careText(bean, 'grind'), careText(bean, 'prep')].filter(Boolean).join('\n'))}
    </div>
    <div class="muted small" style="margin:4px 2px 8px">② 물 붓기: ${pourTxt(r)} (뜸 ${r.bloomTime}초)</div>
    ${session.serve === 'ice' ? `<div class="hint">:i-snowflake: <b>${iceText(r)}</b><br>${r.ice > 0 ? `서버에 얼음 ${r.ice}g을 담고 저울을 0으로 맞춘 뒤, 그 위로 뜨거운 물 ${water(r)}g을 내려요.` : `잔에 얼음을 가득 채우고 저울을 0으로 맞춘 뒤, 그 위로 뜨거운 물 ${water(r)}g을 내려요. 얼음은 따로 재지 않아요.`}</div>` : ''}
    ${hint ? `<div class="hint">${esc(hint)}</div>` : ''}
    ${bean ? recipeLink(bean.recipeUrl, 'btn btn-block btn-sm') : ''}
    ${gearFoldHtml('brew', r)}
    ${methodHtml(r, true) ? `<div class="card">${methodHtml(r, true)}</div>` : ''}
    <details id="brew-ed" ${view.edOpen ? 'open' : ''}><summary>이번 추출만 조정${changed ? ' (변경됨)' : ''}</summary>
      <div class="card">${editorHtml('brew', r, session.base)}
      ${changed ? `<div class="btns"><button data-act="brew-reset">원래 레시피로</button></div>` : ''}</div>
    </details>

    <div class="card timer">
      <div class="clock" id="t-clock">0:00</div>
      ${timeStrip(steps, r)}
      <div class="now" id="t-title">준비</div>
      <div class="target" id="t-target">${r.bloomWater}g</div>
      <div class="t-note" id="t-note">${esc([steps[0].note, steps[0].care].filter(Boolean).join('\n'))}</div>
      <div class="next" id="t-next">시작을 누르면 뜸 들이기부터 안내해요</div>
      <div class="btns">
        <button data-act="t-reset" id="t-reset">리셋</button>
        <button class="btn-primary" data-act="t-toggle" id="t-toggle">시작</button>
        <button data-act="t-done" id="t-done">완료</button>
      </div>
    </div>

    <h2>붓기 일정</h2>
    <div class="card"><ol class="steps" id="t-steps">${steps.map((s, i) => `
      <li data-i="${i}"><span class="at">${fmtTime(s.at)}</span><span>${s.title}<br><span class="muted small">${esc(s.desc)}</span>${s.note ? `<span class="pn-note">${esc(s.note)}</span>` : ''}${s.first ? careLine(s.care) : ''}</span><span class="to">${s.to}g</span></li>`).join('')}
    </ol></div>
    <button class="btn-ghost" data-act="t-skip">타이머 없이 바로 맛 평가 ›</button>
  `;
}

function elapsed() { return session ? session.acc + (session.running ? (Date.now() - session.startTs) / 1000 : 0) : 0; }

function startTicker() {
  clearInterval(timerInt);
  tick(true);
  timerInt = setInterval(tick, 200);
}
function tick(initial) {
  if (!session || !$('#t-clock')) return;
  const g = session.grind;
  if (g && g.start && $('#g-clock')) {
    const e = (Date.now() - g.start) / 1000, gs = grindSec(session.recipe);
    $('#g-clock').textContent = fmtTime(e);
    $('#g-info').textContent = e < gs ? `목표 ${fmtTime(gs)}까지 ${Math.ceil(gs - e)}초` : `목표 ${fmtTime(gs)}이 지났어요`;
    if (e >= gs && !g.beeped) { g.beeped = true; buzz(300); beep(660); }
  }
  const r = session.recipe, steps = brewSteps(session), t = elapsed();
  let idx = -1;
  if (session.running || t > 0) steps.forEach((s, i) => { if (t >= s.at) idx = i; });
  if (idx !== session.stepIdx) {
    if (!initial && session.running && idx >= 0) { buzz(steps[idx].final ? 500 : 250); beep(steps[idx].final ? 660 : 880); }
    session.stepIdx = idx;
  }
  const clock = $('#t-clock');
  clock.textContent = fmtTime(t);
  clock.classList.toggle('over', t > r.timeMax);
  const cur = steps[idx], nxt = steps[idx + 1];
  if (cur) {
    $('#t-title').textContent = cur.title;
    $('#t-target').textContent = cur.final ? `${fmtTime(r.timeMin)}~${fmtTime(r.timeMax)}` : `${cur.to}g`;
    $('#t-note').textContent = [cur.note, cur.care].filter(Boolean).join('\n');
    $('#t-next').textContent = nxt ? `다음: ${nxt.title} (${nxt.final ? '' : nxt.to + 'g, '}${Math.ceil(nxt.at - t)}초 후)` : cur.desc;
    const span = nxt ? nxt.at - cur.at : Math.max(1, r.timeMax - cur.at);
    if ($('#t-bar')) $('#t-bar').style.width = `${clamp((t - cur.at) / span * 100, 0, 100)}%`;
  }
  document.querySelectorAll('#t-strip span').forEach(el => { el.firstChild.style.width = `${clamp((t - el.dataset.at) / el.dataset.d * 100, 0, 100)}%`; });
  document.querySelectorAll('#t-steps li').forEach((li, i) => {
    li.classList.toggle('active', i === idx);
    li.classList.toggle('done', i < idx);
  });
  const tg = $('#t-toggle');
  if (tg) tg.textContent = session.running ? '일시정지' : t > 0 ? '계속' : '시작';
}

// ───────── 화면: 맛 평가 ─────────

const BAL = [[-2, '많이 시다'], [-1, '약간 시다'], [0, '딱 좋다'], [1, '약간 쓰다'], [2, '많이 쓰다']];
const STR = [[-2, '많이 연하다'], [-1, '약간 연하다'], [0, '딱 좋다'], [1, '약간 진하다'], [2, '많이 진하다']];
const BLOOM = [[-1, '거의 안 부풂'], [0, '보통'], [1, '많이 부풂']];

function viewRate() {
  if (!session) { setTimeout(() => go('/', true)); return ''; }
  const s = session;
  if (!s.fb) s.fb = { time: Math.round(s.actualTime || 0), balance: 0, strength: 0, bloom: null, rating: 0, saveAsBean: false, beanName: '', effect: '', grind: s.grind?.done || null };
  if (!s.actual) { s.actual = { ...s.recipe }; s.keepTouched = false; }
  const fb = s.fb, r = s.recipe;
  const bean = s.src.type === 'bean' ? beanById(s.src.id) : null;
  if (!s.nf) s.nf = { ...newNoteDraft(bean), ...(bean ? {} : { beanName: `표준 · ${ROAST_LABEL[s.src.id]}`, roast: s.src.id, process: s.process || '' }), ...(s.nfSeed || {}) };
  view.nf = s.nf;   // 향미·온도·총평 칸은 컵노트와 같은 칸(data-nf, nf-*)을 쓴다
  // 추출 전에 일부러 조정했고 그대로 내렸으면 '레시피에 반영'을 켜 두고, 의도와 다르게 내려졌으면 꺼 둔다
  const snapChanged = !sameRecipe(s.actual, s.base);
  if (!s.keepTouched) s.keepSnap = snapChanged && sameRecipe(s.actual, r);
  const mk = offTrack(s), from = snapFrom(s);
  const sugs = suggest(r, fb);
  if (!s.sugOn || s.sugKey !== JSON.stringify([fb.balance, fb.strength, fb.time, mk])) {
    s.sugKey = JSON.stringify([fb.balance, fb.strength, fb.time, mk]);
    s.sugOn = sugs.map(x => x.on && !mk);
  }
  const prevList = bean ? state.brews.filter(x => x.beanId === bean.id) : [];
  const no = bean ? prevList.length + 1 : 0, prev = prevList[0];
  const rs = roastSuggest();
  const roastKey = JSON.stringify([fb.balance, fb.bloom, fb.saveAsBean]);
  if (s.roastKey !== roastKey) { s.roastKey = roastKey; s.roastOn = !!(rs && rs.strong); }
  const roastOn = !!(rs && s.roastOn);
  const roastBean = bean && bean.roastKnown === false;
  const tuneFrom = from;
  const tuneRes = s.tune ? tuneRefresh(s.tune, tuneFrom, fb.time, mk) : null;
  const preview = nextRecipe();
  return `
    <h1><a href="#/brew/${s.src.type}/${s.src.id}" class="btn-ghost">‹</a><span class="grow">${no ? `${no}차 노트` : '노트'}</span></h1>
    <div class="muted small">${s.serve === 'ice' ? ':i-snowflake: 아이스 · ' : ''}${esc(bean ? bean.name : '표준 · ' + ROAST_LABEL[s.src.id])} — ${summary(r)}</div>
    ${prev ? `<div class="card prev-note"><b>지난 ${no - 1}차 노트</b> <span class="muted small">${fmtDate(prev.at)}</span>
      ${prevNoteHtml(prev)}
      <div class="muted small" style="margin-top:4px">이번에 바뀐 맛이 지난번에 고친 레시피 덕분인지 비교해 보세요.</div></div>` : ''}

    <h2>추출할 때 설정값</h2>
    ${actualEditorHtml(actualCtx(), bean ? '저장' : '정한 값', sameRecipe(r, s.base) ? '' : '추출 전에 조정한 값으로 채워 두었어요. ')}
    ${cmpCardHtml({ plan: s.base, recipe: s.actual, time: fb.time, grindDone: fb.grind, beanId: bean?.id }, fb.effect, 'fb')}
    ${mk ? `<div class="hint">레시피와 다르게 내렸다면 맛이 아쉬운 게 레시피 탓이 아닐 수 있어요. 그래서 아래 레시피 조정은 꺼 두었어요. 필요하면 직접 켜세요.</div>` : ''}

    ${s.tune ? `
    <label class="f row"><span class="grow">맛이 아쉬운 부분 <span class="muted">(여러 개 선택)</span></span><button class="btn-ghost small" data-act="tune-close">밸런스·농도로 평가 ›</button></label>
    ${tuneChecklistHtml(s.tune)}
    ` : `
    <button class="btn-block tune-btn" data-act="tune-open" style="margin-top:14px">😕 맛이 아쉬워요 · 레시피 수정</button>

    <label class="f">맛 밸런스</label>
    <div class="seg bal">${BAL.map(([v, l]) => `<button data-act="fb" data-k="balance" data-v="${v}" class="${fb.balance === v ? 'on' : ''} ${v < 0 ? 'neg' : v > 0 ? 'pos' : ''}">${l}</button>`).join('')}</div>
    <div class="muted small" style="margin-top:4px">시다 = 날카로운 신맛·짠맛·밍밍한 끝맛 / 쓰다 = 쓴맛·떫음·텁텁함</div>

    <label class="f">농도 (바디감)</label>
    <div class="seg">${STR.map(([v, l]) => `<button data-act="fb" data-k="strength" data-v="${v}" class="${fb.strength === v ? 'on' : ''}">${l}</button>`).join('')}</div>
    `}

    <label class="f">뜸 들일 때 부풀기 <span class="muted">(선택 · 로스팅 추정에 참고)</span></label>
    <div class="seg">${BLOOM.map(([v, l]) => `<button data-act="fb" data-k="bloom" data-v="${v}" class="${fb.bloom === v ? 'on' : ''}">${l}</button>`).join('')}</div>

    <label class="f">만족도</label>
    <div class="stars">${[1, 2, 3, 4, 5].map(n => `<button data-act="fb" data-k="rating" data-v="${n}" class="${fb.rating >= n ? 'on' : ''}">★</button>`).join('')}</div>

    ${noteFlavorHtml(s.nf)}
    ${noteHitHtml(s.nf)}
    ${noteMoreHtml(s.nf)}

    <label class="f">총평 · 메모</label>
    <textarea class="f" data-nf="memo" placeholder="내가 느낀 맛을 자유롭게 (향, 단맛, 후미 등)">${esc(s.nf.memo)}</textarea>
    ${noteShareHtml(s.nf)}

    ${s.tune ? `
    <h2 id="tune-plan">다음 수정안</h2>
    <div class="card">
      ${snapChanged ? `<label class="sug"><input type="checkbox" data-act="keep-snap" ${s.keepSnap ? 'checked' : ''}><span><b>실제로 내린 설정에서 시작</b><small>${esc(diffText(s.base, s.actual))}</small></span></label>` : ''}
      ${tunePanelHtml(s.tune, tuneRes, tuneFrom)}
    </div>` : `
    <h2>다음 추출 보정 제안</h2>
    <div class="card">
      ${rs ? `<label class="sug"><input type="checkbox" data-act="roast-on" ${roastOn ? 'checked' : ''}><span><b>로스팅 분류 ${ROAST_LABEL[rs.from]} → ${ROAST_LABEL[rs.to]} (추정)</b><small>${esc(rs.why)}</small></span></label>` : ''}
      ${snapChanged && !roastOn ? `<label class="sug"><input type="checkbox" data-act="keep-snap" ${s.keepSnap ? 'checked' : ''}><span><b>실제로 내린 설정을 레시피에 반영</b><small>${esc(diffText(s.base, s.actual))} — 맛이 더 좋았다면 켜세요</small></span></label>` : ''}
      ${sugs.length ? sugs.map((x, i) => {
        const after = { ...from }; applyDelta(after, x.k, x.d);
        const covered = roastOn && x.k !== 'ratio';
        return `<label class="sug"${covered ? ' style="opacity:.45"' : ''}><input type="checkbox" data-act="sug" data-i="${i}" ${s.sugOn[i] && !covered ? 'checked' : ''} ${covered ? 'disabled' : ''}><span><b>${FIELD[x.k].label} ${fmtVal(x.k, from[x.k], from)} → ${fmtVal(x.k, after[x.k], after)}${x.k === 'ratio' ? ` (물 ${water(from)}→${water(after)}g)` : x.k === 'clicks' ? ` (≈${clicksToUm(from.clicks)}→${clicksToUm(after.clicks)}µm)` : ''}</b><small>${covered ? '로스팅 분류를 바꾸면 그 표준 레시피로 다시 맞춰요' : esc(x.why)}</small></span></label>`;
      }).join('') : rs ? '' : `<div class="hint good" style="margin:0">${fb.balance === 0 && fb.strength === 0 ? '균형이 좋아요! 지금 레시피를 유지하세요.' : '바꿀 항목이 없어요.'}</div>`}
      ${roastBean && fb.balance === 0 && fb.rating >= 4 ? `<div class="hint good">로스팅 추정(${ROAST_LABEL[bean.roast]})이 잘 맞는 것 같아요. 원두 편집에서 '봉투에 표기됨'으로 확정할 수 있어요.</div>` : ''}
      ${sugs.filter((x, i) => s.sugOn[i]).length > 2 ? '<div class="hint">한 번에 한두 가지만 바꿔야 어떤 변화가 효과였는지 알 수 있어요.</div>' : ''}
    </div>`}

    ${!bean ? `
      <label class="sug"><input type="checkbox" data-act="save-as-bean" ${fb.saveAsBean ? 'checked' : ''}><span><b>이 결과로 원두 레시피 만들기</b><small>보정까지 반영된 레시피로 새 원두를 등록해요</small></span></label>
      ${fb.saveAsBean ? `<input class="f" data-fb="beanName" value="${esc(fb.beanName)}" placeholder="원두 이름">` : ''}` : ''}

    ${(bean || fb.saveAsBean) && !sameRecipe(preview, s.base) ? `<div class="hint">${s.tune ? '저장되는 레시피' : '다음 레시피'}: ${summary(preview)}</div>` : ''}
    <div class="btns"><button class="btn-primary" data-act="rate-save">${no ? `${no}차 노트 저장` : '기록 저장'}</button></div>
  `;
}

// ───────── 저장한 레시피 ↔ 실제로 내린 레시피 ─────────
// 기록(brew)에는 plan(그때 저장돼 있던 레시피)과 recipe(실제로 내린 값)를 함께 남긴다. plan 이 없는 옛 기록은 비교하지 않는다.

// 실제로 내린 값 고치기: 잰 값을 그대로 적는 것이라 다른 칸을 따라 바꾸지 않는다 (원두량을 바꿔도 물은 그대로, 비율만 다시 계산)
function setActual(a, k, v, ref) {
  if (!isFinite(v)) return;
  const lim = f => clamp(v, FIELD[f].min, FIELD[f].max);
  if (k === 'dose') { const W = water(a); a.dose = r1(lim('dose')); a.ratio = r2(W / a.dose); }
  else if (k === 'water') a.ratio = r2(Math.round(lim('water')) / a.dose);
  else if (k === 'ratio') a.ratio = r1(lim('ratio'));
  else if (k === 'ice') setIce(a, v);
  else if (k === 'clicks') { v = clicksFromDisp(v); a.clicks = r1(lim('clicks')); }
  else if (k === 'temp' || k === 'bloomTime') a[k] = Math.round(lim(k));
  else if (k[0] === 'p') {
    const plan = pourPlan(a), i = +k.slice(1);
    plan[i] = i ? clamp(Math.round(v), 1, 400) : Math.round(lim('bloomWater'));
    a.bloomWater = plan[0]; a.pourAmts = plan.slice(1);
    a.ratio = r2(plan.reduce((x, y) => x + y, 0) / a.dose);
  }
  if (a.dose === ref.dose && water(a) === water(ref)) a.ratio = ref.ratio;   // 되돌려 놓으면 '같음'이 되게
}
// 붓기를 한 번 더 했거나 덜 했을 때: 다른 칸은 그대로 두고 마지막 칸만 더하거나 뺀다 (더한 칸은 레시피의 같은 차수 양, 없으면 20g)
function setActualCount(a, dir, ref) {
  const plan = pourPlan(a), n = plan.length - 1 + dir;
  if (n < FIELD.pours.min || n > FIELD.pours.max) return;
  if (dir > 0) plan.push(pourPlan(ref)[plan.length] || 20); else plan.pop();
  a.pours = n; a.pourAmts = plan.slice(1);
  a.ratio = r2(plan.reduce((x, y) => x + y, 0) / a.dose);
  if (a.dose === ref.dose && water(a) === water(ref)) a.ratio = ref.ratio;
}
const ACTUAL_ROWS = [
  { k: 'dose', label: '원두', unit: 'g', step: 0.5, get: r => r.dose },
  { k: 'water', label: '물 (전체)', unit: 'g', step: 5, get: water },
  { k: 'clicks', label: '분쇄', unit: '클릭', step: 1, get: r => clicksDisp(r.clicks) },
  { k: 'temp', label: '물 온도', unit: '°C', step: 1, get: r => r.temp },
  { k: 'bloomTime', label: '뜸 시간', unit: '초', step: 5, get: r => r.bloomTime },
];
const ICE_ROW = { k: 'ice', label: '얼음', unit: 'g', step: 5, get: r => r.ice || 0 };
const pourRows = n => Array.from({ length: n }, (_, i) => ({ k: 'p' + i, label: i ? `${i + 1}차 붓기` : '1차 · 뜸 물', unit: 'g', step: 1, get: r => pourPlan(r)[i] }));
const signed = (d, unit) => `${d > 0 ? '+' : '−'}${r1(Math.abs(d))}${unit}`;

// 추출할 때 설정값: 레시피 편집기와 같은 칸·순서. 저장한 레시피 값으로 채워 두고 달랐던 칸만 바꾼다.
// c = actualCtx() : { a 실제 값, plan 저장한 레시피, h 시간·갈기 시간을 담은 곳(session.fb / view.bn) }
function actualEditorHtml(c, word, lead = '') {
  const { a, plan, h } = c;
  const line = (k, label, sub, val, unit, changed, mode = 'decimal', ph = '') => `<div class="ed-row${changed ? ' changed' : ''}">
      <div class="lbl">${label}<small>${sub}</small></div>
      <button data-act="ac-step" data-k="${k}" data-dir="-1">−</button>
      <input data-ac="${k}" value="${val}" inputmode="${mode}" placeholder="${ph}">
      <button data-act="ac-step" data-k="${k}" data-dir="1">+</button>
      <span class="unit">${unit}</span></div>`;
  const gap = t => t ? ` <b class="cmp-d">${t}</b>` : '';
  const row = f => {
    const v = f.get(a), p = f.get(plan), diff = p == null ? null : r1(v - p);
    return line(f.k, f.label, (p == null ? '레시피에 없음' : `${word} ${p}${f.unit}`) + gap(diff && signed(diff, f.unit)), v, f.unit, diff !== 0);
  };
  const ca = cumOf(pourPlan(a)), cp = cumOf(pourPlan(plan));
  const cumRow = (f, i) => { const p = cp[i], diff = p == null ? null : ca[i] - p; return line(f.k, f.label, (p == null ? '레시피에 없음' : `${word} 누적 ${p}g`) + gap(diff && signed(diff, 'g')), ca[i], 'g', diff !== 0); };
  const [dose, wat, clicks, temp, bloomTime] = ACTUAL_ROWS;
  const n = pourPlan(a).length, dr = r1(r1(a.ratio) - r1(plan.ratio));
  const g0 = grindSec(plan), g = h.grind || g0, td = h.time ? timeGap(plan, h.time) : 0;
  return `<div class="card" id="actual-ed">
    <div class="muted small">${lead}달랐던 칸만 바꾸세요. 저장한 레시피는 바뀌지 않아요.</div>
    ${row(dose)}${row(wat)}
    ${plan.ice > 0 || a.ice > 0 ? row(ICE_ROW) : ''}
    ${line('ratio', '비율', `${word} ${ratioTxt(plan)}${gap(dr && (dr > 0 ? '더 연하게' : '더 진하게'))}`, r1(a.ratio), '', dr !== 0)}
    ${row(clicks)}
    ${line('grind', '원두 갈기', `${word} ${fmtTime(g0)}${gap(g !== g0 && signed(g - g0, '초'))}`, fmtTime(g), '', g !== g0, 'text')}
    ${row(temp)}
    <div class="pour-box"><div class="pour-head"><div class="grow"><b>물 붓기</b> <span class="muted small">뜸 포함 ${n}번 · 합계 ${water(a)}g</span></div>
      <button class="btn-sm" data-act="ac-count" data-dir="-1" ${a.pours <= FIELD.pours.min ? 'disabled' : ''}>− 1번</button>
      <button class="btn-sm" data-act="ac-count" data-dir="1" ${a.pours >= FIELD.pours.max ? 'disabled' : ''}>+ 1번</button></div>
      ${pourModeHtml()}
      ${pourRows(n).map(pourCum() ? cumRow : row).join('')}</div>
    ${row(bloomTime)}
    ${line('time', '추출 시간', `목표 ${fmtTime(plan.timeMin)}~${fmtTime(plan.timeMax)}${gap(td && signed(td, '초'))}`, h.time ? fmtTime(h.time) : '', '', td !== 0, 'text', '2:45')}
    ${gearFoldHtml('ac', a)}
    ${sameRecipe(a, c.start) && !h.grind ? '' : '<button class="btn-block btn-sm" data-act="ac-reset" style="margin-top:8px">↺ 처음 값으로 되돌리기</button>'}
  </div>`;
}
// 설정값 한 칸 바꾸기: 글자로 넣은 값(raw) 또는 ± 버튼(dir)
function actualInput(c, k, raw, dir) {
  const { a, plan, h } = c;
  if (k === 'time') {
    const v = dir ? (h.time ? h.time + dir * 5 : Math.round((plan.timeMin + plan.timeMax) / 10) * 5) : parseTime(raw);
    h.time = v > 0 ? clamp(Math.round(v), 10, 1200) : 0;
  } else if (k === 'grind') {
    const g0 = grindSec(plan), v = clamp(Math.round(dir ? (h.grind || g0) + dir * 5 : parseTime(raw) || g0), 1, 600);
    h.grind = v === g0 ? null : v;
  } else if (/^p\d$/.test(k) && pourCum()) {
    const now = pourPlan(a), i = +k.slice(1), next = cumPlan(now, i, dir ? cumOf(now)[i] + dir : parseFloat(String(raw).replace(',', '.')), 1);
    if (!next) return;
    a.bloomWater = next[0]; a.pourAmts = next.slice(1); a.ratio = r2(next.reduce((x, y) => x + y, 0) / a.dose);
    if (a.dose === plan.dose && water(a) === water(plan)) a.ratio = plan.ratio;
  } else if (k === 'ratio') setActual(a, k, dir ? r1(a.ratio) + dir * FIELD.ratio.step : parseFloat(String(raw).replace(',', '.')), plan);
  else {
    const f = [...ACTUAL_ROWS, ICE_ROW, ...pourRows(pourPlan(a).length)].find(x => x.k === k);
    setActual(a, k, dir ? f.get(a) + dir * f.step : parseFloat(String(raw).replace(',', '.')), plan);
  }
}
const timeGap = (p, t) => t > p.timeMax ? t - p.timeMax : t < p.timeMin ? t - p.timeMin : 0;
// 무엇을 다르게 했는지: 다른 줄만 (bind = 'fb' 맛 평가 / 'bn' 노트 고치기)
function cmpCardHtml(x, effect, bind) {
  const rows = cmpDiffs(x), word = x.beanId ? '저장한' : '정한';
  return `<div class="card cmp-card" id="actual-cmp"><b>${rows.length ? `${word} 레시피와 다르게 한 점 ${rows.length}가지` : '다르게 한 점'}</b>
    ${rows.length ? cmpTableHtml({ ...x, rows }) : `<div class="summary cmp-same">✓ ${word} 레시피대로 내렸어요</div>`}</div>
    ${rows.length || effect ? `<label class="f">그래서 달라진 맛 <span class="muted">(선택)</span></label>
    <textarea class="f" data-${bind}="effect" placeholder="예: 신맛이 튀고 맛이 얇았음">${esc(effect)}</textarea>` : ''}`;
}

// 비교 줄: { label, plan, act, diff, changed }
function cmpRows(x) {
  const p = x.plan, a = x.recipe, n = Math.max(pourPlan(p).length, pourPlan(a).length);
  const mk = f => {
    const v = f.get(a), w = f.get(p), gap = v == null || w == null;
    const d = gap ? 0 : r1(v - w);
    return { k: f.k, label: f.label, plan: w == null ? '—' : w + f.unit, act: v == null ? '—' : v + f.unit, diff: gap ? (v == null ? '안 부음' : '더 부음') : d ? signed(d, f.unit) : '', changed: gap || d !== 0 };
  };
  const rows = ACTUAL_ROWS.map(mk);
  const dr = r1(r1(a.ratio) - r1(p.ratio));
  rows.splice(2, 0, { k: 'ratio', label: '비율', plan: ratioTxt(p), act: ratioTxt(a), diff: dr ? (dr > 0 ? '더 연하게' : '더 진하게') : '', changed: dr !== 0 });
  if (p.ice > 0 || a.ice > 0) rows.splice(2, 0, mk(ICE_ROW));
  rows.push(...pourRows(n).map(mk));
  if (x.grindDone) {   // 손으로 가는 시간은 늘 1~2초씩 달라서 3초부터 '다름'
    const d = x.grindDone - grindSec(p);
    rows.push({ k: 'grind', label: '원두 갈기', plan: fmtTime(grindSec(p)), act: fmtTime(x.grindDone), diff: d ? signed(d, '초') : '', changed: Math.abs(d) >= 3 });
  }
  if (x.time) {
    const d = timeGap(p, x.time);
    rows.push({ k: 'time', label: '추출 시간', plan: `${fmtTime(p.timeMin)}~${fmtTime(p.timeMax)}`, act: fmtTime(x.time), diff: d ? signed(d, '초') : '범위 안', changed: d !== 0 });
  }
  for (const g of GEAR) {
    const v = gearVal(p, g.k), w = gearVal(a, g.k);
    if (v && w && v !== w) rows.push({ k: g.k, gear: 1, label: g.label, plan: esc(v), act: esc(w), raw: `${v}→${w}`, diff: '바뀜', changed: true });
  }
  return rows;
}
// 레시피끼리 비교 (기본 ↔ 지금): 붓는 시각·갈기·목표 시간까지
function recipeRows(p, a) {
  const rows = cmpRows({ plan: p, recipe: a });
  const add = (k, label, x, y, diff) => rows.push({ k, label, plan: x, act: y, diff: x === y ? '' : diff || '바뀜', changed: x !== y });
  const tp = pourTimes(p), ta = pourTimes(a), gp = grindSec(p), ga = grindSec(a), range = r => `${fmtTime(r.timeMin)}~${fmtTime(r.timeMax)}`;
  if (patOf(p) || patOf(a)) for (let i = 1; i < Math.min(tp.length, ta.length); i++) add('at' + i, `${i + 2}차 시작`, fmtTime(tp[i]), fmtTime(ta[i]), signed(ta[i] - tp[i], '초'));
  for (let i = 0; i <= Math.max(p.pours | 0, a.pours | 0); i++) { const x = pourNote(p, i), y = pourNote(a, i); if (x !== y) add('note' + i, `${pourName(i)} 메모`, esc(x) || '없음', esc(y) || '없음'); }
  for (const g of GEAR) { const v = gearVal(p, g.k), w = gearVal(a, g.k); if (!v !== !w) { add(g.k, g.label, esc(v) || '없음', esc(w) || '없음'); rows[rows.length - 1].gear = 1; } }
  add('grind', '원두 갈기', fmtTime(gp), fmtTime(ga), signed(ga - gp, '초'));
  add('target', '목표 시간', range(p), range(a), a.timeMax - p.timeMax === a.timeMin - p.timeMin ? signed(a.timeMax - p.timeMax, '초') : '');
  return rows;
}
// 한눈에 볼 다른 점 (비율은 원두·물에서 따라 나오는 값이라 뺌)
const cmpDiffs = x => x.plan ? cmpRows(x).filter(y => y.changed && y.k !== 'ratio') : [];
const cmpText = x => cmpDiffs(x).map(y => `${y.label} ${y.raw || `${y.plan}→${y.act}`}`).join(', ');
function cmpChipsHtml(x) {
  if (!x.plan) return '';
  const ds = cmpDiffs(x);
  return ds.length ? `<div class="chips cmp-chips">${ds.map(y => `<span class="chip cmp-chip">${y.label} ${y.diff}</span>`).join('')}</div>`
    : `<div class="summary cmp-same">✓ ${x.beanId ? '저장한' : '정한'} 레시피대로 내렸어요</div>`;
}
function cmpTableHtml(x) {
  const head = x.head || [x.beanId ? '저장한 레시피' : '정한 레시피', '실제', '차이'];
  return `<table class="cmp"><thead><tr><th></th>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead>
    <tbody>${(x.rows || cmpRows(x)).map(y => `<tr class="${y.changed ? 'diff' : ''}${y.gear ? ' wrap' : ''}"><th>${y.label}</th><td>${y.plan}</td><td>${y.act}</td><td>${y.diff || '같음'}</td></tr>`).join('')}</tbody></table>`;
}
const cmpHtml = x => cmpChipsHtml(x) + cmpTableHtml(x);

// 캡처에서 읽은 레시피 ↔ 지금 레시피: 확인하고 맞추기
function recipeCaptureHtml(b) {
  const items = view.rcap, both = items.length > 1 && items[0].serve === items[1].serve;
  const any = items.some(c => !sameRecipe(beanRecipe(b, c.serve), applyAiRecipe({ ...beanRecipe(b, c.serve) }, c)));
  return `<div class="card cmp-card" id="rcap">
    <b>:i-file-text: 캡처에서 읽은 레시피${items.length > 1 ? ` ${items.length}개` : ''}</b>
    ${items.map((c, i) => {
      const cur = beanRecipe(b, c.serve), next = applyAiRecipe({ ...cur }, c), w = aiWarn(c);
      return `<div class="rcap-item">
      <div class="summary">${esc(aiRecipeText(c))}</div>
      ${w ? `<div class="hint">:i-warning: ${esc(w)}</div>` : ''}
      <div class="seg" style="margin-top:8px"><button data-act="rcap-serve" data-i="${i}" data-v="hot" class="${c.serve === 'hot' ? 'on' : ''}">:i-coffee: 핫 레시피에</button><button data-act="rcap-serve" data-i="${i}" data-v="ice" class="${c.serve === 'ice' ? 'on' : ''}">:i-snowflake: 아이스 레시피에</button></div>
      ${cmpTableHtml({ rows: recipeRows(cur, next), head: ['지금', '맞춘 뒤', '차이'] })}
      ${pourNotesHtml(next)}${methodHtml(next)}
      ${!c.clicks && !c.um ? '<div class="muted small">분쇄는 코만단테 클릭이나 µm 로 적혀 있지 않아 바꾸지 않았어요.</div>' : ''}
      ${items.length > 1 ? `<button class="btn-ghost small" data-act="rcap-drop" data-i="${i}">이건 빼기</button>` : ''}</div>`;
    }).join('')}
    ${both ? '<div class="hint">두 레시피가 같은 쪽으로 되어 있어요. 핫·아이스를 나눠 고르거나 하나를 빼 주세요.</div>' : ''}
    <div class="muted small" style="margin-top:6px">캡처에 없는 값은 지금 레시피 그대로 둬요. 저장하면 기본 레시피가 되고, 변경 이력에서 되돌릴 수 있어요.</div>
    <div class="btns"><button data-act="rcap-cancel">취소</button><button class="btn-primary" data-act="rcap-apply" data-id="${b.id}" ${any && !both ? '' : 'disabled'}>${any ? (items.length > 1 && !both ? '핫·아이스 각각 저장' : '이 레시피로 맞추기') : '지금 레시피와 같아요'}</button></div>
  </div>`;
}

// 이번 추출이 레시피(또는 일부러 조정한 값)에서 벗어났나 → 맛이 아쉬워도 레시피 조정 추천을 기본으로 꺼 둠
const offTrack = s => !s.keepSnap && !sameRecipe(alignGear(s.actual, s.recipe), s.recipe);
// 다음 레시피의 출발점: 실제로 내린 값을 반영하기로 했으면 그 값, 아니면 저장한 레시피
const snapFrom = s => s.keepSnap ? { ...s.actual, ratio: clamp(s.actual.ratio, FIELD.ratio.min, FIELD.ratio.max) } : s.base;
// 지금 화면에서 고치는 '실제로 내린 레시피' (맛 평가 / 지난 노트 고치기)
function actualCtx() {
  if (location.hash.startsWith('#/rate')) return session && { a: session.actual, plan: session.base, start: session.recipe, h: session.fb };
  if (location.hash.startsWith('#/note')) return view.bn && { a: view.bn.actual, plan: view.bn.plan, start: view.bn.plan, h: view.bn };
  return null;
}

// ───────── 추출 노트 (1차·2차…) 공용 ─────────
// v2.2~2.4 에서 체크한 실수 — 2.5 부터는 '추출할 때 설정값'으로 대신하고, 옛 노트 표시용으로만 남김
const MISTAKES = [
  { k: 'grind',      label: '분쇄도를 다르게 맞춤' },
  { k: 'dose',       label: '원두 양이 달랐음' },
  { k: 'temp',       label: '물 온도가 달랐음' },
  { k: 'bloom',      label: '뜸 물·뜸 시간이 어긋남' },
  { k: 'pourAmt',    label: '붓는 양이 어긋남' },
  { k: 'pourTiming', label: '붓는 타이밍이 늦거나 빨랐음' },
  { k: 'pourFast',   label: '물줄기가 굵고 세게 부음' },
  { k: 'wall',       label: '드리퍼 벽에 물을 부음' },
  { k: 'channel',    label: '물이 한쪽으로 빠짐(물길)' },
  { k: 'filter',     label: '필터를 안 헹굼·잘못 접음' },
];
const MISTAKE = Object.fromEntries(MISTAKES.map(m => [m.k, m]));
const mistakeText = x => [...(x.mistakes || []).map(k => MISTAKE[k]?.label || k), (x.mistakeText || '').trim(), ...causesOf(x.causes).map(c => c.t)].filter(Boolean).join(', ');
// 같은 원두의 몇 번째 추출인지 (오래된 것부터 1차)
function brewNo(x, list = state.brews) {
  if (!x.beanId) return 0;
  return list.filter(y => y.beanId === x.beanId && y.at <= x.at).length;
}
function prevNoteHtml(x) {
  const taste = x.flaws?.length ? flawText(x.flaws) : [BAL.find(([v]) => v === x.balance)?.[1], STR.find(([v]) => v === x.strength)?.[1]].filter(Boolean).join(' · ');
  const mk = mistakeText(x);
  return `<div class="summary">${x.rating ? '★'.repeat(x.rating) + ' · ' : ''}${esc(taste)}${x.time ? ` · :i-timer: ${fmtTime(x.time)}` : ''}</div>${gearLine(x.recipe)}
    ${cmpDiffs(x).length ? `<div class="summary">레시피와 다르게 내린 점</div>${cmpChipsHtml(x)}` : ''}
    ${mk ? `<div class="summary">:i-warning: 실수: ${esc(mk)}</div>` : ''}
    ${x.effect ? `<div class="summary">→ 맛 변화: ${esc(x.effect)}</div>` : ''}
    ${x.words?.length ? `<div class="chips">${x.words.map(w => wordChip(w)).join('')}</div>` : ''}
    ${x.memo ? `<div class="summary">:i-note-pencil: ${esc(x.memo)}</div>` : ''}
    ${x.applied ? `<div class="summary">:i-wrench: 그때 고친 레시피: ${esc(x.applied)}</div>` : ''}`;
}

// 로스팅 정보가 '모름'인 원두(또는 표준 추출 결과로 원두를 만들 때)만, 맛·뜸 관찰로 분류 변경을 제안
// 신맛 → 더 밝은 로스팅, 쓴맛 → 더 어두운 로스팅. 근거가 두 가지 이상이거나 맛이 강하면 기본 체크.
function roastSuggest() {
  const s = session, fb = s.fb;
  if (s.tune) return null;              // 체크리스트로 직접 조정할 때는 로스팅 분류를 건드리지 않음
  if (s.serve === 'ice') return null;   // 얼음에 희석된 맛으로는 로스팅을 추정하지 않음 (핫 레시피까지 바뀌는 것도 방지)
  let roast, prev = [], process = 'washed', age = null;
  if (s.src.type === 'bean') {
    const bean = beanById(s.src.id);
    if (!bean || bean.roastKnown !== false) return null;
    roast = bean.roast; process = bean.process; age = daysSince(bean.roastDate);
    prev = state.brews.filter(x => x.beanId === bean.id);
  } else {
    if (!fb.saveAsBean) return null;
    roast = s.src.id;
  }
  const b = fb.balance;
  if (!b) return null;
  const dir = b < 0 ? -1 : 1;
  const to = ROASTS[ROASTS.indexOf(roast) + dir];
  if (!to) return null;
  const reasons = [];
  if (Math.abs(b) >= 2) reasons.push(b < 0 ? '신맛이 강함' : '쓴맛이 강함');
  if (!prev.length) reasons.push(`첫 추출에서 ${b < 0 ? '신맛' : '쓴맛'}`);
  else if (Math.sign(prev[0].balance) === dir) reasons.push(`지난 추출도 ${b < 0 ? '신맛' : '쓴맛'}`);
  // 부풂이 적으면 밝은 로스팅, 많으면 어두운 로스팅 쪽 (로스팅 3일 이내는 가스 때문에 판단 제외)
  if (fb.bloom != null && fb.bloom === dir && !(age != null && age <= 3)) reasons.push(dir < 0 ? '뜸이 거의 안 부풂' : '뜸이 많이 부풂');
  if (!reasons.length) return null;
  return {
    from: roast, to, process,
    strong: reasons.length >= 2 || Math.abs(b) >= 2,
    why: `${reasons.join(' · ')} → ${ROAST_LABEL[to]}에 가까워 보여요. ${ROAST_LABEL[to]} 표준 레시피로 다시 맞춥니다.`,
  };
}
function nextRecipe() {
  const s = session, r = s.recipe;
  if (s.tune) { tuneRefresh(s.tune, snapFrom(s), s.fb.time, offTrack(s)); return { ...s.tune.edit }; }
  const rs = roastSuggest();
  const roastOn = !!(rs && s.roastOn);
  let out;
  if (roastOn) { out = keepGear(recipeFromStd(rs.to, rs.process), snapFrom(s)); setDose(out, r.dose, { ...out }); }
  else out = { ...snapFrom(s) };
  suggest(r, s.fb).forEach((x, i) => { if (s.sugOn[i] && !(roastOn && x.k !== 'ratio')) applyDelta(out, x.k, x.d); });
  return out;
}
function saveRate() {
  const s = session, fb = s.fb;
  const bean = s.src.type === 'bean' ? beanById(s.src.id) : null;
  if (!bean && fb.saveAsBean && !fb.beanName.trim()) { toast('원두 이름을 입력하세요'); return; }
  const next = nextRecipe();
  const rs = roastSuggest(), roastOn = !!(rs && s.roastOn);
  const roastText = roastOn ? `로스팅 분류 ${ROAST_LABEL[rs.from]}→${ROAST_LABEL[rs.to]}(추정)` : '';
  const change = diffText(s.base, next);
  const flaws = s.tune ? [...s.tune.flaws] : [];
  const applied = [roastText, s.serve === 'ice' && change ? `아이스 ${change}` : change].filter(Boolean).join(', ');
  const brew = {
    id: uid(), at: Date.now(), serve: s.serve, beanId: bean ? bean.id : null,
    beanName: bean ? bean.name : `표준 · ${ROAST_LABEL[s.src.id]}`,
    roast: bean ? bean.roast : s.src.id,
    plan: { ...s.base }, recipe: { ...s.actual }, grindDone: fb.grind, time: fb.time || null,
    balance: fb.balance, strength: fb.strength, bloom: fb.bloom ?? null, rating: fb.rating || null, memo: '', applied,
    effect: fb.effect.trim(), words: [],
  };
  if (s.tune) {
    // 체크리스트로 평가하면 밸런스·농도는 고른 맛에서 추려 기록 (기록 카드·시트용)
    brew.flaws = flaws;
    const ck = causesOf(s.tune.causes, flaws).map(c => c.k);
    if (ck.length) brew.causes = ck;
    Object.assign(brew, flawScore(flaws));
  }
  let target = bean;
  if (!bean && fb.saveAsBean) {
    target = newBean({ name: fb.beanName.trim(), roast: roastOn ? rs.to : s.src.id, roastKnown: false, process: s.process || 'washed', roastDate: '', roaster: '', origin: '', notes: '' });
    changeRecipe(target, s.serve, next, `표준 ${s.serve === 'ice' ? '아이스 ' : ''}추출 평가로 생성${roastText ? ` (${roastText})` : ''}${change ? ': ' + change : ''}`, { brewId: brew.id });
    brew.beanId = target.id; brew.beanName = target.name;
  } else if (bean && applied) {
    if (roastOn) bean.roast = rs.to;
    changeRecipe(bean, s.serve, next, (flaws.length ? `맛 체크(${flawText(flaws)}) → ` : '') + applied, { brewId: brew.id });
  }
  if (target) setCare(target, s.tune, brew.id);
  state.brews.unshift(brew);
  const note = { ...cleanNote(s.nf), id: 'n_' + brew.id, at: brew.at, brewId: brew.id, beanId: brew.beanId, beanName: brew.beanName, one: 1 };
  state.notes = [note, ...(state.notes || [])];
  mirrorNote(brew, note);
  save(); sharedCache = null;
  keepAwake(false); clearInterval(noteTimerInt);
  session = null; view.nf = null;
  if (target) { toast(applied ? `다음 추출부터: ${applied}` : careOf(target).length ? '노트를 저장했어요. 다음 추출 화면에서 주의할 점을 알려 드려요' : `${brewNo(brew) || ''}차 노트를 저장했어요`); go('/bean/' + target.id, true); }
  else { toast('노트를 저장했어요'); go('/notes', true); }
}

// ───────── 화면: 레시피 수정 (원두 상세 › 맛 체크리스트) ─────────
// 맛 평가를 이미 저장했거나 건너뛴 뒤에도, 마지막으로 마신 맛을 골라 다음 레시피를 고친다.

function viewTune(id, sv) {
  const b = beanById(id);
  if (!b) return `<div class="empty">원두를 찾을 수 없어요.</div>`;
  if (!view.tuneServe) view.tuneServe = sv === 'hot' || sv === 'ice' ? sv : state.brews.find(x => x.beanId === id)?.serve === 'ice' ? 'ice' : 'hot';
  const serve = view.tuneServe;
  if (!view.tune) view.tune = newTune();
  const t = view.tune, cur = beanRecipe(b, serve);
  const last = state.brews.find(x => x.beanId === id && (x.serve || 'hot') === serve);
  const res = tuneRefresh(t, cur, last?.time || 0);
  return `
    <h1><a href="#/bean/${id}" class="btn-ghost">‹</a><span class="grow">레시피 수정</span></h1>
    <div class="muted small">${esc(b.name)} — ${summary(cur)}</div>
    <div class="seg" style="margin-top:10px">
      <button data-act="tune-serve" data-v="hot" class="${serve === 'hot' ? 'on' : ''}">:i-coffee: 핫 레시피</button>
      <button data-act="tune-serve" data-v="ice" class="${serve === 'ice' ? 'on' : ''}">:i-snowflake: 아이스 레시피</button>
    </div>
    ${last ? `<div class="muted small" style="margin-top:6px">마지막 추출 ${fmtDate(last.at)}${last.time ? ` · ${fmtTime(last.time)} 걸림 (추천에 반영)` : ''}</div>` : ''}

    <label class="f">맛이 아쉬운 부분 <span class="muted">(여러 개 선택)</span></label>
    ${tuneChecklistHtml(t)}

    <h2 id="tune-plan">다음 수정안</h2>
    <div class="card">${tunePanelHtml(t, res, cur)}</div>
    ${tuneCompareHtml(baseRecipe(b, serve), cur, t.edit)}
    <div class="btns"><a class="btn" href="#/bean/${id}" style="text-align:center">취소</a><button class="btn-primary" data-act="tune-save" data-id="${id}" ${sameRecipe(t.edit, cur) && !makeCare(t) ? 'disabled' : ''}>수정안 저장</button></div>
  `;
}
// 기본 → 지금 → 조정 후: 하나라도 달라진 줄만
function refreshTuneDiff() {
  const b = location.hash.startsWith('#/tune/') && beanById(location.hash.split('/')[2]), t = b && activeTune();
  if (!t) return;
  const cur = beanRecipe(b, view.tuneServe), same = sameRecipe(t.edit, cur), hint = $('#tune-next'), box = document.createElement('div');
  if (hint) { hint.className = 'hint' + (same ? '' : ' good'); hint.textContent = same ? '레시피 값은 그대로예요.' : `다음 레시피: ${diffText(cur, t.edit)}`; }
  box.innerHTML = withIcons(tuneCompareHtml(baseRecipe(b, view.tuneServe), cur, t.edit));
  $('#tune-cmp').innerHTML = box.querySelector('#tune-cmp').innerHTML;
  $('[data-act=tune-save]').disabled = same && !makeCare(t);
}
function tuneCompareHtml(base, cur, next) {
  const now = recipeRows(base, cur), aft = recipeRows(base, next), step = recipeRows(cur, next);
  const by = (rows, k) => rows.find(y => y.k === k), keys = [...new Set([...now, ...aft].map(y => y.k))];
  const rows = keys.map(k => ({ n: by(now, k), a: by(aft, k), s: by(step, k) })).filter(x => x.n?.changed || x.a?.changed || x.s?.changed);
  return `<h2>기본 레시피에서 어떻게 바뀌나요</h2>
    <div class="card cmp-card" id="tune-cmp">${!rows.length ? '<div class="summary cmp-same">✓ 아직 기본 레시피 그대로예요</div>' : `<table class="cmp"><thead><tr><th></th><th>기본</th><th>지금</th><th>조정 후</th></tr></thead>
      <tbody>${rows.map(({ n, a, s }) => `<tr class="${s?.changed ? 'diff' : ''}${(n || a).gear ? ' wrap' : ''}"><th>${(n || a).label}</th><td>${(n || a).plan}</td><td>${n?.act ?? '—'}</td><td>${a?.act ?? '—'}${a?.changed && a.diff ? `<small class="cmp-sub">기본보다 ${a.diff}</small>` : ''}</td></tr>`).join('')}</tbody></table>
      <div class="muted small" style="margin-top:6px">색칠된 줄이 이번에 바뀌는 값이에요.</div>`}</div>`;
}
function saveTune(id) {
  const b = beanById(id), t = view.tune, serve = view.tuneServe;
  const cur = beanRecipe(b, serve);
  const change = diffText(cur, t.edit);
  const care = makeCare(t);
  if (!change && !care) { toast('바뀌는 값이 없어요'); return; }
  if (t.flaws.length) setCare(b, t);
  if (change) changeRecipe(b, serve, t.edit, `${t.flaws.length ? `맛 체크(${flawText(t.flaws)})` : '직접 조정'} → ${serve === 'ice' ? '아이스 ' : ''}${change}`, { flaws: [...t.flaws] });
  save();
  toast(change ? `다음 추출부터: ${change}` : '다음 추출 화면에서 주의할 점을 알려 드려요');
  view.rserve = serve;
  go('/bean/' + id, true);
}

// ───────── 화면: 표준 레시피 ─────────

function rangeTxt(a, b, fn = v => v) { return a === b ? fn(a) : `${fn(a)}~${fn(b)}`; }
function viewStandard() {
  const S = STD_ROASTS.map(r => [r, state.standard[r]]);
  const row = (label, fn) => `<tr><th>${label}</th>${S.map(([, s]) => `<td>${fn(s)}</td>`).join('')}</tr>`;
  return `
    <h1><span class="grow">:i-clipboard-text: 표준 레시피</span><a class="btn btn-sm" href="#/standard/edit">편집</a></h1>
    <div class="muted small" style="margin-bottom:8px">${esc(grinder().name)} 기준 · 새 원두는 이 표의 가운데 값에서 시작해요</div>
    <div class="tbl-wrap"><table class="std">
      <thead><tr><th>항목</th>${S.map(([r]) => `<th>${ROAST_LABEL[r]}</th>`).join('')}</tr></thead>
      <tbody>
        ${row('원두', s => `${s.dose}g`)}
        ${row('물', s => rangeTxt(Math.round(s.dose * s.ratioMin), Math.round(s.dose * s.ratioMax), v => v + 'g'))}
        ${row('비율', s => `1:${rangeTxt(s.ratioMin, s.ratioMax)}`)}
        ${row('분쇄(클릭)', s => rangeTxt(clicksDisp(s.clicksMin), clicksDisp(s.clicksMax)))}
        ${row('분쇄(µm 추정)', s => rangeTxt(clicksToUm(s.clicksMin), clicksToUm(s.clicksMax)))}
        ${row('물 온도', s => rangeTxt(s.tempMin, s.tempMax) + '°C')}
        ${row('뜸 들이기', s => `${s.bloomWater}g, ${s.bloomTime}초`)}
        ${row('뜸 후 붓기', s => `${s.pours}회`)}
        ${row('총 추출 시간', s => rangeTxt(s.timeMin, s.timeMax, fmtTime))}
        <tr><th>맛 방향</th>${S.map(([, s]) => `<td class="taste">${esc(s.taste)}</td>`).join('')}</tr>
      </tbody>
    </table></div>
    ${state.stdUpgraded ? `<div class="hint good">표준을 추천값으로 바꿨어요 (예전보다 물이 조금 많고 다크는 덜 진해요). 예전 값은 편집 › '처음 표(진하게)'로 되돌릴 수 있어요.</div>` : ''}
    <div class="hint">:i-snowflake: 아이스: 표의 물 양 그대로, 얼음을 가득 채운 잔 위로 내려요 (미디엄 15g·물 233g으로 마셔 보고 농도가 적당했던 기준).</div>
    <div class="hint">미디엄라이트·미디엄다크는 양옆 값의 평균으로 자동 계산돼요.<br>
      가공방식 보정: ${Object.values(PROCESS).filter(p => p.note).map(p => `${p.label} ${p.temp ? p.temp + '°C' : ''}${p.clicks ? ' +' + p.clicks + '클릭' : ''}`).join(' · ')}</div>
    <h2>표준으로 바로 추출</h2>
    <div class="seg">${ROASTS.map(r => `<a class="btn btn-sm" href="#/brew/std/${r}">${ROAST_LABEL[r]}</a>`).join('')}</div>
    <h2>추천 표준의 근거</h2>
    <div class="card small">
      <b>비율</b> — SCA 골든컵 기준은 물 1L당 원두 55g(≈1:18). 핸드드립은 보통 라이트 1:16~17, 미디엄 1:15~16, 다크 1:14~15에서 시작해요. 다크는 성분이 잘 녹아 나와 진하게(1:12~13) 내리면 쓴맛이 쉽게 강해져요.<br>
      <b>온도</b> — 밝게 볶을수록 단단해서 뜨겁게(94~97°C), 진하게 볶을수록 쓴맛이 빨리 나와 낮게(86~90°C).<br>
      <b>분쇄</b> — 코만단테로 V60은 보통 20~28클릭. 라이트는 곱게, 다크는 굵게.<br>
      <b>뜸</b> — 원두의 2~2.7배 물로 30~45초. 밝은 로스팅일수록 길게.<br>
      <span class="muted">진한 커피를 좋아하면 편집 › '처음 표(진하게)'를 쓰거나, 맛 평가에서 '연하다'를 고르면 비율을 진하게 맞춰 드려요.</span>
    </div>
    <h2>맛 보정 원리</h2>
    <div class="card small">
      <b>신맛·밍밍함</b> = 덜 추출 → 더 곱게(클릭 ↓) 또는 온도 ↑<br>
      <b>쓴맛·떫음</b> = 과하게 추출 → 더 굵게(클릭 ↑) 또는 온도 ↓<br>
      <b>연하다</b> → 물을 줄이기(비율 ↓) / <b>진하다</b> → 물을 늘리기(비율 ↑)<br>
      <span class="muted">추출 후 맛 평가를 하면 이 원리대로 다음 레시피를 제안해요.</span>
    </div>
  `;
}

const STD_EDIT = [
  ['dose', '원두(g)'], ['ratioMin', '비율 최소'], ['ratioMax', '비율 최대'], ['clicksMin', '분쇄 최소'], ['clicksMax', '분쇄 최대'],
  ['tempMin', '온도 최소(°C)'], ['tempMax', '온도 최대(°C)'], ['bloomWater', '뜸 물(g)'], ['bloomTime', '뜸 시간(초)'], ['pours', '뜸 후 붓기(회)'],
  ['timeMin', '시간 최소(분:초)'], ['timeMax', '시간 최대(분:초)'], ['taste', '맛 방향'],
];
function viewStdEdit() {
  if (!view.std) view.std = structuredClone(state.standard);
  return `
    <h1><a href="#/standard" class="btn-ghost">‹</a>표준 레시피 편집</h1>
    ${STD_ROASTS.map(r => `
      <h2>${ROAST_LABEL[r]}</h2>
      <div class="card">${STD_EDIT.map(([k, l]) => {
        const v = view.std[r][k];
        const disp = k.startsWith('clicks') ? clicksDisp(v) : k.startsWith('time') ? fmtTime(v) : v;
        return `<div class="ed-row"><div class="lbl">${l}</div><input data-std="${r}" data-k="${k}" value="${esc(disp)}" style="width:${k === 'taste' ? '150px' : '90px'}"></div>`;
      }).join('')}</div>`).join('')}
    <h2>미리 만든 표준 불러오기</h2>
    <div class="seg">${Object.entries(STANDARD_PRESETS).map(([k, p]) => `<button data-act="std-preset" data-v="${k}">${p.label}</button>`).join('')}</div>
    <div class="muted small" style="margin-top:4px">불러온 뒤 저장을 눌러야 적용돼요.</div>
    <div class="btns"><button class="btn-primary" data-act="std-save">저장</button></div>
  `;
}

// 공유받은 원두의 추출 기록 카드
function brewCard(x, list) {
  const bal = BAL.find(([v]) => v === x.balance)?.[1], str = STR.find(([v]) => v === x.strength)?.[1];
  const no = brewNo(x, list || state.brews), mk = mistakeText(x);
  return `<div class="card">
    <div class="row"><div class="grow">${no ? `<span class="chip no-chip">${no}차</span> ` : ''}<b>${esc(x.beanName)}</b> <span class="muted small">${fmtDate(x.at)}</span></div>${x.rating ? `<span style="color:var(--accent)">${'★'.repeat(x.rating)}</span>` : ''}</div>
    <div class="chips">${x.serve === 'ice' ? '<span class="chip">:i-snowflake: 아이스</span>' : ''}${x.flaws?.length ? x.flaws.map(k => `<span class="chip flaw-chip">${esc(FLAW[k]?.label || k)}</span>`).join('') : `<span class="chip">${bal}</span><span class="chip">${str}</span>`}${x.time ? `<span class="chip">:i-timer: ${fmtTime(x.time)}</span>` : ''}${x.bloom != null ? `<span class="chip">뜸 ${BLOOM.find(([v]) => v === x.bloom)?.[1]}</span>` : ''}</div>
    <div class="summary">${summary(x.recipe)}</div>${gearLine(x.recipe)}
    ${cmpChipsHtml(x)}
    ${cmpDiffs(x).length ? `<details class="cmp-more"><summary>레시피와 비교표</summary>${cmpTableHtml(x)}</details>` : ''}
    ${mk ? `<div class="summary mk-line">:i-warning: 실수: ${esc(mk)}</div>` : ''}
    ${x.effect ? `<div class="summary">→ 맛 변화: ${esc(x.effect)}</div>` : ''}
    ${x.words?.length ? `<div class="chips">${x.words.map(w => wordChip(w)).join('')}</div>` : ''}
    ${x.memo ? `<div class="summary">:i-note-pencil: ${esc(x.memo)}</div>` : ''}
    ${x.applied ? `<div class="summary">:i-wrench: 다음 레시피: ${esc(x.applied)}</div>` : ''}
  </div>`;
}

// ───────── 화면: 설정 ─────────

function viewSettings() {
  return `
    <h1>:i-gear-six: 설정</h1>
    ${memoHtml('settings')}
    <label class="f">그라인더</label>
    <div class="seg">${Object.entries(GRINDERS).map(([k, g]) => `<button data-act="grinder" data-v="${k}" class="${state.settings.grinderId === k ? 'on' : ''}">${g.name}</button>`).join('')}</div>
    <div class="muted small" style="margin-top:4px">클릭 수는 그라인더에 맞게 자동 환산돼요 (C40 1클릭 ≈ 30µm, Red Clix 1클릭 ≈ 15µm). <a href="#/grind">분쇄도 계산기 ›</a></div>

    <h2>분쇄도 보정 (µm)</h2>
    <div class="card">
      <div class="muted small">같은 그라인더도 0점·날 마모에 따라 같은 클릭이 다른 굵기가 돼요. 언스페셜티 '분쇄도 가이드' 같은 사진 분석으로 내 그라인더를 한 번 측정해 넣으면, µm 레시피를 내 클릭으로 정확히 바꿔 드려요. (측정 오차 ±50µm 정도)</div>
      <div class="row" style="margin-top:10px">
        <input class="f" id="calib-clicks" inputmode="decimal" placeholder="클릭" value="${state.settings.calib ? clicksDisp(state.settings.calib.clicks) : ''}" style="flex:1">
        <span class="muted">클릭 =</span>
        <input class="f" id="calib-um" inputmode="numeric" placeholder="µm" value="${state.settings.calib ? state.settings.calib.micron : ''}" style="flex:1">
        <span class="muted">µm</span>
      </div>
      <div class="summary">현재: 1클릭 ≈ ${r1(umPerClick() * grinder().micron / 30)}µm ${state.settings.calib ? '(측정값으로 보정됨)' : '(기본값)'}</div>
      <div class="btns"><button data-act="calib-reset">기본값으로</button><button class="btn-primary" data-act="calib-save">보정 저장</button></div>
    </div>

    <h2>원두 갈기 속도</h2>
    <div class="card">
      <div class="muted small">내 그라인더로 원두 1g을 가는 데 걸리는 시간이에요. 레시피의 갈기 시간은 '원두량 × 이 값'으로 계산해 원두량이 바뀌면 같이 바뀌어요. 추출 화면의 갈기 타이머로 재고 '이 속도로 기억'을 누르면 여기에 들어가요.</div>
      <div class="row" style="margin-top:10px">
        <input class="f" id="grind-perg" inputmode="decimal" value="${r1(grindPerG({ dose: 1 }))}" style="flex:1">
        <span class="muted">초 / 원두 1g</span>
      </div>
      <div class="summary">지금: 15g ≈ ${fmtTime(Math.round(15 * grindPerG({ dose: 1 })))} · 20g ≈ ${fmtTime(Math.round(20 * grindPerG({ dose: 1 })))}</div>
      <div class="btns"><button data-act="grind-reset">기본값 (2.5초)</button><button class="btn-primary" data-act="grind-save">저장</button></div>
    </div>

    <h2>계정</h2>
    <div class="card">${accountPanel()}</div>

    <h2>백업·복원</h2>
    <div class="card">
      <div class="muted small">원두·레시피·기록을 텍스트로 복사해 메모앱이나 카톡에 보관하고, 복원할 때 붙여넣으세요.</div>
      <div class="btns"><button data-act="backup-copy">백업 복사</button><button data-act="restore-open">복원</button></div>
      ${view.restore ? `<textarea class="f" id="restore-text" placeholder="백업 텍스트 붙여넣기" style="margin-top:10px"></textarea>
        <div class="btns"><button class="btn-primary" data-act="restore-do">복원 실행 (현재 데이터 덮어씀)</button></div>` : ''}
      ${view.backup ? `<textarea class="f" readonly style="margin-top:10px" id="backup-text">${esc(view.backup)}</textarea>` : ''}
    </div>

    <h2>데이터</h2>
    <div class="card small">원두 ${state.beans.length}개 · 기록 ${state.brews.length}개 · 카페 ${(state.cafes || []).length}곳
      <div class="btns"><button class="btn-danger" data-act="reset-all">모든 데이터 초기화</button></div>
    </div>
    <div class="muted small" style="text-align:center;margin-top:20px">내 커피 레시피 v${APP_VERSION}</div>
  `;
}

// ───────── 원두 생성 ─────────

// 표준(로스팅·가공) 시작점 + 지난번에 쓴 물·기물
function startRecipe(f) {
  return { ...recipeFromStd(f.roast, f.process), ...lastGear() };
}
// 사진에서 읽은 레시피(0 = 모름)를 표준 레시피 위에 덮어씀
function applyAiRecipe(r, a) {
  const ok = (v, k) => v > 0 && v >= FIELD[k].min && v <= FIELD[k].max;
  const pours = (a.pours || []).filter(v => v > 0).slice(0, FIELD.pours.max);
  if (pours.length || a.method) for (const k of ['ice', 'pourAt', 'pourNotes', 'grindNote', 'method']) delete r[k];   // 다른 레시피의 설명이 섞이지 않게
  if (ok(a.dose, 'dose')) setDose(r, a.dose, { ...r });
  if (ok(a.temp, 'temp')) r.temp = Math.round(a.temp);
  if (ok(a.bloomTime, 'bloomTime')) r.bloomTime = Math.round(a.bloomTime);
  const clicks = a.clicks || (a.um ? umToClicks(a.um) : 0);
  if (ok(clicks, 'clicks')) r.clicks = r1(clicks);
  const sum = pours.reduce((x, y) => x + y, 0), restBloom = a.water > 0 && pours.length ? a.water - sum : 0;
  if (ok(a.bloomWater, 'bloomWater')) r.bloomWater = Math.round(a.bloomWater);
  else if (ok(restBloom, 'bloomWater')) r.bloomWater = Math.round(restBloom);   // 뜸 물이 안 적혀 있으면 전체에서 뺀 나머지
  if (pours.length) { r.pours = pours.length; r.pourAmts = pours.map(v => Math.round(v)); }
  if (pours.length && (a.pourAt || []).length === pours.length && a.pourAt.slice(1).some(v => v > 0)) r.pourAt = a.pourAt.map(v => Math.round(v));
  const total = aiTotal(a) || (pours.length ? r.bloomWater + sum : 0);
  if (total > 0) r.ratio = r2(clamp(total / r.dose, FIELD.ratio.min, FIELD.ratio.max));
  if (a.ice > 0) setIce(r, a.ice);
  const inT = v => v >= 60 && v <= 480;
  if (inT(a.timeMin) && inT(a.timeMax) && a.timeMin < a.timeMax) { r.timeMin = Math.min(a.timeMin, FIELD.timeMin.max); r.timeMax = a.timeMax; }
  else if (inT(a.totalTime)) { r.timeMin = Math.round((a.totalTime - 15) / 10) * 10; r.timeMax = Math.round((a.totalTime + 15) / 10) * 10; }
  (a.pourNotes || []).forEach((x, i) => { if (x && i <= (r.pours | 0)) setPourNote(r, i, x); });
  if (a.dripper && a.dripper !== r.dripper) delete r.filter;   // 드리퍼가 달라지면 필터도 다를 수 있음 (물·포트·서버는 내 것 그대로)
  for (const k of ['dripper', 'grindNote', 'method']) if (a[k]) r[k] = a[k];
  return r;
}
// 적힌 총량과 회차별 붓기 합이 조금 다르면 실제로 붓는 순서(합)를 따른다
function aiPourSum(a) { return a.bloomWater > 0 && a.pours?.length ? a.bloomWater + a.pours.reduce((x, y) => x + y, 0) : 0; }
function aiTotal(a) { const t = aiPourSum(a); return t && (!(a.water > 0) || Math.abs(t - a.water) <= a.water * 0.2) ? t : a.water || 0; }
function aiWarn(a) {
  const t = aiPourSum(a);
  return [a.water > 0 && t && t !== a.water ? `적힌 물은 ${a.water}g인데 붓기를 더하면 ${t}g이에요. ${aiTotal(a)}g으로 맞췄어요` : '', a.check || ''].filter(Boolean).join(' / ');
}
function aiRecipeText(a) {
  const parts = [];
  if (a.dose > 0) parts.push(`원두 ${a.dose}g`);
  if (a.water > 0) parts.push(`물 ${a.water}g`);
  if (a.ice > 0) parts.push(`얼음 ${a.ice}g`);
  if (a.clicks > 0) parts.push(`${clicksDisp(a.clicks)}클릭`); else if (a.um > 0) parts.push(`분쇄 ${a.um}µm ≈ ${clicksDisp(umToClicks(a.um))}클릭`);
  if (a.temp > 0) parts.push(`${a.temp}°C`);
  if (a.bloomWater > 0) parts.push(`뜸 ${a.bloomWater}g${a.bloomTime > 0 ? ` ${a.bloomTime}초` : ''}`);
  if (a.pours?.length) parts.push(`붓기 ${a.pours.join('-')}g`);
  if (a.timeMin > 0 && a.timeMax > a.timeMin) parts.push(`총 ${fmtTime(a.timeMin)}~${fmtTime(a.timeMax)}`); else if (a.totalTime > 0) parts.push(`총 ${fmtTime(a.totalTime)}`);
  return parts.join(' · ');
}
function newBean(f) {
  const b = {
    id: uid(), created: Date.now(), archived: false,
    name: f.name, roaster: f.roaster, origin: f.origin, process: f.process, roast: f.roast, roastKnown: f.roastKnown !== false,
    roastDate: f.roastDate, notes: f.notes, recipeUrl: safeUrl(f.recipeUrl),
    recipe: f.rec?.hot ? cleanRec(f.rec.hot) : startRecipe(f), history: [],
  };
  b.start = { at: b.created, recipe: { ...b.recipe }, label: startLabel(f) };
  if (f.rec?.ice) changeRecipe(b, 'ice', cleanRec(f.rec.ice), '아이스 기본 레시피 등록', { base: 1 });
  state.beans.unshift(b);
  return b;
}
function startLabel(f) {
  const p = PROCESS[f.process];
  return `표준 ${ROAST_LABEL[f.roast]}${f.process && f.process !== 'washed' ? '·' + p.label : ''}${f.ai?.some(x => x.serve === 'hot') ? ' · 사진 속 레시피' : f.touched?.hot ? ' · 직접 맞춤' : ''}`;
}

// ───────── 사진 → AI 자동 입력 ─────────
// 사진은 폰에서 줄여(긴 변 1568px JPEG) 서버(Apps Script)로 보내고, 서버가 Claude API 로 읽어 정해진 칸(JSON)으로 돌려준다.
// API 키는 서버(스크립트 속성)에만 있고 앱·웹에는 없다.

function aiPhotoCard(kind, desc, withRecipe) {
  return `<div class="card ai-card">
    <b>:i-camera: 사진으로 자동 입력</b>
    <div class="muted small">${esc(desc)} 채운 뒤 꼭 맞는지 확인해 주세요.</div>
    <div class="btns"><button class="btn-primary" data-act="ai-photo" data-kind="${kind}">:i-camera: ${withRecipe ? '봉투 사진' : '사진 찍기·고르기'}</button>${withRecipe ? '<button data-act="ai-photo" data-kind="recipe">:i-file-text: 레시피 캡처</button>' : ''}</div>
    <input type="file" id="ai-file" accept="image/*" multiple hidden data-kind="${kind}">
  </div>`;
}
const AI_MAX_PARTS = 6;   // 서버(Code.gs AI_IMAGES)와 같게
// 사진 한 장 → JPEG 조각들. 웹페이지 전체 캡처처럼 세로로 긴 그림은 조금씩 겹치게 잘라 보낸다 (한 장으로 줄이면 글자를 못 읽음)
async function imageToParts(file, max = 1568) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('사진을 열 수 없어요 (JPG·PNG 사진을 골라 주세요)')); i.src = url; });
    const W = img.naturalWidth, H = img.naturalHeight;
    const partH = H > W * 2.4 ? Math.round(W * 1.8) : H, step = Math.round(partH * 0.92);
    const tops = [0];
    while (tops[tops.length - 1] + partH < H) tops.push(Math.min(tops[tops.length - 1] + step, H - partH));
    if (tops.length > AI_MAX_PARTS) throw new Error('캡처가 너무 길어요. 레시피가 나온 부분만 잘라서 올려 주세요');
    return tops.map(top => {
      const k = Math.min(1, max / Math.max(W, partH)), c = document.createElement('canvas');
      c.width = Math.round(W * k); c.height = Math.round(partH * k);
      c.getContext('2d').drawImage(img, 0, top, W, partH, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.85).split(',')[1];
    });
  } finally { URL.revokeObjectURL(url); }
}
async function aiRead(kind, files) {
  files = [...files].filter(f => f.type.startsWith('image/')).slice(0, 3);
  if (!files.length) return;
  showLoading('사진을 읽는 중 (10~30초)');
  try {
    const images = (await Promise.all(files.map(f => imageToParts(f)))).flat();
    if (images.length > AI_MAX_PARTS) throw new Error('캡처가 너무 길어요. 한 장씩, 레시피가 나온 부분만 잘라서 올려 주세요');
    const r = await Api.call('ai', { token: auth.token, kind, images, today: localDate() });
    const n = applyAi(kind, r.data);
    const oldServer = !Array.isArray(r.data?.recipes);   // 새 Code.gs(2.7) 배포 전: 레시피를 하나만, 얼음·붓는 시각 없이 읽음
    toast(!n ? (kind === 'recipe' ? '사진에서 레시피를 찾지 못했어요' : '사진에서 읽을 내용을 찾지 못했어요')
      : oldServer && kind === 'recipe' ? '레시피 하나만 읽었어요. 서버를 새 버전으로 배포하면 핫·아이스와 얼음·붓는 시각까지 읽어요'
      : kind === 'recipe' ? '레시피를 읽었어요. 맞는지 확인해 주세요' : `${n}개 칸을 채웠어요. 맞는지 확인해 주세요`);
  } catch (e) {
    toast(String(e.message || e).slice(0, 110));
  } finally { hideLoading(); rerender(); (view.rcap ? $('#rcap') : kind === 'recipe' && $('#form-rec-h'))?.scrollIntoView?.({ block: 'start' }); }
}
// AI 결과는 그대로 믿지 않고 형식·범위를 확인한 값만 쓴다
function cleanAi(d) {
  const s = v => typeof v === 'string' ? v.trim().slice(0, 150) : '';
  const num = v => typeof v === 'number' && isFinite(v) && v > 0 ? v : 0;
  const um = v => num(v) >= 150 && v <= 1600 ? Math.round(v) : 0, ck = v => num(v) >= FIELD.clicks.min && v <= FIELD.clicks.max ? r1(v) : 0;
  const one = rc => {
    const pours = Array.isArray(rc.pours) ? rc.pours.filter(v => num(v)) : [], at = Array.isArray(rc.pourTimes) ? rc.pourTimes.map(v => num(v)) : [];
    const lo = num(rc.timeMin), hi = num(rc.timeMax);
    return {
      serve: rc.serve === 'ice' ? 'ice' : 'hot', dose: num(rc.dose), water: num(rc.water), ice: rc.serve === 'ice' ? num(rc.ice) : 0, temp: num(rc.temp),
      bloomWater: num(rc.bloomWater), bloomTime: num(rc.bloomTime), pours: mergePours(pours), pourAt: at.length === pours.length ? at.slice(0, FIELD.pours.max) : [],
      pourNotes: Array.isArray(rc.pourNotes) && rc.pourNotes.length === pours.length + 1 ? mergeNotes(rc.pourNotes.map(x => s(x).slice(0, 200))) : [],
      timeMin: lo, timeMax: hi, totalTime: num(rc.totalTime) || (lo && hi && lo !== hi ? 0 : lo || hi),
      um: um(rc.grindUm) || (ck(rc.grindClicks) ? 0 : um(readGrind(s(rc.grindNote))?.um)), clicks: ck(rc.grindClicks), grindNote: s(rc.grindNote), dripper: s(rc.dripper), check: s(rc.check),
      method: typeof rc.method === 'string' ? rc.method.trim().slice(0, 1200) : '',
    };
  };
  // 새 서버는 recipes(핫·아이스 각각), 예전 서버는 recipe 하나
  const list = Array.isArray(d.recipes) ? d.recipes : [{ ...(d.recipe || {}), serve: d.serve, grindUm: d.grindUm, grindClicks: d.grindClicks, grindNote: d.grindNote }];
  const seen = new Set(), recipes = list.map(x => one(x || {})).filter(x => aiRecipeText(x) && !seen.has(x.serve) && seen.add(x.serve));
  return {
    name: s(d.name), roaster: s(d.roaster), origin: s(d.origin), altitude: s(d.altitude), price: s(d.price), notes: s(d.notes),
    process: PROCESS[d.process] ? d.process : '', roast: ROASTS.includes(d.roast) ? d.roast : '',
    roastDate: /^\d{4}-\d{2}-\d{2}$/.test(d.roastDate || '') ? d.roastDate : '',
    recipes,
  };
}
// 붓기가 앱 최대 횟수보다 많으면 넘치는 만큼 마지막 칸에 합침 (총량 유지)
function mergeNotes(n) { const m = FIELD.pours.max + 1; return n.length <= m ? n : [...n.slice(0, m - 1), n.slice(m - 1).filter(Boolean).join(' / ').slice(0, 200)]; }
function mergePours(p) {
  const m = FIELD.pours.max;
  return p.length <= m ? p : [...p.slice(0, m - 1), p.slice(m - 1).reduce((x, y) => x + y, 0)];
}
// 원두 등록·편집 화면: 읽은 레시피를 핫·아이스 칸에 각각 채움 (저장을 눌러야 반영)
function fillFormRecipes(f, list) {
  if (f.isNew && !f.touched.hot) f.rec.hot = keepGear(startRecipe(f), f.rec.hot);   // 같은 사진에서 읽은 로스팅 기준
  for (const x of list) {
    f.rec[x.serve] = applyAiRecipe({ ...(f.rec[x.serve] || f.rec.hot) }, x);
    f.touched[x.serve] = true;
  }
  f.ai = [...f.ai.filter(y => !list.some(x => x.serve === y.serve)), ...list];
  f.serve = list[0].serve; view.gc = null;
}
function applyAi(kind, raw) {
  const d = cleanAi(raw || {});
  let n = 0;
  if (kind === 'recipe') {
    if (!d.recipes.length) return 0;
    if (view.form) fillFormRecipes(view.form, d.recipes); else view.rcap = d.recipes;
    return d.recipes.length;
  }
  const put = (o, k, v) => { if (v) { o[k] = v; n++; } };
  if (kind === 'bean' && view.form) {
    const f = view.form;
    put(f, 'name', d.name); put(f, 'roaster', d.roaster); put(f, 'origin', d.origin); put(f, 'process', d.process);
    if (d.roast) { f.roast = d.roast; f.roastKnown = true; n++; }
    put(f, 'roastDate', d.roastDate); put(f, 'notes', d.notes);
    if (d.recipes.length) { fillFormRecipes(f, d.recipes); n += d.recipes.length; }
  } else if (kind === 'note' && view.nf) {
    const f = view.nf;
    put(f, 'beanName', d.name); put(f, 'region', d.origin); put(f, 'altitude', d.altitude); put(f, 'roast', d.roast);
    put(f, 'process', d.process); put(f, 'cafe', d.roaster); put(f, 'providedText', d.notes); put(f, 'price', d.price);
  }
  return n;
}

// ───────── 로그인·서버 동기화 ─────────
// 데이터는 이 기기(localStorage)에 먼저 저장하고, 몇 초 뒤 서버(대한님 구글 시트)와 맞춘다.
// 맞추는 법: 서버 것을 받아 항목별로 늦게 고친 쪽(mt)을 골라 합친 뒤 올린다. 그 사이 다른 기기가 먼저 올렸으면(conflict) 다시 받아 합친다.

let auth = (() => { try { return JSON.parse(localStorage.getItem(AUTH_KEY)) || null; } catch (e) { return null; } })();
const saveAuth = () => auth ? localStorage.setItem(AUTH_KEY, JSON.stringify(auth)) : localStorage.removeItem(AUTH_KEY);
let syncInfo = (() => { try { return JSON.parse(localStorage.getItem(SYNC_KEY)) || {}; } catch (e) { return {}; } })();
let syncBusy = false, syncAgain = false, syncTimer = null;
const saveSyncInfo = () => localStorage.setItem(SYNC_KEY, JSON.stringify(syncInfo));

function scheduleSync() {
  if (!auth) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => runSync(), 3000);
}
function mergeStates(a, b) {
  const deleted = { ...(b.deleted || {}) };
  for (const [k, t] of Object.entries(a.deleted || {})) deleted[k] = Math.max(deleted[k] || 0, t);
  const cut = Date.now() - 90 * 86400000;   // 90일 지난 삭제 표시는 정리
  for (const k of Object.keys(deleted)) if (deleted[k] < cut) delete deleted[k];
  const cfg = (b.cfgAt || 0) > (a.cfgAt || 0) ? b : a;
  const out = { ...defaultState(), ...a, settings: cfg.settings, standard: cfg.standard, stdVersion: cfg.stdVersion, cfgAt: cfg.cfgAt, deleted };
  for (const k of KINDS) {
    const m = new Map();
    for (const x of b[k] || []) m.set(x.id, x);
    for (const x of a[k] || []) { const y = m.get(x.id); if (!y || (x.mt || 0) >= (y.mt || 0)) m.set(x.id, x); }
    out[k] = [...m.values()].filter(x => !(deleted[`${k}:${x.id}`] >= (x.mt || 0)));
  }
  out.beans.sort((x, y) => (y.created || 0) - (x.created || 0));
  out.brews.sort((x, y) => y.at - x.at);
  out.notes.sort((x, y) => (y.at || 0) - (x.at || 0));
  out.compares.sort((x, y) => (y.at || 0) - (x.at || 0));
  out.cafes.sort((x, y) => (y.created || 0) - (x.created || 0));
  return out;
}
const dataJson = s => JSON.stringify([...KINDS.map(k => s[k] || []), s.deleted || {}, s.settings, s.standard, s.cfgAt || 0]);

function fmtDT(ts) { const d = new Date(ts); return `${localDate(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
// 시트에서 사람이 보는 탭 (앱은 복원할 때 _data 탭만 읽음)
const gearText = r => gearOf(r).filter(g => g.k !== 'waterKind').map(g => gearVal(r, g.k)).join(', ');
function sheetTables() {
  const label = (arr, v) => arr.find(([k]) => k === v)?.[1] ?? '';
  const beans = [['이름', '로스터리', '산지·품종', '가공', '로스팅', '로스팅 정보', '로스팅일', '향미 노트', '원두(g)', '물(g)', '비율', '분쇄(클릭)', '분쇄(µm)', '온도(°C)', '뜸 물(g)', '뜸 시간(초)', '뜸 후 붓기', '목표 시간', '아이스 물(g)', '아이스 비율', '추출 횟수', '평균 별점', '상태', '물 붓기(g)', '갈기 시간', '레시피 링크', '아이스 레시피', '드리퍼(핫)', '드리퍼(아이스)', '물 종류', '사용 기물']];
  for (const b of state.beans) {
    const r = b.recipe, st = beanStats(b.id);
    beans.push([b.name, b.roaster || '', b.origin || '', PROCESS[b.process]?.label || '', ROAST_LABEL[b.roast], b.roastKnown === false ? '추정' : '표기', b.roastDate || '', b.notes || '',
      r.dose, water(r), ratioTxt(r), clicksDisp(r.clicks), clicksToUm(r.clicks), r.temp, r.bloomWater, r.bloomTime, r.pours, `${fmtTime(r.timeMin)}~${fmtTime(r.timeMax)}`,
      water(beanRecipe(b, 'ice')), ratioTxt(beanRecipe(b, 'ice')), st.count, st.avg ?? '', STATUS[beanStatus(b)].label, pourPlan(r).join('-'), fmtTime(grindSec(r)), b.recipeUrl || '', b.iceRecipe ? summary(b.iceRecipe) : '핫과 같음', r.dripper || '', b.iceRecipe?.dripper || '', gearVal(r, 'waterKind'), gearText(r)]);
  }
  const brews = [['일시', '구분', '원두', '로스팅', '원두(g)', '물(g)', '비율', '분쇄(클릭)', '온도(°C)', '실제 시간', '맛 밸런스', '농도', '뜸 부풀기', '별점', '메모', '다음 레시피 변경', '아쉬운 맛', '몇 차', '실수', '맛 변화', '향미', '물 붓기(g)', '저장 레시피와 다른 점', '물 종류', '사용 기물']];
  for (const x of state.brews) {
    const r = x.recipe;
    brews.push([fmtDT(x.at), x.serve === 'ice' ? '아이스' : '핫', x.beanName, ROAST_LABEL[x.roast] || '', r.dose, water(r), ratioTxt(r), clicksDisp(r.clicks), r.temp, x.time ? fmtTime(x.time) : '',
      label(BAL, x.balance), label(STR, x.strength), x.bloom != null ? label(BLOOM, x.bloom) : '', x.rating || '', x.memo || '', x.applied || '', flawText(x.flaws || []),
      brewNo(x) ? `${brewNo(x)}차` : '', mistakeText(x), x.effect || '', (x.words || []).join(', '), pourPlan(r).join('-'), x.plan ? cmpText(x) || '같음' : '', gearVal(r, 'waterKind'), gearText(r)]);
  }
  const hist = [['일시', '원두', '구분', '변경 내용', '바뀐 뒤 레시피']];
  state.beans.flatMap(b => {
    const st = beanStart(b);
    return [{ at: st.at, name: b.name, text: `시작 · ${st.label}${st.guess ? ' (지금 표준 기준 계산값)' : ''}`, recipe: st.recipe },
      ...b.history.map(h => ({ ...h, name: b.name }))];
  }).sort((a, b) => b.at - a.at)
    .forEach(h => hist.push([fmtDT(h.at), h.name, h.serve === 'ice' ? '아이스' : '핫', h.text, h.recipe ? summary(h.recipe) : '']));
  const notes = [['일시', '커피 이름', '지역', '고도', '로스팅', '가공', '카페·로스터리', '가격', '판매처 컵노트', '느낀 판매처 노트', '분쇄 향', '추출 향', '마시며 느낀 노트', '뜨거울 때', '따뜻할 때', '식었을 때', '향 강도', '산미', '단맛', '바디', '입맛', '총평', '공유', '몇 차 추출', '별점']];
  for (const n of state.notes || []) {
    const hit = Object.entries(n.providedHit || {}).filter(([, v]) => v === 1).map(([w]) => w).join(', ');
    notes.push([fmtDT(n.at), n.beanName, n.region || '', n.altitude || '', ROAST_LABEL[n.roast] || '', PROCESS[n.process]?.label || '', n.cafe || '', n.price || '', n.providedText || '', hit,
      (n.fragrance || []).join(', '), (n.aroma || []).join(', '), (n.mine || []).join(', '), n.temps?.hot || '', n.temps?.warm || '', n.temps?.cool || '',
      n.scores?.aroma || '', n.scores?.acidity || '', n.scores?.sweet || '', n.scores?.body || '', FIT.find(([k]) => k === n.fit)?.[1] || '', n.memo || '', n.shared ? '공유' : '', brewOf(n) && brewNo(brewOf(n)) ? `${brewNo(brewOf(n))}차` : '', n.rating || '']);
  }
  return { '원두': beans, '추출기록': brews, '레시피이력': hist, '컵노트': notes };
}
async function runSync() {
  if (!auth) return;
  if (syncBusy) { syncAgain = true; return; }
  syncBusy = true; syncInfo.status = '동기화 중…'; refreshSyncPanel();
  let changed = false;
  try {
    for (let i = 0; i < 3; i++) {
      const r = await Api.call('pull', { token: auth.token });
      if (r.user && r.user.nickname !== auth.nickname) { auth = { ...auth, ...r.user }; saveAuth(); }
      const merged = r.state ? linkCafes(linkNotes(mergeStates(state, upgradeStandard(r.state)))) : state;
      if (dataJson(merged) !== dataJson(state)) { state = merged; save(false); resetSnap(); changed = true; }
      if (r.state && dataJson(state) === dataJson(r.state)) break;   // 서버와 같으면 올릴 것 없음
      try { await Api.call('push', { token: auth.token, base: r.updatedAt, state, tables: sheetTables() }); break; }
      catch (e) { if (e.code === 'conflict' && i < 2) continue; throw e; }
    }
    syncInfo.lastSync = Date.now(); syncInfo.error = '';
    if (changed) rerender();
  } catch (e) {
    console.error(e);
    if (e.code === 'auth') { auth = null; saveAuth(); toast(e.message); render(); }
    syncInfo.error = String(e.message || e).slice(0, 160);
  } finally {
    syncInfo.status = ''; syncBusy = false; saveSyncInfo(); refreshSyncPanel();
    if (syncAgain) { syncAgain = false; runSync(); }
  }
}
function accountPanel() {
  return `
    <div class="row"><div class="grow"><b>${esc(auth.nickname)}</b> <span class="muted small">${esc(auth.loginId)}</span></div></div>
    <div class="summary" id="sync-status">${syncStatusText()}</div>
    <div class="btns">
      <button data-act="g-sync">지금 동기화</button>
      <button data-act="nick-change">닉네임 변경</button>
    </div>
    <div class="btns">
      <button data-act="pw-change">비밀번호 변경</button>
      <button data-act="logout">로그아웃</button>
    </div>
    <div class="muted small" style="margin-top:8px">원두·기록은 서버에 자동 저장돼요. 폰 앱과 웹페이지에서 같은 아이디로 로그인하면 같은 데이터를 써요.</div>`;
}
function syncStatusText() {
  if (syncInfo.status) return syncInfo.status;
  if (syncInfo.error) return `:i-warning: 저장 실패: ${esc(syncInfo.error)} (이 기기에는 저장돼 있어요)`;
  return syncInfo.lastSync ? `마지막 동기화 ${fmtDT(syncInfo.lastSync)}` : '아직 동기화 전';
}
function refreshSyncPanel() { const el = $('#sync-status'); if (el) el.innerHTML = withIcons(syncStatusText()); }

// ───────── 화면: 로그인 ─────────

function viewLogin() {
  if (!view.login) view.login = { mode: 'login', loginId: '', password: '', password2: '', nickname: '', server: '' };
  const f = view.login, su = f.mode === 'signup';
  const hasData = state.beans.length + state.brews.length > 0;
  return `
    <div class="login">
      <div class="login-logo">:i-coffee:</div>
      <h1 style="justify-content:center">내 커피 레시피</h1>
      <div class="seg">
        <button data-act="login-mode" data-v="login" class="${!su ? 'on' : ''}">로그인</button>
        <button data-act="login-mode" data-v="signup" class="${su ? 'on' : ''}">회원가입</button>
      </div>
      ${Api.url() ? '' : `<label class="f">서버 주소 <span class="muted">(처음 한 번)</span></label>
        <input class="f" data-login="server" value="${esc(f.server)}" placeholder="https://script.google.com/macros/s/…/exec">`}
      <label class="f">아이디</label>
      <input class="f" data-login="loginId" value="${esc(f.loginId)}" autocomplete="username" autocapitalize="off" placeholder="${su ? '영문 소문자·숫자·_ 3~20자' : ''}">
      <label class="f">비밀번호</label>
      <input class="f" type="password" data-login="password" value="${esc(f.password)}" autocomplete="${su ? 'new-password' : 'current-password'}" placeholder="${su ? '6자 이상' : ''}">
      ${su ? `<label class="f">비밀번호 확인</label>
      <input class="f" type="password" data-login="password2" value="${esc(f.password2)}" autocomplete="new-password">
      <label class="f">닉네임 <span class="muted">(공유 페이지에 보이는 이름)</span></label>
      <input class="f" data-login="nickname" value="${esc(f.nickname)}" maxlength="12" placeholder="예: 핸드드립초보">` : ''}
      <div class="btns"><button class="btn-primary" data-act="login-do" ${f.busy ? 'disabled' : ''}>${f.busy ? `<span class="btn-bean">${BEAN_SVG}</span>${su ? '가입하는 중' : '로그인 중'}` : su ? '가입하고 시작' : '로그인'}</button></div>
      ${hasData ? `<div class="hint">이 기기에 있던 원두 ${state.beans.length}개·기록 ${state.brews.length}개는 로그인한 계정으로 합쳐져요.</div>` : ''}
      <div class="muted small" style="text-align:center;margin-top:14px">로그인하면 원두·레시피·기록이 서버에 저장돼 폰 앱과 웹에서 같이 쓸 수 있어요.</div>
    </div>`;
}
async function doLogin() {
  const f = view.login, su = f.mode === 'signup';
  if (!Api.url()) {
    if (!Api.isScriptUrl(f.server)) { toast('서버 주소(https://script.google.com/macros/s/…/exec)를 붙여넣으세요'); return; }
    try { await Api.ping(f.server.trim()); } catch (e) { toast(String(e.message || '서버에 연결할 수 없어요')); return; }
    Api.setUrl(f.server);
  }
  if (!f.loginId.trim() || !f.password) { toast('아이디와 비밀번호를 입력하세요'); return; }
  if (su && f.password !== f.password2) { toast('비밀번호 확인이 달라요'); return; }
  if (su && !f.nickname.trim()) { toast('닉네임을 입력하세요'); return; }
  f.busy = true; rerender();
  try {
    const r = await Api.call(su ? 'signup' : 'login', { loginId: f.loginId.trim(), password: f.password, nickname: f.nickname.trim() });
    auth = { token: r.token, ...r.user }; saveAuth();
    syncInfo = {}; saveSyncInfo();
    view = {};
    const empty = !state.beans.length && !state.brews.length && !(state.notes || []).length;
    if (empty) { showLoading('내 원두·기록을 불러오는 중'); go('/', true); render(); await runSync(); hideLoading(); }
    else { go('/', true); render(); runSync(); }
    toast(`${r.user.nickname}님 반가워요`);
  } catch (e) {
    f.busy = false; rerender(); toast(String(e.message || e).slice(0, 90));
  }
}
async function logout() {
  if (!confirm('로그아웃할까요? 이 기기의 데이터는 지워지고, 다시 로그인하면 서버에서 불러와요.')) return;
  await runSync();
  if (syncInfo.error && !confirm('서버 저장에 실패했어요. 그래도 로그아웃하면 저장 안 된 변경은 사라져요. 계속할까요?')) return;
  auth = null; saveAuth();
  state = defaultState(); save(false); resetSnap();
  syncInfo = {}; saveSyncInfo(); sharedCache = null;
  view = {}; go('/', true); render();
}

// ───────── 화면: 공유 ─────────
// 다른 사용자가 공유를 켠 원두(레시피·이력·추출 기록)와 컵노트. 들어올 때 한 번 받아 두고 '새로고침'으로 다시 받는다.

// ── 받은 공유 자료 검사 ──
// 공유 자료는 남이 올린 값이라 그대로 믿지 않는다. 화면에 쓰는 칸만 골라 숫자는 숫자로, 글은 글로, 고르는 값은 정해진 것만 남겨 새로 만든다.
// 공유 화면에 새 칸을 보여 주려면 여기에도 넣어야 한다.
const cutText = (v, n) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').trim().slice(0, n);
const numIn = (v, lo, hi, def = 0) => typeof v === 'number' && isFinite(v) ? clamp(v, lo, hi) : def;
const intIn = (v, lo, hi, def = 0) => Math.round(numIn(v, lo, hi, def));
const cutList = (a, n, len) => (Array.isArray(a) ? a : []).slice(0, n).map(x => cutText(x, len)).filter(Boolean);
const timeAt = v => numIn(v, 0, 4e12);
// seen = 보기용: 실제로 내린 값은 편집기 범위를 벗어날 수 있어 숫자인지만 본다. 아니면 편집기 범위 안으로 맞춘다.
function safeRecipe(r, seen) {
  if (!r || typeof r !== 'object') return null;
  const o = {};
  for (const f of FIELDS) {
    if (f.virtual) continue;
    const v = typeof r[f.k] === 'number' ? r[f.k] : NaN; if (!isFinite(v)) return null;
    o[f.k] = f.k === 'pours' ? clamp(Math.round(v), 1, seen ? 12 : f.max) : seen ? clamp(v, f.k === 'dose' ? 0.1 : 0, 9999) : clamp(r2(v), f.min, f.max);
  }
  const nums = (a, lo, hi) => Array.isArray(a) && a.length === o.pours && a.every(v => typeof v === 'number' && v >= lo) ? a.map(v => Math.min(hi, seen ? v : Math.round(v))) : null;
  const amts = nums(r.pourAmts, seen ? 0 : 1, seen ? 9999 : 400), at = nums(r.pourAt, 0, seen ? 9999 : 600);
  if (amts) o.pourAmts = amts;
  if (at) o.pourAt = at;
  if (numIn(r.ice, 0, 500) > 0) setIce(o, r.ice);
  if (seen && numIn(r.grindPerG, 0, 60) > 0) o.grindPerG = numIn(r.grindPerG, 0, 60);
  if (Array.isArray(r.pourNotes)) o.pourNotes = r.pourNotes.slice(0, 13).map(x => cutText(x, 300));
  for (const [k, n] of [...GEAR.map(g => [g.k, 80]), ['grindNote', 120], ['method', 3000]]) o[k] = cutText(r[k], n);
  return cleanRec(o);
}
const safeServe = v => v === 'ice' ? 'ice' : 'hot';
function cleanSharedBrew(x, beanId) {
  const recipe = safeRecipe(x?.recipe, true);
  if (!recipe) return null;
  const o = {
    id: cutText(x.id, 60), at: timeAt(x.at), beanId: beanId || cutText(x.beanId, 60), beanName: cutText(x.beanName, 100), serve: safeServe(x.serve), recipe,
    balance: intIn(x.balance, -2, 2), strength: intIn(x.strength, -2, 2), bloom: x.bloom == null ? null : intIn(x.bloom, -1, 1), rating: intIn(x.rating, 0, 5),
    time: numIn(x.time, 0, 7200), grindDone: numIn(x.grindDone, 0, 7200), flaws: cutList(x.flaws, 20, 30).filter(k => Object.hasOwn(FLAW, k)),
    causes: cutList(x.causes, 40, 30), mistakes: cutList(x.mistakes, 20, 60), mistakeText: cutText(x.mistakeText, 500),
    effect: cutText(x.effect, 1000), memo: cutText(x.memo, 3000), applied: cutText(x.applied, 2000), words: cutList(x.words, 80, 40),
  };
  const plan = safeRecipe(x.plan, true);
  if (plan) o.plan = plan;
  if (x.no != null) o.no = intIn(x.no, 0, 9999);
  return o;
}
function cleanSharedBean(b, id) {
  const recipe = safeRecipe(b.recipe, true), ice = safeRecipe(b.iceRecipe, true), first = safeRecipe(b.start?.recipe, true);
  if (!recipe) return null;
  const o = {
    id, name: cutText(b.name, 100), roaster: cutText(b.roaster, 100), origin: cutText(b.origin, 200), notes: cutText(b.notes, 500), recipeUrl: safeUrl(cutText(b.recipeUrl, 1000)),
    roast: ROASTS.includes(b.roast) ? b.roast : 'medium', roastKnown: b.roastKnown !== false, roastDate: cutText(b.roastDate, 10),
    process: typeof b.process === 'string' && Object.hasOwn(PROCESS, b.process) ? b.process : 'etc', recipe,
    history: (Array.isArray(b.history) ? b.history : []).slice(0, 300).filter(h => h && typeof h === 'object').map(h => {
      const rec = safeRecipe(h.recipe, true);
      return { at: timeAt(h.at), text: cutText(h.text, 2000), brewId: cutText(h.brewId, 60), ...(h.serve ? { serve: safeServe(h.serve) } : {}), ...(h.base ? { base: 1 } : {}), ...(h.restart ? { restart: 1 } : {}), ...(rec ? { recipe: rec } : {}) };
    }),
  };
  if (ice) o.iceRecipe = ice;
  if (first) o.start = { at: timeAt(b.start.at), recipe: first, label: cutText(b.start.label, 200) };
  return o;
}
function cleanSharedNote(n, id) {
  const providedText = cutText(n.providedText, 1000), hit = n.providedHit || {};
  const o = {
    id, at: timeAt(n.at), beanName: cutText(n.beanName, 100), region: cutText(n.region, 200), altitude: cutText(n.altitude, 60), cafe: cutText(n.cafe, 100), price: cutText(n.price, 60),
    roast: ROASTS.includes(n.roast) ? n.roast : '', process: typeof n.process === 'string' && Object.hasOwn(PROCESS, n.process) ? n.process : '', serve: safeServe(n.serve),
    providedText, providedHit: Object.fromEntries(splitWords(providedText).filter(w => hit[w] === 0 || hit[w] === 1).map(w => [w, hit[w]])),
    cup: Object.fromEntries(['material', 'color', 'weight', 'rim'].map(k => [k, cutText(n.cup?.[k], 40)])),
    temps: Object.fromEntries(NOTE_TEMPS.map(t => [t.k, cutText(n.temps?.[t.k], 2000)])),
    scores: Object.fromEntries(NOTE_SCORES.map(t => [t.k, intIn(n.scores?.[t.k], 0, 5)])),
    fit: FIT.some(([k]) => k === n.fit) ? n.fit : '', rating: intIn(n.rating, 0, 5), memo: cutText(n.memo, 5000),
  };
  for (const f of NOTE_FIELDS) o[f.k] = cutList(n[f.k], 80, 40);
  const brew = n.brew ? cleanSharedBrew(n.brew) : null;
  if (brew) o.brew = brew;
  return o;
}
function cleanShared(x) {
  try {
    const o = { kind: x.kind, id: cutText(x.id, 60), owner: cutText(x.owner, 60), mine: x.mine === true, nickname: cutText(x.nickname, 30) || '이름 없음' };
    if (x.kind === 'note') return { ...o, data: { note: cleanSharedNote(x.data.note, o.id) } };
    const bean = x.kind === 'bean' ? cleanSharedBean(x.data.bean, o.id) : null;
    return bean && { ...o, data: { bean, brews: (Array.isArray(x.data.brews) ? x.data.brews : []).slice(0, 50).map(y => cleanSharedBrew(y, o.id)).filter(Boolean) } };
  } catch (e) { return null; }   // 모양이 틀린 자료는 보여 주지 않음
}

let sharedCache = null, sharedBusy = false;
async function loadShared(force) {
  if (sharedBusy || (sharedCache && !force)) return;
  sharedBusy = true;
  try { const r = await Api.call('shared', { token: auth.token }); sharedCache = { at: Date.now(), items: (Array.isArray(r.items) ? r.items : []).map(cleanShared).filter(Boolean) }; }
  catch (e) { toast(String(e.message || e).slice(0, 90)); if (!sharedCache) sharedCache = { at: 0, items: [], error: true }; }
  finally { sharedBusy = false; if (location.hash.startsWith('#/share')) rerender(); }
}
const sharedItem = (kind, owner, id) => sharedCache?.items.find(x => x.kind === kind && x.owner === owner && x.id === id);
function sharedBeanStats(brews) {
  const rated = brews.filter(x => x.rating);
  return { count: brews.length, avg: rated.length ? r1(rated.reduce((a, x) => a + x.rating, 0) / rated.length) : null };
}
function viewShare() {
  if (!sharedCache) { loadShared(); return `<h1>:i-share-network: 공유</h1>${loaderHtml('공유된 원두를 불러오는 중')}`; }
  const kind = view.shareKind || 'bean', who = view.shareWho || 'all';
  const items = sharedCache.items.filter(x => x.kind === kind && (who === 'all' || (who === 'mine') === x.mine));
  const q = (view.shareQ || '').trim().toLowerCase();
  const list = q ? items.filter(x => JSON.stringify(x.data.bean || x.data.note || {}).toLowerCase().includes(q) || x.nickname.toLowerCase().includes(q)) : items;
  return `
    <h1><span class="grow">:i-share-network: 공유</span><button class="btn-sm" data-act="share-reload">${sharedBusy ? `<span class="btn-bean">${BEAN_SVG}</span>` : '새로고침'}</button></h1>
    ${memoHtml('share')}
    <div class="seg">
      <button data-act="share-kind" data-v="bean" class="${kind === 'bean' ? 'on' : ''}">:i-coffee-bean: 원두 레시피</button>
      <button data-act="share-kind" data-v="note" class="${kind === 'note' ? 'on' : ''}">:i-notebook: 컵노트</button>
    </div>
    <div class="row" style="margin:10px 0">
      <input class="f grow" data-share="q" value="${esc(view.shareQ || '')}" placeholder="원두·로스터리·향미·닉네임 검색" style="margin:0">
      <select class="f" data-act="share-who" style="width:auto;margin:0">
        <option value="all" ${who === 'all' ? 'selected' : ''}>모두</option>
        <option value="others" ${who === 'others' ? 'selected' : ''}>다른 사람</option>
        <option value="mine" ${who === 'mine' ? 'selected' : ''}>내 공유</option>
      </select>
    </div>
    ${list.length ? list.map(x => kind === 'bean' ? sharedBeanCard(x) : sharedNoteCard(x)).join('')
      : `<div class="empty">${sharedCache.error ? '불러오지 못했어요. 새로고침을 눌러 보세요.' : kind === 'bean' ? '공유된 원두가 아직 없어요.<br><span class="small">내 원두 상세 › :i-share-network: 공유에서 올릴 수 있어요.</span>' : '공유된 컵노트가 아직 없어요.'}</div>`}
    ${sharedCache.at ? `<div class="muted small" style="text-align:center">${fmtDT(sharedCache.at)} 기준</div>` : ''}
  `;
}
function sharedBeanCard(x) {
  const b = x.data.bean, st = sharedBeanStats(x.data.brews || []);
  return `<div class="card tap" data-act="open-shared" data-kind="bean" data-owner="${esc(x.owner)}" data-id="${esc(x.id)}">
    <div class="row"><div class="grow title">${esc(b.name)}</div><span class="muted small">${x.mine ? '내 공유' : esc(x.nickname)}</span></div>
    <div class="muted small">${esc([b.roaster, b.origin].filter(Boolean).join(' · '))}</div>
    <div class="chips">
      <span class="chip r-${b.roast}">${roastLabel(b)}</span>
      <span class="chip">${PROCESS[b.process]?.label || ''}</span>
      <span class="chip">추출 ${st.count}회</span>
      ${st.avg ? `<span class="chip">★ ${st.avg}</span>` : ''}
      ${b.history?.length ? `<span class="chip">레시피 수정 ${b.history.length}번</span>` : ''}
    </div>
    ${b.notes ? `<div class="summary">향미: ${esc(b.notes)}</div>` : ''}
    <div class="summary">:i-coffee: ${summary(b.recipe)}</div>
    ${b.iceRecipe ? `<div class="summary">:i-snowflake: ${summary(b.iceRecipe)}</div>` : ''}
    ${importBtn(x, 'btn-sm')}
  </div>`;
}
function sharedNoteCard(x) {
  const n = x.data.note;
  return `<div class="card tap" data-act="open-shared" data-kind="note" data-owner="${esc(x.owner)}" data-id="${esc(x.id)}">
    <div class="row"><div class="grow title">${esc(n.beanName || '컵노트')}</div><span class="muted small">${x.mine ? '내 공유' : esc(x.nickname)}</span></div>
    ${cupNoteSummary(n)}
    ${importBtn(x, 'btn-sm')}
  </div>`;
}
// 공유 페이지의 레시피 카드: 핫·아이스 한 장씩 (핵심 값 → 붓기 순서와 메모 → 방법)
function sharedRecipeCard(r, ice) {
  const stat = (v, label) => `<div class="stat"><b>${v}</b><span>${label}</span></div>`;
  const plan = pourPlan(r), steps = buildSteps(r).filter(s => !s.final);
  return `<section class="card rcard ${ice ? 'ice' : 'hot'}">
    <div class="rcard-h">${ice ? ':i-snowflake: 아이스 레시피' : ':i-coffee: 핫 레시피'}</div>
    <div class="stats three">
      ${stat(`${r.dose}g`, '원두')}${stat(`${water(r)}g`, ice ? `물 (${ratioTxt(r)})` : '물')}${ice ? stat(r.ice > 0 ? `${r.ice}g` : '가득', '얼음') : stat(ratioTxt(r), '비율')}
      ${stat(clicksDisp(r.clicks), `클릭 ≈${clicksToUm(r.clicks)}µm`)}${stat(`${r.temp}°C`, '물 온도')}${stat(`<span class="t">${fmtTime(r.timeMin)}~${fmtTime(r.timeMax)}</span>`, '목표 시간')}
    </div>
    <div class="sub-h">붓기 순서</div>
    <table class="pours"><thead><tr><th>시작</th><th>단계</th><th>붓는 양</th><th>저울</th></tr></thead><tbody>
      ${steps.map((s, i) => `<tr><td class="at">${fmtTime(s.at)}</td><td><b>${i ? `${i + 1}차 붓기` : '1차 · 뜸'}</b>${i ? '' : ` <span class="muted small">${r.bloomTime}초</span>`}${s.note ? `<span class="pn-note">${esc(s.note)}</span>` : ''}</td><td>${plan[i]}g</td><td><b>${s.to}g</b></td></tr>`).join('')}
    </tbody></table>
    ${methodHtml(r)}
  </section>`;
}
function viewShared(kind, owner, id) {
  if (!sharedCache) { loadShared(); return loaderHtml('불러오는 중'); }
  const x = sharedItem(kind, owner, id);
  if (!x) return `<h1><a href="#/share" class="btn-ghost">‹</a>공유</h1><div class="empty">공유가 내려갔거나 찾을 수 없어요.</div>`;
  if (kind === 'note') return viewSharedNote(x);
  const b = x.data.bean, brews = x.data.brews || [], st = sharedBeanStats(brews), r = b.recipe;
  return `
    <h1><a href="#/share" class="btn-ghost">‹</a><span class="grow">${esc(b.name)}</span></h1>
    <div class="muted small">:i-share-network: ${x.mine ? '내가 공유한 원두' : `${esc(x.nickname)}님의 원두`}</div>
    <div class="card">
      <div class="chips">
        <span class="chip r-${b.roast}">${roastLabel(b)}</span>
        <span class="chip">${PROCESS[b.process]?.label || ''}</span>
        ${b.roaster ? `<span class="chip">${esc(b.roaster)}</span>` : ''}
        ${b.origin ? `<span class="chip">${esc(b.origin)}</span>` : ''}
        ${b.roastDate ? `<span class="chip">로스팅 ${esc(b.roastDate)}</span>` : ''}
      </div>
      ${b.notes ? `<div class="summary">향미 노트: ${esc(b.notes)}</div>` : ''}
      <div class="summary">추출 ${st.count}회${st.avg ? ` · 평균 ★ ${st.avg}` : ''}</div>
    </div>
    ${importBtn(x)}
    <h2>지금 레시피</h2>
    ${sharedRecipeCard(r, false)}
    ${b.iceRecipe ? sharedRecipeCard(b.iceRecipe, true) : '<div class="muted small" style="margin:6px 2px">:i-snowflake: 아이스 레시피는 따로 없어요.</div>'}
    <div class="muted small" style="margin:6px 2px 12px">분쇄는 내 그라인더(${esc(grinder().name)}) 클릭으로 바꿔 보여 드려요. 그라인더마다 0점이 다를 수 있으니 µm 값을 함께 참고하세요.</div>
    ${recipeLink(b.recipeUrl)}
    ${importBtn(x)}
    <h2>레시피 변경 이력</h2>
    <div class="card">${historyHtml(b, { ro: true, brews })}</div>
    <h2>추출 기록</h2>
    ${brews.length ? brews.map(y => brewCard(y, brews)).join('') : '<div class="muted small">추출 기록이 없어요.</div>'}
  `;
}
// ── 공유 가져오기 (#/share/<bean|note>/<주인>/<id>/get) ──
// 원두 정보·핫·아이스 레시피 중 고른 것만, 새 원두로 등록하거나 이미 있는 내 원두에 넣는다.
// 레시피 숫자는 편집기 범위 안으로 맞춘다. 갈기 시간(grindPerG)은 사람마다 달라 가져오지 않는다.
// 공유 항목 → 가져올 수 있는 것. 컵노트는 커피 정보 + 그때 내린 레시피(핫/아이스 중 하나, 카페 커피면 없음)
function sharedSource(x) {
  const s = x.kind === 'note' ? x.data.note : x.data.bean, note = x.kind === 'note';
  const info = {
    name: cutText(note ? s.beanName : s.name, 100), roaster: cutText(note ? s.cafe : s.roaster, 100), origin: cutText(note ? s.region : s.origin, 200),
    roast: ROASTS.includes(s.roast) ? s.roast : '', roastKnown: !note && s.roastKnown !== false,
    process: Object.hasOwn(PROCESS, s.process || '') ? s.process : '', notes: cutText(note ? s.providedText : s.notes, 500), recipeUrl: note ? '' : safeUrl(s.recipeUrl),
  };
  const own = r => { if (r) { delete r.kettle; delete r.server; } return r; };   // 맛에 영향이 적은 남의 포트·서버는 가져오지 않음
  const brewed = note ? own(safeRecipe(s.brew?.recipe)) : null, ice = s.serve === 'ice';
  return { info, hot: note ? (ice ? null : brewed) : own(safeRecipe(s.recipe)), ice: note ? (ice ? brewed : null) : own(safeRecipe(s.iceRecipe)) };
}
const importedBean = x => state.beans.find(b => b.from?.id === x.id || b.history.some(h => h.from?.id === x.id));
function importBtn(x, cls = 'btn-primary btn-block') {
  if (x.mine) return '';
  return `<button class="${cls}" style="margin-top:10px" data-act="share-get" data-kind="${esc(x.kind)}" data-owner="${esc(x.owner)}" data-id="${esc(x.id)}">:i-download-simple: 내 원두로 가져오기</button>${importedBean(x) ? ' <span class="chip">✓ 가져온 적 있음</span>' : ''}`;
}
const INFO_ROWS = [['name', '이름'], ['roaster', '로스터리'], ['origin', '산지·품종'], ['roast', '로스팅'], ['process', '가공'], ['notes', '향미 노트'], ['recipeUrl', '레시피 링크']];
const infoVal = (o, k) => k === 'roast' ? (o.roast ? roastLabel(o) : '') : k === 'process' ? PROCESS[o.process]?.label || '' : o[k] || '';
// 내 원두와 다른 정보만. 내 칸이 비었거나 로스팅을 모르던 경우에만 미리 골라 둔다 (적어 둔 값을 말없이 바꾸지 않게)
function infoDiffs(b, info) {
  return INFO_ROWS.filter(([k]) => info[k] && infoVal(b, k) !== infoVal(info, k))
    .map(([k, label]) => ({ k, label, mine: infoVal(b, k), next: infoVal(info, k), on: view.imp.f[k] ?? (k === 'roast' ? b.roastKnown === false && info.roastKnown : !infoVal(b, k)) }));
}
// 내 원두에 넣을 레시피 (내 갈기 시간·포트·서버는 그대로)
function importRecipe(b, sv, rec) { const cur = beanRecipe(b, sv), o = { ...rec }; for (const k of ['grindPerG', 'kettle', 'server']) if (cur[k]) o[k] = cur[k]; return o; }
function viewImport(kind, owner, id) {
  if (!sharedCache) { loadShared(); return loaderHtml('불러오는 중'); }
  const x = sharedItem(kind, owner, id), back = `#/share/${esc(kind)}/${esc(owner)}/${esc(id)}`;
  if (!x || x.mine) return `<h1><a href="#/share" class="btn-ghost">‹</a>공유</h1><div class="empty">공유가 내려갔거나 찾을 수 없어요.</div>`;
  const src = sharedSource(x), got = importedBean(x), same = state.beans.find(b => src.info.name && normName(b.name) === normName(src.info.name));
  if (!view.imp) view.imp = { to: 'new', bean: (got || same || state.beans.find(b => !b.archived) || state.beans[0])?.id || '', info: true, hot: !!src.hot, ice: !!src.ice, f: {} };
  const m = view.imp, b = m.to === 'bean' ? beanById(m.bean) : null;
  if (!b) m.to = 'new';
  const isNew = m.to === 'new', diffs = b ? infoDiffs(b, src.info) : [];
  const check = (k, title, text, off) => `<label class="sug"><input type="checkbox" data-act="imp-on" data-k="${k}" ${m[k] || off ? 'checked' : ''} ${off ? 'disabled' : ''}><span><b>${title}</b><small>${text}</small></span></label>`;
  const recipeCmp = (sv, title) => {
    if (!b || !m[sv] || !src[sv]) return '';
    const cur = beanRecipe(b, sv), next = importRecipe(b, sv, src[sv]);
    return `<h2>${title} 비교</h2><div class="card cmp-card">${sameRecipe(cur, next) ? '<div class="summary cmp-same">✓ 지금 내 레시피와 같아요</div>' : cmpTableHtml({ rows: recipeRows(cur, next), head: ['지금', '가져올 값', '차이'] }) + methodHtml(next)}</div>`;
  };
  const infoText = INFO_ROWS.filter(([k]) => k !== 'recipeUrl').map(([k]) => infoVal(src.info, k)).filter(Boolean).join(' · ');
  return `
    <h1><a href="${back}" class="btn-ghost">‹</a><span class="grow">가져오기</span></h1>
    <div class="muted small">:i-share-network: ${esc(x.nickname)}님의 ${kind === 'note' ? '컵노트' : '원두'} · ${esc(src.info.name || '이름 없는 커피')}</div>
    ${got ? `<div class="hint">전에 <a href="#/bean/${esc(got.id)}">${esc(got.name)}</a>에 가져온 적이 있어요.</div>` : same ? `<div class="hint">내 원두에 같은 이름(${esc(same.name)})이 있어요. 거기에 넣으려면 '내 원두에 넣기'를 고르세요.</div>` : ''}
    <h2>어디에 넣을까요?</h2>
    <div class="seg"><button data-act="imp-to" data-v="new" class="${isNew ? 'on' : ''}">새 원두로 등록</button><button data-act="imp-to" data-v="bean" class="${isNew ? '' : 'on'}" ${state.beans.length ? '' : 'disabled'}>내 원두에 넣기</button></div>
    ${b ? `<select class="f" data-act="imp-bean" style="margin-top:8px">${[...state.beans].sort((p, q) => !!p.archived - !!q.archived).map(y => `<option value="${esc(y.id)}" ${y.id === b.id ? 'selected' : ''}>${esc(y.name)}${y.archived ? ' (다 마심)' : ''}</option>`).join('')}</select>` : ''}
    <h2>무엇을 가져올까요?</h2>
    <div class="card">
      ${check('info', ':i-coffee-bean: 원두 정보', esc(infoText) || '적힌 정보가 없어요', isNew)}
      ${src.hot ? check('hot', ':i-coffee: 핫 레시피', summary(src.hot)) : ''}
      ${src.ice ? check('ice', ':i-snowflake: 아이스 레시피', summary(src.ice)) : ''}
      ${!src.hot && !src.ice ? '<div class="muted small" style="padding-top:8px">이 컵노트에는 내린 레시피가 없어 커피 정보만 가져와요.</div>' : ''}
      ${isNew && !(m.hot && src.hot) ? `<div class="muted small" style="padding-top:8px">핫 레시피는 ${ROAST_LABEL[src.info.roast || 'medium']} 표준으로 시작해요.</div>` : ''}
    </div>
    ${b && m.info ? `<h2>원두 정보 비교</h2><div class="card">${diffs.length ? `<div class="muted small">체크한 칸만 바뀌어요. 비어 있던 칸은 미리 골라 뒀어요.</div>${diffs.map(y => `<label class="sug"><input type="checkbox" data-act="imp-f" data-k="${y.k}" ${y.on ? 'checked' : ''}><span><b>${y.label}</b><small>${esc(y.mine || '비어 있음')} → ${esc(y.next)}</small></span></label>`).join('')}` : '<div class="summary cmp-same">✓ 내 원두 정보와 같아요</div>'}</div>` : ''}
    ${recipeCmp('hot', ':i-coffee: 핫 레시피')}
    ${b && m.hot && src.hot && !(m.ice && src.ice) && !b.iceRecipe ? '<div class="muted small">이 원두는 아이스를 따로 저장하지 않아서 아이스도 핫과 함께 바뀌어요.</div>' : ''}
    ${recipeCmp('ice', ':i-snowflake: 아이스 레시피')}
    <div class="muted small" style="margin:8px 2px">분쇄는 내 그라인더(${esc(grinder().name)}) 클릭으로 바꿔 보여 드려요. 로스팅 날짜는 봉투마다 달라 가져오지 않아요.${b ? ' 바뀐 레시피는 변경 이력에서 되돌릴 수 있어요.' : ''}</div>
    <button class="btn-primary btn-block" data-act="imp-do" data-kind="${esc(kind)}" data-owner="${esc(owner)}" data-id="${esc(id)}">${b ? `'${esc(b.name)}'에 넣기` : '새 원두로 등록하기'}</button>
  `;
}
function doImport(kind, owner, id) {
  const x = sharedItem(kind, owner, id), m = view.imp;
  if (!x || !m) return;
  const src = sharedSource(x), from = { nickname: x.nickname, id: x.id }, hot = m.hot && src.hot, ice = m.ice && src.ice;
  if (m.to === 'new') {
    const b = newBean({ ...src.info, name: src.info.name || '이름 없는 원두', process: src.info.process || 'washed', roast: src.info.roast || 'medium', roastDate: '', rec: { hot: hot || null, ice: null } });
    if (hot) b.start.label = `${x.nickname}님 공유 레시피`;
    if (ice && !sameRecipe(ice, b.recipe)) changeRecipe(b, 'ice', ice, `아이스 ${x.nickname}님 공유 레시피`, { base: 1 });
    b.from = hot || ice ? from : { ...from, info: 1 };
    save(); toast('내 원두로 가져왔어요. 로스팅 날짜를 넣어 주세요'); go('/bean/' + b.id, true); return;
  }
  const b = beanById(m.bean); if (!b) return;
  const done = [];
  if (m.info) {
    const picked = infoDiffs(b, src.info).filter(y => y.on);
    picked.forEach(({ k }) => { b[k] = src.info[k]; if (k === 'roast') b.roastKnown = src.info.roastKnown; });
    if (picked.length) done.push(`원두 정보 ${picked.length}칸`);
  }
  for (const [sv, rec] of [['hot', hot], ['ice', ice]]) {   // 핫 먼저: 아이스는 바뀐 핫과 견줘 따로 저장할지 정해짐
    if (!rec) continue;
    const cur = beanRecipe(b, sv), next = importRecipe(b, sv, rec), lbl = sv === 'ice' ? '아이스' : '핫';
    if (sameRecipe(cur, next)) continue;
    changeRecipe(b, sv, next, `${sv === 'ice' ? '아이스 ' : ''}${x.nickname}님 공유 레시피로 맞춤: ${diffText(cur, next)}`, { base: 1, from });
    done.push(`${lbl} 레시피`);
  }
  if (!done.length) { toast('바뀔 내용이 없어요. 가져올 것을 골라 주세요'); return; }
  save(); sharedCache = b.shared ? null : sharedCache; toast(`${done.join('·')}를 가져왔어요`); go('/bean/' + b.id, true);
}

// ───────── 컵노트 ─────────
// 참고: 안스타 '커피 이것만 알고 드신다면…'(기록 양식·향 맡는 순서·온도), '스페셜티 커피 이름 읽는 방법'(향미 단어)
// 순서: 커피 정보(풀네임·지역·고도·로스팅·판매처 노트·가격·잔) → 분쇄 향 → 추출 향 → 마시며 느낀 노트(온도별) → 판매처 노트 대조 → 내 입맛·총평

// 향미 단어: 영상에 나온 단어를 계열별로 묶음 (목록 밖 단어도 직접 추가 가능 — '찌개 맛이면 찌개')
const FLAVOR_GROUPS = [
  { k: 'floral', label: '꽃',        color: '#c77dba', words: ['자스민', '베르가못', '플로럴', '장미', '홍차'] },
  { k: 'berry',  label: '베리',      color: '#c2415b', words: ['크랜베리', '라즈베리', '산딸기', '블루베리', '딸기'] },
  { k: 'fruit',  label: '핵과·과일', color: '#e0814a', words: ['복숭아', '살구', '자두', '체리', '레드 애플', '청사과'] },
  { k: 'tropic', label: '열대과일',  color: '#e3a92b', words: ['망고', '리치', '파파야', '파인애플', '패션프루트'] },
  { k: 'citrus', label: '시트러스·허브', color: '#b5b829', words: ['레몬', '라임', '오렌지', '자몽', '레몬그라스', '허브'] },
  { k: 'wine',   label: '포도·와인', color: '#7d3c6b', words: ['포도', '적포도', '건포도', '레드 와인', '샴페인', '머스캣'] },
  { k: 'sweet',  label: '단맛',      color: '#c98a3c', words: ['꿀', '황설탕', '캐러멜', '시럽', '메이플'] },
  { k: 'nut',    label: '견과·고소', color: '#a2774a', words: ['아몬드', '헤이즐넛', '마카다미아', '피칸', '땅콩', '구수함'] },
  { k: 'choco',  label: '초콜릿',    color: '#6b4226', words: ['밀크 초콜릿', '다크 초콜릿', '카카오', '카카오닙스'] },
  { k: 'ferment',label: '발효·알코올', color: '#8a5aa8', words: ['발효취', '펑키', '와이니', '럼', '브랜디', '위스키'] },
  { k: 'spice',  label: '향신료·흙', color: '#8c6d3f', words: ['시나몬', '정향', '후추', '얼시(흙향)', '담배'] },
  { k: 'roast',  label: '로스티',    color: '#4a3a30', words: ['불맛', '스모키', '토스트', '감칠맛'] },
  { k: 'flavored', label: '가향',    color: '#e06aa0', words: ['버블껌', '누텔라', '웰치스'] },
];
const WORD_GROUP = Object.fromEntries(FLAVOR_GROUPS.flatMap(g => g.words.map(w => [w, g])));
const NOTE_FIELDS = [
  { k: 'fragrance', label: '분쇄 향', sub: '프래그런스 · 막 갈았을 때. 향이 가장 강해요' },
  { k: 'aroma',     label: '추출 향', sub: '아로마 · 마시기 전 코로. 분쇄 향보다 약해요' },
  { k: 'mine',      label: '마시며 느낀 노트', sub: '입안의 향미 · 판매처 노트와 달라도 괜찮아요' },
];
const NOTE_TEMPS = [
  { k: 'hot',  label: '뜨거울 때', t: '~65°C', min: 0 },
  { k: 'warm', label: '따뜻할 때', t: '~55°C', min: 10 },
  { k: 'cool', label: '식었을 때', t: '~45°C', min: 20 },
];
const NOTE_SCORES = [
  { k: 'aroma', label: '향 강도' }, { k: 'acidity', label: '산미' }, { k: 'sweet', label: '단맛' }, { k: 'body', label: '바디(무게감)' },
];
const CUP_OPTS = {
  material: { label: '재질', v: ['도자기', '유리', '센서리 잔', '머그', '종이컵'] },
  rim:      { label: '림',   v: ['얇은 림', '두꺼운 림', '퍼진 림', '모인 림'] },
  weight:   { label: '무게', v: ['가벼움', '무거움'] },
};
const FIT = [['good', '😋 내 입맛'], ['ok', '🙂 괜찮음'], ['bad', '🤔 내 입맛은 아님']];
const splitWords = s => [...new Set(String(s || '').split(/[,，、·\/\n]+/).map(x => x.trim()).filter(Boolean))];
const wordChip = (w, extra = '') => { const g = WORD_GROUP[w]; return `<span class="chip wchip"${g ? ` style="--wc:${g.color}"` : ''}${extra}>${esc(w)}</span>`; };

function newNoteDraft(bean) {
  return {
    id: null, beanId: bean?.id || null, brewId: null, beanName: bean?.name || '', region: bean?.origin || '', altitude: '', roast: bean?.roast || '',
    process: bean?.process || '', cafe: bean?.roaster || '', providedText: bean?.notes || '', providedHit: {}, price: '', serve: state.settings.serve === 'ice' ? 'ice' : 'hot',
    cup: { material: '', rim: '', weight: '', color: '' }, fragrance: [], aroma: [], mine: [], temps: { hot: '', warm: '', cool: '' },
    scores: {}, fit: '', memo: '', shared: false, servedAt: 0, field: 'mine',
  };
}
// ── 추출 한 번 = 노트 하나 ──
// 저장은 두 칸에 나뉜다: brews(설정값·맛 밸런스·시간, 레시피 보정에 씀) + notes(향미·온도·총평, brewId 로 연결, one=1).
// 화면에서는 늘 한 노트로 쓰고 고치고 지운다. 별점·향미·메모는 mirrorNote 로 양쪽이 같게 맞춘다.
const brewOf = n => n && n.one && n.brewId ? state.brews.find(x => x.id === n.brewId) : null;
// 추출 쪽에만 적힌 향미·메모를 노트에 더하기 (같은 내용이면 그대로)
function absorbBrew(n, x) {
  const have = noteTasted(n), memo = (x.memo || '').trim(), cur = (n.memo || '').trim();
  n.mine = [...(n.mine || []), ...(x.words || []).filter(w => !have.includes(w))];
  n.memo = !memo || cur.includes(memo) ? cur : cur ? `${cur}\n${memo}` : memo;
  return n;
}
function mirrorNote(x, n) {
  n.rating = x.rating || null; n.serve = x.serve === 'ice' ? 'ice' : 'hot';
  x.words = noteTasted(n); x.memo = n.memo || '';
  if (n.shared) { const { words, memo, mt, ...rest } = x; n.brew = { ...rest, no: brewNo(x) }; } else delete n.brew;
}
function cleanNote(f) {
  const { field, alerted, day, back, ...data } = f, provided = splitWords(f.providedText);
  data.beanName = (f.beanName || '').trim(); data.memo = (f.memo || '').trim();
  data.providedHit = Object.fromEntries(Object.entries(f.providedHit).filter(([w]) => provided.includes(w)));
  return data;
}
// 2.5 까지 따로 쓰던 추출 노트·컵노트를 하나로 잇기. 지우는 것 없이 더하기만 하고, 다시 돌려도 결과가 같다.
// 이미 공개된 노트·원두에는 비공개로 적어 둔 글이 섞여 올라가지 않도록 합치지 않는다 (고칠 때 화면에서 보고 저장하면 합쳐짐).
function linkNotes(s) {
  s.notes = s.notes || [];
  let added = false;
  for (const x of s.brews) {
    const bean = s.beans.find(b => b.id === x.beanId), mine = s.notes.filter(n => n.brewId === x.id);
    if (mine.some(n => n.one)) continue;
    const id = 'n_' + x.id;
    let n = mine.sort((a, b) => (a.at || 0) - (b.at || 0))[0];
    if (!n) {
      if (s.deleted?.['notes:' + id] >= (x.mt || 0)) continue;
      n = { ...newNoteDraft(bean), id, at: x.at, brewId: x.id, beanId: x.beanId || null, beanName: x.beanName || bean?.name || '', roast: x.roast || '', mt: x.mt || 0 };
      delete n.field; s.notes.push(n); added = true;
    }
    n.one = 1; n.rating = x.rating || null;
    if (!n.shared) { n.serve = x.serve === 'ice' ? 'ice' : 'hot'; absorbBrew(n, x); }
    if (!bean?.shared && !n.shared) { x.words = noteTasted(n); x.memo = n.memo; }
  }
  if (added) s.notes.sort((a, b) => (b.at || 0) - (a.at || 0));
  return s;
}
function noteTasted(n) { return [...new Set([...(n.fragrance || []), ...(n.aroma || []), ...(n.mine || [])])]; }
// 내 컵노트 전체에서 자주 나온 향미 계열 = 내 취향
function tasteProfile(notes) {
  const cnt = {};
  notes.filter(n => n.fit !== 'bad' && !(n.rating && n.rating <= 2)).forEach(n => noteTasted(n).forEach(w => { const g = WORD_GROUP[w]; if (g) cnt[g.k] = (cnt[g.k] || 0) + 1; }));
  return FLAVOR_GROUPS.filter(g => cnt[g.k]).map(g => ({ g, n: cnt[g.k] })).sort((a, b) => b.n - a.n);
}

function cupNoteSummary(n) {
  const words = noteTasted(n);
  return `<div class="chips">
      ${n.roast ? `<span class="chip r-${n.roast}">${ROAST_LABEL[n.roast]}</span>` : ''}
      ${n.serve === 'ice' ? '<span class="chip">:i-snowflake: 아이스</span>' : ''}
      ${words.slice(0, 6).map(w => wordChip(w)).join('')}${words.length > 6 ? `<span class="chip">+${words.length - 6}</span>` : ''}
    </div>
    <div class="summary">${fmtDate(n.at)}${n.cafe ? ` · ${esc(n.cafe)}` : ''}${n.fit ? ` · ${FIT.find(([k]) => k === n.fit)?.[1]}` : ''}</div>
    ${n.memo ? `<div class="summary">${esc(n.memo.length > 70 ? n.memo.slice(0, 70) + '…' : n.memo)}</div>` : ''}`;
}

// 노트 카드 (컵노트 탭·원두 상세 공용)
function noteCard(n, inBean) {
  const x = brewOf(n), no = x ? brewNo(x) : 0;
  const taste = !x ? '' : x.flaws?.length ? flawText(x.flaws) : [BAL.find(([v]) => v === x.balance)?.[1], STR.find(([v]) => v === x.strength)?.[1]].filter(Boolean).join(' · ');
  return `<div class="card tap" data-act="open-note" data-id="${n.id}">
    <div class="row"><div class="grow title">${no ? `<span class="chip no-chip">${no}차</span> ` : ''}${inBean && no ? fmtDate(n.at) : esc(n.beanName || '이름 없는 커피')}</div>${n.shared ? '<span class="chip">:i-share-network: 공유</span>' : ''}${n.rating ? `<span style="color:var(--accent)">${'★'.repeat(n.rating)}</span>` : ''}</div>
    ${x ? `<div class="summary">밸런스·농도: ${esc(taste)}${x.time ? ` · :i-timer: ${fmtTime(x.time)}` : ''}</div><div class="summary">${summary(x.recipe)}</div>${gearLine(x.recipe)}${cmpChipsHtml(x)}` : ''}
    ${cupNoteSummary(n)}
    ${x?.effect ? `<div class="summary">→ 맛 변화: ${esc(x.effect)}</div>` : ''}
    ${x?.applied ? `<div class="summary">:i-wrench: 다음 레시피: ${esc(x.applied)}</div>` : ''}
  </div>`;
}
// ── 컵노트 고르기: 어디서 마셨나(내가 내린 것 / 카페) → 원두·카페 → 커피 종류 → 이름 ──
const isHome = n => !!(n.beanId || brewOf(n));
// 종류는 따로 적지 않고 커피 이름·산지에 적힌 말로 찾는다. 앞의 것이 먼저이고, 찾은 말은 지우고 다음을 본다 (핑크버번 ≠ 버번, 인도네시아 ≠ 인도)
const COFFEE_KINDS = [
  ['품종', [['게이샤', /게이샤|게샤|gei?sha/i], ['핑크버번', /핑크\s*버번|pink\s*bourbon/i], ['버번', /버번|부르봉|bourbon/i], ['티피카', /티피카|typica/i], ['카투아이', /카투아이|catua[ií]/i], ['카투라', /카투라|caturra/i], ['카스티요', /카스티[요조]|castillo/i],
    ['SL28·SL34', /SL\s*-?\s*(28|34)/i], ['파카마라', /파카마라|pacamara/i], ['마라고지페', /마라고지[페뻬]|maragogype/i], ['시드라', /시드라|sidra/i], ['치로소', /치로소|chiroso/i], ['자바', /자바|\bjava\b/i], ['에티오피아 토착종', /토착종|헤어룸|에어룸|heirloom|741(10|12|58)/i], ['로부스타', /로부스타|robusta/i]]],
  ['나라', [['에티오피아', /에티오피아|예가체프|시다마|시다모|구지|ethiopia/i], ['케냐', /케냐|kenya/i], ['콜롬비아', /콜롬비아|colombia/i], ['파나마', /파나마|panama/i], ['코스타리카', /코스타리카|costa\s*rica/i], ['과테말라', /과테말라|guatemala/i], ['브라질', /브라질|brazil/i], ['온두라스', /온두라스|honduras/i], ['엘살바도르', /엘살바도르|el\s*salvador/i], ['니카라과', /니카라[과구]아?|nicaragua/i],
    ['페루', /페루|\bperu\b/i], ['볼리비아', /볼리비아|bolivia/i], ['에콰도르', /에콰도르|ecuador/i], ['멕시코', /멕시코|mexico/i], ['르완다', /르완다|rwanda/i], ['부룬디', /부룬디|burundi/i], ['탄자니아', /탄자니아|tanzania/i], ['인도네시아', /인도네시아|수마트라|만델링|indonesia|sumatra/i], ['인도', /인도|\bindia\b/i], ['예멘', /예멘|yemen/i], ['중국', /중국|윈난|운남|yunnan/i], ['하와이', /하와이|코나|hawaii|\bkona\b/i], ['자메이카', /자메이카|블루\s*마운틴|jamaica/i]]],
  ['메뉴', [['블렌드', /블렌드|블렌딩|blend/i], ['에스프레소', /에스프레소|espresso/i], ['아메리카노', /아메리카노|롱블랙|americano/i], ['라테·카푸치노', /라[떼테]|카푸치노|플랫\s*화이트|latte|cappuccino/i], ['콜드브루', /콜드\s*브루|더치|cold\s*brew/i]]],
];
function noteKinds(n) {
  const b = n.beanId && beanById(n.beanId), out = [];
  let t = [n.beanName, n.region, b?.name, b?.origin].filter(Boolean).join(' / ');
  for (const [, list] of COFFEE_KINDS) for (const [name, re] of list) if (re.test(t)) { out.push(name); t = t.replace(new RegExp(re.source, 'gi'), ' '); }
  const p = n.process || b?.process;
  if (PROCESS[p] && p !== 'etc') out.push('p:' + p);
  return out;
}
const kindGroups = () => [...COFFEE_KINDS.map(([g, list]) => [g, list.map(([k]) => [k, k])]), ['가공', Object.entries(PROCESS).filter(([k]) => k !== 'etc').map(([k, v]) => ['p:' + k, v.label])]];
const noteWho = n => n.beanId || (brewOf(n) ? 'std' : 'c:' + normName(n.cafe));
function pickNotes(f, skipKind) {
  const q = normName(f.q);
  return (state.notes || []).filter(n => (!f.src || (f.src === 'home') === isHome(n)) && (!f.who || noteWho(n) === f.who) && (skipKind || !f.kind || noteKinds(n).includes(f.kind))
    && (!q || normName([n.beanName, n.region, n.cafe, n.memo, ...noteTasted(n)].join(' ')).includes(q))).sort((a, b) => (b.at || 0) - (a.at || 0));
}
const starAvg = list => { const l = list.map(n => n.rating).filter(Boolean); return l.length ? r1(l.reduce((a, x) => a + x, 0) / l.length) : 0; };
function noteListHtml() {
  const f = view.nflt || {}, list = pickNotes(f), on = f.src || f.kind || f.q, avg = starAvg(list);
  return `<div class="row" style="margin:4px 2px 8px"><b class="grow">${on ? '고른 노트' : '모든 노트'} ${list.length}개${avg ? ` <span class="muted small">평균 ★ ${avg}</span>` : ''}</b>${on ? '<button class="btn-sm" data-act="nflt-clear">전체 보기</button>' : ''}</div>`
    + (list.length ? list.map(n => noteCard(n)).join('') : `<div class="card empty">${on ? '조건에 맞는 노트가 없어요.' : '아직 노트가 없어요.<br><span class="small">추출을 마치면 노트를 쓰고, 카페에서 마신 커피는 + 로 적어요.</span>'}</div>`);
}
function noteFilterHtml() {
  const f = view.nflt || {}, opt = (v, l, cur) => `<option value="${esc(v)}" ${v === (cur || '') ? 'selected' : ''}>${esc(l)}</option>`;
  const who = new Map(), kinds = {};
  if (f.src) for (const n of pickNotes({ src: f.src })) {
    const k = noteWho(n), o = who.get(k) || { n: 0, name: k === 'std' ? '표준 레시피' : k === 'c:' ? '카페 이름 안 적음' : n.beanId ? beanById(n.beanId)?.name || n.beanName : n.cafe.trim() };
    o.n++; who.set(k, o);
  }
  pickNotes(f, true).forEach(n => noteKinds(n).forEach(k => { kinds[k] = (kinds[k] || 0) + 1; }));
  const groups = kindGroups().map(([g, l]) => [g, l.filter(([k]) => kinds[k] || k === f.kind)]).filter(([, l]) => l.length);
  return `<div class="seg">${[['', '전체'], ['home', '내가 내린 것'], ['cafe', '카페에서']].map(([v, l]) => `<button data-act="nflt-src" data-v="${v}" class="${(f.src || '') === v ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${f.src ? `<select class="f" data-act="nflt" data-k="who" aria-label="${f.src === 'cafe' ? '카페' : '원두'}">${opt('', f.src === 'cafe' ? '모든 카페' : '모든 원두', f.who)}${[...who].sort((a, b) => b[1].n - a[1].n).map(([k, o]) => opt(k, `${o.name} (${o.n})`, f.who)).join('')}</select>` : ''}
    <select class="f" data-act="nflt" data-k="kind" aria-label="커피 종류">${opt('', '모든 커피 종류', f.kind)}${groups.map(([g, l]) => `<optgroup label="${g}">${l.map(([k, n]) => opt(k, `${n} (${kinds[k] || 0})`, f.kind)).join('')}</optgroup>`).join('')}</select>
    <input class="f" id="nflt-q" value="${esc(f.q || '')}" placeholder="이름·향미로 찾기 (예: 게이샤, 자몽)" aria-label="이름·향미로 찾기" enterkeyhint="search">`;
}
function viewNotes() {
  const notes = state.notes || [];
  const prof = tasteProfile(notes);
  const total = prof.reduce((a, x) => a + x.n, 0);
  return `
    <h1><span class="grow">:i-notebook: 컵노트</span></h1>
    ${memoHtml('notes')}
    <div class="seg" style="margin-bottom:8px"><button data-act="notes-mode" data-v="notes" class="${view.notesMode !== 'compare' ? 'on' : ''}">컵노트 ${notes.length}</button><button data-act="notes-mode" data-v="compare" class="${view.notesMode === 'compare' ? 'on' : ''}">:i-scales: 비교 시음 ${(state.compares || []).length}</button></div>
    ${view.notesMode === 'compare' ? viewCompareList() : `
    ${prof.length ? `<h2>내 취향 (노트에 자주 적은 계열)</h2>
      <div class="card"><div class="taste-bar">${prof.map(({ g, n }) => `<i style="flex:${n};background:${g.color}" title="${esc(g.label)}"></i>`).join('')}</div>
      <div class="chips">${prof.slice(0, 5).map(({ g, n }) => `<span class="chip wchip" style="--wc:${g.color}">${esc(g.label)} ${Math.round(n / total * 100)}%</span>`).join('')}</div>
      <div class="muted small" style="margin-top:6px">별점 2개 이하거나 '내 입맛은 아님'인 노트는 빼고 셌어요.</div></div>` : ''}
    <h2>날짜순 노트</h2>
    ${notes.length ? `<div class="nflt">${noteFilterHtml()}</div>` : ''}
    <div id="note-list">${noteListHtml()}</div>
    <a class="btn fab" href="#/note/new" aria-label="컵노트 쓰기" style="display:flex;align-items:center;justify-content:center">+</a>`}
  `;
}
function viewCompareList() {
  const list = state.compares || [];
  return `<div class="muted small">두 잔을 나란히 놓고 번갈아 마시며 '어느 쪽이 더'를 고르는 기록이에요.</div>
    <h2>비교 기록 (${list.length})</h2>
    ${list.length ? list.map(compareCard).join('') : `<div class="card empty">아직 비교 시음 기록이 없어요.<br><span class="small">가격이 다른 두 잔, 같은 원두의 핫·아이스처럼 비교해 보세요.</span></div>`}
    <a class="btn fab" href="#/compare/new" style="display:flex;align-items:center;justify-content:center">+</a>`;
}

// 상세 (내 노트·공유 노트 공용)
function noteDetailHtml(n, ro) {
  const provided = splitWords(n.providedText);
  const hit = n.providedHit || {};
  const cup = [n.cup?.material, n.cup?.color, n.cup?.weight, n.cup?.rim].filter(Boolean).join(' · ');
  const info = [
    ['지역·산지', n.region], ['고도', n.altitude && `${n.altitude}${/m$/i.test(n.altitude) ? '' : 'm'}`], ['로스팅', n.roast && ROAST_LABEL[n.roast]],
    ['가공', n.process && PROCESS[n.process]?.label], ['카페·로스터리', n.cafe], ['가격', n.price], ['마신 잔', cup], ['', n.serve === 'ice' ? ':i-snowflake: 아이스' : ':i-coffee: 핫'],
  ].filter(([, v]) => v);
  const scores = NOTE_SCORES.filter(s => n.scores?.[s.k]);
  return `
    <div class="card">
      <div class="info-grid">${info.map(([k, v]) => `<span class="muted">${k}</span><span>${esc(v)}</span>`).join('')}</div>
      ${provided.length ? `<div class="summary" style="margin-top:10px">판매처 컵노트</div>
        <div class="chips">${provided.map(w => `<span class="chip wchip hit-${hit[w] === 1 ? 'y' : hit[w] === 0 ? 'n' : 'u'}"${WORD_GROUP[w] ? ` style="--wc:${WORD_GROUP[w].color}"` : ''}>${hit[w] === 1 ? '✓ ' : hit[w] === 0 ? '✗ ' : ''}${esc(w)}</span>`).join('')}</div>` : ''}
    </div>
    ${NOTE_FIELDS.filter(f => n[f.k]?.length).map(f => `<h2>${f.label}</h2><div class="chips">${n[f.k].map(w => wordChip(w)).join('')}</div>`).join('')}
    ${NOTE_TEMPS.some(t => n.temps?.[t.k]) ? `<h2>온도에 따라</h2><div class="card"><ol class="timeline">${NOTE_TEMPS.filter(t => n.temps?.[t.k]).map(t => `<li><div class="tl-head"><b>${t.label}</b><span class="muted small">${t.t}</span></div><div class="tl-text">${esc(n.temps[t.k])}</div></li>`).join('')}</ol></div>` : ''}
    ${scores.length ? `<h2>강도</h2><div class="card">${scores.map(s => `<div class="score-row"><span>${s.label}</span><span class="dots">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= n.scores[s.k] ? 'on' : ''}"></i>`).join('')}</span></div>`).join('')}</div>` : ''}
    ${n.fit || n.memo ? `<h2>총평</h2><div class="card">${n.fit ? `<b>${FIT.find(([k]) => k === n.fit)?.[1]}</b>` : ''}${n.memo ? `<div style="white-space:pre-wrap;margin-top:${n.fit ? 6 : 0}px">${esc(n.memo)}</div>` : ''}</div>` : ''}
  `;
}
function viewNote(id) {
  const n = (state.notes || []).find(x => x.id === id);
  if (!n) return `<div class="empty">컵노트를 찾을 수 없어요.</div>`;
  return `
    <h1><a href="#/notes" class="btn-ghost">‹</a><span class="grow">${esc(n.beanName || '컵노트')}</span><a class="btn btn-sm" href="#/note/${id}/edit">편집</a></h1>
    <div class="muted small">${fmtDT(n.at)}${n.beanId && beanById(n.beanId) ? ` · <a href="#/bean/${n.beanId}">내 원두 보기 ›</a>` : ''}${!isHome(n) && cafeByName(n.cafe) ? ` · <a href="#/cafe/${esc(cafeByName(n.cafe).id)}">${esc(n.cafe)} 기록 모두 보기 ›</a>` : ''}</div>
    ${!isHome(n) && n.rating ? `<div style="margin:6px 0">${cafeStars(n.rating)}</div>` : ''}
    ${noteBrewHtml(brewOf(n), n)}${brewOf(n) ? `<a class="btn btn-block" style="text-align:center;margin-bottom:10px" href="#/note/${id}/edit">:i-pencil-simple: 맛 평가·잘못 내린 점 고치기</a>` : ''}
    ${noteDetailHtml(n)}
    ${sameCoffeeHtml(n)}
    <h2>:i-share-network: 공유</h2>
    <div class="card"><label class="sug" style="margin:0"><input type="checkbox" data-act="note-share" data-id="${id}" ${n.shared ? 'checked' : ''}><span><b>공유 페이지에 올리기</b><small>다른 사용자가 이 노트${brewOf(n) ? '(맛·향미·메모·내린 레시피)' : ''}를 볼 수 있어요. 끄면 바로 내려가요.</small></span></label></div>
    <div class="btns" style="margin-top:24px"><button class="btn-danger" data-act="note-del" data-id="${id}">삭제</button></div>
  `;
}
function viewSharedNote(x) {
  const n = x.data.note;
  return `
    <h1><a href="#/share" class="btn-ghost">‹</a><span class="grow">${esc(n.beanName || '컵노트')}</span></h1>
    <div class="muted small">:i-share-network: ${x.mine ? '내가 공유한 컵노트' : `${esc(x.nickname)}님의 컵노트`} · ${fmtDT(n.at)}</div>
    ${importBtn(x)}
    ${n.brew ? noteBrewHtml(n.brew, n) : ''}
    ${noteDetailHtml(n, true)}
  `;
}

// 노트의 추출 부분: 맛 평가 + 저장한 레시피와 어떻게 다르게 내렸는지
function noteBrewHtml(x, n) {
  if (!x) return '';
  const mk = mistakeText(x), no = x.no ?? brewNo(x);
  const taste = x.flaws?.length ? flawText(x.flaws) : [BAL.find(([v]) => v === x.balance)?.[1], STR.find(([v]) => v === x.strength)?.[1]].filter(Boolean).join(' · ');
  return `<div class="card cmp-card"><div class="row"><b class="grow">${no ? `${no}차 추출` : '추출'}</b>${x.rating ? `<span style="color:var(--accent)">${'★'.repeat(x.rating)}</span>` : ''}</div>
    <div class="summary">밸런스·농도: ${esc(taste)}${x.time ? ` · :i-timer: ${fmtTime(x.time)}` : ''}${x.bloom != null ? ` · 뜸 ${BLOOM.find(([v]) => v === x.bloom)?.[1]}` : ''}</div>
    <div class="summary">${summary(x.recipe)}</div>
    ${gearHtml(x.recipe)}
    ${x.plan ? cmpHtml(x) : `<div class="muted small">비교 기능이 생기기 전 기록이에요. '편집'에서 실제로 내린 값을 적으면 비교표가 나와요.</div>`}
    ${mk ? `<div class="summary mk-line">:i-warning: 실수: ${esc(mk)}</div>` : ''}
    ${x.effect ? `<div class="summary">→ 맛 변화: ${esc(x.effect)}</div>` : ''}
    ${x.memo && !(n.memo || '').includes(x.memo) ? `<div class="summary">:i-note-pencil: 추출 때 메모: ${esc(x.memo)}</div>` : ''}
    ${x.applied ? `<div class="summary">:i-wrench: 다음 레시피: ${esc(x.applied)}</div>` : ''}</div>`;
}

// ── 노트 칸 (추출 뒤 노트 · 노트 편집 · 카페 커피 노트 공용, 값은 view.nf) ──
function noteFlavorHtml(f) {
  const active = NOTE_FIELDS.find(x => x.k === f.field) || NOTE_FIELDS[0], picked = new Set(f[active.k]);
  return `<h2>향미</h2>
    <div class="seg">${NOTE_FIELDS.map(x => `<button data-act="nf-field" data-v="${x.k}" class="${f.field === x.k ? 'on' : ''}">${x.label}${f[x.k].length ? ` ${f[x.k].length}` : ''}</button>`).join('')}</div>
    <div class="muted small" style="margin:6px 0">${active.sub}</div>
    <div class="card picked">${f[active.k].length ? f[active.k].map(w => wordChip(w, ` data-act="nf-rm" data-f="${active.k}" data-w="${esc(w)}" role="button"`)).join('') + '<span class="muted small">(누르면 빠져요)</span>' : '<span class="muted small">아래에서 느낀 향미를 눌러요</span>'}</div>
    <div class="row"><input class="f grow" id="nf-free" placeholder="목록에 없는 단어 (예: 누룽지, 찌개)" style="margin:0"><button class="btn-sm" data-act="nf-add">추가</button></div>
    <div class="palette">${FLAVOR_GROUPS.map(g => `<div class="pal-row"><span class="pal-label" style="color:${g.color}">${g.label}</span>${g.words.map(w => `<button class="pal-w${picked.has(w) ? ' on' : ''}" style="--wc:${g.color}" data-act="nf-word" data-w="${esc(w)}">${esc(w)}</button>`).join('')}</div>`).join('')}</div>
`;
}
function noteHitHtml(f) {
  const provided = splitWords(f.providedText);
  return `${provided.length ? `<h2>판매처 컵노트, 느꼈나요?</h2>
    <div class="card">${provided.map(w => `<div class="row hit-row"><span class="grow">${esc(w)}</span>
      <button class="btn-sm ${f.providedHit[w] === 1 ? 'btn-primary' : ''}" data-act="nf-hit" data-w="${esc(w)}" data-v="1">느꼈어요</button>
      <button class="btn-sm ${f.providedHit[w] === 0 ? 'btn-primary' : ''}" data-act="nf-hit" data-w="${esc(w)}" data-v="0">못 느꼈어요</button></div>`).join('')}</div>` : ''}`;
}
// 온도·강도·잔은 선택이라 접어 둔다 (적어 둔 게 있으면 펼침)
function noteMoreHtml(f) {
  const used = f.servedAt || NOTE_TEMPS.some(t => f.temps[t.k]) || NOTE_SCORES.some(x => f.scores[x.k]) || Object.values(f.cup).some(Boolean);
  return `<details class="card cup-more" ${view.cupOpen ?? !!used ? 'open' : ''}><summary><b>온도별 맛 · 강도 · 마신 잔</b> <span class="muted small">(선택)</span></summary>
    <h2>온도 타이머</h2>
    <div class="card note-timer">
      <div class="row"><div class="grow"><b id="nt-clock">${f.servedAt ? '' : '받은 뒤 0:00'}</b><div class="muted small" id="nt-temp">${f.servedAt ? '' : '커피를 받으면 시작을 눌러요. 10분마다 다시 맛보라고 알려 드려요.'}</div></div>
      <button class="btn-sm ${f.servedAt ? '' : 'btn-primary'}" data-act="nf-timer">${f.servedAt ? '다시 시작' : '시작'}</button></div>
    </div>
    <h2>온도에 따라 어떻게 달라졌나요</h2>
    ${NOTE_TEMPS.map(t => `<label class="f">${t.label} <span class="muted">${t.t}${t.min ? ` · 받고 ${t.min}분쯤` : ''}</span></label>
      <textarea class="f note-temp" data-nf-temp="${t.k}" placeholder="${t.k === 'hot' ? '예: 라즈베리와 산딸기 향' : t.k === 'warm' ? '예: 단맛이 올라옴' : '예: 초콜릿 뉘앙스와 발효취가 강해짐'}">${esc(f.temps[t.k])}</textarea>`).join('')}
    <h2>강도 <span class="muted small">(1 약함 ~ 5 강함)</span></h2>
    <div class="card">${NOTE_SCORES.map(s => `<div class="score-row"><span>${s.label}</span><span class="dots">${[1, 2, 3, 4, 5].map(i => `<button class="${i <= (f.scores[s.k] || 0) ? 'on' : ''}" data-act="nf-score" data-k="${s.k}" data-v="${i}" aria-label="${i}"></button>`).join('')}</span></div>`).join('')}</div>
    <h2>마신 잔</h2>
    ${Object.entries(CUP_OPTS).map(([k, o]) => `<label class="f">잔 ${o.label}</label><div class="seg">${o.v.map(v => `<button data-act="nf-cup" data-k="${k}" data-v="${v}" class="${f.cup[k] === v ? 'on' : ''}">${v}</button>`).join('')}</div>`).join('')}
    <input class="f" data-nf-cup="color" value="${esc(f.cup.color)}" placeholder="잔 색 (예: 분홍색)" style="margin-top:8px">
    ${f.cup.material === '종이컵' ? '<div class="hint">종이컵은 뜨거운 물에 종이 냄새가 나서 향을 가려요. 개인 머그를 써 보세요.</div>' : ''}
    ${f.cup.rim === '퍼진 림' ? '<div class="muted small" style="margin-top:4px">퍼진 림: 혀에 넓게 퍼져 산미·향이 더 섬세하게 느껴져요.</div>' : f.cup.rim === '모인 림' ? '<div class="muted small" style="margin-top:4px">모인 림: 커피가 모여 떨어져 단맛·바디가 더 느껴져요.</div>' : ''}
  </details>`;
}
function noteCoffeeHtml(f) {
  return `<div class="two">
      <div><label class="f">지역·산지</label><input class="f" data-nf="region" value="${esc(f.region)}" placeholder="예: 알토 보케테"></div>
      <div><label class="f">고도(m)</label><input class="f" data-nf="altitude" value="${esc(f.altitude)}" placeholder="예: 1,700~1,900"></div>
    </div>
    <label class="f">로스팅</label>
    <div class="seg">${ROASTS.map(r => `<button data-act="nf-pick" data-k="roast" data-v="${r}" class="${f.roast === r ? 'on' : ''}">${ROAST_LABEL[r]}</button>`).join('')}</div>
    <label class="f">가공</label>
    <div class="seg">${Object.entries(PROCESS).map(([k, v]) => `<button data-act="nf-pick" data-k="process" data-v="${k}" class="${f.process === k ? 'on' : ''}">${v.label}</button>`).join('')}</div>
    <div class="two">
      <div><label class="f">카페·로스터리</label><input class="f" data-nf="cafe" list="cafe-names" value="${esc(f.cafe)}"><datalist id="cafe-names">${(state.cafes || []).map(c => `<option value="${esc(c.name)}">`).join('')}</datalist></div>
      <div><label class="f">가격</label><input class="f" data-nf="price" value="${esc(f.price)}" placeholder="예: 잔 8,000원 / 150g 22,500원"></div>
    </div>
    <label class="f">판매처 컵노트 <span class="muted">(쉼표로 구분)</span></label>
    <input class="f" data-nf="providedText" value="${esc(f.providedText)}" placeholder="예: 블루베리, 열대과일, 건포도, 레드 와인">`;
}
const noteShareHtml = f => `<label class="sug"><input type="checkbox" data-act="nf-shared" ${f.shared ? 'checked' : ''}><span><b>이 노트를 공유 페이지에 올리기</b><small>다른 사용자가 맛·향미·메모와 내린 레시피를 볼 수 있어요</small></span></label>`;

// 지난 추출의 맛 평가·잘못 내린 점 고치기 (b = view.bn)
function noteTasteHtml(b, bean, no) {
  const t = b.tune, list = t ? causesOf(t.causes, t.flaws) : [];
  const seg = (k, opts, cls = '') => `<div class="seg ${cls}">${opts.map(([v, l]) => `<button data-act="bn-fb" data-k="${k}" data-v="${v}" class="${b[k] === v ? 'on' : ''} ${v < 0 ? 'neg' : v > 0 ? 'pos' : ''}">${l}</button>`).join('')}</div>`;
  return `<h2>맛 평가</h2>
    ${t ? `<label class="f row"><span class="grow">맛이 아쉬운 부분 <span class="muted">(여러 개 선택)</span></span><button class="btn-ghost small" data-act="tune-close">밸런스·농도로 평가 ›</button></label>
    ${tuneChecklistHtml(t)}
    <div id="tune-plan">${list.length ? `<label class="f">${no ? `${no}차에서 ` : ''}잘못 내린 점과 다음에 할 일</label>
      <div class="card">${planFixHtml(list)}
      ${bean ? `<label class="sug"><input type="checkbox" data-act="bn-care" ${b.care ? 'checked' : ''}><span><b>다음 추출 화면에 주의 문구로 보여 주기</b><small>${bean.care && b.care && !b.careOwn ? '지금 떠 있는 주의 문구를 이 내용으로 바꿔요' : '레시피 값은 바꾸지 않아요'}</small></span></label>` : ''}</div>` : ''}</div>`
    : `<button class="btn-block tune-btn" data-act="tune-open">😕 맛이 아쉬웠어요 · 잘못 내린 점 체크</button>
    <label class="f">맛 밸런스</label>${seg('balance', BAL, 'bal')}
    <label class="f">농도 (바디감)</label>${seg('strength', STR)}`}
    <label class="f">뜸 들일 때 부풀기 <span class="muted">(선택)</span></label>${seg('bloom', BLOOM)}`;
}

// 작성·편집
function viewNoteForm(id) {
  const n = id !== 'new' ? (state.notes || []).find(x => x.id === id) : null;
  if (id !== 'new' && !n) return `<div class="empty">노트를 찾을 수 없어요.</div>`;
  const x = brewOf(n);
  if (!view.nf) {
    view.nf = n ? { ...newNoteDraft(null), field: 'mine', ...structuredClone(n) } : { ...newNoteDraft(null), ...takeNoteSeed() };
    if (x) {
      absorbBrew(view.nf, x);
      view.bn = { effect: x.effect || '', rating: x.rating || 0, time: x.time || 0, grind: x.grindDone || null, plan: { ...(x.plan || x.recipe) }, actual: { ...x.recipe },
        balance: x.balance || 0, strength: x.strength || 0, bloom: x.bloom ?? null,
        tune: x.flaws?.length ? { ...newTune(), flaws: [...x.flaws], causes: [...(x.causes || [])] } : null };
      const bean = beanById(x.beanId);   // 주의 문구: 이 추출의 것이 떠 있거나, 이번에 처음 원인을 적는 경우(더 나중 것이 없을 때) 켜 둠
      view.bn.careOwn = careFrom(bean, x);
      view.bn.care = view.bn.careOwn || (!x.causes?.length && (!bean?.care || bean.care.at < x.at));
    }
  }
  const f = view.nf;
  if (x) {
    const b = view.bn, no = brewNo(x);
    return `
    <h1><a href="#/note/${id}" class="btn-ghost">‹</a><span class="grow">${no ? `${no}차 노트 고치기` : '노트 고치기'}</span></h1>
    <div class="muted small">${x.serve === 'ice' ? ':i-snowflake: 아이스 · ' : ''}${esc(n.beanName)} · ${fmtDT(x.at)}</div>
    <h2>추출할 때 설정값</h2>
    ${actualEditorHtml(actualCtx(), x.beanId ? '저장' : '정한 값')}
    ${cmpCardHtml({ plan: b.plan, recipe: b.actual, time: b.time, grindDone: b.grind, beanId: x.beanId }, b.effect, 'bn')}
    ${mistakeText({ ...x, causes: [] }) ? `<div class="summary mk-line">:i-warning: 전에 적은 실수: ${esc(mistakeText({ ...x, causes: [] }))}</div>` : ''}
    ${noteTasteHtml(b, beanById(x.beanId), no)}
    <label class="f">만족도</label>
    <div class="stars">${[1, 2, 3, 4, 5].map(v => `<button data-act="bn-rate" data-v="${v}" class="${b.rating >= v ? 'on' : ''}">★</button>`).join('')}</div>
    ${noteFlavorHtml(f)}
    ${noteHitHtml(f)}
    ${noteMoreHtml(f)}
    <details class="card info-more" ${view.infoOpen ? 'open' : ''}><summary><b>커피 정보</b> <span class="muted small">(산지·로스팅·판매처 컵노트)</span></summary>
    ${noteCoffeeHtml(f)}</details>
    <label class="f">총평 · 메모</label>
    ${f.fit ? `<div class="seg">${FIT.map(([k, l]) => `<button data-act="nf-pick" data-k="fit" data-v="${k}" class="${f.fit === k ? 'on' : ''}">${l}</button>`).join('')}</div>` : ''}
    <textarea class="f" data-nf="memo">${esc(f.memo)}</textarea>
    ${noteShareHtml(f)}
    <div class="btns">${x.beanId && beanById(x.beanId) ? `<a class="btn" href="#/tune/${x.beanId}" style="text-align:center">레시피 수정 ›</a>` : ''}<button class="btn-primary" data-act="nf-save">저장</button></div>
  `;
  }
  const myBeans = state.beans.filter(b => !b.archived);
  return `
    <h1><a href="${f.id ? '#/note/' + f.id : '#' + (f.back || '/notes')}" class="btn-ghost">‹</a><span class="grow">${f.id ? '컵노트 편집' : '컵노트 쓰기'}</span></h1>
    ${f.back ? `<div class="muted small" style="margin-bottom:8px">:i-map-pin: ${esc(f.cafe)}에서 마신 커피</div>` : ''}
    ${!f.id && !f.back && myBeans.length ? `<div class="card"><b>:i-coffee-bean: 집에서 내린 내 원두인가요?</b><div class="muted small">고르면 추출 설정값과 맛·향미를 한 노트에 적어요.</div>
      <select class="f" data-act="nf-bean" style="margin-top:8px"><option value="">원두 고르기 (카페 커피면 그대로 두세요)</option>${myBeans.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></div>` : ''}
    <details class="card small tips"><summary><b>컵노트 쓰는 법</b></summary>
      <ol style="padding-left:18px;margin:8px 0 0">
        <li>커피 이름은 <b>풀네임</b>으로 (나라 → 지역·농장 → 품종 → 가공 순서에 정보가 다 들어 있어요)</li>
        <li>판매처 컵노트를 적어 두고, 마시면서 <b>실제로 느꼈는지</b> 표시해요</li>
        <li>향은 <b>분쇄 향 → 추출 향</b> 순서로 맡아요. 막 갈았을 때 향이 가장 강해요</li>
        <li>뜨거울 때 바로 평가하지 말고 <b>식어 가며</b> 다시 맛봐요. 핸드드립은 60~70°C로 시작해 상온에서 10분에 약 10°C씩 내려가요</li>
        <li>정해진 단어를 따라 하지 않아도 돼요. 떠오르는 맛 그대로 적어요</li>
      </ol>
    </details>

    <h2>커피 정보</h2>
    ${aiPhotoCard('note', '원두 봉투, 카페 메뉴판·원두 소개 카드를 찍거나 골라 주세요 (최대 3장). 커피 이름·산지·로스팅·판매처 컵노트·가격을 채워요.')}
    <label class="f">커피 이름 (풀네임) *</label>
    <input class="f" data-nf="beanName" value="${esc(f.beanName)}" placeholder="예: 파나마 엘리다 카투아이 ASD 내추럴">
    <div class="two">
      <div><label class="f">마신 날</label><input class="f" type="date" data-nf="day" max="${localDate()}" value="${esc(f.day ?? localDate(new Date(f.at || Date.now())))}"></div>
      <div><label class="f">${f.back ? '커피맛' : '별점'}</label><div class="stars">${[1, 2, 3, 4, 5].map(v => `<button data-act="nf-star" data-v="${v}" aria-label="${v}점" class="${f.rating >= v ? 'on' : ''}">★</button>`).join('')}</div></div>
    </div>
    ${noteCoffeeHtml(f)}
    <h2>핫 · 아이스</h2>
    <div class="seg"><button data-act="nf-pick" data-k="serve" data-v="hot" class="${f.serve === 'hot' ? 'on' : ''}">:i-coffee: 핫</button><button data-act="nf-pick" data-k="serve" data-v="ice" class="${f.serve === 'ice' ? 'on' : ''}">:i-snowflake: 아이스</button></div>
    ${f.serve === 'ice' ? '<div class="hint">아이스는 섬세한 향미가 줄어요 (핫에서 5가지가 느껴지면 아이스에선 3가지쯤). 좋은 커피는 따뜻하게도 마셔 보세요.</div>' : ''}
    ${noteFlavorHtml(f)}
    ${noteHitHtml(f)}
    ${noteMoreHtml(f)}
    <h2>총평</h2>
    <div class="seg">${FIT.map(([k, l]) => `<button data-act="nf-pick" data-k="fit" data-v="${k}" class="${f.fit === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <textarea class="f" data-nf="memo" placeholder="내가 느낀 커피 뉘앙스를 자유롭게 (예: 맛있는 커피지만 내 입맛에는 산미가 강했다)" style="margin-top:8px">${esc(f.memo)}</textarea>
    <label class="sug"><input type="checkbox" data-act="nf-shared" ${f.shared ? 'checked' : ''}><span><b>공유 페이지에 올리기</b><small>다른 사용자가 이 컵노트를 볼 수 있어요</small></span></label>
    <div class="btns"><button class="btn-primary" data-act="nf-save">저장</button></div>
  `;
}

// 온도 타이머: 받은 시각부터 경과, 추정 온도(65°C에서 1분에 약 1°C), 10·20분에 알림
let noteTimerInt = null;
function noteTick() {
  const f = view.nf, clock = $('#nt-clock');
  if (!f || !clock || !f.servedAt) { clearInterval(noteTimerInt); noteTimerInt = null; return; }
  const sec = (Date.now() - f.servedAt) / 1000, min = sec / 60;
  const temp = Math.max(25, Math.round(65 - min));
  const stage = [...NOTE_TEMPS].reverse().find(t => min >= t.min);
  clock.textContent = `받은 뒤 ${fmtTime(sec)} · 약 ${temp}°C (추정)`;
  $('#nt-temp').textContent = `지금은 '${stage.label}' 칸에 적을 때예요${min < 20 ? ` · 다음 맛보기까지 ${fmtTime(Math.max(0, (NOTE_TEMPS.find(t => t.min > min).min * 60) - sec))}` : ''}`;
  const passed = NOTE_TEMPS.filter(t => t.min && min >= t.min).length;
  if (passed > (f.alerted || 0)) { f.alerted = passed; buzz(400); beep(740, 220); toast(`${NOTE_TEMPS[passed].label}예요. 한 모금 다시 맛보세요`); }
}
function startNoteTimer() { clearInterval(noteTimerInt); noteTick(); noteTimerInt = setInterval(noteTick, 1000); }

function noteToggleWord(w) {
  const f = view.nf, list = f[f.field];
  f[f.field] = list.includes(w) ? list.filter(x => x !== w) : [...list, w];
}
// 마신 날 → 시각: 날짜를 안 바꿨으면 그대로, 오늘이면 지금, 지난 날이면 그날 낮 12시
function noteAt(day, old) {
  if (old && (!day || localDate(new Date(old)) === day)) return old;
  const t = !day || day === localDate() ? NaN : new Date(day + 'T12:00').getTime();
  return Number.isFinite(t) ? t : Date.now();
}
function saveNote() {
  const f = view.nf;
  if (!f.beanName.trim()) { toast('커피 이름을 입력하세요'); window.scrollTo(0, 0); return; }
  const data = cleanNote(f);
  state.notes = state.notes || [];
  if (f.id) {
    const i = state.notes.findIndex(x => x.id === f.id);
    state.notes[i] = { ...state.notes[i], ...data };
    const n = state.notes[i], x = brewOf(n), b = view.bn;
    if (!x) n.at = noteAt(f.day, n.at);
    if (x && b) {
      Object.assign(x, { grindDone: b.grind, effect: b.effect.trim(), rating: b.rating || null, time: b.time || null, balance: b.balance, strength: b.strength, bloom: b.bloom });
      const flaws = b.tune ? [...b.tune.flaws] : [], causes = b.tune ? causesOf(b.tune.causes, flaws).map(c => c.k) : [];
      if (flaws.length) Object.assign(x, { flaws }, flawScore(flaws)); else delete x.flaws;
      if (causes.length) x.causes = causes; else delete x.causes;
      const bean = beanById(x.beanId);
      if (bean && causes.length && b.care) {
        if (!b.careOwn || JSON.stringify([bean.care?.flaws, bean.care?.causes]) !== JSON.stringify([flaws, causes])) setCare(bean, b.tune, x.id);
      } else if (bean && careFrom(bean, x)) delete bean.care;
      if (x.plan || !sameRecipe(alignGear(b.actual, b.plan), b.plan)) x.plan = b.plan;   // 옛 노트에 물·기물만 적었으면 비교는 만들지 않음
      x.recipe = b.actual;
      mirrorNote(x, n);
    }
  } else {
    data.id = uid(); data.at = noteAt(f.day);
    state.notes.unshift(data);
  }
  state.notes.sort((a, b) => (b.at || 0) - (a.at || 0));
  save(); sharedCache = null;
  view.nf = null; view.bn = null; clearInterval(noteTimerInt);
  toast('노트를 저장했어요'); go(f.back || '/note/' + data.id, true);
}

// ───────── 같은 커피 노트 비교 ─────────
// 같은 원두(beanId) 또는 같은 이름의 다른 컵노트: 함께 느낀 노트 / 이번에만 / 그때만
const normName = s => String(s || '').replace(/\s+/g, '').toLowerCase();
function sameCoffeeNotes(n) {
  return (state.notes || []).filter(x => x.id !== n.id && ((n.beanId && x.beanId === n.beanId) || (normName(x.beanName) && normName(x.beanName) === normName(n.beanName))));
}
function sameCoffeeHtml(n) {
  const others = sameCoffeeNotes(n).filter(o => noteTasted(o).length).slice(0, 5);   // 향미를 적은 최근 노트만
  if (!others.length) return '';
  const mine = new Set(noteTasted(n));
  return `<h2>같은 커피의 다른 노트 (${others.length})</h2>
    <div class="muted small" style="margin-bottom:6px">같은 커피도 카페·판매처·수확 연도(뉴 크롭/올드 크롭)·온도에 따라 맛이 달라요.</div>
    ${others.map(o => {
      const theirs = new Set(noteTasted(o));
      const both = [...mine].filter(w => theirs.has(w)), onlyNow = [...mine].filter(w => !theirs.has(w)), onlyThen = [...theirs].filter(w => !mine.has(w));
      return `<div class="card tap" data-act="open-note" data-id="${o.id}">
        <div class="row"><div class="grow"><b>${fmtDate(o.at)}</b>${o.cafe ? ` <span class="muted small">${esc(o.cafe)}</span>` : ''}</div>${o.fit ? `<span class="small">${FIT.find(([k]) => k === o.fit)?.[1]}</span>` : ''}</div>
        ${both.length ? `<div class="cmp-line"><span class="muted small">둘 다</span>${both.map(w => wordChip(w)).join('')}</div>` : ''}
        ${onlyNow.length ? `<div class="cmp-line"><span class="muted small">이번만</span>${onlyNow.map(w => wordChip(w)).join('')}</div>` : ''}
        ${onlyThen.length ? `<div class="cmp-line"><span class="muted small">그때만</span>${onlyThen.map(w => wordChip(w)).join('')}</div>` : ''}
      </div>`;
    }).join('')}`;
}

// ───────── A/B 비교 시음 ─────────
// 두 잔을 나란히 놓고 항목마다 '어느 쪽이 더' 를 고른다. 따로 마실 땐 안 느껴지던 차이가 드러난다.
const COMPARE_ITEMS = [
  { k: 'aroma',   label: '향이 더 풍부한 쪽', s: '향' },
  { k: 'acidity', label: '산미가 더 밝은 쪽', s: '산미' },
  { k: 'sweet',   label: '더 단 쪽', s: '단맛' },
  { k: 'body',    label: '더 묵직한 쪽 (바디)', s: '바디' },
  { k: 'clean',   label: '끝맛이 더 깔끔한 쪽', s: '깔끔함' },
  { k: 'complex', label: '향미가 더 다양한 쪽', s: '다양함' },
  { k: 'like',    label: '더 마음에 드는 쪽', s: '선호' },
];
const cmpSide = () => ({ name: '', beanId: null, cafe: '', price: '', words: [] });
function newCompare() { return { id: null, a: cmpSide(), b: cmpSide(), side: 'a', votes: {}, memo: '', serve: 'hot' }; }
function compareResult(c) {
  const win = s => COMPARE_ITEMS.filter(i => i.k !== 'like' && c.votes[i.k] === s).map(i => i.s);
  return { a: win('a'), b: win('b'), like: c.votes.like };
}
const cmpName = (c, s) => c[s].name || (s === 'a' ? 'A' : 'B');
function paletteHtml(picked, act) {
  return `<div class="palette">${FLAVOR_GROUPS.map(g => `<div class="pal-row"><span class="pal-label" style="color:${g.color}">${g.label}</span>${g.words.map(w => `<button class="pal-w${picked.has(w) ? ' on' : ''}" style="--wc:${g.color}" data-act="${act}" data-w="${esc(w)}">${esc(w)}</button>`).join('')}</div>`).join('')}</div>`;
}
function compareCard(c) {
  const r = compareResult(c);
  return `<div class="card tap" data-act="open-compare" data-id="${c.id}">
    <div class="row"><div class="grow title">${esc(cmpName(c, 'a'))} <span class="muted">vs</span> ${esc(cmpName(c, 'b'))}</div><span class="muted small">${fmtDate(c.at)}</span></div>
    <div class="summary">${r.like ? `마음에 든 쪽: <b>${esc(r.like === 'same' ? '비슷함' : cmpName(c, r.like))}</b>` : '선호 미선택'}</div>
  </div>`;
}
function viewCompareForm(id) {
  if (!view.cf) {
    const c = id && id !== 'new' ? (state.compares || []).find(x => x.id === id) : null;
    view.cf = c ? { side: 'a', ...structuredClone(c) } : newCompare();
  }
  const c = view.cf, s = c[c.side];
  const myBeans = state.beans.filter(b => !b.archived);
  const sideBox = k => {
    const x = c[k];
    return `<div class="card cmp-side${c.side === k ? ' on' : ''}">
      <div class="cmp-tag">${k.toUpperCase()}</div>
      ${myBeans.length ? `<select class="f" data-act="cf-bean" data-s="${k}"><option value="">내 원두에서 (선택)</option>${myBeans.map(b => `<option value="${b.id}" ${x.beanId === b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select>` : ''}
      <input class="f" data-cf="${k}.name" value="${esc(x.name)}" placeholder="커피 이름">
      <div class="two"><input class="f" data-cf="${k}.cafe" value="${esc(x.cafe)}" placeholder="카페·로스터리"><input class="f" data-cf="${k}.price" value="${esc(x.price)}" placeholder="가격"></div>
    </div>`;
  };
  return `
    <h1><a href="${c.id ? '#/compare/' + c.id : '#/notes'}" class="btn-ghost">‹</a><span class="grow">비교 시음</span></h1>
    <div class="hint">두 잔을 같은 잔·같은 온도로 놓고 번갈아 마셔요. 한 잔씩 마실 땐 몰랐던 차이가 드러나요.<br><span class="muted">예: 같은 카페의 가격이 다른 두 잔, 같은 원두의 핫·아이스, 같은 원두의 다른 레시피</span></div>
    <div class="cmp-grid">${sideBox('a')}${sideBox('b')}</div>
    <div class="seg" style="margin-top:6px"><button data-act="cf-serve" data-v="hot" class="${c.serve === 'hot' ? 'on' : ''}">:i-coffee: 핫</button><button data-act="cf-serve" data-v="ice" class="${c.serve === 'ice' ? 'on' : ''}">:i-snowflake: 아이스</button></div>

    <h2>어느 쪽이 더?</h2>
    <div class="card">${COMPARE_ITEMS.map(i => `<div class="vote-row"><div class="vote-label">${i.label}</div>
      <div class="seg vote">${[['a', cmpName(c, 'a')], ['same', '비슷'], ['b', cmpName(c, 'b')]].map(([v, l]) => `<button data-act="cf-vote" data-k="${i.k}" data-v="${v}" class="${c.votes[i.k] === v ? 'on' : ''}">${esc(l.length > 8 ? l.slice(0, 8) + '…' : l)}</button>`).join('')}</div></div>`).join('')}</div>

    <h2>각 잔에서 느낀 노트</h2>
    <div class="seg"><button data-act="cf-side" data-v="a" class="${c.side === 'a' ? 'on' : ''}">A ${esc(c.a.name ? '· ' + c.a.name.slice(0, 10) : '')} ${c.a.words.length || ''}</button><button data-act="cf-side" data-v="b" class="${c.side === 'b' ? 'on' : ''}">B ${esc(c.b.name ? '· ' + c.b.name.slice(0, 10) : '')} ${c.b.words.length || ''}</button></div>
    <div class="card picked">${s.words.length ? s.words.map(w => wordChip(w, ` data-act="cf-rm" data-w="${esc(w)}" role="button"`)).join('') + '<span class="muted small">(누르면 빠져요)</span>' : `<span class="muted small">${c.side.toUpperCase()} 잔에서 느낀 향미를 눌러요</span>`}</div>
    <div class="row"><input class="f grow" id="cf-free" placeholder="목록에 없는 단어" style="margin:0"><button class="btn-sm" data-act="cf-add">추가</button></div>
    ${paletteHtml(new Set(s.words), 'cf-word')}

    <h2>메모</h2>
    <textarea class="f" data-cf="memo" placeholder="예: B가 더 비싼 만큼 단맛과 향이 확실히 길었다">${esc(c.memo)}</textarea>
    <div class="btns"><button class="btn-primary" data-act="cf-save">저장</button></div>
  `;
}
function viewCompare(id) {
  const c = (state.compares || []).find(x => x.id === id);
  if (!c) return `<div class="empty">비교 기록을 찾을 수 없어요.</div>`;
  const r = compareResult(c);
  const A = new Set(c.a.words), B = new Set(c.b.words);
  const both = c.a.words.filter(w => B.has(w));
  const side = k => {
    const x = c[k], other = k === 'a' ? B : A;
    return `<div class="card cmp-side"><div class="cmp-tag">${k.toUpperCase()}</div><b>${esc(x.name || k.toUpperCase())}</b>
      <div class="muted small">${esc([x.cafe, x.price].filter(Boolean).join(' · '))}</div>
      ${r[k].length ? `<div class="summary">더: ${esc(r[k].join(', '))}</div>` : ''}
      <div class="chips">${x.words.filter(w => !other.has(w)).map(w => wordChip(w)).join('')}</div>
      ${r.like === k ? '<div class="like-badge">😋 더 마음에 듦</div>' : ''}</div>`;
  };
  return `
    <h1><a href="#/notes" class="btn-ghost">‹</a><span class="grow">비교 시음</span><a class="btn btn-sm" href="#/compare/${id}/edit">편집</a></h1>
    <div class="muted small">${fmtDT(c.at)} · ${c.serve === 'ice' ? ':i-snowflake: 아이스' : ':i-coffee: 핫'}</div>
    <div class="cmp-grid">${side('a')}${side('b')}</div>
    ${both.length ? `<div class="card"><span class="muted small">둘 다 느낀 노트</span><div class="chips">${both.map(w => wordChip(w)).join('')}</div></div>` : ''}
    <h2>항목별</h2>
    <div class="card">${COMPARE_ITEMS.filter(i => c.votes[i.k]).map(i => `<div class="row vote-res"><span class="grow">${i.label}</span><b>${esc(c.votes[i.k] === 'same' ? '비슷' : cmpName(c, c.votes[i.k]))}</b></div>`).join('') || '<span class="muted small">고른 항목이 없어요</span>'}</div>
    ${c.memo ? `<h2>메모</h2><div class="card" style="white-space:pre-wrap">${esc(c.memo)}</div>` : ''}
    <div class="btns" style="margin-top:24px"><button class="btn-danger" data-act="cf-del" data-id="${id}">삭제</button></div>
  `;
}
function saveCompare() {
  const c = view.cf;
  if (!c.a.name.trim() || !c.b.name.trim()) { toast('두 커피의 이름을 입력하세요'); window.scrollTo(0, 0); return; }
  const { side, ...data } = c;
  data.a.name = c.a.name.trim(); data.b.name = c.b.name.trim();
  state.compares = state.compares || [];
  if (c.id) { const i = state.compares.findIndex(x => x.id === c.id); state.compares[i] = { ...state.compares[i], ...data }; }
  else { data.id = uid(); data.at = Date.now(); state.compares.unshift(data); }
  save(); view.cf = null; toast('비교 시음을 저장했어요'); go('/compare/' + data.id, true);
}

// ───────── 이벤트 ─────────

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const a = el.dataset.act, d = el.dataset;
  if (el.tagName === 'SELECT' || (el.tagName === 'INPUT' && el.type === 'checkbox' && !['sug', 'keep-snap', 'save-as-bean', 'form-recalc', 'roast-on', 'tune-sug', 'cause', 'tune-both', 'bn-care', 'bean-share', 'note-share', 'nf-shared', 'form-useai', 'imp-on', 'imp-f'].includes(a))) return;

  if (a.startsWith('cafe-')) { cafeAct(a, d); return; }   // 커피지도 (cafes.js)
  switch (a) {
    case 'open-bean': go('/bean/' + d.id); break;
    case 'memo-edit': {
      storeMemo();
      const m = d.id && memoList().find(x => x.id === d.id);
      view.memo = m ? { id: m.id, text: m.text, tabs: [...memoTabs(m)] } : { id: '', text: '', tabs: [d.k || 'home'] };
      rerender();
      const t = $('#memo-ed'); if (t) { t.focus({ preventScroll: true }); t.setSelectionRange(t.value.length, t.value.length); }
      break;
    }
    case 'memo-tab': {   // 글 쓰던 칸을 다시 그리지 않고 버튼만 바꿈
      const ed = view.memo, on = !ed.tabs.includes(d.k);
      if (!on && ed.tabs.length === 1) { toast('보일 메뉴를 하나는 골라 주세요'); break; }
      ed.tabs = MEMO_TABS.map(([k]) => k).filter(k => k === d.k ? on : ed.tabs.includes(k));
      const el = $(`.memo-tabs [data-k=${d.k}]`); el.classList.toggle('on', on); el.setAttribute('aria-pressed', on);
      break;
    }
    case 'memo-done': {
      const ed = view.memo;
      storeMemo(); view.memo = null; rerender();
      if (ed.text.trim()) toast(`${MEMO_TABS.filter(([k]) => ed.tabs.includes(k)).map(x => x[1]).join('·')} 메뉴에 보여요`);
      break;
    }
    case 'memo-cancel': view.memo = null; rerender(); break;
    case 'memo-del': if (confirm('이 메모를 지울까요?')) { view.memo.text = ''; storeMemo(); view.memo = null; rerender(); } break;
    case 'gx-pick': setGear(d.ctx, d.k, d.v); rerender(); break;
    case 'gx-last': { const r = gearRec(d.ctx); for (const [k, v] of Object.entries(lastGear())) if (!gearVal(r, k)) setGear(d.ctx, k, v); rerender(); break; }
    case 'bean-filter': view.beanFilter = d.v; rerender(); break;

    // 표준 레시피 세부설정
    case 'ss-pick': stdPick(d.k, d.v); rerender(); break;
    case 'ss-dose': setDose(view.ss.rec, +d.v, { ...view.ss.rec }); rerender(); break;
    case 'ss-reset': view.ss.rec = keepGear(recipeFromStd(view.ss.roast, view.ss.process), view.ss.rec); rerender(); break;
    case 'ss-start': stdStart(); break;

    // 물 붓기 칸
    case 'gc-open': view.gc = view.gc?.ctx === d.ctx ? null : { ctx: d.ctx, text: '' }; rerender(); if (view.gc) $('#gc-text')?.focus(); break;
    case 'gc-apply': {
      const rec = ctxRecipe(d.ctx), c = gcClicks(), text = view.gc.text.trim(); if (!rec || !c) return;
      rec.clicks = c;
      if (d.ctx === 'form' && /[^\d\s.]/.test(text)) rec.grindNote = text.slice(0, 120);   // 문구째 붙여 넣었으면 분쇄 표기로 남김
      if (d.ctx === 'tune') tuneKeepManual(activeTune());
      view.gc = null; toast(`분쇄를 ${clicksDisp(c)}클릭으로 넣었어요`); rerender(); break;
    }
    case 'pour-mode': state.settings.pourMode = d.v; save(); rerender(); break;
    case 'pour-step': case 'pour-count': {
      const rec = ctxRecipe(d.ctx); if (!rec) return;
      if (a === 'pour-step' && pourCum()) setPourCum(rec, +d.i, cumOf(pourPlan(rec))[+d.i] + 5 * +d.dir);
      else if (a === 'pour-step') setPour(rec, +d.i, pourPlan(rec)[+d.i] + 5 * +d.dir); else setPourCount(rec, +d.dir);
      if (d.ctx === 'tune') tuneKeepManual(activeTune());
      rerender(); break;
    }

    // 원두 갈기 타이머
    case 'g-start': beep(1, 1); session.grind = { start: Date.now() }; rerender(); break;
    case 'g-stop': session.grind = { done: Math.max(1, Math.round((Date.now() - session.grind.start) / 1000)) }; rerender(); break;
    case 'g-learn': {
      const v = r2(session.grind.done / session.recipe.dose);
      state.settings.grindPerG = v; save();
      if (session.recipe.grindPerG) { session.recipe.grindPerG = v; }
      toast(`내 갈기 속도를 원두 1g당 ${r1(v)}초로 기억했어요`); rerender(); break;
    }
    case 'grind-save': {
      const v = parseFloat(String($('#grind-perg').value).replace(',', '.'));
      if (!(v > 0.3 && v < 20)) { toast('0.3~20 사이 숫자를 넣어 주세요'); return; }
      state.settings.grindPerG = r2(v); save(); toast('갈기 속도를 저장했어요'); rerender(); break;
    }
    case 'grind-reset': delete state.settings.grindPerG; save(); toast('기본값(1g당 2.5초)으로 돌렸어요'); rerender(); break;

    case 'bn-fb': view.bn[d.k] = d.k === 'bloom' && view.bn.bloom === +d.v ? null : +d.v; rerender(); break;
    case 'bn-care': view.bn.care = el.checked; rerender(); break;
    case 'bn-rate': view.bn.rating = view.bn.rating === +d.v ? 0 : +d.v; rerender(); break;
    case 'note-direct': startNoteSession(d.id, null, d.serve); break;
    case 'brew-go': startBeanBrew(d.id, d.serve); break;

    // 사진 자동 입력
    case 'ai-photo': { const inp = $('#ai-file'); if (inp) { inp.dataset.kind = d.kind; inp.click(); } break; }
    case 'rcap-serve': view.rcap[+d.i].serve = d.v; rerender(); break;
    case 'rcap-drop': view.rcap.splice(+d.i, 1); rerender(); break;
    case 'rcap-cancel': view.rcap = null; rerender(); break;
    case 'rcap-apply': {
      const b = beanById(d.id), done = [];
      for (const c of view.rcap) {
        const cur = beanRecipe(b, c.serve), next = applyAiRecipe({ ...cur }, c), diff = diffText(cur, next), ice = c.serve === 'ice';
        if (!diff) continue;
        changeRecipe(b, c.serve, next, `${ice ? '아이스 ' : ''}캡처한 레시피로 맞춤: ${diff}`, { base: 1 });
        done.push(ice ? '아이스' : '핫');
      }
      if (!done.length) { toast('지금 레시피와 같아요'); return; }
      save(); view.rserve = view.rcap[0].serve; view.rcap = null; toast(`${done.join('·')} 레시피를 저장했어요`); rerender(); break;
    }
    case 'rserve': view.rserve = d.v; rerender(); break;
    case 'form-serve': view.form.serve = d.v; view.gc = null; rerender(); break;
    case 'form-ice-own': { const f = view.form, { method, grindNote, pourNotes, ...hot } = f.rec.hot; f.rec.ice = hot; f.touched.ice = true; rerender(); break; }
    case 'form-ice-same': view.form.rec.ice = null; view.form.ai = view.form.ai.filter(x => x.serve !== 'ice'); rerender(); break;
    case 'form-std': {
      const f = view.form; f.ai = f.ai.filter(x => x.serve !== f.serve);
      f.rec[f.serve] = keepGear(startRecipe(f), f.rec[f.serve]); f.touched[f.serve] = !f.isNew || f.serve === 'ice';
      toast('표준 값으로 채웠어요. 저장을 눌러야 바뀌어요'); rerender(); break;
    }

    case 'ed-step': {
      const rec = ctxRecipe(d.ctx); if (!rec) return;
      edStep(rec, d.k, +d.dir, ctxBase(d.ctx));
      if (d.ctx === 'tune') tuneKeepManual(activeTune());
      rerender(); break;
    }

    case 'tune-open': (location.hash.startsWith('#/note') ? view.bn : session).tune = newTune(); rerender(); break;
    case 'tune-close': (location.hash.startsWith('#/note') ? view.bn : session).tune = null; rerender(); break;
    case 'flaw': {
      const t = activeTune(); if (!t) return;
      if (!t.flaws.includes(d.k)) { t.flaws = [...t.flaws, d.k]; t.manual = {}; }   // 고른 맛이 바뀌면 추천안부터 다시
      t.open = t.open === d.k ? '' : d.k;
      rerender(); break;
    }
    case 'flaw-off': {
      const t = activeTune(); if (!t) return;
      t.flaws = t.flaws.filter(k => k !== d.k); t.manual = {}; t.open = '';
      t.causes = causesOf(t.causes, t.flaws).map(c => c.k);
      rerender(); break;
    }
    case 'flaw-done': { const t = activeTune(); t.open = ''; rerender(); $('#tune-plan')?.scrollIntoView({ block: 'start' }); break; }
    case 'cause': { const t = activeTune(); t.causes = el.checked ? [...t.causes, d.k] : t.causes.filter(k => k !== d.k); rerender(); break; }
    case 'tune-both': { const t = activeTune(); t.both = el.checked; rerender(); break; }
    case 'care-off': { const b = beanById(d.id); if (b) { delete b.care; save(); rerender(); } break; }
    case 'tune-sug': { const t = activeTune(); t.sugOn[+d.i] = el.checked; rerender(); break; }
    case 'tune-unmanual': { const t = activeTune(); t.manual = {}; rerender(); break; }
    case 'tune-serve': if (view.tuneServe !== d.v) { view.tuneServe = d.v; view.tune = null; rerender(); } break;
    case 'tune-save': saveTune(d.id); break;
    case 'hist-revert': revertRecipe(beanById(d.id), d.i); break;
    case 'dose-set': setDose(session.recipe, +d.v, session.base); rerender(); break;
    case 'ice-reset': {
      const b = beanById(d.id);
      changeRecipe(b, 'ice', b.recipe, `아이스 레시피를 핫과 같게 되돌림: ${diffText(b.iceRecipe, b.recipe)}`);
      save(); toast('아이스 레시피를 되돌렸어요'); rerender(); break;
    }
    case 'serve-set': {
      if (session.serve === d.v) return;
      if (elapsed() > 0) { toast('타이머를 리셋한 뒤 바꿀 수 있어요'); return; }
      state.settings.serve = d.v; save();
      const b = session.src.type === 'bean' ? beanById(session.src.id) : null;
      const base = b ? beanRecipe(b, d.v) : session.base;
      // 핫·아이스 레시피가 같으면 이번 추출에서 조정한 값(원두량 등)을 그대로 둔다
      if (!sameRecipe(base, session.base)) { session.base = { ...base }; session.recipe = { ...base }; }
      session.serve = d.v; rerender(); break;
    }
    case 'bean-archive': { const b = beanById(d.id);
      // 잘못 눌러 목록에서 사라지지 않게, 다 마심으로 옮길 때만 확인 (되돌릴 때는 바로)
      if (!b.archived && !confirm(`'${b.name}' 원두를 다 마셨나요?\n\n확인을 누르면 '다 마심' 목록으로 옮겨요.`)) return;
      b.archived = !b.archived; save(); toast(b.archived ? `'${b.name}' 다 마심으로 옮겼어요` : `'${b.name}' 마시는 중으로 옮겼어요`);
      // 스위치가 움직이는 것을 보여 준 뒤 목록을 옮김
      document.querySelectorAll('.sw[data-act=bean-archive]').forEach(el => { if (el.dataset.id === d.id) { el.classList.toggle('on', b.archived); el.setAttribute('aria-checked', b.archived); } });
      const at = location.hash; setTimeout(() => { if (location.hash === at) rerender(); }, 450); break; }
    case 'bean-delete': {
      if (!confirm('원두를 삭제할까요? (추출 기록은 남아요)')) return;
      state.beans = state.beans.filter(b => b.id !== d.id); save(); go('/beans', true); break;
    }

    case 'form-pick': view.form[d.k] = d.v; rerender(); break;
    case 'form-known': view.form.roastKnown = d.v === '1'; rerender(); break;
    case 'form-save': {
      const f = view.form;
      if (!f.name.trim()) { toast('원두 이름을 입력하세요'); return; }
      if (f.recipeUrl.trim() && !safeUrl(f.recipeUrl)) { toast('레시피 링크 주소를 확인해 주세요 (https://…)'); return; }
      const id = location.hash.split('/')[2];
      let b = id !== 'new' ? beanById(id) : null;
      if (b) {
        Object.assign(b, { name: f.name.trim(), roaster: f.roaster, origin: f.origin, process: f.process, roast: f.roast, roastKnown: f.roastKnown, roastDate: f.roastDate, notes: f.notes, recipeUrl: safeUrl(f.recipeUrl) });
        // 화면을 연 뒤 실제로 바꾼 쪽만 저장 (다른 기기에서 먼저 바꾼 값을 덮어쓰지 않게)
        const hot = cleanRec(f.rec.hot), ice = f.rec.ice && cleanRec(f.rec.ice);
        if (!sameRecipe(f.orig.hot, hot)) changeRecipe(b, 'hot', hot, `기본 레시피 편집: ${diffText(b.recipe, hot) || '변경 없음'}`, { base: 1 });
        if (ice && !sameRecipe(f.orig.ice || f.orig.hot, ice)) changeRecipe(b, 'ice', ice, `아이스 기본 레시피 편집: ${diffText(beanRecipe(b, 'ice'), ice) || '변경 없음'}`, { base: 1 });
        else if (!ice && f.orig.ice && b.iceRecipe) changeRecipe(b, 'ice', b.recipe, `아이스 레시피를 핫과 같게 되돌림: ${diffText(b.iceRecipe, b.recipe)}`);
      } else {
        b = newBean({ ...f, name: f.name.trim() });
      }
      save(); toast('저장했어요'); view.rserve = f.serve; go('/bean/' + b.id, true); break;
    }

    case 'brew-reset': session.recipe = { ...session.base }; rerender(); break;
    case 't-toggle': {
      beep(1, 1); // 첫 터치로 오디오 활성화
      if (session.running) { session.acc = elapsed(); session.running = false; keepAwake(false); }
      else { session.startTs = Date.now(); session.running = true; keepAwake(true); }
      tick(); break;
    }
    case 't-reset': session.acc = 0; session.running = false; session.stepIdx = -1; keepAwake(false); rerender(); break;
    case 't-done': {
      const t = elapsed();
      if (t < 5 && !confirm('타이머를 거의 쓰지 않았어요. 평가로 넘어갈까요?')) return;
      session.actualTime = t; session.running = false; session.acc = t; keepAwake(false); session.fb = null; session.actual = null; go('/rate'); break;
    }
    case 't-skip': session.actualTime = 0; session.running = false; session.fb = null; session.actual = null; go('/rate'); break;

    case 'fb': session.fb[d.k] = d.k === 'bloom' && session.fb.bloom === +d.v ? null : +d.v; rerender(); break;
    case 'roast-on': session.roastOn = el.checked; rerender(); break;
    case 'sug': session.sugOn[+d.i] = el.checked; rerender(); break;
    case 'keep-snap': session.keepSnap = el.checked; session.keepTouched = true; rerender(); break;
    case 'ac-step': case 'ac-count': {
      const c = actualCtx(); if (!c) return;
      if (a === 'ac-count') setActualCount(c.a, +d.dir, c.plan); else actualInput(c, d.k, null, +d.dir);
      rerender(); break;
    }
    case 'ac-reset': {
      const c = actualCtx(); if (!c) return;
      Object.keys(c.a).forEach(k => delete c.a[k]); Object.assign(c.a, c.start); c.h.grind = null;
      if (c.h === session?.fb) session.keepTouched = false;
      rerender(); break;
    }
    case 'save-as-bean': session.fb.saveAsBean = el.checked; rerender(); break;
    case 'rate-save': saveRate(); break;

    case 'std-preset': view.std = presetStd(d.v); toast(`${STANDARD_PRESETS[d.v].label}를 불러왔어요. 저장을 눌러 적용하세요`); rerender(); break;
    case 'std-save': state.standard = view.std; state.stdUpgraded = false; save(); toast('표준 레시피를 저장했어요'); go('/standard', true); break;

    case 'grinder': state.settings.grinderId = d.v; save(); rerender(); break;
    case 'calib-save': {
      const c = clicksFromDisp(parseFloat($('#calib-clicks').value)), um = parseFloat($('#calib-um').value);
      if (!(c > 0 && um > 0)) { toast('클릭 수와 µm를 모두 입력하세요'); return; }
      state.settings.calib = { clicks: r1(c), micron: Math.round(um) }; save(); toast('분쇄도 보정을 저장했어요'); rerender(); break;
    }
    case 'calib-reset': state.settings.calib = null; save(); toast('기본값(1클릭 ≈ 30µm)으로 돌렸어요'); rerender(); break;

    case 'g-sync': runSync(); break;
    case 'logout': logout(); break;
    case 'nick-change': {
      const v = prompt('새 닉네임 (1~12자, 공유 페이지에 보이는 이름)', auth.nickname);
      if (v == null || !v.trim() || v.trim() === auth.nickname) return;
      Api.call('nickname', { token: auth.token, nickname: v.trim() })
        .then(r => { auth = { ...auth, ...r.user }; saveAuth(); sharedCache = null; toast('닉네임을 바꿨어요'); rerender(); })
        .catch(err => toast(String(err.message || err).slice(0, 90)));
      break;
    }
    case 'pw-change': {
      const oldPassword = prompt('지금 비밀번호'); if (!oldPassword) return;
      const newPassword = prompt('새 비밀번호 (6자 이상)'); if (!newPassword) return;
      if (prompt('새 비밀번호 한 번 더') !== newPassword) { toast('새 비밀번호가 서로 달라요'); return; }
      Api.call('password', { token: auth.token, oldPassword, newPassword })
        .then(() => toast('비밀번호를 바꿨어요'), err => toast(String(err.message || err).slice(0, 90)));
      break;
    }
    case 'login-mode': view.login.mode = d.v; rerender(); break;
    case 'login-do': doLogin(); break;
    case 'bean-share': {
      const b = beanById(d.id); b.shared = el.checked; save();
      sharedCache = null;
      toast(b.shared ? '공유를 켰어요. 저장되면 공유 탭에 올라가요' : '공유를 껐어요'); rerender(); break;
    }
    case 'share-kind': view.shareKind = d.v; rerender(); break;
    case 'share-reload': loadShared(true); rerender(); break;
    case 'open-shared': go(`/share/${d.kind}/${d.owner}/${d.id}`); break;
    case 'share-get': go(`/share/${d.kind}/${d.owner}/${d.id}/get`); break;
    case 'imp-to': view.imp.to = d.v; rerender(); break;
    case 'imp-on': view.imp[d.k] = el.checked; rerender(); break;
    case 'imp-f': view.imp.f[d.k] = el.checked; break;
    case 'imp-do': doImport(d.kind, d.owner, d.id); break;

    case 'open-note': go('/note/' + d.id); break;
    case 'nflt-src': view.nflt = { ...view.nflt, src: d.v, who: '' }; rerender(); break;
    case 'nflt-clear': view.nflt = {}; rerender(); break;
    case 'nf-star': view.nf.rating = view.nf.rating === +d.v ? 0 : +d.v; rerender(); break;
    case 'notes-mode': view.notesMode = d.v; rerender(); break;
    case 'open-compare': go('/compare/' + d.id); break;
    case 'cf-side': view.cf.side = d.v; rerender(); break;
    case 'cf-serve': view.cf.serve = d.v; rerender(); break;
    case 'cf-vote': view.cf.votes[d.k] = view.cf.votes[d.k] === d.v ? null : d.v; rerender(); break;
    case 'cf-word': { const x = view.cf[view.cf.side]; x.words = x.words.includes(d.w) ? x.words.filter(w => w !== d.w) : [...x.words, d.w]; rerender(); break; }
    case 'cf-rm': { const x = view.cf[view.cf.side]; x.words = x.words.filter(w => w !== d.w); rerender(); break; }
    case 'cf-add': {
      const words = splitWords($('#cf-free').value), x = view.cf[view.cf.side];
      if (!words.length) { toast('단어를 입력하세요'); return; }
      words.forEach(w => { if (!x.words.includes(w)) x.words.push(w); }); rerender(); break;
    }
    case 'cf-save': saveCompare(); break;
    case 'cf-del':
      if (!confirm('이 비교 기록을 삭제할까요?')) return;
      state.compares = state.compares.filter(x => x.id !== d.id); save(); view.notesMode = 'compare'; go('/notes', true); break;
    case 'nf-field': view.nf.field = d.v; rerender(); break;
    case 'nf-word': noteToggleWord(d.w); rerender(); break;
    case 'nf-rm': view.nf[d.f] = view.nf[d.f].filter(x => x !== d.w); rerender(); break;
    case 'nf-add': {
      const inp = $('#nf-free'), words = splitWords(inp.value);
      if (!words.length) { toast('단어를 입력하세요'); return; }
      words.forEach(w => { if (!view.nf[view.nf.field].includes(w)) view.nf[view.nf.field].push(w); });
      rerender(); break;
    }
    case 'nf-pick': view.nf[d.k] = view.nf[d.k] === d.v && d.k !== 'serve' ? '' : d.v; rerender(); break;
    case 'nf-cup': view.nf.cup[d.k] = view.nf.cup[d.k] === d.v ? '' : d.v; rerender(); break;
    case 'nf-score': view.nf.scores[d.k] = view.nf.scores[d.k] === +d.v ? 0 : +d.v; rerender(); break;
    case 'nf-hit': view.nf.providedHit[d.w] = view.nf.providedHit[d.w] === +d.v ? null : +d.v; rerender(); break;
    case 'nf-timer': beep(1, 1); view.nf.servedAt = Date.now(); view.nf.alerted = 0; rerender(); break;
    case 'nf-shared': view.nf.shared = el.checked; break;
    case 'nf-save': saveNote(); break;
    case 'note-share': {
      const n = state.notes.find(x => x.id === d.id), x = brewOf(n);
      n.shared = el.checked; if (x) mirrorNote(x, absorbBrew(n, x)); save(); sharedCache = null; rerender();
      toast(n.shared ? '공유를 켰어요. 저장되면 공유 탭에 올라가요' : '공유를 껐어요'); break;
    }
    case 'note-del': {
      const n = state.notes.find(x => x.id === d.id), x = brewOf(n);
      if (!confirm(x ? '이 노트를 삭제할까요? 추출 설정값과 맛 기록이 함께 지워져요.' : '이 컵노트를 삭제할까요?')) return;
      state.notes = state.notes.filter(y => y.id !== d.id);
      if (x) { const b = beanById(x.beanId); if (careFrom(b, x)) delete b.care; state.brews = state.brews.filter(y => y.id !== x.id); }
      save(); sharedCache = null; go(x && beanById(x.beanId) ? '/bean/' + x.beanId : '/notes', true); break;
    }
    case 'backup-copy': {
      const txt = JSON.stringify(state);
      view.backup = txt; view.restore = false; rerender();
      (navigator.clipboard?.writeText(txt) || Promise.reject()).then(() => toast('백업을 복사했어요'), () => {
        const ta = $('#backup-text'); ta.select(); document.execCommand('copy'); toast('백업을 복사했어요');
      });
      break;
    }
    case 'restore-open': view.restore = !view.restore; view.backup = null; rerender(); break;
    case 'restore-do': {
      try {
        const s = JSON.parse($('#restore-text').value);
        if (!Array.isArray(s.beans) || !Array.isArray(s.brews)) throw new Error();
        state = linkCafes(linkNotes({ ...defaultState(), ...upgradeStandard(s), deleted: state.deleted || {} })); save(); view.restore = false; toast('복원했어요'); rerender();
      } catch (err) { toast('올바른 백업 텍스트가 아니에요'); }
      break;
    }
    case 'reset-all':
      if (confirm(`원두·기록·표준 설정을 모두 지울까요? 되돌릴 수 없어요.\n(서버에 저장된 내 데이터도 지워져요)`)) { state = { ...defaultState(), deleted: state.deleted || {} }; save(); toast('초기화했어요'); rerender(); }
      break;
  }
});

document.addEventListener('change', e => {
  const el = e.target, d = el.dataset;
  if (el.id === 'ai-file') { const files = el.files; aiRead(d.kind, files); el.value = ''; return; }
  if (d.gx) { setGear(d.gx, d.k, el.value.trim()); if (d.gx !== 'form') rerender(); return; }
  if (d.ac) { const c = actualCtx(); if (c) actualInput(c, d.ac, el.value); rerender(); return; }
  if (d.pat) {
    const rec = ctxRecipe(d.pat); if (rec) { setPourAt(rec, +d.i, parseTime(el.value)); if (d.pat === 'tune') tuneKeepManual(activeTune()); }
    rerender(); return;
  }
  if (d.pour) {
    const rec = ctxRecipe(d.pour), v = parseFloat(el.value);
    if (rec && v > 0) { (pourCum() ? setPourCum : setPour)(rec, +d.i, v); if (d.pour === 'tune') tuneKeepManual(activeTune()); }
    rerender(); return;
  }
  if (d.ed) {
    const rec = ctxRecipe(d.ed);
    if (rec) { edSet(rec, d.k, el.value, ctxBase(d.ed)); if (d.ed === 'tune') tuneKeepManual(activeTune()); rerender(); }
  }
  else if (d.std) {
    const s = view.std[d.std];
    if (d.k === 'taste') s.taste = el.value;
    else if (d.k.startsWith('time')) s[d.k] = parseTime(el.value);
    else if (d.k.startsWith('clicks')) s[d.k] = r1(clicksFromDisp(parseFloat(el.value) || 0));
    else s[d.k] = parseFloat(el.value) || 0;
  }
  else if (d.act === 'nflt') { view.nflt = { ...view.nflt, [d.k]: el.value }; rerender(); }
  else if (d.act === 'imp-bean') { view.imp.bean = el.value; view.imp.f = {}; rerender(); }
  else if (d.act === 'share-who') { view.shareWho = el.value; rerender(); }
  else if (d.act === 'cf-bean') {
    const b = beanById(el.value), x = view.cf[d.s];
    if (b) Object.assign(x, { beanId: b.id, name: b.name, cafe: b.roaster || x.cafe }); else x.beanId = null;
    rerender();
  }
  else if (d.act === 'nf-bean') {
    if (!beanById(el.value)) return;
    const { serve, fragrance, aroma, mine, temps, scores, cup, memo, servedAt, shared, price, altitude } = view.nf;   // 먼저 적던 내용은 그대로 가져감
    if (!startNoteSession(el.value, { serve, fragrance, aroma, mine, temps, scores, cup, memo, servedAt, shared, price, altitude })) el.value = '';
  }
});
document.addEventListener('input', e => {
  const d = e.target.dataset;
  if (e.target.id === 'grind-text') { view.gtext = e.target.value; $('#grind-out').innerHTML = withIcons(grindResultHtml(view.gtext)); return; }
  if (e.target.id === 'gc-text') {
    view.gc.text = e.target.value; $('#gc-out').innerHTML = withIcons(grindResultHtml(view.gc.text));
    const btn = $('#gc-apply'); btn.disabled = !gcClicks(); btn.textContent = gcLabel(); return;
  }
  if (e.target.id === 'grind-rev') { view.grev = e.target.value; $('#grind-rev-out').textContent = grindRevTxt(view.grev); return; }
  if (d.form && view.form) view.form[d.form] = e.target.value;
  if (d.pn) {
    const rec = ctxRecipe(d.pn); if (!rec) return;
    setPourNote(rec, +d.i, e.target.value);
    if (d.pn === 'tune') { tuneKeepManual(activeTune()); refreshTuneDiff(); }
    return;
  }
  if (e.target.id === 'memo-ed' && view.memo) { view.memo.text = e.target.value; return; }
  if (e.target.id === 'nflt-q') { view.nflt = { ...view.nflt, q: e.target.value }; $('#note-list').innerHTML = withIcons(noteListHtml()); return; }   // 쓰던 칸은 그대로 두고 목록만
  if (e.target.id === 'cafe-q') { view.cafeQ = e.target.value; return; }
  if (d.cafe && view.cafe) { view.cafe[d.cafe] = e.target.value; return; }
  if (d.gx) { setGear(d.gx, d.k, e.target.value); return; }
  if (d.rx && view.form) ctxRecipe('form')[d.rx] = e.target.value;
  if (d.login && view.login) view.login[d.login] = e.target.value;
  if (d.nf && view.nf) view.nf[d.nf] = e.target.value;
  if (d.cf && view.cf) { const [a, b] = d.cf.split('.'); if (b) view.cf[a][b] = e.target.value; else view.cf[a] = e.target.value; }
  if (d.nfTemp && view.nf) view.nf.temps[d.nfTemp] = e.target.value;
  if (d.nfCup && view.nf) view.nf.cup[d.nfCup] = e.target.value;
  if (d.share === 'q') { view.shareQ = e.target.value; clearTimeout(view.qT); view.qT = setTimeout(() => { rerender(); const q = document.querySelector('[data-share=q]'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }, 300); }
  if (['beanName', 'effect'].includes(d.fb)) session.fb[d.fb] = e.target.value;
  if (d.bn && view.bn) view.bn[d.bn] = e.target.value;
});
// 다시 그려도 '이번 추출만 조정' 펼침 상태 유지 (toggle 은 버블링되지 않아 캡처로 받음)
document.addEventListener('toggle', e => {
  if (e.target.id === 'brew-ed') view.edOpen = e.target.open;
  if (e.target.classList?.contains('tune-ed')) { const t = activeTune(); if (t) t.edOpen = e.target.open; }
  if (e.target.classList?.contains('gear-more') && !!view.gearOpen !== e.target.open) { view.gearOpen = e.target.open; rerender(); }
  if (e.target.classList?.contains('cup-more')) view.cupOpen = e.target.open;
  if (e.target.classList?.contains('info-more')) view.infoOpen = e.target.open;
}, true);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') { storeMemo(); return; }
  if (session && session.running) keepAwake(true).then(() => tick());
  if (auth && (!syncInfo.lastSync || Date.now() - syncInfo.lastSync > 60000)) runSync();   // 다른 기기에서 바꾼 내용 받기
});

// 로그인 화면에서 Enter 로 바로 로그인
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.dataset?.login) { view.login[e.target.dataset.login] = e.target.value; doLogin(); }
  if (e.key === 'Enter' && e.target.id === 'cafe-q') { e.preventDefault(); findSpots(); }
  if (e.key === 'Enter' && e.target.id === 'cf-free') { e.preventDefault(); document.querySelector('[data-act=cf-add]')?.click(); }
  if (e.key === 'Enter' && e.target.id === 'nf-free') { e.preventDefault(); document.querySelector('[data-act=nf-add]')?.click(); }
});
document.addEventListener('paste', e => {
  const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
  if (!files.length || !auth || !/^#\/bean\//.test(location.hash) || !$('#ai-file') || !$('#loading').hidden) return;
  e.preventDefault(); aiRead('recipe', files);
});
window.addEventListener('hashchange', render);
linkCafes(linkNotes(state)); resetSnap();   // 예전 추출 노트·컵노트를 하나로
render();
runSync();
