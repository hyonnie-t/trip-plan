/* 노을 여행 수첩 — 서버 없음. 이 기기 localStorage 하나에 전부 저장. */
'use strict';
const KEY = 'trip-plan:v1';
const WISH_URL = 'https://hyonnie-t.github.io/wish_list/';
const SLOTS = ['오전', '점심', '오후', '저녁', '밤'];
const KINDS = [
  { id: '마사지', emo: '💆' }, { id: '맛집', emo: '🍜' }, { id: '카페', emo: '☕' }, { id: '볼거리', emo: '🏞' },
  { id: '숙소안', emo: '🏨', label: '숙소 안' }, { id: '쇼핑', emo: '🛍' },
];
const kindOf = (id) => KINDS.find((k) => k.id === id) || { id, emo: '📍' };
const kindLabel = (id) => kindOf(id).label || kindOf(id).id;
const DOW = ['일', '월', '화', '수', '목', '금', '토'];

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '');
const uid = (p) => p + Math.random().toString(36).slice(2, 8);
const clone = (o) => JSON.parse(JSON.stringify(o));

/* ---------- 구글 맵스 링크 ---------- */
// 구글 맵스 주소만 받아 다듬은 주소를 돌려줌(아니면 ''). 짧은 링크는 뒤에 붙는 공유 표시(?g_st=…)를 뗀다
function mapUrl(raw) {
  let u; try { u = new URL(String(raw || '').trim()); } catch { return ''; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.port) return '';
  const short = (u.hostname === 'maps.app.goo.gl' && u.pathname.length > 1) || (u.hostname === 'goo.gl' && u.pathname.startsWith('/maps/'));
  const full = /^(www\.|maps\.)?google\.(com|[a-z]{2}|com?\.[a-z]{2})$/.test(u.hostname) && (u.hostname.startsWith('maps.') || /^\/maps(\/|$)/.test(u.pathname));
  if (!short && !full) return '';
  u.protocol = 'https:';
  if (short) { u.search = ''; u.hash = ''; }
  return u.href;
}
// 공유로 복사한 글에서 링크와 이름을 뽑음. 짧은 링크만 있으면 이름은 빈칸(직접 적음)
function readShared(text) {
  const t = String(text || '');
  const url = (t.match(/https?:\/\/[^\s<>"]+/gi) || []).map(mapUrl).find(Boolean) || '';
  let name = t.replace(/https?:\/\/[^\s<>"]+/gi, '\n').split('\n').map((x) => x.trim()).find(Boolean) || '';
  if (!name && url) {
    const u = new URL(url);
    const m = u.pathname.match(/\/maps\/place\/([^/@]+)/);
    try { name = m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : u.searchParams.get('query') || u.searchParams.get('q') || ''; } catch { name = ''; }
    if (/^[-\d.,\s°'"NSEW]+$/.test(name)) name = ''; // 좌표만 있으면 이름이 아님
  }
  return { url, name: name.slice(0, 60) };
}
const nameKey = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();
const mapLink = (p) => mapUrl(p.지도) || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([p.이름, p.대략위치].filter(Boolean).join(' '))}`;

/* ---------- 저장 ---------- */
let S;
function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) { const d = JSON.parse(raw); if (d && d.app === 'trip-plan') return normalize(d); }
  } catch (e) { console.warn('저장된 값을 못 읽음', e); }
  return normalize(clone(window.TRIP_SEED));
}
function normalize(d) {
  d.places = Array.isArray(d.places) ? d.places : [];
  d.todos = Array.isArray(d.todos) ? d.todos : [];
  d.days = d.days && typeof d.days === 'object' ? d.days : {};
  const ids = new Set(d.places.map((p) => p.id)); // 다른 기기에서 지운 장소가 일정 칸에 남지 않게
  for (const day of Object.values(d.days)) for (const sl of Object.values((day && day.slots) || {})) if (sl && Array.isArray(sl.places)) sl.places = sl.places.filter((x) => ids.has(x));
  for (const date of tripDates(d.trip)) {
    const day = (d.days[date] = d.days[date] || {});
    day.slots = day.slots || {};
    for (const s of SLOTS) {
      const sl = (day.slots[s] = day.slots[s] || {});
      sl.memo = sl.memo || '';
      sl.places = Array.isArray(sl.places) ? sl.places : [];
    }
  }
  d.wish = d.wish || null;
  return d;
}
function saveLocal() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { toast('저장 공간이 모자라요. 위시 사본을 지워 보세요.'); }
}
function save() {
  S.updatedAt = new Date().toISOString();
  saveLocal();
  TripSync.changed(S); // 같이 쓰기를 켰으면 바뀐 조각만 보냄
}
function startSync() {
  TripSync.start(() => S, (merge) => {
    const was = JSON.stringify({ ...S, updatedAt: 0 });
    S = normalize(merge(S));
    if (JSON.stringify({ ...S, updatedAt: 0 }) !== was) { saveLocal(); renderSoon(); } // 바뀐 게 없으면 다시 그리지 않음(쓰던 글·포커스 유지)
    return S;
  }, renderSyncDot, () => dlg.open);
}
function renderSyncDot() {
  const st = TripSync.state();
  const el = $('#syncDot');
  if (!el) return;
  el.hidden = st.status === 'off';
  const how = st.status === 'error' ? 'error' : TripSync.pending() ? 'busy' : 'ok'; // 보낼 게 있을 때만 ⏳(뒤에서 확인하는 건 안 보임)
  const text = { ok: '☁️', busy: '⏳ 보내는 중', error: '⚠️ 못 맞춤' }[how];
  if (el.textContent !== text) el.textContent = text;
  el.title = el.ariaLabel = how === 'error' ? st.msg : how === 'busy' ? '보내는 중' : '둘이 같이 보고 있어요';
  const box = $('#syncMsg');
  if (box) box.textContent = syncLine();
}
function syncLine() {
  const st = TripSync.state();
  const n = TripSync.pending();
  if (st.status === 'error') return st.msg;
  if (st.status === 'busy' && (n || !st.at)) return '맞추는 중…';
  return `연결됨${st.at ? ` · 마지막으로 맞춤 ${st.at.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}` : ''}${n ? ` · 아직 못 보낸 변경 ${n}` : ''}`;
}

/* ---------- 날짜 ---------- */
function tripDates(trip) {
  const out = [];
  const d = new Date(trip.시작 + 'T00:00:00');
  const end = new Date(trip.끝 + 'T00:00:00');
  while (d <= end && out.length < 60) { out.push(ymd(d)); d.setDate(d.getDate() + 1); }
  return out;
}
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const md = (s) => { const d = new Date(s + 'T00:00:00'); return `${d.getMonth() + 1}월 ${d.getDate()}일`; };
const dow = (s) => DOW[new Date(s + 'T00:00:00').getDay()];
function dday() {
  const today = new Date(ymd(new Date()) + 'T00:00:00');
  const start = new Date(S.trip.시작 + 'T00:00:00');
  const end = new Date(S.trip.끝 + 'T00:00:00');
  const n = Math.round((start - today) / 864e5);
  if (n > 0) return `D-${n}`;
  if (today <= end) return '여행 중';
  return '다녀옴';
}
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(new Date(s + 'T00:00:00'));
const nights = () => (isDate(S.trip.체크인) && isDate(S.trip.체크아웃) ? Math.max(0, Math.round((new Date(S.trip.체크아웃) - new Date(S.trip.체크인)) / 864e5)) : 0);

/* ---------- 같은 기준은 한 함수로 ---------- */
const placeById = (id) => S.places.find((p) => p.id === id);
const needsBooking = (p) => p.예약 === '필요' || p.예약 === '권장';
const isChosen = (p) => p.골라둠 || usedDates(p.id).length > 0; // 골라 뒀거나 일정에 넣은 곳
const srcKey = (s) => (s.주소 || s.이름 || '').trim().toLowerCase();
const distinctSources = (p) => new Set((p.출처 || []).filter((s) => s && srcKey(s)).map(srcKey)).size; // 같은 주소 두 줄은 한 곳
const isVerified = (p) => (p.검증 ? p.검증 === '2곳 이상' : distinctSources(p) >= 2);
const bookingLeft = () => S.places.filter((p) => isChosen(p) && needsBooking(p) && !p.예약완료);
const usedDates = (id) => tripDates(S.trip).map((d) => [d, S.days[d]]).filter(([, day]) => SLOTS.some((s) => day.slots[s].places.includes(id))).map(([d]) => d);
function todoCount() { return bookingLeft().length + S.todos.filter((t) => !t.done).length; }

/* ---------- 화면 ---------- */
let tab = 'days';
let filter = '전체';
let drawnTab = '', drawnMap = '', waiting = false;
// 상대가 고친 내용이 들어왔을 때: 창이 열려 있거나 글을 쓰는 중이면 끝난 뒤에 그림
const typing = () => { const a = document.activeElement; return !!a && a.matches('#main textarea, #main select, #main input:not([type=checkbox]):not([type=radio]):not([type=file])'); };
function renderSoon() { waiting = true; if (!dlg.open && !typing()) render(); }
// 다시 그리면 사라지는 것을 적어 두었다가 돌려놓음
function keepView(main) {
  const forms = [...main.querySelectorAll('form[id]:not(#wishForm)')].map((f) => [f.id, [...f.elements].filter((e) => e.name && e.value !== e.defaultValue && e.matches('input, textarea')).map((e) => [e.name, e.value])]);
  const opened = [...main.querySelectorAll('.card details[open]')].map((d) => d.closest('.card').id);
  const a = document.activeElement; let focus = '';
  if (a && main.contains(a)) { const d = [...a.attributes].find((x) => x.name.startsWith('data-')); focus = a.id ? '#' + CSS.escape(a.id) : d ? `[${d.name}="${CSS.escape(d.value)}"]` : ''; }
  return () => {
    for (const [id, vals] of forms) { const f = document.getElementById(id); if (f) for (const [n, v] of vals) if (f.elements[n]) f.elements[n].value = v; }
    for (const id of opened) { const d = document.getElementById(id)?.querySelector('details'); if (d) d.open = true; }
    const el = focus && main.querySelector(focus); if (el && document.activeElement !== el) el.focus({ preventScroll: true });
  };
}
function render() {
  waiting = false;
  $('#kicker').textContent = dday();
  $('#title').textContent = S.trip.제목;
  $('#sub').textContent = `${md(S.trip.시작)}(${dow(S.trip.시작)}) ~ ${md(S.trip.끝)}(${dow(S.trip.끝)}) · ${S.trip.숙소}${nights() ? ` ${nights()}박` : ''}`;
  $('#todoCount').textContent = todoCount() || '';
  document.querySelectorAll('.tabs button').forEach((b) => (b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  const main = $('#main'), same = drawnTab === tab, back = same ? keepView(main) : null;
  const wf = $('#wishForm'), keep = wf && { url: wf.elements.url.value, pw: wf.elements.pw.value, open: wf.closest('details').open }; // 다시 그려도 넣던 주소·비밀번호를 남김
  const chips = $('.map-items', main), at = chips ? chips.scrollTop : 0; // 다시 그려도 보던 자리 그대로
  if (tab === 'places') drawPlaces(main, same);
  else main.innerHTML = { days: viewDays, todo: viewTodo, shop: viewShop, set: viewSet }[tab]();
  const nf = keep && $('#wishForm');
  if (nf) { nf.elements.url.value = keep.url; nf.elements.pw.value = keep.pw; nf.closest('details').open = keep.open; }
  const now = $('.map-items', main); if (now) now.scrollTop = at;
  if (same) main.querySelectorAll('.reveal').forEach((e) => e.classList.add('show', 'still')); // 같은 화면이면 등장 움직임 없이(깜박이지 않게)
  else reveal(main);
  if (back) back();
  drawnTab = tab;
  if (tab === 'places') MapList.load(mapUrl(S.trip.지도목록), redrawMapList);
}

function nextBox() {
  const left = bookingLeft();
  const todos = S.todos.filter((t) => !t.done).slice(0, 3);
  const picked = S.places.filter((p) => p.골라둠).length;
  const items = [];
  if (!picked) items.push('📍 장소 탭에서 마음에 드는 곳에 ⭐를 눌러 골라 두기');
  for (const p of left.slice(0, 3)) items.push(`📞 ${esc(p.이름)} 예약하기`);
  for (const t of todos) items.push(esc(t.text));
  if (!items.length) items.push('다 정했어요! 이제 즐기기만 하면 돼요 🌅');
  return `<div class="next"><b>지금 무엇부터</b><ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul></div>`;
}

const unlinked = () => (TripSync.hasApi() && !TripSync.on() ? `<div class="panel unlinked"><p><b>지금은 이 기기에만 저장돼요.</b> 비밀번호를 한 번 넣으면 둘이 같은 일정을 봐요.</p><button type="button" class="btn main" data-connect>🤝 같이 쓰기 연결</button></div>` : '');
function viewDays() {
  const fl = S.trip.항공 || [];
  return unlinked() + nextBox() + `<div class="days">${tripDates(S.trip).map((date, i) => {
    const day = S.days[date];
    const tags = [];
    if (date === S.trip.체크인) tags.push('<span class="tag in">🔑 체크인</span>');
    if (date === S.trip.체크아웃) tags.push('<span class="tag out">🧳 체크아웃</span>');
    for (const f of fl.filter((f) => f.날짜 === date)) tags.push(`<span class="tag fly">✈️ ${esc(f.시각)} ${esc(f.설명)}</span>`);
    return `<section class="day reveal" style="--d:${i * 0.05}s" aria-label="${md(date)}">
      <div class="day-head"><span class="day-date">${md(date)}</span><span class="day-dow">${dow(date)}요일 · ${i + 1}일째</span>${tags.join('')}</div>
      <div class="slots">${SLOTS.map((s) => {
        const sl = day.slots[s];
        const chips = sl.places.map(placeById).filter(Boolean).map((p) =>
          `<button type="button" class="chip" data-where="${esc(p.id)}|${date}|${s}" aria-label="${esc(p.이름)} 옮기기·빼기">${kindOf(p.종류).emo} ${esc(p.이름)}${needsBooking(p) ? (p.예약완료 ? ' ✔️' : ' 📞') : ''}</button>`).join('');
        return `<div class="slot"><span class="slot-name">${s}</span><div class="slot-body">
          <button type="button" class="slot-memo${sl.memo ? '' : ' empty'}" data-slot="${date}|${s}">${sl.memo ? esc(sl.memo) : chips ? '＋ 더 적기' : '＋ 눌러서 채우기'}</button>${chips ? `<div class="chips">${chips}</div>` : ''}</div>
          <button type="button" class="slot-edit" data-slot="${date}|${s}" aria-label="${md(date)} ${s} 고치기">✏️</button></div>`;
      }).join('')}</div></section>`;
  }).join('')}</div>`;
}

// 구글 맵스 공유 목록: 지도 + 목록. 목록에 더하고 빼는 건 구글 맵스에서
function viewMapList() {
  const url = mapUrl(S.trip.지도목록);
  if (!url) return `<div class="panel maplist"><h2>🗺 구글 맵스 목록</h2><p class="lead">둘이 같이 쓰는 구글 맵스 목록을 여기서 바로 볼 수 있어요.</p><button type="button" class="btn" id="mapListSet">목록 연결하기</button></div>`;
  const L = MapList.list(url);
  const items = L ? L.items : [];
  const cur = items.find((x) => MapList.idOf(x) === MapList.sel()) || items[0];
  const mine = cur && S.places.find((p) => mapUrl(p.지도) === mapUrl(MapList.linkOf(cur)) || nameKey(p.이름) === nameKey(cur.이름));
  const msg = !TripSync.on() ? '⚙️에서 비밀번호로 연결하면 목록이 보여요.' : MapList.err(url) ? `${MapList.err(url)}${L ? ' 지난번에 읽은 목록을 보여 줘요.' : ' ↻ 다시 읽기를 눌러 보세요.'}` : !L ? '목록을 읽는 중이에요…' : !items.length ? '목록이 비어 있어요. 구글 맵스에서 저장하면 여기에 떠요.' : '';
  return `<div class="panel maplist"><h2>🗺 ${esc(L ? L.이름 : '구글 맵스 목록')}${L ? ` <small>${items.length}곳</small>` : ''}</h2>
    ${msg ? `<p class="hint" role="status">${esc(msg)}</p>` : ''}
    ${cur ? `<iframe class="map" title="${esc(cur.이름)} 지도" src="${esc(MapList.embedOf(cur))}" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe>
      <div class="chips map-items">${items.map((x) => `<button type="button" class="chip" data-mapitem="${esc(MapList.idOf(x))}" aria-pressed="${x === cur}">${esc(x.이름)}</button>`).join('')}</div>
      <p class="facts">${[['주소', cur.주소], ['메모', cur.메모], ['저장', cur.담은이]].filter(([, v]) => v).map(([k, v]) => `<span><b>${k}</b> ${esc(v)}</span>`).join('')}</p>
      <div class="row">${mine ? `<button type="button" class="btn small" data-goto="${esc(mine.id)}">✔️ 장소 카드 보기</button>` : '<button type="button" class="btn main small" id="mapItemAdd">＋ 일정에 쓸 장소로 담기</button>'}
      <a class="btn small" href="${esc(MapList.linkOf(cur))}" target="_blank" rel="noopener noreferrer">구글 맵스에서 보기</a></div>` : ''}
    <div class="row map-tools"><button type="button" class="btn small" id="mapListLoad">↻ 다시 읽기</button><a class="btn small" href="${esc(url)}" target="_blank" rel="noopener noreferrer">목록 열기</a><button type="button" class="btn small" id="mapListSet">목록 바꾸기</button></div></div>`;
}
const redrawMapList = () => { drawnMap = ''; if (tab === 'places' && !dlg.open) render(); };
function setMapList() {
  openDialog(`<h3>🗺 구글 맵스 목록 연결</h3>
    <p class="hint">구글 맵스 → 저장됨 → 목록 → 공유 → 링크 복사. 비우고 저장하면 연결을 끊어요.</p>
    <label class="field">목록 링크<textarea name="link" maxlength="2000">${esc(S.trip.지도목록 || '')}</textarea></label>
    <p class="form-err" id="mapErr" role="alert"></p>`,
  (fd) => {
    const raw = String(fd.get('link') || '').trim(), { url } = readShared(raw);
    if (raw && !url) { $('#mapErr').textContent = '구글 맵스 링크를 못 찾았어요. 목록의 공유 → 링크 복사로 다시 붙여넣어 주세요.'; return false; }
    const old = S.trip.지도목록;
    if (url) S.trip.지도목록 = url; else delete S.trip.지도목록;
    save(); setTimeout(() => { render(); MapList.load(url, redrawMapList, true); }, 0);
    toast(url ? '목록을 연결했어요' : '목록 연결을 끊었어요', old && old !== url ? () => { S.trip.지도목록 = old; save(); render(); MapList.load(old, redrawMapList, true); } : undefined);
  });
}
function viewPlaces() {
  const list = S.places.filter((p) => filter === '전체' || (filter === '골라둠' ? p.골라둠 : p.종류 === filter));
  const chip = (id, label) => `<button type="button" class="chip" data-filter="${id}" aria-pressed="${filter === id}">${label} <small>${id === '전체' ? S.places.length : id === '골라둠' ? S.places.filter((p) => p.골라둠).length : S.places.filter((p) => p.종류 === id).length}</small></button>`;
  return {
    bar: `<button type="button" class="btn main" id="addMap">＋ 담기</button><div class="filters">${chip('전체', '전체')}${chip('골라둠', '⭐ 골라 둠')}${KINDS.map((k) => chip(k.id, `${k.emo} ${kindLabel(k.id)}`)).join('')}</div>`,
    map: viewMapList(),
    cards: `<p class="lead">둘이 가고 싶은 곳을 모아요. 📅를 누르면 일정에 바로 들어가고, 그림(💆🍜)을 누르면 종류를 바꿀 수 있어요.</p>` + (list.length ? `<div class="cards">${list.map(card).join('')}</div>` : `<div class="empty"><img src="icons/icon-192.png" alt=""><p>여기에 맞는 장소가 아직 없어요. «＋ 담기»로 넣어 보세요.</p></div>`),
  };
}
function drawPlaces(main, same) {
  const v = viewPlaces();
  if (!same || !$('#placeBox')) { main.innerHTML = `${unlinked()}<div class="place-bar" id="placeBar"></div><div id="mapBox"></div><div id="placeBox"></div>`; drawnMap = ''; }
  const row = $('#placeBar .filters'), at = row ? row.scrollLeft : 0;
  $('#placeBar').innerHTML = v.bar; $('#placeBar .filters').scrollLeft = at;
  if (drawnMap !== v.map) { $('#mapBox').innerHTML = v.map; drawnMap = v.map; }
  $('#placeBox').innerHTML = v.cards;
}
function setFilter(id) { // 고른 종류의 첫 장소가 바로 보이게
  filter = id; render();
  const b = $('#placeBar [aria-pressed="true"]'); if (b) b.parentElement.scrollTo({ left: b.offsetLeft - b.parentElement.offsetLeft - 48, behavior: reduce.matches ? 'auto' : 'smooth' });
  scrollTo({ top: $('#placeBox').getBoundingClientRect().top + scrollY - $('.tabs').offsetHeight - $('#placeBar').offsetHeight - 16 });
}
function card(p, i) {
  const src = (p.출처 || []).filter((s) => s && (s.주소 || s.이름));
  const verified = isVerified(p);
  const ours = !verified && !p.검증 && !src.length && (mapUrl(p.지도) || String(p.id).startsWith('my-')); // 우리가 직접 담은 곳(조사한 곳이 아님)
  const used = spotsOf(p.id);
  const facts = [['어디', p.대략위치], ['운영', p.운영], ['가격대', p.가격대], ['주의', p.주의]].filter(([, v]) => v);
  return `<article class="card reveal" id="p-${esc(p.id)}" style="--d:${Math.min(i, 8) * 0.05}s">
    <div class="card-head"><button type="button" class="kind k-${esc(p.종류)}" data-kind="${esc(p.id)}" aria-label="${esc(p.이름)} 종류 바꾸기(지금 ${esc(kindLabel(p.종류))})">${kindOf(p.종류).emo}</button>
      <div style="min-width:0"><h3>${esc(p.이름)}</h3>${p.한줄 ? `<p class="one-line">${esc(p.한줄)}</p>` : ''}</div>
      <button type="button" class="star" data-star="${esc(p.id)}" aria-pressed="${!!p.골라둠}" aria-label="${p.골라둠 ? '골라 둔 것 풀기' : '골라 두기'}">${p.골라둠 ? '⭐' : '☆'}</button></div>
    <div class="meta"><span class="tag">${esc(kindLabel(p.종류))}</span>
      ${ours ? `<span class="tag">${p.담은이 ? esc(p.담은이) + ' 담음' : '직접 담음'}</span>` : verified ? `<span class="tag done">출처 2곳 이상 확인</span>` : `<span class="tag one">검증 덜 됨 · 더 확인</span>`}
      ${needsBooking(p) ? `<span class="tag ${p.예약완료 ? 'done' : 'book'}">${p.예약완료 ? '예약 끝' : `예약 ${esc(p.예약)}`}</span>` : p.예약 === '확인 필요' ? '<span class="tag">예약 확인 필요</span>' : ''}</div>
    ${facts.length ? `<p class="facts">${facts.map(([k, v]) => `<span><b>${k}</b> ${esc(v)}</span>`).join('')}</p>` : ''}
    ${src.length ? `<details class="src"><summary>출처 ${src.length}곳 보기</summary><ol>${src.map((s) => {
      const u = safeUrl(s.주소);
      return `<li>${u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(s.이름 || u)}</a>` : esc(s.이름)}${s.메모 ? ` — ${esc(s.메모)}` : ''}</li>`;
    }).join('')}</ol></details>` : ''}
    <div class="card-foot">${needsBooking(p) ? `<label class="check"><input type="checkbox" data-booked="${esc(p.id)}" ${p.예약완료 ? 'checked' : ''}> 예약했어요</label>` : ''}
      <button type="button" class="btn small${used.length ? ' on' : ''}" data-where="${esc(p.id)}">📅 ${used.length ? `${md(used[0][0])} ${used[0][1]}${used.length > 1 ? ` 외 ${used.length - 1}` : ''}` : '일정에 넣기'}</button>
      <a class="btn small" href="${esc(mapLink(p))}" target="_blank" rel="noopener noreferrer" aria-label="${esc(p.이름)} 구글 맵스에서 ${mapUrl(p.지도) ? '열기' : '찾기'}">🗺 지도</a>
      <button type="button" class="btn small" data-edit="${esc(p.id)}">고치기</button></div>
  </article>`;
}

function viewTodo() {
  const left = S.places.filter((p) => isChosen(p) && needsBooking(p));
  const notPicked = S.places.filter((p) => !isChosen(p) && needsBooking(p) && !p.예약완료).length;
  return `<h2>📞 예약할 곳</h2><p class="lead">⭐ 골라 뒀거나 일정에 넣은 장소 중 예약이 필요하거나 권장되는 곳이에요.${notPicked ? ` 골라 두지 않은 예약 필요 장소 ${notPicked}곳은 장소 탭에 있어요.` : ''}</p>
    ${left.length ? `<ul class="todo">${left.map((p) => `<li class="${p.예약완료 ? 'is-done' : ''}"><label class="check"><input type="checkbox" data-booked="${esc(p.id)}" ${p.예약완료 ? 'checked' : ''}><span class="sr">예약했어요</span></label>
      <span class="todo-text">${kindOf(p.종류).emo} ${esc(p.이름)} <small>예약 ${esc(p.예약)}${p.주의 ? ' · ' + esc(p.주의) : ''}</small></span>
      <button type="button" class="btn small" data-goto="${esc(p.id)}">보기</button></li>`).join('')}</ul>`
      : '<p class="empty">아직 골라 둔 예약 장소가 없어요.</p>'}
    <h2>📝 꼭 정할 것</h2>
    <ul class="todo">${S.todos.map((t) => `<li class="${t.done ? 'is-done' : ''}"><label class="check"><input type="checkbox" data-todo="${esc(t.id)}" ${t.done ? 'checked' : ''}><span class="sr">끝냄</span></label>
      <span class="todo-text">${esc(t.text)}${t.note ? `<small>${esc(t.note)}</small>` : ''}</span>
      <button type="button" class="btn small" data-deltodo="${esc(t.id)}" aria-label="${esc(t.text)} 지우기">지우기</button></li>`).join('')}</ul>
    <form class="row" id="todoForm" style="margin-top:var(--space-3)"><label class="field" style="flex:1"><span class="hint">새로 정할 것</span><input name="t" required maxlength="80" placeholder="예: 공항 가는 차 정하기"></label><button class="btn main" style="align-self:flex-end">더하기</button></form>`;
}

const VIEW_KEY = 'trip-plan:wish-view'; // 지금 보는 위시 목록(이 기기만. 같이 쓰기로 보내지 않음)
let wishMsg = ''; // 마지막 가져오기 결과(이 기기 화면에만)
function viewShop() {
  const w = S.wish, link = WishLink.read();
  const can = canEditWish();
  let body = '';
  if (w && w.lists && w.lists.length) {
    const list = wishList();
    const items = w.items.filter((x) => x.목록 === list.id);
    const gone = (x) => x.산것 || x.필요없음;
    const left = items.filter((x) => !gone(x));
    const row = (x) => {
      const u = safeUrl(x.링크), sub = [x.브랜드, x.값, x.어디, x.산것 ? '산 것' : x.필요없음 ? '안 사기로' : x.우선순위].filter(Boolean).join(' · ');
      return `<li class="${gone(x) ? 'bought' : ''}">${can ? `<label class="wish-buy"><input type="checkbox" data-wbuy="${esc(x.id)}" ${x.산것 ? 'checked' : ''}><span class="sr">${esc(x.이름)} 샀어요</span></label>` : ''}<span class="wish-name">${u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(x.이름)}</a>` : esc(x.이름)}<small>${esc(sub)}</small></span>${can ? `<button type="button" class="btn small" data-wedit="${esc(x.id)}" aria-label="${esc(x.이름)} 고치기">고치기</button>` : ''}</li>`;
    };
    body = `<div class="panel">${w.lists.length > 1
      ? `<label class="field"><span>위시 목록</span><select id="wishList">${w.lists.map((l) => `<option value="${esc(l.id)}" ${l.id === list.id ? 'selected' : ''}>${esc(l.이름)} (${w.items.filter((x) => x.목록 === l.id).length})</option>`).join('')}</select></label>`
      : `<h2 style="margin-top:0">${esc(list.이름)}</h2>`}
      <p><b>남은 것 ${left.length}개</b> / 전체 ${items.length}개</p>${can ? '<button type="button" class="btn main" id="wishAdd">＋ 살 것 담기</button>' : ''}
      <ul class="wish-list">${[...left, ...items.filter(gone)].map(row).join('') || '<li>이 목록엔 아직 담은 게 없어요.</li>'}</ul>
      <p class="hint">${esc(new Date(w.at).toLocaleString('ko-KR'))}에 바뀐 내용까지예요. ${can ? '여기서 고치면 위시리스트에도 저장돼요.' : '고치기는 위시리스트를 연동한 기기에서 해요.'}</p></div>`;
  }
  const manage = link
    ? `<div class="row wish-tools"><button type="button" class="btn" id="wishNow">🔄 지금 가져오기</button><button type="button" class="btn" id="wishPick">목록 고르기</button><button type="button" class="btn danger" id="wishOff">연동 끊기</button></div>
      <p class="hint" id="wishMsg" role="status">${esc(wishMsg || '앱을 열 때마다 저절로 가져와요.')}</p>`
    : `<details class="panel wish-tools" ${w ? '' : 'open'}><summary>🔗 위시리스트 연동하기</summary>
      <p class="hint">위시리스트 주인 기기에서 한 번만 하면 돼요. 고른 목록만 가져오고, 같이 쓰기를 켰으면 상대에게도 보여요. 주소와 비밀번호는 이 기기에만 남아요.</p>
      <form id="wishForm" style="display:grid;gap:var(--space-2)"><label class="field">웹 앱 주소 <span class="hint">위시리스트 설정의 동기화 칸에 있는 주소</span><input name="url" type="url" required maxlength="300" placeholder="https://script.google.com/…/exec"></label>
      <label class="field">위시리스트 비밀번호<input name="pw" type="password" autocomplete="off" required></label>
      <button class="btn main">연동하기</button><p id="wishMsg" role="status" class="hint">${esc(wishMsg)}</p></form>
      <div class="row"><button type="button" class="btn small" data-pick="wishFile">📄 백업 파일로 넣기</button><input type="file" id="wishFile" accept="application/json,.json" hidden>${w ? '<button type="button" class="btn danger small" id="wishClear">보이는 목록 지우기</button>' : ''}</div></details>`;
  return `<p class="lead">살 것은 <b>위시리스트 앱</b>과 이어져 있어요. 사진·메모 같은 자세한 칸은 위시리스트에서 고쳐요.</p>
    <div class="row" style="margin-bottom:var(--space-3)"><a class="btn main" href="${WISH_URL}" target="_blank" rel="noopener">🛍 위시리스트 열기</a></div>
    ${body}${manage}`;
}

/* ---------- 위시리스트 연동 ---------- */
function setWish(w) { // 바뀐 게 없으면 저장도 다시 그리기도 안 함(같이 쓰기 시트에 헛쓰기 방지)
  if (!w || WishLink.same(w, S.wish)) return false;
  S.wish = w; save(); return true;
}
function say(m) { wishMsg = m; const el = $('#wishMsg'); if (el) el.textContent = m; }
let wishBusy = false;
async function refreshWish(manual) {
  const link = WishLink.read();
  if (!link) return;
  if (wishBusy) { if (manual) say('가져오는 중이에요…'); return; }
  // 다른 기기가 연동해 넣은 목록은 저절로 덮지 않는다(서로 번갈아 바꾸지 않게)
  if (S.wish && S.wish.src !== link.src) { say('다른 기기에서 넣은 목록을 보고 있어요. 이 기기 것으로 바꾸려면 «목록 고르기»를 누르세요.'); return; }
  if ((!manual && S.wish && S.wish.v === WishLink.V && (!navigator.onLine || Date.now() - (link.checked || 0) < 5 * 60000))) return; // 목록이 비어 있으면 5분을 기다리지 않음
  wishBusy = true; say('가져오는 중…');
  try {
    const data = await WishLink.pull(link.url, link.key);
    const now = WishLink.read();
    if (!now || now.src !== link.src || (S.wish && S.wish.src !== link.src)) return say(''); // 그새 연동을 끊었거나 다른 기기 목록이 들어옴
    WishLink.write({ ...now, checked: Date.now() });
    const w = WishLink.pickOnly(data, now.picks || [], now.src);
    say(w ? `${new Date().toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })}에 확인했어요` : '고른 목록이 위시리스트에 없어요. «목록 고르기»를 눌러 주세요');
    if (setWish(w) && tab === 'shop') render();
  } catch (e) { say(e.message); } finally { wishBusy = false; }
}
/* ---------- 살 것 고치기(위시리스트 시트에 바로 씀) ---------- */
const PRIOS = ['꼭 살 것', '있으면 살 것', '가격 보고 결정', '나중에 살 것']; // 위시리스트와 같은 말
const NOT_BOUGHT = { 완료: false, 가격: null, 개수: null, 산곳: '', 날짜: '' };
// 빈칸은 null, 숫자로 못 읽으면 NaN(창에서 알리고 저장하지 않음)
const toNum = (v) => { const s = String(v ?? '').replace(/[,\s₩￦¥원]/g, ''); return s === '' ? null : /^\d+(\.\d+)?$/.test(s) ? +s : NaN; };
const BAD_NUM = '값은 숫자로만 적어 주세요(예: 12500).';
const wishPending = new Set(); // 저장 중인 상품(두 번 눌러 되돌리기가 꼬이지 않게)
// 이 기기에서 연동했고, 보고 있는 목록도 이 연동이 넣은 것일 때만 고칠 수 있음(상대 기기는 보기만)
const canEditWish = () => { const l = WishLink.read(); return !!(l && S.wish && S.wish.src === l.src && S.wish.v === WishLink.V); };
const wishItem = (id) => S.wish && S.wish.items.find((x) => x.id === id);
const wishList = () => S.wish.lists.find((l) => l.id === localStorage.getItem(VIEW_KEY)) || S.wish.lists[0];

// 시트의 지금 줄을 새로 받아 change가 돌려준 칸만 바꿔 올린다. 그래서 안 건드린 칸(메모·사진 등)과 그새 위시에서 고친 칸이 남는다
// 돌려주는 값: 바꾸기 전 칸들(되돌리기용)
async function wishSave(id, change, { fresh = null, revive = false } = {}) {
  const link = WishLink.read();
  if (!canEditWish()) throw new Error('이 기기에서 연동해야 고칠 수 있어요');
  if (!navigator.onLine) throw new Error('인터넷이 안 돼서 저장하지 못했어요. 연결되면 다시 눌러 주세요');
  if (wishPending.has(id)) throw new Error('이 상품을 저장하는 중이에요. 잠시만 기다려 주세요');
  wishPending.add(id);
  while (wishBusy) await new Promise((r) => setTimeout(r, 150));
  wishBusy = true;
  try {
    const raw = await WishLink.raw(link.url, link.key);
    const cur = raw.products.find((p) => String(p.id) === id);
    if ((!cur && !fresh) || (cur && cur.deleted && !revive)) throw new Error('위시리스트에서 지워진 상품이에요. «지금 가져오기»를 눌러 주세요');
    const base = cur || fresh, patch = change(base);
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, base[k]]));
    const next = { ...base, ...patch, updatedAt: Math.max(Date.now(), (base.updatedAt || 0) + 1) };
    await WishLink.put(link.url, link.key, next);
    // 그 몇 초 사이 위시리스트가 같은 줄을 올렸으면 시트가 이쪽 것을 버린다. 다시 읽어 확인
    const seen = (await WishLink.raw(link.url, link.key, Math.max(0, (raw.now || 0) - 60000))).products.find((p) => String(p.id) === id);
    if (!seen || seen.updatedAt !== next.updatedAt) throw new Error('같은 때 위시리스트에서도 고쳐서 저장되지 않았어요. 한 번 더 눌러 주세요');
    const now = WishLink.read();
    if (now && now.src === link.src && S.wish && S.wish.src === link.src) {
      const data = WishLink.convert((raw.settings || {}).목록들, [...raw.products.filter((p) => p !== cur), next]);
      const order = new Map(S.wish.items.map((x, i) => [x.id, i])); // 고친 것이 맨 뒤로 가지 않게 자리 유지
      data.items.sort((a, b) => (order.get(a.id) ?? 1e6) - (order.get(b.id) ?? 1e6));
      setWish(WishLink.pickOnly(data, now.picks || [], now.src));
      WishLink.write({ ...now, checked: Date.now() });
    }
    return before;
  } finally { wishBusy = false; wishPending.delete(id); }
}
const wishRender = () => { if (tab === 'shop') render(); };
function wishUndo(id, patch) {
  toast('되돌리는 중…');
  wishSave(id, () => patch, { revive: true }).then(() => { wishRender(); toast('되돌렸어요'); }, (e) => { wishRender(); toast(e.message); });
}
// 창 안에서 저장: 되면 닫고, 안 되면 쓴 내용을 둔 채 이유를 보임
function wishSubmit(id, change, done, opt) {
  const f = $('#dlgForm'), err = $('#wishErr'), btns = f.querySelectorAll('button:not([data-close])');
  if (f.dataset.saving) return false;
  const stamp = String(Date.now()); f.dataset.saving = stamp; btns.forEach((b) => { b.disabled = true; }); err.textContent = ''; $('#wishWait').textContent = '위시리스트에 저장하는 중…';
  wishSave(id, change, opt).then((before) => {
    if (f.dataset.saving === stamp) { delete f.dataset.saving; if (dlg.open && err.isConnected) dlg.close(); }
    wishRender(); toast(done, () => wishUndo(id, (opt && opt.undo) || before));
  }, (e) => {
    if (f.dataset.saving === stamp) delete f.dataset.saving;
    if (dlg.open && err.isConnected) { btns.forEach((b) => { b.disabled = false; }); $('#wishWait').textContent = ''; err.textContent = e.message; } else toast(e.message);
  });
  return false;
}
const WISH_FOOT = '<p class="hint" id="wishWait" role="status"></p><p class="form-err" id="wishErr" role="alert"></p>';
function openWishDialog(html, onSubmit) { delete $('#dlgForm').dataset.saving; openDialog(html + WISH_FOOT, onSubmit); }

function editWish(id) {
  if (!canEditWish()) return;
  const list = wishList(), x = id ? wishItem(id) : { 이름: '', 우선순위: '있으면 살 것' };
  if (!x) return;
  const yen = (S.wish.lists.find((l) => l.id === (id ? x.목록 : list.id)) || {}).엔;
  const newId = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); // 다시 눌러도 하나만 담기게 창마다 하나
  const first = { 이름: x.이름, 브랜드: x.브랜드 || '', 값: String(toNum(x.값) ?? ''), 어디: x.어디 || '', 링크: x.링크 || '', 우선순위: PRIOS.includes(x.우선순위) ? x.우선순위 : '있으면 살 것', 안사: x.필요없음 ? 'on' : '' };
  openWishDialog(`<h3>${id ? '✏️ 살 것 고치기' : `🛍 «${esc(list.이름)}»에 담기`}</h3>
    <label class="field">이름<input name="이름" value="${esc(first.이름)}" required maxlength="80"></label>
    ${yen ? '<p class="hint">엔화 값은 세금·판매처 칸이 따로 있어 위시리스트에서 고쳐 주세요.</p>' : `<div class="row"><label class="field" style="flex:1;min-width:120px">값(₩)<input name="값" value="${esc(first.값)}" inputmode="numeric" maxlength="12"></label><label class="field" style="flex:1;min-width:120px">어디서<input name="어디" value="${esc(first.어디)}" maxlength="60"></label></div>`}
    <label class="field">언제<select name="우선순위">${PRIOS.map((p) => `<option ${p === first.우선순위 ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
    <label class="field">브랜드<input name="브랜드" value="${esc(first.브랜드)}" maxlength="60"></label>
    <label class="field">링크<input name="링크" value="${esc(first.링크)}" maxlength="2000" inputmode="url" placeholder="https://"></label>
    ${id && !x.산것 ? `<label class="check"><input type="checkbox" name="안사" ${first.안사 ? 'checked' : ''}> 안 사기로 했어요</label>` : ''}
    ${id ? '<button type="button" class="btn danger small" id="wishDel">지우기</button>' : ''}`,
  (fd) => {
    const g = (k) => (fd.has(k) ? String(fd.get(k)).trim() : k === '안사' ? '' : first[k]);
    const 이름 = g('이름'), 링크 = safeUrl(g('링크')), diff = (k) => !id || g(k) !== first[k];
    if (!이름) { $('#wishErr').textContent = '이름을 적어 주세요.'; return false; }
    if (Number.isNaN(toNum(g('값')))) { $('#wishErr').textContent = BAD_NUM; return false; }
    if (g('링크') && !링크) { $('#wishErr').textContent = '링크는 https://로 시작하게 적어 주세요.'; return false; }
    if (id && !Object.keys(first).some((k) => (k === '안사' && x.산것 ? false : diff(k)))) return true; // 바꾼 게 없음
    return wishSubmit(id || newId, (p) => {
      const c = {}; // 이 창에서 바꾼 칸만
      if (diff('이름')) c.이름_한글 = 이름;
      if (diff('브랜드')) c.브랜드_한글 = g('브랜드');
      if (diff('링크')) c.링크 = 링크;
      if (diff('우선순위')) c.우선순위 = g('우선순위');
      if (!yen && (diff('값') || diff('어디'))) c.한국가격 = { ...(p.한국가격 || {}), ...(diff('값') ? { 금액: toNum(g('값')) } : {}), ...(diff('어디') ? { 어디: g('어디') && [g('어디'), ...(String((p.한국가격 || {}).어디 || '').match(/[(（][^)）]*[)）]?/g) || [])].join(' ') } : {}) };
      if (id && !x.산것 && diff('안사')) c.필요없음 = g('안사') ? ymd(new Date()) : '';
      return c;
    }, id ? '위시리스트에도 저장했어요' : '위시리스트에 담았어요', id ? undefined : { fresh: WishLink.blank(newId, list), undo: { deleted: true } });
  });
  const del = $('#wishDel');
  if (del) del.onclick = () => wishSubmit(id, () => ({ deleted: true }), `«${x.이름.slice(0, 14)}» 지웠어요`, { revive: true, undo: { deleted: false } }); // 응답이 끊긴 뒤 다시 눌러도 되게
}
function buyWish(id) {
  const x = canEditWish() && wishItem(id);
  if (!x) return;
  const yen = (S.wish.lists.find((l) => l.id === x.목록) || {}).엔;
  openWishDialog(`<h3>🛍 샀어요 · ${esc(x.이름)}</h3><p class="hint">값을 몰라도 그냥 저장해도 돼요.</p>
    <div class="row"><label class="field" style="flex:1;min-width:120px">산 값(${yen ? '¥' : '₩'}, 1개)<input name="가격" value="${toNum(x.값) ?? ''}" inputmode="numeric" maxlength="12"></label>
    <label class="field" style="flex:1;min-width:120px">개수<input name="개수" type="number" min="1" max="999" value="${x.개수 || 1}"></label></div>
    <label class="field">산 곳<input name="산곳" value="${esc(x.어디 || '')}" maxlength="60"></label>
    <label class="field">날짜<input name="날짜" type="date" value="${ymd(new Date())}"></label>`,
  (fd) => Number.isNaN(toNum(fd.get('가격'))) ? (($('#wishErr').textContent = BAD_NUM), false) : wishSubmit(id, () => ({ 구입: { 완료: true, 가격: toNum(fd.get('가격')), 개수: Math.max(1, Math.round(toNum(fd.get('개수')) || 1)), 산곳: String(fd.get('산곳') || '').trim(), 날짜: String(fd.get('날짜') || '') }, 필요없음: '' }), `«${x.이름.slice(0, 14)}» 샀어요`));
}
function unbuyWish(id) {
  if (wishPending.has(id)) return;
  document.querySelectorAll('[data-wbuy], [data-wedit]').forEach((b) => { if ((b.dataset.wbuy || b.dataset.wedit) === id) b.disabled = true; });
  toast('바꾸는 중…');
  wishSave(id, () => ({ 구입: { ...NOT_BOUGHT } })).then((before) => { wishRender(); toast('산 것 표시를 풀었어요', () => wishUndo(id, before)); }, (e) => { wishRender(); toast(e.message); });
}

// 여행 수첩에 보일 목록만 고름. 처음엔 아무것도 안 골라 둠(다른 목록이 상대에게 보이지 않게)
function chooseWish(data, picks, src, done) {
  if (dlg.open) return say('다른 창이 열려 있어서 목록을 못 띄웠어요. 다시 눌러 주세요.');
  openDialog(`<h3>🛍 어느 목록을 보여 줄까요?</h3><p class="hint">고른 목록만 여행 수첩에 들어가고 상대에게도 보여요.</p>
    <div class="pick">${data.lists.map((l) => `<label><input type="checkbox" name="wl" value="${esc(l.id)}" ${picks.includes(l.id) ? 'checked' : ''}> ${esc(l.이름)} (${data.items.filter((x) => x.목록 === l.id).length})</label>`).join('')}</div>
    <p class="form-err" id="wishErr" role="alert"></p>`,
  (fd) => {
    const ids = fd.getAll('wl').map(String);
    if (!ids.length) { $('#wishErr').textContent = '목록을 하나 이상 골라 주세요.'; return false; }
    done(ids); setWish(WishLink.pickOnly(data, ids, src)); render(); toast('살 것을 가져왔어요');
  });
}
async function linkWish(url, key) {
  if (wishBusy) return say('가져오는 중이에요. 잠시 뒤 다시 눌러 주세요.');
  wishBusy = true; say('연결하는 중…');
  try {
    const data = await WishLink.pull(url, key); say('');
    const old = WishLink.read(), src = (old && old.src) || uid('w');
    chooseWish(data, (old && old.picks) || [], src, (picks) => WishLink.write({ url, key, picks, src, checked: Date.now() }));
  } catch (e) { say(e.message); } finally { wishBusy = false; }
}
// 같은 브라우저에 위시리스트가 연결돼 있으면 주소·비밀번호 칸을 채워 둠
async function fillWishForm() {
  if (WishLink.read() || !$('#wishForm')) return;
  const c = await WishLink.fromSameBrowser(); const f = $('#wishForm');
  if (!c || !f || f.elements.url.value || f.elements.pw.value) return;
  f.elements.url.value = c.url; f.elements.pw.value = c.key;
  say('이 브라우저의 위시리스트에서 주소와 비밀번호를 찾았어요. «연동하기»만 누르세요.');
}

function viewSet() {
  return `<h2>✈️ 여행 정보</h2><div class="panel"><form id="tripForm" style="display:grid;gap:var(--space-3)">
      <label class="field">여행 이름<input name="제목" value="${esc(S.trip.제목)}" maxlength="40" required></label>
      <div class="row"><label class="field" style="flex:1">첫날<input type="date" name="시작" value="${esc(S.trip.시작)}" required></label><label class="field" style="flex:1">마지막 날<input type="date" name="끝" value="${esc(S.trip.끝)}" required></label></div>
      <label class="field">숙소<input name="숙소" value="${esc(S.trip.숙소)}" maxlength="40"></label>
      <div class="row"><label class="field" style="flex:1">체크인<input type="date" name="체크인" value="${esc(S.trip.체크인)}"></label><label class="field" style="flex:1">체크아웃<input type="date" name="체크아웃" value="${esc(S.trip.체크아웃)}"></label></div>
      <button class="btn main">여행 정보 저장</button></form></div>
    <h2>🤝 둘이 같이 쓰기</h2><div class="panel">${TripSync.on()
      ? `<p class="lead">구글 시트에 같이 저장하고 있어요. 몇 초마다, 앱으로 돌아올 때마다 상대가 고친 걸 받아요. 둘이 똑같은 칸을 동시에 고쳤을 때만 나중에 저장한 쪽이 남아요.</p>
        <p id="syncMsg" role="status">${esc(syncLine())}</p>
        <div class="row"><button type="button" class="btn main" id="syncNow">🔄 지금 맞추기</button><button type="button" class="btn danger small" id="syncOff">이 기기 연결 끊기</button></div>`
      : TripSync.hasApi()
        ? `<p class="lead">둘이 같은 비밀번호를 넣으면 같은 일정을 같이 보고 고쳐요. 처음 연결하면 이 기기 내용이 시트에 있는 일정으로 바뀌어요(시트가 비어 있으면 이 기기 내용을 올려요). 직접 담은 장소는 남겨서 같이 올려요. 이 기기에서 따로 고친 게 있으면 먼저 아래 «내보내기»로 받아 두세요.</p>
          <form id="syncForm" style="display:grid;gap:var(--space-2)"><label class="field">비밀번호<input name="pw" type="password" autocomplete="current-password" required></label>
          <label class="field">내 이름 <span class="hint">누가 고쳤는지 시트에 남아요(빈칸 가능)</span><input name="by" maxlength="20" value="${esc(TripSync.by())}"></label>
          <button class="btn main">연결하기</button><p id="syncMsg" role="status" class="hint"></p></form>`
        : '<p class="lead">같이 쓰기 주소가 아직 없어요. 지금은 이 기기에만 저장해요.</p>'}</div>
    <h2>📦 파일로 주고받기</h2><div class="panel"><p class="lead">백업용이에요. «가져오기»를 하면 지금 내용이 그 파일로 바뀌어요${TripSync.on() ? '(같이 쓰는 중이면 상대 화면도 바뀌어요)' : ''}.</p>
      <div class="row"><button type="button" class="btn main" id="exp">📤 내보내기</button><button type="button" class="btn" data-pick="impFile">📥 가져오기</button><input type="file" id="impFile" accept="application/json,.json" hidden></div>
      <p class="hint">마지막 저장: ${S.updatedAt ? esc(new Date(S.updatedAt).toLocaleString('ko-KR')) : '아직 없음'}</p></div>
    ${TripSync.on() ? '' : `<h2>🧹 처음으로</h2><div class="panel"><p class="lead">고친 일정·장소를 모두 지우고 처음 본으로 돌려요.</p><button type="button" class="btn danger" id="reset">처음 본으로</button></div>`}`;
}

/* ---------- 대화상자 ---------- */
const dlg = $('#dlg');
function openDialog(html, onSubmit) { // onSubmit이 없으면 누르는 즉시 저장되는 창(저장 단추 없음, 바깥을 눌러도 닫힘)
  const f = $('#dlgForm');
  f.innerHTML = html + `<div class="row dlg-foot"><button type="button" class="btn" value="cancel" data-close>닫기</button>${onSubmit ? '<button class="btn main" value="ok">저장</button>' : ''}</div>`;
  const h = f.querySelector('h3'); if (h) { h.id = 'dlgTitle'; h.tabIndex = -1; }
  f.onclick = f.onchange = null;
  f.onsubmit = (e) => { e.preventDefault(); if (!onSubmit || onSubmit(new FormData(f), f) !== false) dlg.close(); };
  f.querySelector('[data-close]').onclick = () => dlg.close();
  dlg.onclick = onSubmit ? null : (e) => { if (e.target === dlg) dlg.close(); };
  dlg.showModal(); dlg.scrollTop = 0;
  if (h) h.focus({ preventScroll: true }); // 열자마자 폰 자판이 올라와 창을 가리지 않게
}
const kindPick = (now, name = '종류') => `<fieldset class="kinds"><legend>종류</legend>${KINDS.map((k) => `<label class="chip"><input class="sr" type="radio" name="${name}" value="${k.id}" ${k.id === now ? 'checked' : ''} required>${k.emo} ${kindLabel(k.id)}</label>`).join('')}</fieldset>`;
// 이름으로 종류 짐작(사람이 고르기 전까지만 씀)
function guessKind(name) {
  const hit = [['마사지', /마사지|스파|massage|\bspa\b|reflexology/i], ['카페', /카페|커피|디저트|베이커리|coffee|caf[eé]|bakery|dessert/i], ['맛집', /식당|맛집|레스토랑|국수|해산물|restaurant|seafood|food|kitchen|grill|noodle/i], ['쇼핑', /쇼핑|마트|시장|몰$|\bmall\b|market|\bmart\b|plaza/i], ['볼거리', /해변|비치|섬|공원|사원|박물관|전망|beach|island|park|temple|mosque|museum|sunset/i]].find(([, re]) => re.test(name));
  return hit ? hit[0] : '';
}
function newPlace(o) {
  return { id: uid('my-'), 종류: '맛집', 이름: '', 한줄: '', 대략위치: '', 운영: '', 예약: '확인 필요', 예약완료: false, 가격대: '', 주의: '', 출처: [], 골라둠: true, 담은이: TripSync.by(), ...o };
}

/* ---------- 일정에 넣기·옮기기·빼기 ---------- */
const ro = (w) => { const j = (w.charCodeAt(w.length - 1) - 0xac00) % 28; return w + (j > 0 && j !== 8 ? '으로' : '로'); }; // 점심으로·오후로
const slotAt = (d, s) => (S.days[d] && S.days[d].slots && S.days[d].slots[s]) || null;
const spotsOf = (id) => tripDates(S.trip).flatMap((d) => SLOTS.filter((s) => slotAt(d, s).places.includes(id)).map((s) => [d, s]));
function putIn(id, d, s, i) { const sl = slotAt(d, s); if (!sl || !placeById(id) || sl.places.includes(id)) return false; sl.places.splice(i ?? sl.places.length, 0, id); return true; }
function takeOut(id, d, s) { const sl = slotAt(d, s), i = sl ? sl.places.indexOf(id) : -1; if (i >= 0) sl.places.splice(i, 1); return i; }
// from이 있으면(일정에서 누름) 옮기기, 없으면(장소 카드에서 누름) 넣기·빼기
function whereSheet(id, from) {
  const p = placeById(id); if (!p) return;
  const used = new Set(spotsOf(id).map((x) => x.join('|')));
  const here = from && from.join('|'), list = from ? slotAt(...from).places : [], at = list.indexOf(id);
  openDialog(`<h3>${kindOf(p.종류).emo} ${esc(p.이름)}</h3>
    <p class="hint">${from ? `지금 ${md(from[0])} ${from[1]}에 있어요. <b>옮길 칸을 누르세요.</b>` : '<b>넣을 칸을 누르세요.</b> 색이 있는 칸을 누르면 일정에서 빠져요.'}</p>
    <div class="when">${tripDates(S.trip).map((d) => `<div class="when-day"><b>${md(d)} <small>${dow(d)}</small></b><div class="when-slots">${SLOTS.map((s) => `<button type="button" data-to="${d}|${s}" aria-pressed="${used.has(d + '|' + s)}" ${here === d + '|' + s ? 'disabled' : ''} aria-label="${md(d)} ${s}">${s}</button>`).join('')}</div></div>`).join('')}</div>
    <div class="row">${from && list.length > 1 ? `<button type="button" class="btn small" data-shift="-1" ${at === 0 ? 'disabled' : ''}>◀ 앞으로</button><button type="button" class="btn small" data-shift="1" ${at === list.length - 1 ? 'disabled' : ''}>뒤로 ▶</button>` : ''}
      ${from ? '<button type="button" class="btn small danger" data-out>일정에서 빼기</button><button type="button" class="btn small" data-card>장소 카드 보기</button>' : ''}
      <a class="btn small" href="${esc(mapLink(p))}" target="_blank" rel="noopener noreferrer">🗺 지도</a></div>`);
  $('#dlgForm').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const done = (msg, undo) => { dlg.close(); save(); render(); toast(msg, undo && (() => { undo(); save(); render(); })); };
    if (b.dataset.to) {
      const [d, s] = b.dataset.to.split('|'), name = `${md(d)} ${s}`;
      if (!from && used.has(b.dataset.to)) { const i = takeOut(id, d, s); return done(`${name}에서 뺐어요`, () => putIn(id, d, s, i)); }
      const i = from ? takeOut(id, ...from) : -1, added = putIn(id, d, s);
      return done(from ? `${ro(name)} 옮겼어요` : `${name}에 넣었어요`, () => { if (added) takeOut(id, d, s); if (i >= 0) putIn(id, ...from, i); });
    }
    if ('out' in b.dataset) { const i = takeOut(id, ...from); return done('일정에서 뺐어요', () => putIn(id, ...from, i)); }
    if (b.dataset.shift) { const i = takeOut(id, ...from); putIn(id, ...from, Math.max(0, i + Number(b.dataset.shift))); return done('순서를 바꿨어요'); }
    if ('card' in b.dataset) { dlg.close(); showPlace(id); }
  };
}
function kindSheet(id) {
  const p = placeById(id); if (!p) return;
  openDialog(`<h3>${esc(p.이름)}</h3><p class="hint">누르면 바로 바뀌어요.</p>${kindPick(p.종류)}`);
  $('#dlgForm').onchange = (e) => {
    const now = placeById(id), was = now && now.종류; $('#dlgForm').onchange = null; dlg.close();
    if (!now || e.target.name !== '종류') return;
    now.종류 = e.target.value; if (filter !== '전체' && filter !== '골라둠') filter = now.종류; // 다른 종류로 옮기면 그쪽을 따라감
    save(); showPlace(id, true); toast(`${ro(kindLabel(now.종류))} 옮겼어요`, () => { const x = placeById(id); if (x) { x.종류 = was; save(); render(); } });
  };
}
function editSlot(date, slot) {
  const was = clone(slotAt(date, slot)), inIt = (p) => was.places.includes(p.id);
  const sorted = [...S.places].sort((a, b) => inIt(b) - inIt(a) || !!b.골라둠 - !!a.골라둠 || KINDS.findIndex((k) => k.id === a.종류) - KINDS.findIndex((k) => k.id === b.종류));
  const kinds = KINDS.filter((k) => S.places.some((p) => p.종류 === k.id));
  openDialog(`<h3>${md(date)} ${slot}</h3>
    <label class="field">메모 (대략 계획)<textarea name="memo" maxlength="300" rows="2">${esc(was.memo)}</textarea></label>
    <div class="field"><b>장소 넣기</b>${sorted.length ? `
      <div class="filters pick-filter"><button type="button" class="chip" data-pf="" aria-pressed="true">전체</button>${kinds.map((k) => `<button type="button" class="chip" data-pf="${k.id}" aria-pressed="false">${k.emo} ${kindLabel(k.id)}</button>`).join('')}</div>
      <div class="pick">${sorted.map((p) => `<label data-k="${esc(p.종류)}"><input type="checkbox" name="pl" value="${esc(p.id)}" ${inIt(p) ? 'checked' : ''}> ${p.골라둠 ? '⭐' : ''}${kindOf(p.종류).emo} ${esc(p.이름)}</label>`).join('')}</div>` : ''}</div>
    <label class="field">목록에 없으면 이름만 적기<input name="nn" maxlength="60" placeholder="예: 바닷가 해산물 식당" autocomplete="off"></label>
    <div id="nk" hidden>${kindPick('맛집', 'nk')}</div>`,
  (fd) => {
    const sl = slotAt(date, slot); if (!sl) { toast('그 날짜가 일정에서 빠졌어요'); return; }
    const picked = new Set(fd.getAll('pl').map(String)), 이름 = String(fd.get('nn') || '').trim();
    if (이름) {
      let p = S.places.find((x) => nameKey(x.이름) === nameKey(이름)); // 이미 있는 이름이면 그 장소를 씀
      if (!p) { p = newPlace({ 이름, 종류: String(fd.get('nk') || '맛집') }); S.places.push(p); }
      picked.add(p.id);
    }
    sl.memo = String(fd.get('memo') || '').trim();
    const stay = sl.places.filter((x) => picked.has(x)); // 정해 둔 순서는 그대로, 새 것은 뒤에
    sl.places = [...stay, ...[...picked].filter((x) => !stay.includes(x))];
    save(); render(); toast(`${md(date)} ${slot} 저장했어요`);
  });
  const f = $('#dlgForm');
  f.onclick = (e) => {
    const b = e.target.closest('[data-pf]'); if (!b) return;
    f.querySelectorAll('[data-pf]').forEach((x) => x.setAttribute('aria-pressed', x === b));
    f.querySelectorAll('.pick label').forEach((l) => { l.hidden = !!b.dataset.pf && l.dataset.k !== b.dataset.pf; });
    if (b.dataset.pf && !touched) f.elements.nk.value = b.dataset.pf;
  };
  let touched = false;
  $('#nk').onchange = () => { touched = true; };
  f.elements.nn.oninput = (e) => { const nk = $('#nk'), was = nk.hidden; nk.hidden = !e.target.value.trim(); if (was && !nk.hidden) nk.scrollIntoView({ block: 'end' }); const g = guessKind(e.target.value); if (g && !touched) f.elements.nk.value = g; };
}
function addFromMap(pre = {}) { // pre: 공유 목록에서 고른 곳 {link, 이름, 위치}
  const first = KINDS.some((x) => x.id === filter) ? filter : '';
  openDialog(`<h3>＋ 가고 싶은 곳 담기</h3>
    ${TripSync.on() ? '' : '<p class="hint">아직 이 기기에만 저장돼요. ⚙️에서 비밀번호로 연결하면 담은 곳이 같이 올라가 둘이 봐요.</p>'}
    <div class="field"><label for="addLink">구글 맵스 링크 <span class="hint">없으면 비워도 돼요</span></label><textarea id="addLink" name="link" rows="2" maxlength="2000" placeholder="구글 맵스 → 공유 → 링크 복사">${esc(pre.link || '')}</textarea>
      ${navigator.clipboard && navigator.clipboard.readText ? '<button type="button" class="btn small" data-paste style="justify-self:start">📋 복사한 링크 붙여넣기</button>' : ''}</div>
    <label class="field">이름<input name="이름" value="${esc(pre.이름 || '')}" required maxlength="60" autocomplete="off"></label>
    ${kindPick(guessKind(pre.이름 || '') || first || '맛집')}
    <label class="field">한 줄 <span class="hint">왜 가고 싶은지(빈칸 가능)</span><input name="한줄" maxlength="60"></label>
    <p class="form-err" id="mapErr" role="alert"></p>`,
  (fd) => {
    const { url } = readShared(fd.get('link'));
    const 이름 = String(fd.get('이름') || '').trim();
    const err = (m) => { const e = $('#mapErr'); e.textContent = m; e.scrollIntoView({ block: 'center' }); return false; };
    if (String(fd.get('link') || '').trim() && !url) return err('구글 맵스 링크를 못 찾았어요. 링크 칸을 비우거나, 구글 맵스에서 공유 → 링크 복사로 다시 붙여넣어 주세요.');
    if (!이름) return err('이름을 적어 주세요.');
    const same = url && S.places.find((x) => mapUrl(x.지도) === url);
    if (same) return err(`이미 담은 곳이에요: ${same.이름}`);
    if (S.places.some((x) => nameKey(x.이름) === nameKey(이름))) return err('같은 이름이 이미 있어요. 다른 지점이면 이름에 지점을 붙여 주세요.');
    const p = newPlace({ 종류: String(fd.get('종류')), 이름, 한줄: String(fd.get('한줄') || '').trim(), 대략위치: String(pre.위치 || '').slice(0, 60), ...(url ? { 지도: url } : {}) });
    S.places.push(p); save(); showPlace(p.id); toast(`«${이름}» 담았어요`, () => whereSheet(p.id), '📅 일정에 넣기');
  });
  const f = $('#dlgForm'), link = f.elements.link, name = f.elements.이름;
  let auto = '', touched = false;
  const guess = () => { const g = guessKind(name.value); if (g && !touched) f.elements.종류.value = g; };
  const read = () => { // 이름 칸을 직접 고쳤으면 건드리지 않음
    $('#mapErr').textContent = '';
    if (name.value && name.value !== auto) return;
    name.value = auto = readShared(link.value).name; guess();
  };
  link.addEventListener('input', read);
  name.addEventListener('input', guess);
  f.querySelector('.kinds').addEventListener('change', () => { touched = true; });
  f.onclick = async (e) => {
    if (!e.target.closest('[data-paste]')) return;
    try { link.value = (await navigator.clipboard.readText()).trim(); read(); if (!name.value) name.focus(); } catch { $('#mapErr').textContent = '붙여넣기가 막혀 있어요. 링크 칸을 길게 눌러 붙여넣어 주세요.'; }
  };
}
function showPlace(id, stay) { // stay: 보던 종류 그대로
  tab = 'places'; if (!stay) filter = '전체'; render();
  const el = document.getElementById('p-' + id);
  if (el) { el.classList.add('show'); el.scrollIntoView({ block: 'center' }); }
}
function editPlace(id) {
  let p = placeById(id); if (!p) return;
  const src = [...(p.출처 || []), {}, {}].slice(0, Math.max(3, (p.출처 || []).length + 1));
  openDialog(`<h3>장소 고치기</h3>
    ${kindPick(p.종류)}
    <label class="field">이름<input name="이름" value="${esc(p.이름)}" required maxlength="60"></label>
    <label class="field">한 줄<input name="한줄" value="${esc(p.한줄)}" maxlength="60"></label>
    <label class="field">구글 맵스 링크<input name="지도" value="${esc(p.지도 || '')}" maxlength="2000" placeholder="공유 → 링크 복사한 것 붙여넣기"></label>
    <p class="form-err" id="mapErr" role="alert"></p>
    <label class="field">예약<select name="예약">${['필요', '권장', '불필요', '확인 필요'].map((v) => `<option ${p.예약 === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <details class="more"><summary>더 적기 (위치·시간·가격·주의·출처)</summary>
    <label class="field">어디<input name="대략위치" value="${esc(p.대략위치)}" maxlength="60"></label>
    <div class="row"><label class="field" style="flex:1">운영 시간<input name="운영" value="${esc(p.운영)}" maxlength="60"></label><label class="field" style="flex:1">가격대<input name="가격대" value="${esc(p.가격대)}" maxlength="40"></label></div>
    <label class="field">주의<input name="주의" value="${esc(p.주의)}" maxlength="80"></label>
    <div class="field"><span>출처 <span class="hint">광고·협찬 글은 빼고, 서로 다른 곳 2곳 이상</span></span>${src.map((s, i) =>
      `<div class="row"><input name="sn${i}" value="${esc(s.이름 || '')}" placeholder="어디(블로그·구글 리뷰)" style="flex:1;min-width:120px" aria-label="출처 ${i + 1} 이름"><input name="su${i}" value="${esc(s.주소 || '')}" placeholder="https://" style="flex:2;min-width:160px" aria-label="출처 ${i + 1} 주소" inputmode="url"></div>`).join('')}</div></details>
    <button type="button" class="btn danger small" id="delPlace" style="justify-self:start">이 장소 지우기</button>`,
  (fd) => {
    p = placeById(id); if (!p) { toast('그새 지워진 장소예요'); return; }
    const 지도 = String(fd.get('지도') || '').trim(); const url = readShared(지도).url;
    if (지도 && !url) { const m = $('#mapErr'); m.textContent = '구글 맵스 링크가 아니에요. 비우거나 다시 붙여넣어 주세요.'; m.scrollIntoView({ block: 'center' }); return false; }
    if (url) p.지도 = url; else delete p.지도;
    for (const k of ['종류', '이름', '한줄', '대략위치', '운영', '가격대', '예약', '주의']) p[k] = String(fd.get(k) || '').trim();
    const old = p.출처 || [];
    p.출처 = src.map((_, i) => {
      const 이름 = String(fd.get('sn' + i) || '').trim(); const 주소 = String(fd.get('su' + i) || '').trim();
      const keep = old.find((o) => o.주소 === 주소 && o.이름 === 이름);
      return 이름 || 주소 ? { 이름, 주소, 메모: keep ? keep.메모 || '' : '' } : null;
    }).filter(Boolean);
    const sig = (list) => JSON.stringify(list.map((s) => [s.이름, s.주소]));
    if (sig(old) !== sig(p.출처)) delete p.검증; // 출처를 바꿨을 때만 조사 판단을 버리고 개수로 다시 판단
    save(); render(); toast('고쳤어요');
  });
  $('#delPlace').onclick = () => { dlg.close(); removePlace(id); };
}
function removePlace(id) {
  const p = placeById(id);
  const at = S.places.findIndex((x) => x.id === id);
  const spots = []; // 이 장소가 들어 있던 [날짜, 칸, 자리] — 되돌릴 때 지운 것만 다시 넣어 상대 변경을 지우지 않게
  for (const [d, day] of Object.entries(S.days)) for (const s of SLOTS) { const i = day.slots[s].places.indexOf(id); if (i >= 0) spots.push([d, s, i]); }
  S.places = S.places.filter((x) => x.id !== id);
  for (const day of Object.values(S.days)) for (const s of SLOTS) day.slots[s].places = day.slots[s].places.filter((x) => x !== id);
  save(); render();
  toast(`«${p ? p.이름 : ''}» 지웠어요`, () => {
    if (!p || placeById(p.id)) return;
    S.places.splice(Math.min(at, S.places.length), 0, p);
    for (const [d, s, i] of spots) { const sl = S.days[d] && S.days[d].slots[s]; if (sl && !sl.places.includes(p.id)) sl.places.splice(Math.min(i, sl.places.length), 0, p.id); }
    save(); render();
  });
}

/* ---------- 파일 ---------- */
function download(name, obj) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function readJson(file) { return JSON.parse(await file.text()); }
async function importTrip(file) {
  let d;
  try { d = await readJson(file); } catch { return toast('파일을 못 읽었어요'); }
  if (!d || d.app !== 'trip-plan') return toast(d && d.app === 'japan_shopping' ? '위시리스트 파일이에요. «살 것» 탭에 넣어 주세요.' : '이 앱의 파일이 아니에요');
  if (!d.trip || !isDate(d.trip.시작) || !isDate(d.trip.끝) || d.trip.끝 < d.trip.시작) return toast('여행 날짜가 없는 파일이에요');
  const before = clone(S);
  if (!d.trip.지도목록 && S.trip.지도목록) d.trip.지도목록 = S.trip.지도목록; // 옛 파일이면 연결한 목록을 남김
  if (!d.wish) d.wish = S.wish; // 상대 파일에 위시 사본이 없으면 내 것을 남김
  S = normalize(d); save(); render();
  toast('가져왔어요', () => { S = before; save(); render(); });
}
async function importWish(file) {
  let d;
  try { d = await readJson(file); } catch { return toast('파일을 못 읽었어요'); }
  if (!d || d.app !== 'japan_shopping') return toast(d && d.app === 'trip-plan' ? '여행 수첩 파일이에요. ⚙️ 가져오기에 넣어 주세요.' : '위시리스트 백업 파일이 아니에요');
  let data; try { data = WishLink.convert(d.설정 && d.설정.목록들, d.상품); } catch (e) { return toast(e.message); }
  chooseWish(data, S.wish && S.wish.src === 'file' ? S.wish.lists.map((l) => l.id) : [], 'file', () => {}); // 옛 판이 통째로 넣은 목록은 미리 고르지 않음
}

/* ---------- 알림 ---------- */
let toastTimer;
function toast(msg, undo, label = '되돌리기') {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? `<button type="button">${label}</button>` : ''}`;
  if (undo) t.querySelector('button').onclick = () => { t.classList.remove('show'); undo(); };
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), undo ? 8000 : 2200);
}

/* ---------- 움직임 ---------- */
let io;
function reveal(root) {
  const els = root.querySelectorAll('.reveal');
  if (!('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('show')); return; }
  io = io || new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('show'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -40px' });
  els.forEach((e) => io.observe(e));
}
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
addEventListener('scroll', () => {
  if (reduce.matches) return;
  const y = Math.min(scrollY, 300);
  $('.cover-img').style.transform = `translateY(${y * 0.3}px)`;
}, { passive: true });

/* ---------- 새 판 받기 ---------- */
// 폰이 옛 화면 파일을 10분쯤 기억하므로, ↻는 파일을 새로 받은 뒤에 다시 연다
const APP_SRC = $('script[src*="app.js"]').src;
async function hardReload() {
  if (!navigator.onLine) return toast('인터넷이 끊겨 있어요. 연결되면 다시 눌러 주세요');
  $('#refresh').classList.add('spin');
  const files = [location.pathname, ...[...document.querySelectorAll('script[src], link[rel="stylesheet"]')].map((e) => e.src || e.href)];
  await Promise.race([Promise.allSettled(files.map((u) => fetch(u, { cache: 'reload' }))), new Promise((r) => setTimeout(r, 4000))]);
  location.reload();
}
let running = '', checkedNew = 0;
async function checkNew() {
  if (Date.now() - checkedNew < 600000 || !navigator.onLine) return;
  checkedNew = Date.now();
  try {
    const get = async (cache) => { const r = await fetch(APP_SRC, { cache }); if (!r.ok) throw new Error(); return r.text(); };
    running = running || await get('force-cache'); // 지금 돌고 있는 파일
    $('#newVer').hidden = (await get('no-store')) === running;
  } catch { /* 다음에 다시 */ }
}

/* ---------- 이벤트 ---------- */
document.addEventListener('click', (e) => {
  const t = e.target.closest('button, [data-goto]');
  if (!t) return;
  if (t.dataset.tab) { tab = t.dataset.tab; render(); scrollTo({ top: 0 }); $('#main').focus({ preventScroll: true }); if (tab === 'shop') { refreshWish(); fillWishForm(); } return; }
  if (t.id === 'refresh' || t.id === 'newVer') { hardReload(); return; }
  if (t.id === 'syncDot' || 'connect' in t.dataset) { tab = 'set'; render(); const el = $('#syncForm') || $('#syncMsg'); el.scrollIntoView({ block: 'center' }); const pw = $('#syncForm [name="pw"]'); if (pw) pw.focus({ preventScroll: true }); return; }
  if (t.dataset.where) { const [id, d, s] = t.dataset.where.split('|'); whereSheet(id, d ? [d, s] : null); return; }
  if (t.dataset.kind) { kindSheet(t.dataset.kind); return; }
  if (t.dataset.pick) { const inp = document.getElementById(t.dataset.pick); inp.value = ''; inp.click(); return; }
  if (t.dataset.slot) { const [d, s] = t.dataset.slot.split('|'); editSlot(d, s); return; }
  if (t.dataset.goto) { showPlace(t.dataset.goto); return; }
  if (t.dataset.filter) { setFilter(t.dataset.filter); return; }
  if (t.dataset.star) { const p = placeById(t.dataset.star); p.골라둠 = !p.골라둠; save(); render(); return; }
  if (t.dataset.edit) { editPlace(t.dataset.edit); return; }
  if (t.dataset.mapitem) { MapList.select(t.dataset.mapitem); render(); const b = document.querySelector('.map-items [aria-pressed="true"]'); if (b) b.focus({ preventScroll: true }); return; }
  if (t.id === 'mapListSet') { setMapList(); return; }
  if (t.id === 'mapListLoad') { t.disabled = true; t.textContent = '읽는 중…'; MapList.load(mapUrl(S.trip.지도목록), redrawMapList, true); return; }
  if (t.id === 'mapItemAdd') {
    const L = MapList.list(mapUrl(S.trip.지도목록)); const x = L && (L.items.find((i) => MapList.idOf(i) === MapList.sel()) || L.items[0]);
    if (x) addFromMap({ link: MapList.linkOf(x), 이름: x.이름, 위치: x.주소 }); return;
  }
  if (t.id === 'addMap') { addFromMap(); return; }
  if (t.dataset.deltodo) {
    const at = S.todos.findIndex((x) => x.id === t.dataset.deltodo); const item = S.todos[at];
    S.todos = S.todos.filter((x) => x.id !== t.dataset.deltodo); save(); render();
    toast(`«${item ? item.text : ''}» 지웠어요`, () => { if (item && !S.todos.some((x) => x.id === item.id)) { S.todos.splice(Math.min(at, S.todos.length), 0, item); save(); render(); } }); return;
  }
  if (t.id === 'syncNow') { TripSync.sync(() => S); return; }
  if (t.id === 'syncOff') { TripSync.disconnect(); render(); toast('이 기기 연결을 끊었어요. 내용은 이 기기에 남아요'); return; }
  if (t.id === 'exp') { download(`여행수첩-${ymd(new Date())}.json`, S); toast('파일을 받았어요. 상대에게 보내 주세요'); return; }
  if (t.id === 'wishClear') { const before = S.wish; S.wish = null; save(); render(); toast('목록을 지웠어요', () => { S.wish = before; save(); render(); }); return; }
  if (t.id === 'wishAdd') { editWish(null); return; }
  if (t.dataset.wedit) { editWish(t.dataset.wedit); return; }
  if (t.id === 'wishNow') { refreshWish(true); return; }
  if (t.id === 'wishPick') { const l = WishLink.read(); if (l) linkWish(l.url, l.key); return; }
  if (t.id === 'wishOff') {
    const link = WishLink.read(), before = S.wish; const mine = !!before && !!link && before.src === link.src; // 다른 기기가 넣은 목록은 남김
    WishLink.write(null); wishMsg = ''; if (mine) { S.wish = null; save(); } render();
    toast(mine ? '연동을 끊고 목록을 뺐어요' : '이 기기 연동을 끊었어요', () => { WishLink.write(link); if (mine) { S.wish = before; save(); } render(); }); return;
  }
  if (t.id === 'reset') {
    const before = clone(S); S = normalize(clone(window.TRIP_SEED)); save(); render();
    toast('처음 추천본으로 돌렸어요', () => { S = before; save(); render(); });
  }
});
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.booked) { placeById(t.dataset.booked).예약완료 = t.checked; save(); render(); return; }
  if (t.dataset.todo) { const x = S.todos.find((y) => y.id === t.dataset.todo); x.done = t.checked; save(); render(); return; }
  if (t.dataset.wbuy) { const on = t.checked; t.checked = !on; if (on) buyWish(t.dataset.wbuy); else unbuyWish(t.dataset.wbuy); return; } // 표시는 저장된 뒤에 바뀜
  if (t.id === 'wishList') { try { localStorage.setItem(VIEW_KEY, t.value); } catch { /* 무시 */ } render(); return; }
  if (t.id === 'wishFile' && t.files[0]) { importWish(t.files[0]); return; }
  if (t.id === 'impFile' && t.files[0]) { importTrip(t.files[0]); }
});
document.addEventListener('submit', (e) => {
  if (e.target.id === 'todoForm') {
    e.preventDefault(); const v = new FormData(e.target).get('t').trim();
    if (v) { S.todos.push({ id: uid('t'), text: v, done: false }); e.target.reset(); save(); render(); }
  }
  if (e.target.id === 'syncForm') {
    e.preventDefault(); const fd = new FormData(e.target);
    const msg = $('#syncMsg'); msg.textContent = '연결하는 중…';
    TripSync.connect(String(fd.get('pw')), String(fd.get('by') || '').trim(), () => S)
      .then((way) => { startSync(); render(); refreshWish(); toast(way === 'down' ? '같이 쓰기를 켰어요. 시트 일정을 받았어요' : '같이 쓰기를 켰어요. 이 기기 일정을 시트에 올렸어요'); })
      .catch((err) => { msg.textContent = err.message === '비밀번호가 맞지 않아요' ? err.message : '연결이 안 돼요: ' + err.message; });
    return;
  }
  if (e.target.id === 'wishForm') {
    e.preventDefault(); const fd = new FormData(e.target); const url = String(fd.get('url')).trim();
    if (!WishLink.okUrl(url)) return say('주소는 https://script.google.com/ 으로 시작해 /exec 로 끝나야 해요');
    linkWish(url, String(fd.get('pw'))); return;
  }
  if (e.target.id === 'tripForm') {
    e.preventDefault(); const fd = new FormData(e.target);
    const next = { ...S.trip }; for (const k of ['제목', '시작', '끝', '숙소', '체크인', '체크아웃']) next[k] = String(fd.get(k) || '').trim();
    if (next.끝 < next.시작) return toast('마지막 날이 첫날보다 빨라요');
    if ((next.체크인 && (next.체크인 < next.시작 || next.체크인 > next.끝)) || (next.체크아웃 && (next.체크아웃 < next.시작 || next.체크아웃 > next.끝))) return toast('체크인·아웃은 여행 날짜 안이어야 해요');
    if (next.체크인 && next.체크아웃 && next.체크아웃 < next.체크인) return toast('체크아웃이 체크인보다 빨라요');
    if (tripDates(next).length >= 60) return toast('여행은 60일까지만 돼요');
    S.trip = next; S = normalize(S); save(); render(); toast('여행 정보를 저장했어요');
  }
});

// 미뤄 둔 다시 그리기: 글 쓰던 칸에서 나오거나 창을 닫으면
document.addEventListener('focusout', () => setTimeout(() => { if (waiting) renderSoon(); }, 400));
dlg.addEventListener('close', () => setTimeout(() => { if (waiting) renderSoon(); }, 0));

S = load();
render();
startSync();
refreshWish();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { refreshWish(); checkNew(); } });
setTimeout(checkNew, 4000);
