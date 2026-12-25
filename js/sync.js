/* 같이 쓰기: 구글 시트에 붙은 앱스 스크립트 웹 앱(집 찾기 앱과 같은 방식).
   문서를 조각(trip · wish · day:날짜 · place:id · todo:id)으로 나눠 조각마다 나중에 저장한 쪽이 이긴다.
   비밀번호는 코드에 없다 — 이 기기 localStorage에만. 웹 앱 주소는 공개돼도 된다(비밀번호가 문). */
'use strict';
window.TripSync = (() => {
  const API = 'https://script.google.com/macros/s/AKfycbyEd0F6HcXwn4bmjGXkBUdASvvH13924IESccYoN8W6ps3LvPefjOU8MsOZYEma2eaS6A/exec'; // 웹 앱 주소(2026-12-18 배포, 새 버전도 같은 주소)
  const K_KEY = 'trip-plan:key', K_BY = 'trip-plan:by', K_SYNCED = 'trip-plan:synced', K_DIRTY = 'trip-plan:dirty';
  const ls = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 공간 모자람 */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* 무시 */ } },
  };
  let synced = ls.get(K_SYNCED, {}); // key → 마지막으로 서버와 맞춘 json
  let dirty = ls.get(K_DIRTY, {});   // key → 이 기기에서 바꾼 시각(아직 못 보냄)
  let state = { status: 'off', msg: '', at: null }; // off | ok | busy | error
  let pushTimer = null, pulling = false, onApply = null, onStatus = null, isBusy = null, getNow = null;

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

  // 앱이 저장할 때마다 부름: 바뀐 조각을 dirty로 적고 잠시 뒤 보냄
  function changed(S) {
    if (!on()) return;
    const now = new Date().toISOString();
    const cur = toPieces(S);
    for (const [k, j] of Object.entries(cur)) if (synced[k] !== j) dirty[k] = now;
    for (const k of Object.keys(synced)) if (!(k in cur)) dirty[k] = now; // 지운 조각
    ls.set(K_DIRTY, dirty);
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => sync(getNow || S), 1200); // 앱이 S를 새로 바꿔 끼워도 지금 것을 보냄
  }

  async function call(action, extra) {
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ key: key(), action, by: ls.get(K_BY, '') }, extra || {})) });
    const j = await r.json();
    if (!j.ok) { const e = new Error(j.error || '오류'); e.badKey = /비밀번호/.test(j.error || ''); throw e; }
    return j;
  }

  // 보내고 받기. getS: 지금 상태를 돌려주는 함수(보내는 동안 바뀔 수 있어서)
  let again = false;
  async function sync(Sarg) {
    if (!on()) return;
    if (pulling) { again = true; return; } // 지금 맞추는 중이면 끝난 뒤 한 번 더
    if (isBusy && isBusy()) { clearTimeout(pushTimer); pushTimer = setTimeout(() => sync(Sarg), 2000); return; } // 고치기 창이 열려 있으면 닫힌 뒤에
    pulling = true; setStatus('busy', '맞추는 중…');
    try {
      const S = typeof Sarg === 'function' ? Sarg() : Sarg;
      const cur = toPieces(S);
      const sending = Object.keys(dirty).map((k) => ({ key: k, json: cur[k] || '', deleted: !(k in cur), updatedAt: dirty[k] }));
      const sentAt = { ...dirty };
      let res = null; const skipped = [];
      if (!sending.length) res = await call('pull');
      for (let i = 0; i < sending.length; i += 200) { // 한 번에 200조각씩
        res = await call('push', { pieces: sending.slice(i, i + 200) });
        skipped.push(...(res.skipped || []));
      }
      // 보낸 사이 다시 바뀐 것만 dirty로 남김. 서버가 형식·크기 때문에 못 받은 조각도 남겨 둔다(이 기기 것이 지워지지 않게)
      for (const [k, at] of Object.entries(sentAt)) if (dirty[k] === at && !skipped.includes(k)) delete dirty[k];
      ls.set(K_DIRTY, dirty);
      apply(res.pieces || []);
      if (skipped.length) setStatus('error', `시트에 못 올린 것 ${skipped.length}개(너무 크거나 형식이 달라요) — 이 기기엔 남아 있어요`);
      else setStatus('ok', sending.length ? `보냄 ${sending.length}` : '');
    } catch (e) {
      setStatus('error', e.badKey ? '비밀번호가 맞지 않아요' : '연결이 안 돼요 — 이 기기에 저장해 두고 나중에 보낼게요');
    } finally {
      pulling = false;
      if (again) { again = false; setTimeout(() => sync(getNow || Sarg), 300); }
    }
  }

  function apply(serverPieces, replace) {
    const server = {};
    for (const p of serverPieces) server[p.key] = p;
    if (!onApply) return;
    onApply((S) => {
      const cur = toPieces(S);
      const merged = {};
      const keys = new Set([...Object.keys(cur), ...Object.keys(server)]);
      for (const k of keys) {
        if (dirty[k]) { if (k in cur) merged[k] = cur[k]; continue; } // 아직 못 보낸 내 변경이 이김
        const sp = server[k];
        if (sp) { if (!sp.deleted && sp.json) merged[k] = sp.json; }
        else if (!replace && k in cur && !(k in synced)) merged[k] = cur[k]; // 서버에 없는 새 조각(곧 보냄). 처음 연결 땐 서버 것만
      }
      synced = {};
      for (const [k, sp] of Object.entries(server)) if (!sp.deleted && sp.json) synced[k] = sp.json;
      ls.set(K_SYNCED, synced);
      const next = fromPieces(merged, S);
      next.places = keepOrder(next.places, S.places);
      next.todos = keepOrder(next.todos, S.todos);
      return next;
    });
  }

  // 처음 연결: 서버가 비어 있으면 이 기기 내용을 올리고, 있으면 서버 것을 받는다
  async function connect(pw, by, getS) {
    if (!API) throw new Error('아직 같이 쓰기 주소가 없어요');
    ls.set(K_KEY, pw); ls.set(K_BY, by || '');
    let res;
    try { res = await call('pull'); } catch (e) { ls.del(K_KEY); throw e; }
    synced = {}; dirty = {};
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
    apply(res.pieces, true); setStatus('ok', '받았어요');
    return 'down';
  }
  function disconnect() { ls.del(K_KEY); ls.del(K_SYNCED); ls.del(K_DIRTY); synced = {}; dirty = {}; setStatus('off'); }

  let started = false;
  function start(getS, applyFn, statusFn, busyFn) {
    onApply = applyFn; onStatus = statusFn; isBusy = busyFn; getNow = getS;
    if (started) { sync(getS); return; }
    if (!on()) { setStatus('off'); return; }
    started = true;
    sync(getS);
    setInterval(() => { if (document.visibilityState === 'visible') sync(getS); }, 30000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(getS); });
    addEventListener('online', () => sync(getS));
  }
  const mapList = async (url) => (await call('maplist', { url })).list; // 구글 맵스 공유 목록(서버가 읽어 줌)
  return { mapList, start, changed, connect, disconnect, sync, on, hasApi: () => !!API, state: () => state, pending: () => Object.keys(dirty).length, by: () => ls.get(K_BY, '') };
})();
