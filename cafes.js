'use strict';
// 제주 커피지도: 다녀온 카페의 별점·좋은 점·아쉬운 점·컵노트를 지도에 모은다 (state.cafes, 다른 기록과 함께 동기화)
// 지도·장소 찾기 = 카카오지도 SDK (config.js 의 KAKAO_JS_KEY, 도메인 등록 필요) → 못 불러오면 Leaflet + OpenStreetMap·Photon
// app.js 보다 먼저 읽히지만 안의 함수는 화면을 그릴 때 불리므로 app.js 의 state·esc·rerender 등을 그대로 쓴다.

const JEJU = [[33.1, 126.13], [33.58, 126.98]];
const cafeById = id => (state.cafes || []).find(c => c.id === id);
const cafeStars = n => n ? `<span class="stars-t" aria-label="별점 ${n}점">${'★'.repeat(n)}<i>${'★'.repeat(5 - n)}</i></span>` : '<span class="muted small">별점 없음</span>';
const hasSpot = c => Number.isFinite(c?.lat) && Number.isFinite(c?.lng);
// 이 카페에서 마신 컵노트: 컵노트의 '카페' 칸에 적은 이름이 같은 것 (집에서 내린 노트는 뺌)
const cafeNotes = c => (state.notes || []).filter(n => !isHome(n) && normName(n.cafe) && normName(n.cafe) === normName(c.name)).sort((a, b) => (b.at || 0) - (a.at || 0));
const cafeByName = name => normName(name) ? (state.cafes || []).find(c => normName(c.name) === normName(name)) : null;
const noteDay = n => localDate(new Date(n.at || 0));
// 종합 별점은 카페마다 셋을 직접 매긴다: 커피맛(c.taste) · 디저트(c.dessert) · 편의성(c.conv). 대표 별점(핀·이름 옆 숫자·기본 정렬)은 커피맛. 커피맛을 아직 안 매겼으면 컵노트 별점의 평균을 대신 보여 준다
function cafeStat(c) {
  const notes = cafeNotes(c), days = [...new Set(notes.map(noteDay))];
  const avg = starAvg(notes);
  return { notes, days, avg, taste: c.taste || avg, last: days[0] || c.visited || '' };
}
const avgStars = v => v ? `<span class="stars-t" aria-label="평균 별점 ${v}점">★ <b>${v}</b></span>` : '<span class="muted small">별점 없음</span>';
const cafeStars2 = (c, s) => `<span class="stars-2"><span><small>커피맛</small>${avgStars(s.taste)}</span><span><small>디저트</small>${avgStars(c.dessert)}</span><span><small>편의성</small>${avgStars(c.conv)}</span></span>`;
const starPick = (act, v) => `<div class="stars">${[1, 2, 3, 4, 5].map(n => `<button data-act="${act}" data-v="${n}" aria-label="${n}점" class="${v >= n ? 'on' : ''}">★</button>`).join('')}</div>`;
// 종합 별점 세 줄 (카페 화면은 누르면 바로 저장, 추가·편집 화면은 저장 버튼으로)
const cafeRate = (act, c, avg) => `<div class="card cafe-rate"><b>종합 별점</b>
    <div class="row"><span>커피맛${!c.taste && avg ? `<small>컵노트 평균 ${avg}</small>` : ''}</span>${starPick(act + '-taste', c.taste)}</div>
    <div class="row"><span>디저트</span>${starPick(act + '-dessert', c.dessert)}</div>
    <div class="row"><span>편의성<small>자리·주차·분위기</small></span>${starPick(act + '-conv', c.conv)}</div></div>`;
