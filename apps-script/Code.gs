/**
 * 노을 여행 수첩 백엔드 (시트에 붙은 앱스 스크립트)
 * 시트 탭 «조각»: 한 줄 = 문서 조각 하나(trip / day:날짜 / place:id / todo:id / wish).
 * 비밀번호는 스크립트 속성 TRIP_KEY에 주인이 직접 넣는다(코드·레포에 넣지 않는다).
 * 배포: 웹 앱, 실행: 나, 액세스: 모든 사용자. 코드를 고치면 새 버전 → 같은 배포 주소 유지.
 * 겹치면 나중에 저장한 쪽이 이긴다(조각 단위). 지우기는 deleted=TRUE 표시만 한다.
 */
const VERSION = 4; // 2: 서버 시각, 조각별 오류 처리 / 3: 구글 맵스 공유 목록 읽기 / 4: 그새 바뀐 조각은 덮지 않고 stale로 돌려줌
const TAB = '조각';
const COLS = ['key', 'json', 'updatedAt', 'by', 'deleted'];
const MAX_JSON = 45000; // 시트 칸 하나 한도(5만 자)보다 작게

function doGet() { return out_({ ok: true, app: 'trip-plan', version: VERSION, hint: 'POST로 요청하세요' }); }

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    const saved = PropertiesService.getScriptProperties().getProperty('TRIP_KEY');
    if (!saved) return out_({ ok: false, error: '스크립트 속성 TRIP_KEY에 비밀번호를 넣어 주세요' });
    if (String(d.key || '') !== saved) { Utilities.sleep(800); return out_({ ok: false, error: '비밀번호가 맞지 않아요' }); }
    switch (d.action) {
      case 'pull': return out_(pull_());
      case 'push': return out_(withLock_(() => push_(d.pieces || [], String(d.by || '').slice(0, 20))));
      case 'maplist': return out_({ ok: true, list: mapList_(String(d.url || '')) });
    }
    return out_({ ok: false, error: '모르는 요청: ' + d.action });
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message || err) });
  }
}

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// 편집기에서 한 번 실행: «외부 서비스 연결» 권한을 허락하는 용도(구글 맵스 첫 화면만 열어 봄)
function 권한허락() { UrlFetchApp.fetch('https://www.google.com/maps', { muteHttpExceptions: true }); }

