/* 같이 쓰기: 구글 시트에 붙은 앱스 스크립트 웹 앱(집 찾기 앱과 같은 방식).
   문서를 조각(trip · wish · day:날짜 · place:id · todo:id)으로 나눠 보내기 전에 먼저 받아서 칸 단위로 합친다(merge3) — 같은 칸을 둘이 고쳤을 때만 나중 것이 남는다.
   비밀번호는 코드에 없다 — 이 기기 localStorage에만. 웹 앱 주소는 공개돼도 된다(비밀번호가 문). */
'use strict';
window.TripSync = (() => {
  const API = 'https://script.google.com/macros/s/AKfycbyEd0F6HcXwn4bmjGXkBUdASvvH13924IESccYoN8W6ps3LvPefjOU8MsOZYEma2eaS6A/exec'; // 웹 앱 주소(2026-12-18 배포, 새 버전도 같은 주소)
  const K_KEY = 'trip-plan:key', K_BY = 'trip-plan:by', K_SYNCED = 'trip-plan:synced', K_DIRTY = 'trip-plan:dirty', K_SEEN = 'trip-plan:seen', K_SENT = 'trip-plan:sent';
  const ls = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 공간 모자람 */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* 무시 */ } },
  };
  let synced = ls.get(K_SYNCED, {}); // key → 마지막으로 서버와 맞춘 json
  let dirty = ls.get(K_DIRTY, {});   // key → 이 기기에서 바꾼 시각(아직 못 보냄)
  let seen = ls.get(K_SEEN, {});     // key → 화면에 합쳐 넣은 서버 시각(그새 상대가 바꿨는지 서버가 견줌)
  let sent = ls.get(K_SENT, {});     // key → 보냈지만 답을 못 들은 json(서버 것이 이것이면 상대가 고친 게 아니라 내가 보낸 것)
  let state = { status: 'off', msg: '', at: null }; // off | ok | busy | error
  let pushTimer = null, pollTimer = null, pulling = false, again = false, ctl = null, lastTouch = Date.now(), flushed = 0, onApply = null, onStatus = null, isBusy = null, getNow = null;

  const key = () => ls.get(K_KEY, '');
  const on = () => !!(API && key());
  const setStatus = (s, msg) => { state = { status: s, msg: msg || '', at: s === 'ok' ? new Date() : state.at }; if (onStatus) onStatus(state); };

  function toPieces(S) {
    const m = { trip: JSON.stringify(S.trip) };
    if (S.wish) m.wish = JSON.stringify(S.wish);
    for (const [d, day] of Object.entries(S.days)) m['day:' + d] = JSON.stringify(day);
    for (const p of S.places) m['place:' + p.id] = JSON.stringify(p);
    for (const t of S.todos) m['todo:' + t.id] = JSON.stringify(t);
    return m;
  }
  function fromPieces(m, base) {
    const S = { app: 'trip-plan', v: 1, trip: base.trip, days: {}, places: [], todos: [], wish: null, updatedAt: base.updatedAt };
    const isDate = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);
    for (const [k, j] of Object.entries(m)) {
      let v; try { v = JSON.parse(j); } catch { continue; }
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue; // 이상한 조각은 건너뜀(앱이 멈추지 않게)
      if ((k.startsWith('place:') || k.startsWith('todo:')) && v.id !== k.slice(k.indexOf(':') + 1)) continue;
      if (k === 'trip' && !(isDate(v.시작) && isDate(v.끝))) continue;
      if (k.startsWith('day:') && (!v.slots || typeof v.slots !== 'object')) continue;
      if (k === 'trip') S.trip = v;
      else if (k === 'wish') S.wish = v;
      else if (k.startsWith('day:')) S.days[k.slice(4)] = v;
      else if (k.startsWith('place:')) S.places.push(v);
      else if (k.startsWith('todo:')) S.todos.push(v);
    }
    return S;
  }
  // 순서 유지: 이미 화면에 있던 순서대로, 새 것은 뒤에
  function keepOrder(list, prev) {
    const idx = new Map(prev.map((x, i) => [x.id, i]));
    return list.sort((a, b) => (idx.has(a.id) ? idx.get(a.id) : 1e6) - (idx.has(b.id) ? idx.get(b.id) : 1e6));
  }

  /* ---------- 합치기 ---------- */
  // 키 순서가 달라도 같은 내용이면 같은 글자가 되게
  const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join()}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join()}}` : JSON.stringify(v) || 'null');
  const eq = (a, b) => canon(a) === canon(b);
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const isIds = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
  const parse = (j) => { try { return JSON.parse(j); } catch { return undefined; } };
  // base: 마지막으로 맞춘 것. 한쪽만 고친 칸은 고친 쪽, 둘 다 고친 칸은 내 것(나중에 보내는 쪽)
  function merge3(base, mine, theirs) {
    if (eq(mine, base)) return theirs;
    if (eq(theirs, base) || eq(mine, theirs)) return mine;
    if (isObj(mine) && isObj(theirs)) {
      const b = isObj(base) ? base : {}, out = {};
      for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) { const v = merge3(b[k], mine[k], theirs[k]); if (v !== undefined) out[k] = v; }
      return out;
    }
    if (isIds(mine) && isIds(theirs)) { // 일정 칸의 장소들: 서로 넣고 뺀 것을 다 살림
      const b = isIds(base) ? base : [];
      return [...mine.filter((x) => theirs.includes(x) || !b.includes(x)), ...theirs.filter((x) => !mine.includes(x) && !b.includes(x))];
    }
    return mine;
  }

  /* ---------- 보내고 받기 ---------- */
  const IDLE = 180000; // 3분 넘게 안 만지면 천천히 확인
  // 앱이 저장할 때마다 부름: 바뀐 조각을 dirty로 적고 잠시 뒤 보냄
  function changed(S) {
    if (!on()) return;
    const now = new Date().toISOString();
    const cur = toPieces(S);
    for (const [k, j] of Object.entries(cur)) if (synced[k] !== j) dirty[k] = now;
    for (const k of Object.keys(synced)) if (!(k in cur)) dirty[k] = now; // 지운 조각
    ls.set(K_DIRTY, dirty);
    lastTouch = Date.now();
    if (onStatus) onStatus(state);
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => sync(getNow || S), 400); // 앱이 S를 새로 바꿔 끼워도 지금 것을 보냄
  }

  async function call(action, extra, signal) {
    const body = JSON.stringify(Object.assign({ key: key(), action, by: ls.get(K_BY, '') }, extra || {}));
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body, signal,
      keepalive: action === 'push' && new Blob([body]).size < 60000 }); // 보내는 중에 앱을 닫아도 마저 감(64KB까지만 됨)
    const j = await r.json();
    if (!j.ok) { const e = new Error(j.error || '오류'); e.badKey = /비밀번호/.test(j.error || ''); throw e; }
    return j;
  }
  // 화면에 합친 것만 «봤다»고 적는다. 안 합친 것까지 적으면 다음에 상대 변경을 덮는다
  const remember = (list) => { for (const p of list || []) seen[p.key] = p.updatedAt; ls.set(K_SEEN, seen); };
  function push(pieces, signal) { for (const p of pieces) sent[p.key] = p.json; ls.set(K_SENT, sent); return call('push', { pieces }, signal); }
  const outgoing = (cur) => Object.keys(dirty).map((k) => ({ key: k, json: cur[k] || '', deleted: !(k in cur), seen: seen[k] ?? '?' })); // '?': 아직 못 본 조각. 서버에 이미 있으면 안 덮고 stale로 돌아옴

  // 받고 → 합치고 → 보내기. getS: 지금 상태를 돌려주는 함수(맞추는 동안 바뀔 수 있어서)
  async function sync(Sarg) {
    if (!on()) return;
    if (pulling) { again = true; return; } // 지금 맞추는 중이면 끝난 뒤 한 번 더
    if (isBusy && isBusy()) { later(1000); return; } // 고치기 창이 열려 있으면 닫힌 뒤에
    const get = () => (getNow ? getNow() : typeof Sarg === 'function' ? Sarg() : Sarg);
    const c = new AbortController(); ctl = c; pulling = true;
    const limit = setTimeout(() => c.abort(), 40000); // 답이 영영 안 오면 끊고 다시
    const mustLive = () => { if (ctl !== c) throw new Error('옛 요청'); }; // 앱으로 돌아와 새로 시작했으면 옛것은 조용히 끝냄
    let next = 0, count = 0; const skipped = [];
    if (Object.keys(dirty).length || state.status !== 'ok') setStatus('busy', '맞추는 중…');
    try {
      const res = await call('pull', null, c.signal); mustLive();
      if (isBusy && isBusy()) { next = 1000; setStatus('ok'); return; } // 그새 고치기 창을 열었으면 이번 건 버림(창에서 고친 것이 사라지지 않게)
      remember(res.pieces); apply(res.pieces || []);
      const sending = outgoing(toPieces(get()));
      for (let i = 0; i < sending.length; i += 200) { // 한 번에 200조각씩
        const part = sending.slice(i, i + 200);
        const r = await push(part, c.signal); mustLive();
        const late = new Set(r.stale || []), no = new Set(r.skipped || []); skipped.push(...no);
        if (late.size) again = true; // 받고 보내는 사이 상대가 먼저 보낸 조각: 다시 받아 합친 뒤 보냄
        const cur = toPieces(get());
        for (const p of part) { // 서버가 못 받은 조각과 보낸 사이 또 바뀐(되돌린 것 포함) 조각은 dirty로 남김
          if (no.has(p.key) || late.has(p.key)) continue;
          if (p.deleted) delete synced[p.key]; else synced[p.key] = p.json;
          if ((cur[p.key] || '') === p.json) delete dirty[p.key];
          delete sent[p.key]; count++;
        }
        ls.set(K_SENT, sent);
        remember((r.pieces || []).filter((x) => part.some((p) => p.key === x.key && !no.has(x.key) && !late.has(x.key))));
        ls.set(K_SYNCED, synced); ls.set(K_DIRTY, dirty);
      }
      if (skipped.length) setStatus('error', `시트에 못 올린 것 ${skipped.length}개(너무 크거나 형식이 달라요) — 이 기기엔 남아 있어요`);
      else setStatus('ok', count ? `보냄 ${count}` : '');
    } catch (e) {
      if (ctl === c) setStatus('error', e.badKey ? '비밀번호가 맞지 않아요' : '연결이 안 돼요 — 이 기기에 저장해 두고 저절로 다시 보낼게요');
    } finally {
      clearTimeout(limit);
      if (ctl === c) {
        ctl = null; pulling = false;
        if (again) { again = false; next = 300; }
        later(next);
      }
    }
  }
  // 다음 확인: 쓰는 중이면 5초, 오래 안 만졌거나 오류면 30초. 화면이 꺼져 있으면 쉼
  function later(ms) {
    clearTimeout(pollTimer);
    if (!on() || document.visibilityState !== 'visible') return;
    pollTimer = setTimeout(() => sync(getNow), ms || (state.status === 'ok' && Date.now() - lastTouch < IDLE ? 5000 : 30000));
  }
  // 앱을 닫거나 다른 앱으로 갈 때: 기다리지 않고 바로 보냄. 답을 못 들으면 dirty가 남아 다음에 다시 보냄
  function flush() {
    clearTimeout(pushTimer); clearTimeout(pollTimer);
    if (!on() || !getNow || !Object.keys(dirty).length || Date.now() - flushed < 1000) return;
    flushed = Date.now();
    push(outgoing(toPieces(getNow())).slice(0, 200)).catch(() => {});
  }
  function wake() { // 돌아왔을 때: 멈춰 있던 옛 요청은 끊고 바로 새로 맞춤
    lastTouch = Date.now();
    if (ctl) { const old = ctl; ctl = null; old.abort(); }
    pulling = false; again = false; sync(getNow);
  }

  function apply(serverPieces, replace) {
    const server = {};
    for (const p of serverPieces) server[p.key] = p;
    if (!onApply) return;
    const live = (k) => (server[k] && !server[k].deleted && server[k].json ? server[k].json : null);
    const now = onApply((S) => {
      const cur = toPieces(S);
      const merged = {};
      for (const k of new Set([...Object.keys(cur), ...Object.keys(server)])) {
        const theirs = live(k);
        if (dirty[k]) { // 아직 못 보낸 내 변경: 상대가 고친 칸과 합침
          if (!(k in cur)) { if (!theirs) delete dirty[k]; continue; } // 내가 지운 것
          if (!theirs) { merged[k] = cur[k]; continue; }
          const their = parse(theirs), mine = parse(cur[k]);
          const base = sent[k] && eq(parse(sent[k]), their) ? their : parse(synced[k]);
          const m = k === 'wish' ? (eq(mine, base) ? their : mine) : merge3(base, mine, their); // 위시 목록은 이름·상품이 한 벌이라 섞지 않음
          merged[k] = JSON.stringify(m);
          if (eq(m, their)) delete dirty[k];
        } else if (theirs) merged[k] = theirs;
        else if (!server[k] && !replace && k in cur && !(k in synced)) merged[k] = cur[k]; // 서버에 없는 새 조각(곧 보냄). 처음 연결 땐 서버 것만
      }
      const next = fromPieces(merged, S);
      next.places = keepOrder(next.places, S.places);
      next.todos = keepOrder(next.todos, S.todos);
      return next;
    });
    // 맞춘 기준은 앱이 다듬은 뒤의 글자로 적음(빈칸 채우기·키 순서 차이로 안 고친 조각까지 보내지 않게)
    const after = toPieces(now);
    synced = {};
    for (const k of Object.keys(server)) if (live(k)) synced[k] = !dirty[k] && after[k] ? after[k] : live(k);
    sent = {}; // 서버 것을 새 기준으로 삼았으니 비움
    ls.set(K_SYNCED, synced); ls.set(K_DIRTY, dirty); ls.set(K_SENT, sent);
  }

  // 처음 연결: 서버가 비어 있으면 이 기기 내용을 올리고, 있으면 서버 것을 받는다
  async function connect(pw, by, getS) {
    if (!API) throw new Error('아직 같이 쓰기 주소가 없어요');
    ls.set(K_KEY, pw); ls.set(K_BY, by || '');
    let res;
    try { res = await call('pull'); } catch (e) { ls.del(K_KEY); throw e; }
    synced = {}; dirty = {}; seen = {}; sent = {}; ls.set(K_SEEN, seen); ls.set(K_SENT, sent);
    if (!(res.pieces || []).some((p) => !p.deleted)) {
      const now = new Date().toISOString();
      for (const k of Object.keys(toPieces(getS()))) dirty[k] = now;
    }
    ls.set(K_SYNCED, synced); ls.set(K_DIRTY, dirty);
    if (Object.keys(dirty).length) { await sync(getS); return 'up'; }
    ls.set('trip-plan:before-connect', getS()); // 시트 것으로 바꾸기 전 이 기기 내용 한 부(화면에서 꺼내는 단추는 없음)
    // 연결 전에 이 기기에서 직접 담은 장소(my-)는 버리지 않고 같이 올린다. 시트에 있거나 지운 적 있는 것, 같은 지도 링크는 빼고
    const have = new Set(res.pieces.map((p) => p.key));
    const maps = new Set(res.pieces.filter((p) => !p.deleted && p.key.startsWith('place:')).map((p) => { try { return JSON.parse(p.json).지도; } catch { return ''; } }).filter(Boolean));
    for (const p of getS().places) if (String(p.id).startsWith('my-') && !have.has('place:' + p.id) && !maps.has(p.지도)) dirty['place:' + p.id] = new Date().toISOString();
    ls.set(K_DIRTY, dirty);
    remember(res.pieces); apply(res.pieces, true); setStatus('ok', '받았어요');
    return 'down';
  }
  function disconnect() {
    clearTimeout(pushTimer); clearTimeout(pollTimer);
    if (ctl) { const old = ctl; ctl = null; old.abort(); } pulling = false;
    ls.del(K_KEY); ls.del(K_SYNCED); ls.del(K_DIRTY); ls.del(K_SEEN); ls.del(K_SENT); synced = {}; dirty = {}; seen = {}; sent = {}; setStatus('off'); }

  let started = false;
  function start(getS, applyFn, statusFn, busyFn) {
    onApply = applyFn; onStatus = statusFn; isBusy = busyFn; getNow = getS;
    if (started) { sync(getS); return; }
    if (!on()) { setStatus('off'); return; }
    started = true;
    sync(getS);
    document.addEventListener('visibilitychange', () => (document.visibilityState === 'visible' ? wake() : flush()));
    addEventListener('pagehide', flush);
    addEventListener('online', wake);
    for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { const idle = Date.now() - lastTouch > IDLE; lastTouch = Date.now(); if (idle && !pulling) later(300); }, { passive: true });
  }
  const mapList = async (url) => (await call('maplist', { url })).list; // 구글 맵스 공유 목록(서버가 읽어 줌)
  return { mapList, start, changed, connect, disconnect, sync, on, hasApi: () => !!API, state: () => state, pending: () => Object.keys(dirty).length, by: () => ls.get(K_BY, '') };
})();