const visitText = s => s.notes.length ? `${s.days.length}번 방문 · ${s.notes.length}잔` : '';
// 2.13 까지는 카페에 별점·마신 커피·컵노트를 하나씩만 적었다 → 첫 컵노트로 옮긴다. 여러 번 돌려도, 다른 기기에서 돌려도 같은 노트 하나가 된다.
function linkCafes(s) {
  s.notes = s.notes || [];
  for (const c of s.cafes || []) {
    if (!(c.rating || c.menu || c.cup || c.words?.length)) continue;
    const id = 'v_' + c.id, at = new Date(`${c.visited}T12:00`).getTime();
    if (!s.notes.some(n => n.id === id) && !(s.deleted?.['notes:' + id] >= (c.mt || 0))) {
      const n = { ...newNoteDraft(null), id, at: Number.isFinite(at) ? at : c.created || Date.now(), beanName: c.menu || '카페 커피', cafe: c.name, mine: [...(c.words || [])], memo: c.cup || '', rating: c.rating || 0, serve: 'hot', mt: c.mt || 0 };
      delete n.field; s.notes.push(n);
    }
    for (const k of ['rating', 'menu', 'cup', 'words', 'visited']) delete c[k];
  }
  s.notes.sort((a, b) => (b.at || 0) - (a.at || 0));
  return s;
}
let noteSeed = null;   // 카페 화면에서 '컵노트 쓰기'를 누르면 카페 이름을 채워 연다
function takeNoteSeed() { const s = noteSeed; noteSeed = null; return s || {}; }

// ── 화면 ──

