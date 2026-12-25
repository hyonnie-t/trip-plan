/* 구글 맵스 공유 목록: 링크는 S.trip.지도목록(둘이 같이 씀), 읽은 내용은 이 기기에만 잠깐 둔다.
   읽기만 한다 — 목록에 더하고 빼는 건 구글 맵스에서. */
'use strict';
window.MapList = (() => {
  const K = 'trip-plan:maplist';
  let data = null; // {url, at, list:{이름, items[]}}
  try { data = JSON.parse(localStorage.getItem(K)); } catch { /* 없음 */ }
  let busy = false, again = null, err = '', errUrl = '', tried = 0, triedUrl = '', sel = '';
  const list = (url) => (data && data.url === url && data.list ? data.list : null);
  const idOf = (x) => x.cid || `${x.이름}|${x.lat}`;
  const cid = (x) => { try { return BigInt.asUintN(64, BigInt(x.cid)).toString(); } catch { return ''; } };
  const linkOf = (x) => (x.cid && cid(x) ? `https://maps.google.com/?cid=${cid(x)}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(x.이름 + ' ' + x.주소)}`);
  const embedOf = (x) => `https://www.google.com/maps?q=${encodeURIComponent([x.이름, x.주소].filter(Boolean).join(', '))}&hl=ko&z=15&output=embed`;
  const errOf = (url) => (errUrl === url ? err : ''); // 오류 글은 그 링크 것만
  // 1분 안에 읽었으면 다시 안 읽음(force면 바로). 바뀐 게 있을 때만 done을 부름
  async function load(url, done, force) {
    if (!url || !TripSync.on()) { if (force) done(); return; }
    if (busy) { if (force || triedUrl !== url) again = [url, done, force]; return; } // 읽는 중에 눌렀거나 목록이 바뀌었으면 끝난 뒤 한 번 더
    if (!force && triedUrl === url && Date.now() - tried < 60000) return;
    busy = true; tried = Date.now(); triedUrl = url;
    const was = JSON.stringify([list(url), errOf(url)]);
    try {
      const got = await TripSync.mapList(url);
      if (!got || !Array.isArray(got.items)) throw new Error('목록을 못 읽었어요');
      data = { url, at: new Date().toISOString(), list: got }; err = ''; errUrl = url;
      try { localStorage.setItem(K, JSON.stringify(data)); } catch { /* 공간 모자람 */ }
    } catch (e) { errUrl = url; err = /모르는 요청/.test(e.message) ? '목록 읽기를 아직 켜는 중이에요.' : /fetch|network|load failed/i.test(e.message) ? '인터넷 연결이 안 돼요.' : e.message; }
    busy = false;
    if (again) { const a = again; again = null; load(...a); return; }
    if (force || was !== JSON.stringify([list(url), errOf(url)])) done();
  }
  return { load, list, idOf, linkOf, embedOf, err: errOf, sel: () => sel, select: (id) => { sel = id; } };
})();
