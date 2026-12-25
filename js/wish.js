/* 위시리스트 연동: 위시리스트 앱의 구글 시트(앱스 스크립트 웹 앱)에서 «고른 목록»만 읽어 오고(pull), 살 것 하나를 고치면 그 줄만 올린다(push).
   주소·비밀번호는 코드에 없다 — 연결한 기기의 localStorage에만 있고, 같이 쓰기 시트·내보내기 파일에 들어가지 않는다. */
'use strict';
window.WishLink = (() => {
  const K = 'trip-plan:wish-link'; // {url, key, picks:[목록 id], src:이 연동의 표시, checked}
  const read = () => { try { return JSON.parse(localStorage.getItem(K)) || null; } catch { return null; } };
  const write = (v) => { try { if (v) localStorage.setItem(K, JSON.stringify(v)); else localStorage.removeItem(K); } catch { /* 공간 모자람 */ } };
  const V = 2; // 사본 모양(2: 엔·어디·개수). 낮은 사본은 새로 받기 전엔 못 고침
  const okUrl = (u) => /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(String(u || '').trim());

  // 같은 브라우저에서 위시리스트를 연결해 두었으면 그 주소·비밀번호를 씀. 저장소가 없으면 새로 만들지 않는다
  function fromSameBrowser() {
    return new Promise((res) => {
      let r; try { r = indexedDB.open('japan_shopping'); } catch { return res(null); }
      r.onupgradeneeded = () => r.transaction.abort();
      r.onerror = (e) => { e.preventDefault(); res(null); };
      r.onsuccess = () => {
        const db = r.result;
        const done = (v) => { db.close(); res(v); };
        if (!db.objectStoreNames.contains('meta')) return done(null);
        const tx = db.transaction('meta'), s = tx.objectStore('meta');
        const u = s.get('syncUrl'), k = s.get('syncKey');
        tx.oncomplete = () => done(okUrl(u.result) && k.result ? { url: u.result.trim(), key: String(k.result) } : null);
        tx.onerror = () => done(null);
      };
    });
  }

  async function call(url, body) {
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 60000);
    let j;
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: ac.signal });
      j = await r.json();
    } catch (e) {
      throw new Error(e.name === 'AbortError' ? '위시리스트 시트가 1분 동안 답이 없어요' : '위시리스트에 연결이 안 돼요. 인터넷과 주소를 확인해 주세요');
    } finally { clearTimeout(t); }
    if (!j.ok) throw new Error(/비밀번호/.test(j.error || '') ? '비밀번호가 맞지 않아요' : '위시리스트 시트가 오류를 돌려줬어요');
    return j;
  }
  const raw = (url, key, since) => call(url, { action: 'pull', key, since: since || 0 });
  const pull = async (url, key) => { const j = await raw(url, key); return convert((j.settings || {}).목록들, j.products); };
  // 상품 한 줄 올리기. 시트는 updatedAt이 늦은 쪽을 남기고, 같은 id를 다시 올려도 한 줄이다
  async function put(url, key, product) {
    try { await call(url, { action: 'push', key, products: [product], photos: [] }); }
    catch (e) { throw new Error(/비밀번호/.test(e.message) ? e.message : '저장됐는지 확인이 안 돼요. 닫고 «지금 가져오기»로 확인하거나 한 번 더 저장해 주세요'); }
  }
  // 새 상품의 빈 틀 — 위시리스트 앱의 blank()와 같은 모양(그쪽이 바뀌면 같이 고침)
  const blank = (id, list) => ({ id, 목록: list.id, 링크: '', 이름_한글: '', 이름_일본어: '', 읽는법: '', 브랜드_한글: '', 브랜드_일본어: '', 대분류: list.엔 ? '뷰티' : '기타', 세부분류: '',
    용량_수량: '', 색상_호수: [], 특징: { 한줄: '', 장점: [], 주의점: '' }, 추천이유_출처: [], 엔화_세금별도: null, 엔화_세금포함: null, 세율: 0.1, 한국가격: { 금액: null, 어디: '' },
    판매처: [], 매장내위치: '', 면세: { 가능: null, 메모: '' }, 헷갈리는제품: [], 목표개수: 1, 우선순위: '있으면 살 것', 선물대상: '',
    구입: { 완료: false, 가격: null, 개수: null, 산곳: '', 날짜: '' }, 메모: '', 확인필요: [], 필요없음: '', deleted: false });

  // 위시리스트 앱의 estPrice와 같은 계산(엔화는 세금 포함·판매처 값 가운데 가장 비싼 값)
  function price(x, 엔) {
    if (!엔) return (x.한국가격 || {}).금액;
    const c = (Array.isArray(x.판매처) ? x.판매처 : []).map((s) => +(s && s.가격) || 0);
    if (x.엔화_세금포함) c.push(x.엔화_세금포함);
    else if (x.엔화_세금별도) c.push(x.엔화_세금별도 * (1 + (x.세율 ?? 0.1)));
    return Math.max(0, ...c);
  }

  // 시트 응답과 백업 파일이 같은 모양이라 둘 다 여기로. 메모·선물 대상 같은 개인 칸은 가져오지 않는다
  function convert(rawLists, products) {
    const lists = (Array.isArray(rawLists) ? rawLists : []).filter((l) => l && l.id).map((l) => ({ id: String(l.id), 이름: String(l.이름 || l.id), 엔: l.통화 === 'JPY' }));
    if (!lists.length) throw new Error('위시리스트에 목록이 없어요');
    const by = new Map(lists.map((l) => [l.id, l]));
    const items = (Array.isArray(products) ? products : []).filter((x) => x && !x.deleted && (!x.목록 || by.has(String(x.목록)))).map((x) => {
      const l = by.get(String(x.목록)) || lists[0]; // 목록 칸이 비면 첫 목록(위시리스트와 같음). 모르는 목록 상품은 위에서 뺌: 안 고른 목록 것이 섞이지 않게
      const n = price(x, l.엔);
      const o = { id: String(x.id || ''), 이름: String(x.이름_한글 || x.이름_일본어 || '이름 없음'), 목록: l.id, 우선순위: String(x.우선순위 || ''), 산것: !!(x.구입 && x.구입.완료), 필요없음: !!x.필요없음 };
      if (x.브랜드_한글) o.브랜드 = String(x.브랜드_한글);
      if (n > 0) o.값 = (l.엔 ? '¥' : '₩') + Math.round(n).toLocaleString('ko-KR');
      const 어디 = l.엔 ? '' : String((x.한국가격 || {}).어디 || '').replace(/\s*[(（][^)）]*[)）]?/g, '').trim(); // 괄호 속은 개인 메모일 수 있어 상대에게 안 보냄
      if (어디) o.어디 = 어디;
      if (x.목표개수 > 1) o.개수 = +x.목표개수;
      if (/^https?:\/\//i.test(x.링크 || '')) o.링크 = String(x.링크);
      return o;
    });
    return { lists: lists.map(({ id, 이름, 엔 }) => (엔 ? { id, 이름, 엔 } : { id, 이름 })), items };
  }

  // 고른 목록만 남긴 사본. 시트 칸 한도(4만 5천 자)에 가까우면 링크부터 뺀다
  function pickOnly(data, picks, src) {
    const lists = data.lists.filter((l) => picks.includes(l.id));
    if (!lists.length) return null;
    const ids = new Set(lists.map((l) => l.id));
    const w = { v: V, src: src || '', at: new Date().toISOString(), lists, items: data.items.filter((x) => ids.has(x.목록)), listId: lists[0].id }; // listId는 옛 판 앱용. 지금 보는 목록은 기기마다 따로 기억
    if (JSON.stringify(w).length > 44000) w.items = w.items.map(({ 링크, ...x }) => x);
    return w;
  }
  const same = (a, b) => !!a && !!b && JSON.stringify([a.v, a.src, a.lists, a.items]) === JSON.stringify([b.v, b.src, b.lists, b.items]);

  return { V, read, write, okUrl, fromSameBrowser, raw, pull, put, blank, convert, pickOnly, same };
})();