function viewMap() {
  const sort = view.cafeSort || 'star';
  const list = (state.cafes || []).map(c => ({ c, s: cafeStat(c) })).sort((a, b) => (sort === 'star' ? b.s.taste - a.s.taste : sort === 'date' ? 0 : (b.c[sort] || 0) - (a.c[sort] || 0)) || b.s.last.localeCompare(a.s.last) || (b.c.created || 0) - (a.c.created || 0));
  const lost = list.filter(x => !hasSpot(x.c)).length;
  return `
    <h1><span class="grow">:i-map-trifold: 제주 커피지도</span></h1>
    ${memoHtml('map')}
    <div id="map-slot" data-mode="list"></div>
    <div class="muted small" style="margin:6px 2px">${list.length ? `핀의 숫자는 커피맛 별점이에요. 카페 이름이 안 보이면 지도를 확대해 보세요.${lost ? ` 위치를 안 찍은 ${lost}곳은 목록에만 나와요.` : ''}` : '+ 버튼으로 다녀온 카페를 적으면 지도에 핀이 생겨요.'}</div>
    <h2>내 카페 (${list.length})</h2>
    ${list.length > 1 ? `<div class="seg" style="margin-bottom:10px"><button data-act="cafe-sort" data-v="star" class="${sort === 'star' ? 'on' : ''}">커피맛 순</button><button data-act="cafe-sort" data-v="dessert" class="${sort === 'dessert' ? 'on' : ''}">디저트 순</button><button data-act="cafe-sort" data-v="conv" class="${sort === 'conv' ? 'on' : ''}">편의성 순</button><button data-act="cafe-sort" data-v="date" class="${sort === 'date' ? 'on' : ''}">최근 간 순</button></div>` : ''}
    ${list.map(cafeCard).join('') || '<div class="card empty">아직 적은 카페가 없어요.</div>'}
    <a class="btn fab" href="#/cafe/new" aria-label="카페 추가" style="display:flex;align-items:center;justify-content:center">+</a>`;
}
function cafeCard({ c, s }) {
  const words = [...new Set(s.notes.flatMap(noteTasted))], menus = [...new Set(s.notes.map(n => n.beanName).filter(Boolean))];
  return `<div class="card tap" data-act="cafe-open" data-id="${esc(c.id)}">
    <div class="row"><div class="grow title">${esc(c.name)}</div></div>
    ${cafeStars2(c, s)}
    <div class="muted small">${esc([visitText(s), s.last && `최근 ${s.last}`, c.addr].filter(Boolean).join(' · '))}</div>
    ${menus.length ? `<div class="summary">:i-coffee: ${esc(menus.slice(0, 3).join(', '))}${menus.length > 3 ? ` 외 ${menus.length - 3}` : ''}</div>` : ''}
    ${words.length ? `<div class="chips">${words.slice(0, 6).map(w => wordChip(w)).join('')}</div>` : ''}
    ${c.good ? `<div class="summary"><b class="c-good">좋은 점</b> ${esc(c.good)}</div>` : ''}
    ${c.bad ? `<div class="summary"><b class="c-bad">아쉬운 점</b> ${esc(c.bad)}</div>` : ''}
  </div>`;
}
function viewCafe(id) {
  const c = cafeById(id);
  if (!c) return `<h1><a href="#/map" class="btn-ghost">‹</a>커피지도</h1><div class="empty">카페를 찾을 수 없어요.</div>`;
  const st = cafeStat(c), part = (label, v, cls = '') => v ? `<div class="sub-h ${cls}">${label}</div><div class="method-t">${esc(v)}</div>` : '';
  return `
    <h1><a href="#/map" class="btn-ghost" aria-label="지도로">‹</a><span class="grow">${esc(c.name)}</span><a class="btn btn-sm" href="#/cafe/${esc(c.id)}/edit">편집</a></h1>
    ${cafeRate('cafe-set', c, st.avg)}
    <div class="cafe-sum"><span>${st.notes.length ? `<b>${visitText(st)}</b>` : ''}<small class="muted">${esc([st.last && `최근 ${st.last}`, c.addr].filter(Boolean).join(' · '))}</small></span></div>
    ${hasSpot(c) ? `<div id="map-slot" class="small-map" data-mode="view" data-id="${esc(c.id)}"></div>` : `<div class="hint">위치를 아직 안 찍었어요. <a href="#/cafe/${esc(c.id)}/edit">지도에 표시하기 ›</a></div>`}
    <a class="btn btn-block btn-sm" target="_blank" rel="noopener noreferrer" href="https://map.naver.com/p/search/${encodeURIComponent(`제주 ${c.name}`)}">:i-map-pin: 네이버 지도에서 찾기</a>
    ${c.good || c.bad ? `<div class="card" style="margin-top:10px">${part('좋은 점', c.good, 'c-good')}${part('아쉬운 점', c.bad, 'c-bad')}</div>` : ''}
    <button class="btn-primary btn-block" style="margin-top:12px" data-act="cafe-note" data-id="${esc(c.id)}">:i-notebook: 마신 커피 기록하기</button>
    <h2>날짜별 컵노트</h2>
    ${st.days.map(day => { const l = st.notes.filter(n => noteDay(n) === day), avg = starAvg(l); return `<div class="day-h"><b>${day}</b><span class="muted small">${l.length}잔${avg ? ` · ${l.length > 1 ? '평균 ' : ''}★ ${avg}` : ''}</span></div>${l.map(n => noteCard(n)).join('')}`; }).join('') || '<div class="card empty">아직 이 카페에서 마신 기록이 없어요.<br><span class="small">갈 때마다, 두 잔을 마셨으면 한 잔씩 따로 적어요.</span></div>'}
    <div class="btns" style="margin-top:24px"><button class="btn-danger" data-act="cafe-del" data-id="${esc(c.id)}">삭제</button></div>`;
}
function viewCafeForm(id) {
  const c = id === 'new' ? null : cafeById(id);
  if (id !== 'new' && !c) return `<div class="empty">카페를 찾을 수 없어요.</div>`;
  if (!view.cafe) view.cafe = { id: null, name: '', addr: '', lat: null, lng: null, taste: 0, dessert: 0, conv: 0, good: '', bad: '', ...structuredClone(c || {}) };
  const f = view.cafe, notes = cafeNotes({ name: c ? c.name : f.name }), text = (k, label, ph, rows) => `<label class="f">${label}</label>${rows ? `<textarea class="f" data-cafe="${k}" rows="${rows}" placeholder="${ph}">${esc(f[k])}</textarea>` : `<input class="f" data-cafe="${k}" value="${esc(f[k])}" placeholder="${ph}">`}`;
  return `
    <h1><a href="${c ? `#/cafe/${esc(c.id)}` : '#/map'}" class="btn-ghost" aria-label="뒤로">‹</a><span class="grow">${c ? '카페 편집' : '카페 추가'}</span></h1>
    <label class="f">위치 찾기 <span class="muted">(카페 이름·동네·도로 이름)</span></label>
    <div class="row"><input class="f grow" id="cafe-q" value="${esc(view.cafeQ || '')}" placeholder="예: 풍림다방, 애월리" enterkeyhint="search"><button class="btn-sm" data-act="cafe-find" ${view.cafeBusy ? 'disabled' : ''}>${view.cafeBusy ? '찾는 중' : '찾기'}</button></div>
    ${view.cafeHits ? `<div class="spots">${view.cafeHits.map((h, i) => `<button data-act="cafe-spot" data-i="${i}"><b>${esc(h.name)}</b><small>${esc([h.kind, h.addr].filter(Boolean).join(' · '))}</small></button>`).join('') || `<div class="hint" style="margin:0">'${esc(view.cafeQ)}'을(를) 찾지 못했어요. <a href="https://map.naver.com/p/search/${encodeURIComponent(`제주 ${view.cafeQ}`)}" target="_blank" rel="noopener noreferrer">네이버 지도에서 위치 보기 ›</a><br>위치를 확인한 뒤 아래 지도를 눌러 핀을 찍어 주세요. 동네 이름(예: 애월리)으로 찾으면 그 근처로 옮겨 가요.</div>`}</div>` : ''}
    <div id="map-slot" data-mode="pick" data-id="${esc(id)}" style="margin-top:8px"></div>
    <div class="row" style="margin-top:6px"><span class="grow small" id="cafe-pos">${spotText(f)}</span><button class="btn-sm" data-act="cafe-here">:i-crosshair: 지금 여기</button></div>

    ${text('name', '카페 이름 *', '예: 풍림다방')}
    ${text('addr', '주소·동네', '예: 구좌읍 송당리')}
    ${cafeRate('cafe', f, starAvg(notes))}
    ${text('good', '좋은 점', '예: 산미가 깔끔하고 창가 자리가 조용함', 2)}
    ${text('bad', '아쉬운 점', '예: 주차가 어렵고 라테는 평범함', 2)}
    <h2>컵노트 <span class="muted small">${notes.length ? `(${notes.length}잔)` : ''}</span></h2>
    ${notes.length ? `<div class="spots" style="margin-bottom:10px">${notes.map(n => `<button data-act="cafe-to-note" data-id="${esc(n.id)}"><span class="row"><b class="grow">${esc(n.beanName || '이름 없는 커피')}</b>${n.rating ? cafeStars(n.rating) : ''}</span><small>${noteDay(n)}</small></button>`).join('')}</div>` : '<div class="muted small" style="margin-bottom:10px">아직 이 카페에서 쓴 컵노트가 없어요. 마신 커피와 향미는 컵노트에 적어요.</div>'}
    <button class="btn-block" data-act="cafe-to-note">:i-notebook: 저장하고 컵노트 쓰기</button>
    <div class="btns"><button class="btn-primary" data-act="cafe-save">저장</button></div>`;
}
const spotText = f => hasSpot(f) ? '✓ 위치를 찍었어요. 지도를 누르거나 핀을 끌면 바뀌어요.' : '지도를 누르면 그 자리에 핀을 찍어요.';

// ── 지도 ── 화면을 다시 그려도 지도 자체는 하나를 계속 옮겨 쓴다 (보던 위치 유지, 그림 다시 안 받음)
// 카카오지도가 기본. 인터넷이 끊겼거나 도메인이 등록되지 않아 못 불러오면 Leaflet + OpenStreetMap 으로 대신한다.

let kakaoWait = null;
function loadKakao() {
  return kakaoWait ??= new Promise((ok, no) => {
    if (!window.KAKAO_JS_KEY) { no(new Error('no-key')); return; }
    const el = document.createElement('script'), timer = setTimeout(() => no(new Error('timeout')), 8000);
    el.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${window.KAKAO_JS_KEY}&autoload=false&libraries=services`;
    el.onerror = () => { clearTimeout(timer); no(new Error('blocked')); };
    el.onload = () => { if (!window.kakao?.maps?.load) { el.onerror(); return; } kakao.maps.load(() => { clearTimeout(timer); ok(kakao.maps); }); };
    document.head.append(el);
  });
}
const pinColor = n => n >= 4 ? '#b3521c' : n >= 3 ? '#6b4226' : '#6d6560';
const pinSvg = n => `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="44" viewBox="0 0 36 44"><path d="M18 42C10 32 3 25 3 16a15 15 0 0 1 30 0c0 9-7 16-15 26z" fill="${pinColor(n || 0)}" stroke="#fff" stroke-width="2"/><text x="18" y="22" text-anchor="middle" font-family="sans-serif" font-size="${n % 1 ? 13 : 16}" font-weight="800" fill="#fff">${n || '–'}</text></svg>`;

