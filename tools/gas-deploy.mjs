// 여행 수첩 백엔드(앱스 스크립트) 올리기·배포. 열쇠는 ~/claude-mcp/google-mcp/token-deploy.json(값은 출력하지 않음).
// 사용: node tools/gas-deploy.mjs check | push | create "설명" | deploy "설명"
//   push   : apps-script/Code.gs → 편집기 «코드», 매니페스트(웹 앱 설정) 맞춤
//   create : 처음 한 번 — 새 버전 + 새 웹 앱 배포(주소가 나옴, DEP에 적기)
//   deploy : 새 버전을 같은 배포(DEP)에 걸기(주소 그대로)
import fs from 'fs'; import os from 'os'; import path from 'path'; import { fileURLToPath } from 'url';
const SID = '1GODCgbndn4P4FO37m3iZpLqMI8PN_5T2u-Xcqvzjc25RTZY9_ElNqKZK';
const DEP = 'AKfycbyEd0F6HcXwn4bmjGXkBUdASvvH13924IESccYoN8W6ps3LvPefjOU8MsOZYEma2eaS6A'; // 2026-12-18 편집기에서 만든 첫 배포
const here = path.dirname(fileURLToPath(import.meta.url));
const [cmd = 'check', extra] = process.argv.slice(2);
const norm = (s) => s.replace(/\r\n/g, '\n').replace(/\n+$/, '') + '\n';
const local = norm(fs.readFileSync(path.join(here, '..', 'apps-script', 'Code.gs'), 'utf8'));
const MANIFEST = { timeZone: 'Asia/Seoul', exceptionLogging: 'STACKDRIVER', runtimeVersion: 'V8',
  oauthScopes: ['https://www.googleapis.com/auth/spreadsheets.currentonly', 'https://www.googleapis.com/auth/script.external_request'],
  webapp: { executeAs: 'USER_DEPLOYING', access: 'ANYONE_ANONYMOUS' } };
const tok = JSON.parse(fs.readFileSync(path.join(os.homedir(), 'claude-mcp', 'google-mcp', 'token-deploy.json'), 'utf8'));
const r = await fetch(tok.token_uri || 'https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ client_id: tok.client_id, client_secret: tok.client_secret, refresh_token: tok.refresh_token, grant_type: 'refresh_token' }) });
const at = (await r.json()).access_token; if (!at) { console.log('토큰 새로 받기 실패'); process.exit(1); }
const api = async (p, opt = {}) => {
  const x = await fetch('https://script.googleapis.com/v1/projects/' + SID + p, { ...opt, headers: { authorization: 'Bearer ' + at, 'content-type': 'application/json' } });
  const j = await x.json(); if (!x.ok) { console.log('오류', x.status, JSON.stringify(j).slice(0, 300)); process.exit(1); } return j;
};
const files = (await api('/content')).files || [];
console.log('편집기 파일:', files.map((f) => f.name + '/' + f.type).join(', '));
const code = files.find((f) => f.type === 'SERVER_JS' && f.name === '코드');
console.log('편집기 «코드» == 레포 Code.gs:', !!code && norm(code.source) === local);
if (cmd === 'push') {
  // 매니페스트는 편집기에 있는 것을 그대로 둔다(권한 범위가 바뀌면 다시 허락해야 해서). 없을 때만 MANIFEST.
  // push scopes: 권한 범위만 MANIFEST대로 바꿈 → 주인이 편집기에서 «권한허락»을 실행한 뒤에만 deploy(안 그러면 앱 전체가 멈춤)
  const out = files.filter((f) => !(f.type === 'SERVER_JS' && f.name === '코드'));
  if (!out.some((f) => f.name === 'appsscript')) out.push({ name: 'appsscript', type: 'JSON', source: JSON.stringify(MANIFEST, null, 2) });
  if (extra === 'scopes') { const m = out.find((f) => f.name === 'appsscript'); m.source = JSON.stringify({ ...JSON.parse(m.source), oauthScopes: MANIFEST.oauthScopes }, null, 2); console.log('권한 범위 바꿈'); }
  out.push({ name: '코드', type: 'SERVER_JS', source: local });
  await api('/content', { method: 'PUT', body: JSON.stringify({ files: out }) });
  console.log('올림: 코드');
} else if (cmd === 'create' || cmd === 'deploy') {
  if (!code || norm(code.source) !== local) { console.log('멈춤: push 먼저'); process.exit(1); }
  const v = (await api('/versions', { method: 'POST', body: JSON.stringify({ description: extra || '새 버전' }) })).versionNumber;
  let dep = DEP;
  if (cmd === 'create') {
    const d = await api('/deployments', { method: 'POST', body: JSON.stringify({ versionNumber: v, manifestFileName: 'appsscript', description: extra || '첫 배포' }) });
    dep = d.deploymentId;
    console.log('새 배포 ID:', dep, '→ tools/gas-deploy.mjs DEP, js/sync.js API에 적기');
  } else {
    if (!DEP) { console.log('멈춤: DEP가 비어 있음(create 먼저)'); process.exit(1); }
    await api('/deployments/' + DEP, { method: 'PUT', body: JSON.stringify({ deploymentConfig: { scriptId: SID, versionNumber: v, manifestFileName: 'appsscript', description: extra || '새 버전' } }) });
  }
  const url = `https://script.google.com/macros/s/${dep}/exec`;
  console.log('버전', v, '배포 주소', url);
  const g = await fetch(url); console.log('공개 확인(doGet):', (await g.text()).slice(0, 160));
}