/* 구글 맵스 공유 목록 읽기. 공식 API가 아니라 구글이 모양을 바꾸면 멈출 수 있다(그때는 오류 글만 돌려줌) */
const LIST_ID = /(?:placelists\/list\/|!11m\d+!2s|!1m\d+!2s)([\w-]{16,60})/;
function listId_(url) {
  let u = url;
  for (let i = 0; i < 5; i++) {
    if (!/^https:\/\/(maps\.app\.goo\.gl|(www\.|maps\.)?google\.(com|co\.kr))\//.test(u)) break; // 구글 맵스 밖으로는 안 감
    let plain = u; try { plain = decodeURIComponent(u); } catch (e) { /* 그대로 */ }
    const m = plain.match(LIST_ID);
    if (m) return m[1];
    const h = UrlFetchApp.fetch(u, { followRedirects: false, muteHttpExceptions: true }).getAllHeaders();
    const next = h.Location || h.location;
    if (!next) break;
    u = String(next);
  }
  throw new Error('구글 맵스 공유 목록 링크가 아니에요');
}
function mapList_(url) {
  const id = listId_(url);
  const pb = '!1m1!1s' + id + '!2e2!3e2!4i500!16b1';
  const res = UrlFetchApp.fetch('https://www.google.com/maps/preview/entitylist/getlist?authuser=0&hl=ko&gl=kr&pb=' + encodeURIComponent(pb), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('목록을 못 읽었어요. 구글 맵스에서 «링크가 있는 사람»에게 공유돼 있는지 봐 주세요');
  return parseList_(res.getContentText('UTF-8'), id);
}
function parseList_(text, id) {
  let L; try { L = JSON.parse(text.slice(text.indexOf('[')))[0]; } catch (e) { L = null; }
  if (!Array.isArray(L) || typeof L[4] !== 'string' || (L[8] != null && !Array.isArray(L[8]))) throw new Error('목록을 못 읽었어요. 구글 맵스에서 목록이 «링크가 있는 사람»에게 공유돼 있는지 봐 주세요(그래도 안 되면 구글이 목록 모양을 바꾼 거예요).');
  const str = (v) => (typeof v === 'string' ? v : '');
  const items = (Array.isArray(L[8]) ? L[8] : []).map((x) => {
    const p = (x && x[1]) || [], at = p[5] || [], ids = p[6] || [];
    return { 이름: str(x && x[2]).slice(0, 60), 메모: str(x && x[3]).slice(0, 200), 주소: str(p[4]).slice(0, 200),
      lat: typeof at[2] === 'number' ? at[2] : null, lng: typeof at[3] === 'number' ? at[3] : null,
      cid: /^-?\d+$/.test(str(ids[1])) ? ids[1] : '', 담은이: str(((x && x[12]) || [])[0]).slice(0, 20) };
  }).filter((x) => x.이름);
  return { id: id, 이름: L[4], items: items };
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function sheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(TAB);
  if (!sh) sh = ss.insertSheet(TAB);
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('FMT_DONE') !== '1') { // 처음 한 번: 제목 줄과 글자 형식(날짜처럼 보이는 글자가 바뀌지 않게)
    sh.getRange(1, 1, 1, COLS.length).setValues([COLS]).setFontWeight('bold').setBackground('#FDE3CF');
    sh.setFrozenRows(1);
    sh.getRange(1, 1, sh.getMaxRows(), COLS.length).setNumberFormat('@');
    props.setProperty('FMT_DONE', '1');
  }
  return sh;
}

function rows_(sh) {
  const n = sh.getLastRow() - 1;
  if (n <= 0) return [];
  return sh.getRange(2, 1, n, COLS.length).getValues().map((r, i) => ({
    row: i + 2, key: String(r[0]), json: String(r[1]), updatedAt: String(r[2]), by: String(r[3]),
    deleted: r[4] === true || String(r[4]).toUpperCase() === 'TRUE',
  }));
}

function pull_() {
  const list = rows_(sheet_()).filter((r) => r.key).map((r) => ({ key: r.key, json: r.json, updatedAt: r.updatedAt, by: r.by, deleted: r.deleted }));
  return { ok: true, version: VERSION, pieces: list, at: new Date().toISOString() };
}

// pieces: [{key, json, deleted, seen?}] — seen(보내는 쪽이 마지막으로 본 시각)이 지금과 다르면 덮지 않는다. 없으면 나중에 도착한 쪽이 이긴다. 받지 못한 조각은 skipped로 돌려준다
function push_(pieces, by) {
  if (!Array.isArray(pieces) || pieces.length > 300) throw new Error('조각 수가 이상해요');
  const sh = sheet_();
  const have = {};
  rows_(sh).forEach((r) => { have[r.key] = r; });
  const skipped = [];
  const stale = [];
  const appends = [];
  // 시각은 서버가 찍는다(두 폰 시계가 달라도 «나중에 도착한 쪽이 이김»이 어긋나지 않게)
  const at = new Date().toISOString();
  pieces.forEach((p) => {
    const key = String((p && p.key) || '');
    try {
      if (!/^(trip|wish|day:\d{4}-\d{2}-\d{2}|place:[\w-]{1,40}|todo:[\w-]{1,40})$/.test(key)) throw new Error('키');
      const json = p.deleted ? '' : String(p.json || '');
      if (json.length > MAX_JSON) throw new Error('크기');
      if (json) JSON.parse(json); // 깨진 JSON은 받지 않음
      const row = [key, json, at, by, p.deleted ? 'TRUE' : 'FALSE'];
      const old = have[key];
      if (old && typeof p.seen === 'string' && p.seen !== old.updatedAt) { stale.push(key); return; } // 상대가 먼저 바꿈: 앱이 다시 받아 합친 뒤 보냄(옛 앱은 seen이 없어 전처럼)
      if (old) sh.getRange(old.row, 1, 1, COLS.length).setNumberFormat('@').setValues([row]);
      else { appends.push(row); have[key] = { row: -1 }; }
    } catch (err) { skipped.push(key); } // 한 조각이 이상해도 나머지는 저장
  });
  if (appends.length) sh.getRange(sh.getLastRow() + 1, 1, appends.length, COLS.length).setNumberFormat('@').setValues(appends);
  return Object.assign(pull_(), { skipped: skipped, stale: stale });
}