// 두 지도를 같은 모양으로 쓴다. zoom: 'near' 가게 앞 / 'mid' 동네
function kakaoDriver(maps, el) {
  const LL = (a, b) => new maps.LatLng(a, b), LV = { near: 3, mid: 5 };
  const m = new maps.Map(el, { center: LL(33.37, 126.55), level: 10 });
  m.addControl(new maps.ZoomControl(), maps.ControlPosition.RIGHT);
  let pins = [], pop = null;
  const closePop = () => { pop?.setMap(null); pop = null; };
  return {
    name: 'kakao', resize: () => m.relayout(),
    onClick: f => maps.event.addListener(m, 'click', e => { closePop(); f(e.latLng.getLat(), e.latLng.getLng()); }),
    onView: f => maps.event.addListener(m, 'idle', f),
    px: c => m.getProjection().containerPointFromCoords(LL(c.lat, c.lng)),
    label(c, el) { const o = new maps.CustomOverlay({ position: LL(c.lat, c.lng), content: el, xAnchor: 0.5, yAnchor: 0, zIndex: 10 }); pins.push(o); return on => o.setMap(on ? m : null); },
    save: () => [m.getCenter(), m.getLevel()], restore: v => { m.setLevel(v[1]); m.setCenter(v[0]); },
    show: (lat, lng, z) => { m.setLevel(LV[z]); m.setCenter(LL(lat, lng)); },
    jeju: () => m.setBounds(new maps.LatLngBounds(LL(...JEJU[0]), LL(...JEJU[1])), 0, 0, 0, 0),
    clear: () => { closePop(); pins.forEach(p => p.setMap(null)); pins = []; },
    pin(c, { popup, drag } = {}) {
      const p = new maps.Marker({ map: m, position: LL(c.lat, c.lng), title: c.name || '', draggable: !!drag, zIndex: c.rating | 0,
        image: new maps.MarkerImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(pinSvg(c.rating)), new maps.Size(36, 44), { offset: new maps.Point(18, 42) }) });
      pins.push(p);
      if (popup) maps.event.addListener(p, 'click', () => {
        closePop();
        const box = document.createElement('div'); box.className = 'kpop'; box.innerHTML = popup;
        pop = new maps.CustomOverlay({ map: m, position: p.getPosition(), content: box, yAnchor: 1, zIndex: 20, clickable: true });
        m.panTo(p.getPosition());
      });
      if (drag) maps.event.addListener(p, 'dragend', () => { const q = p.getPosition(); drag(q.getLat(), q.getLng()); });
      return { move: (lat, lng) => p.setPosition(LL(lat, lng)) };
    },
  };
}
function leafletDriver(el) {
  const LV = { near: 17, mid: 14 }, m = L.map(el, { zoomSnap: 0.25, minZoom: 7, maxZoom: 19 });
  m.attributionControl.setPrefix(false);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(m);
  const pins = L.layerGroup().addTo(m);
  return {
    name: 'leaflet', resize: () => m.invalidateSize({ pan: false }), onClick: f => m.on('click', e => f(e.latlng.lat, e.latlng.lng)),
    onView: f => m.on('zoomend', f), px: c => m.latLngToContainerPoint([c.lat, c.lng]),
    label(c, el) { const t = L.tooltip({ permanent: true, direction: 'bottom', className: 'pin-tip', opacity: 1, offset: [0, 0] }).setLatLng([c.lat, c.lng]).setContent(el); return on => on ? pins.addLayer(t) : pins.removeLayer(t); },
    save: () => [m.getCenter(), m.getZoom()], restore: v => m.setView(v[0], v[1], { animate: false }),
    show: (lat, lng, z) => m.setView([lat, lng], LV[z], { animate: false }), jeju: () => m.fitBounds(JEJU, { animate: false }), clear: () => pins.clearLayers(),
    pin(c, { popup, drag } = {}) {
      const p = L.marker([c.lat, c.lng], { icon: L.divIcon({ className: '', iconSize: [36, 44], iconAnchor: [18, 42], popupAnchor: [0, -38], html: pinSvg(c.rating) }), title: c.name || '', draggable: !!drag, zIndexOffset: (c.rating | 0) * 100 }).addTo(pins);
      if (popup) p.bindPopup(popup);
      if (drag) p.on('dragend', () => { const q = p.getLatLng(); drag(q.lat, q.lng); });
      return { move: (lat, lng) => p.setLatLng([lat, lng]) };
    },
  };
}

