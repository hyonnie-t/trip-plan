# 노을 여행 수첩 (trip-plan)

## 무엇인지
둘이 같이 보는 여행 일정 앱. 날짜별 일정(오전·점심·오후·저녁·밤), 장소 카드(출처 포함), 할 일·예약할 곳, 위시리스트 사본.
**공개 레포다.** 실제 여행 날짜·숙소·항공·장소·이름은 코드에 넣지 않고 비밀번호 뒤 구글 시트에만 둔다(`js/seed.js`는 빈 틀).

## 구조
- `index.html` 뼈대(표지·탭·대화상자·알림·같이 쓰기 점 `#syncDot`)
- `css/app.css` 배색 «그림에서 뽑은 색»(표지 수채화 노을·바다·모래), 8pt 간격 토큰, 움직임(표지 약한 패럴랙스·탭 sticky·카드 스크롤 등장·대화상자 톡), `prefers-reduced-motion`에서 다 끔
- `js/seed.js` 빈 틀(`window.TRIP_SEED`). **개인 일정·예약 번호·PIN은 넣지 않는다**
- `js/sync.js` 같이 쓰기(`window.TripSync`) — 아래 «같이 쓰기»
- `js/app.js` 화면 전부. 이 기기 저장은 localStorage `trip-plan:v1`
- `apps-script/Code.gs` 백엔드 원본(시트에 붙은 앱스 스크립트)
- `tools/gas-deploy.mjs` 백엔드 올리기·새 버전 배포(`check | push | deploy "설명"`, 같은 배포 주소 유지). 열쇠는 `~/claude-mcp/google-mcp/token-deploy.json`(레포 밖)
- `images/cover-1200.jpg`, `icons/icon-*.png`

## 데이터
`{app:'trip-plan', v, trip:{제목,시작,끝,숙소,체크인,체크아웃,항공[]}, days:{날짜:{slots:{오전|점심|오후|저녁|밤:{memo, places:[장소id]}}}}, todos:[{id,text,note,done}], places:[{id,종류,이름,한줄,대략위치,운영,예약(필요|권장|불필요|확인 필요),예약완료,가격대,주의,출처[{이름,주소,메모}],검증,골라둠}], wish:{at,listId,lists,items}|null, updatedAt}`
- 일정 칸은 장소 **id만** 가진다. 장소를 지우면 일정에서도 뺀다(되돌리기 있음). `normalize()`도 없는 id를 걸러 낸다(다른 기기에서 지운 경우).
- `검증`은 조사 때 붙인 판단(«2곳 이상»/«1곳뿐»). 출처를 고치면 지우고 출처 개수로 다시 판단.
- 예약할 곳 = `isChosen`(⭐ 골라 둠 또는 일정에 들어감) + `needsBooking`(필요·권장) — 화면 세 곳이 같은 함수를 쓴다.

## 같이 쓰기 (2026-12-18, 집 찾기 앱과 같은 방식)
- 구글 시트 «여행 수첩 (백엔드)» `1m3LwVMN1JrVRno3PqYmgFcUZGcH7uxh2FrG9CfWhiOE`, 탭 «조각»(key·json·updatedAt·by·deleted). 스크립트 ID `1GODCgbndn4P4FO37m3iZpLqMI8PN_5T2u-Xcqvzjc25RTZY9_ElNqKZK`.
- 웹 앱 주소는 `js/sync.js`의 `API`(공개돼도 됨). 비밀번호는 스크립트 속성 `TRIP_KEY`에 주인이 넣는다 — 코드·레포·로그에 쓰지 않는다. 기기에선 localStorage `trip-plan:key`.
- 조각마다 나중에 저장한 쪽이 이긴다. 고치기 창이 열려 있으면 맞추기를 미룬다. 처음 연결 때 서버가 비어 있으면 이 기기 것을 올리고, 아니면 서버 것으로 바꾼다.
- Code.gs를 고치면 `node tools/gas-deploy.mjs push` → `deploy "설명"`(새 버전, 주소 그대로). 배포는 Claude가 해도 된다(2026-12-18 결정).

## 위시리스트와의 관계
- 원본은 위시리스트(https://hyonnie-t.github.io/wish_list/). 여기선 «열기» 링크와 백업 JSON(`app:'japan_shopping'`) 읽기 전용 사본만. 이름·목록·우선순위·산 것·필요없음만 가져온다.
- 여행 JSON(`app:'trip-plan'`)과 위시 JSON은 `app` 값으로 서로 거른다.

## 규칙
- 외부 라이브러리·CDN 없음. 정적 파일만. GitHub Pages(main 루트).
- 장소 조사: 로그인 없이 보는 공개 자료만, 광고·협찬 글 빼기, 서로 다른 출처 2곳 이상.
- 예약·결제는 앱도 Claude도 하지 않는다.
- 새로고침 단추(↻)를 늘 둔다. 화면 확인은 375 · 768 · 1280.
- 미리 보기: 교사업무 `.claude/launch.json`의 `trip-plan`(http-server 8931).

## 막히는 곳
- 같은 브라우저라도 주소(origin)가 다르면 localStorage가 따로다. 미리 보기(localhost)와 Pages는 따로 연결해야 한다.