// 핀 아래 작은 글씨(카페 이름 ★맛). 다른 카페의 글씨나 핀과 겹치면 숨기고 핀 속 평점 숫자만 남긴다. 지도를 확대·축소할 때마다 다시 잰다
let jlabels = [];
function addLabel(c, taste) {
  const el = document.createElement('div'); el.className = 'pin-label';
  el.innerHTML = `<span>${esc(c.name)}</span>${taste ? ` <b>★${taste}</b>` : ''}`;
  document.body.append(el); const w = el.offsetWidth, h = el.offsetHeight; el.remove();
  jlabels.push({ c, w, h, show: jmap.label(c, el), on: false });
}
function placeLabels() {
  const hit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  const at = jlabels.map(l => { const { x, y } = jmap.px(l.c); return { text: [x - l.w / 2, y, x + l.w / 2, y + l.h], pin: [x - 15, y - 41, x + 15, y] }; });
  jlabels.forEach((l, i) => {
    const on = !at.some((o, j) => j !== i && (hit(at[i].text, o.text) || hit(at[i].text, o.pin)));
    if (on !== l.on) { l.on = on; l.show(on); }
  });
}

let jmap = null, jmapEl = null, jpick = null, jkey = '', jlist = null, jready = false;
function mountMap() {
  const slot = $('#map-slot');
  if (!slot) return;
  if (!jready) {   // 처음 한 번: 카카오를 불러 보고 정해지면 다시 그림
    slot.innerHTML = '<div class="empty">지도를 불러오는 중이에요</div>';
    if (!mountMap.wait) mountMap.wait = loadKakao().catch(e => { console.warn('kakao map', e.message); return null; }).then(maps => { jready = { maps }; mountMap(); });
    return;
  }
  const mode = slot.dataset.mode, key = `${mode}:${slot.dataset.id || ''}`;
  if (jmap && jkey === 'list:' && key !== jkey) jlist = jmap.save();
  if (!jmap) {
    slot.innerHTML = '';
    jmapEl = document.createElement('div'); jmapEl.className = 'jmap'; slot.append(jmapEl);
    jmap = jready.maps ? kakaoDriver(jready.maps, jmapEl) : leafletDriver(jmapEl);
    jmap.onClick((lat, lng) => { if (jkey.startsWith('pick') && view.cafe) setSpot(lat, lng); });
    jmap.onView(placeLabels);
  } else slot.append(jmapEl);
  jmap.resize();
  const one = mode === 'view' ? cafeById(slot.dataset.id) : mode === 'pick' ? view.cafe : null;
  if (key !== jkey) {
    jkey = key;
    if (hasSpot(one)) jmap.show(one.lat, one.lng, 'near'); else if (mode === 'list' && jlist) jmap.restore(jlist); else jmap.jeju();
  }
  jmap.clear(); jpick = null; jlabels.forEach(l => l.show(false)); jlabels = [];
  if (mode === 'pick') { if (hasSpot(one)) drawPick(); return; }
  for (const c of one ? [one] : state.cafes || []) if (hasSpot(c)) {
    const s = cafeStat(c);
    jmap.pin({ ...c, rating: s.taste }, one ? {} : { popup: `<b>${esc(c.name)}</b><br>${cafeStars2(c, s)}${s.notes.length ? `<br>${visitText(s)}` : ''}<br><a href="#/cafe/${esc(c.id)}">자세히 보기 ›</a>` });
    if (!one) addLabel(c, s.taste);
  }
  placeLabels();
}
function drawPick() {
  const f = view.cafe;
  if (jpick) jpick.move(f.lat, f.lng); else jpick = jmap.pin({ ...f, rating: f.taste || cafeStat(f).avg }, { drag: (lat, lng) => setSpot(lat, lng) });
}
function setSpot(lat, lng, zoom) {
  const f = view.cafe;
  f.lat = +lat.toFixed(6); f.lng = +lng.toFixed(6);
  if (jmap) { drawPick(); if (zoom) jmap.show(f.lat, f.lng, zoom); }
  const el = $('#cafe-pos'); if (el) el.textContent = spotText(f);
}

// 카카오 장소 검색(가게 이름) → 없으면 카카오 주소 검색. 카카오를 못 불러왔으면 오류를 내고 OpenStreetMap 으로 넘어간다
async function kakaoSpots(q) {
  const maps = await loadKakao(), S = maps.services;
  const ask = run => new Promise((ok, no) => { const t = setTimeout(() => no(new Error('timeout')), 8000); run((d, st) => { clearTimeout(t); st === S.Status.OK ? ok(d) : st === S.Status.ZERO_RESULT ? ok([]) : no(new Error('kakao ' + st)); }); });
  const bounds = new maps.LatLngBounds(new maps.LatLng(33.05, 126.1), new maps.LatLng(33.65, 127));
  const shops = (await ask(cb => new S.Places().keywordSearch(q, cb, { bounds, size: 10 })))
    .map(x => ({ lat: +x.y, lng: +x.x, name: x.place_name, addr: x.road_address_name || x.address_name, kind: String(x.category_name || '').split(' > ').pop(), shop: true }));
  if (shops.length) return shops;
  return (await ask(cb => new S.Geocoder().addressSearch(q, cb))).map(x => ({ lat: +x.y, lng: +x.x, name: x.address_name, addr: '', kind: '주소', shop: false }))
    .filter(x => x.lat > 33 && x.lat < 34 && x.lng > 126 && x.lng < 127.1);
}
async function osmSpots(q) {
  const res = await fetch(`https://photon.komoot.io/api/?limit=6&lang=default&bbox=126.1,33.05,127.0,33.65&q=${encodeURIComponent(q)}`);
  if (!res.ok) throw new Error('찾기 서버가 응답하지 않아요');
  return ((await res.json()).features || []).map(x => {
    const p = x.properties || {}, [lng, lat] = x.geometry?.coordinates || [], s = k => typeof p[k] === 'string' ? p[k] : '';
    return { lat, lng, name: s('name') || q, addr: [...new Set([s('city'), s('district'), s('locality'), [s('street'), /^\d+(-\d+)?$/.test(s('housenumber')) ? s('housenumber') : ''].filter(Boolean).join(' ')].filter(Boolean))].join(' '), shop: ['amenity', 'shop'].includes(p.osm_key) };
  }).filter(hasSpot);
}
async function findSpots() {
  const q = $('#cafe-q').value.trim(), v = view;
  if (!q || v.cafeBusy) { if (!q) toast('찾을 이름을 입력하세요'); return; }
  v.cafeQ = q; v.cafeBusy = true; rerender();
  try { v.cafeHits = await kakaoSpots(q); if (!v.cafeHits.length) v.cafeHits = await osmSpots(q); }
  catch (e) {   // 카카오를 못 쓰면 OpenStreetMap 으로
    try { v.cafeHits = await osmSpots(q); } catch (e2) { v.cafeHits = null; toast('위치를 찾지 못했어요. 인터넷을 확인하거나 지도를 눌러 찍어 주세요'); }
  }
  finally { v.cafeBusy = false; if (view === v) rerender(); }
}
function useHere() {
  const v = view;
  if (!navigator.geolocation) { toast('이 기기에서는 현재 위치를 쓸 수 없어요'); return; }
  toast('현재 위치를 찾는 중이에요');
  navigator.geolocation.getCurrentPosition(p => { if (view === v && v.cafe) setSpot(p.coords.latitude, p.coords.longitude, 'near'); },
    () => toast('현재 위치를 가져오지 못했어요. 위치 권한을 확인하거나 지도를 눌러 찍어 주세요'), { enableHighAccuracy: true, timeout: 12000 });
}
// noteId: 저장한 뒤 이어서 열 컵노트 ('' 이면 새로 쓰기). 카페에 적던 내용을 잃지 않게 늘 저장하고 옮긴다
function saveCafe(noteId) {
  const f = view.cafe, name = f.name.trim();
  if (!name) { toast('카페 이름을 입력하세요'); document.querySelector('[data-cafe=name]')?.focus(); return; }
  const same = cafeByName(name);
  if (same && same.id !== f.id) { toast(`'${same.name}'은(는) 이미 지도에 있어요. 그 카페를 열어 기록을 추가하세요`); return; }
  const t = k => String(f[k] || '').trim(), data = { name, addr: t('addr'), lat: f.lat, lng: f.lng, taste: f.taste || 0, dessert: f.dessert || 0, conv: f.conv || 0, good: t('good'), bad: t('bad') };
  state.cafes = state.cafes || [];
  const old = f.id && cafeById(f.id);
  if (old) {
    if (old.name !== name) cafeNotes(old).forEach(n => { n.cafe = name; });   // 이름을 고치면 그 카페의 노트도 함께
    Object.assign(old, data); data.id = old.id;
  } else {
    data.id = uid(); data.created = Date.now(); state.cafes.unshift(data);
  }
  save(); view.cafe = null; toast('카페를 저장했어요'); go('/cafe/' + data.id, true);
  if (noteId) go('/note/' + noteId); else if (noteId === '') writeCafeNote(data);
}
function writeCafeNote(c) { noteSeed = { cafe: c.name, back: '/cafe/' + c.id }; go('/note/new'); }

// 카페 화면의 버튼 (app.js 클릭 처리에서 불림)
function cafeAct(a, d) {
  const f = view.cafe;
  switch (a) {
    case 'cafe-open': go('/cafe/' + d.id); break;
    case 'cafe-sort': view.cafeSort = d.v; rerender(); break;
    case 'cafe-find': findSpots(); break;
    case 'cafe-spot': {
      const h = view.cafeHits[+d.i];
      if (h.shop && !f.name.trim()) f.name = h.name;
      if (!f.addr.trim()) f.addr = h.shop ? h.addr : [h.addr, h.name].filter((x, i, l) => x && !(i && l[0].includes(x))).join(' ');
      view.cafeHits = null; setSpot(h.lat, h.lng, h.shop ? 'near' : 'mid'); rerender(); break;
    }
    case 'cafe-here': useHere(); break;
    case 'cafe-taste': case 'cafe-dessert': case 'cafe-conv': { const k = a.slice(5); f[k] = f[k] === +d.v ? 0 : +d.v; rerender(); break; }
    case 'cafe-set-taste': case 'cafe-set-dessert': case 'cafe-set-conv': {
      const c = cafeById(location.hash.split('/')[2]), k = a.slice(9); if (!c) break;
      c[k] = c[k] === +d.v ? 0 : +d.v; save(); rerender();
      toast(`${{ taste: '커피맛', dessert: '디저트', conv: '편의성' }[k]} ${c[k] ? `★ ${c[k]}점으로 저장했어요` : '별점을 지웠어요'}`); break;
    }
    case 'cafe-save': saveCafe(); break;
    case 'cafe-note': writeCafeNote(cafeById(d.id)); break;
    case 'cafe-to-note': saveCafe(d.id || ''); break;
    case 'cafe-del':
      if (!confirm('이 카페를 지도에서 삭제할까요? (컵노트 탭에 쓴 노트는 남아요)')) return;
      state.cafes = state.cafes.filter(c => c.id !== d.id); save(); go('/map', true); break;
  }
}
