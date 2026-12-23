# 코드 메모 — 내 공간·용사키우기 새 기능 작업용 (2026-12-23 조사)

설계: `docs/2026-12-23-hero-room-new-features.md`. 이 메모는 조사한 사실만 적는다. 줄 번호는 조사한 날 기준이라 어긋날 수 있다.

## 반드시 지킬 것

- 화면 글은 모두 한국어. 사이트 제목·설명·큰 제목에 '게임'을 쓰지 않는다.
- 빌드 대상은 `es2019`(옛 태블릿). `.at(`, `replaceAll`, `structuredClone`, `Object.hasOwn`, `findLast`, `toSorted` 를 쓰지 않는다.
- 새 의존성을 넣지 않는다.
- 디자인은 지금 것을 그대로 따른다. 화면 테마가 다섯 가지라 색을 직접 쓰지 말고 주변 코드가 쓰는 클래스·토큰을 그대로 쓴다. 이모지 아이콘, 보라·무지개 그라데이션, 유리 효과를 새로 넣지 않는다. 아이콘은 `Icon` 컴포넌트를 쓴다.
- 학생 메뉴(`StudentLayout.jsx` 의 `NAV`, 14칸)를 늘리지 않는다.
- 커밋·푸시는 하지 않는다. 파일만 고친다.
- 파일은 CRLF 다. 줄 끝을 바꾸지 않는다.
- 서버 코드는 없다. `firebase/firestore` 는 vite alias 로 `src/lib/postgres-firestore.js`(홈서버 문서 API 어댑터)다.

## 자료 어댑터에서 조심할 것

- `runTransaction` 은 409 면 최대 20번 다시 실행한다. 거래 함수 안에서 주사위를 굴리면 재시도 때 다시 굴러간다. 주사위는 거래 밖에서 굴린다.
- `tx.get` 은 문서·컬렉션·쿼리 모두 된다. 읽은 문서는 모두 버전 검사 대상이다.
- `increment` 를 새로 만드는 객체 안에 넣으면 글자 그대로 저장된다. 거래에서 읽은 값으로 완성한 객체를 쓰거나 `'a.b'` 점 표기를 쓴다.
- `updateDoc(ref, {room: {...}})` 처럼 객체를 통째로 쓰면 빠진 키가 지워진다. 한 칸만 고칠 때는 `'room.2-3'` 점 표기를 쓴다.
- 조회는 컬렉션 이름만 서버로 가고 `where`·`limit` 은 브라우저에서 거른다. 문서가 계속 쌓이는 컬렉션을 만들지 않는다.
- 실시간은 학급마다 웹소켓 하나. 학급 문서를 고치면 반 전체 화면에 전달된다.
- 공용 도우미: `src/lib/studentState.js` 의 `studentData(snap)`, `cashOf(student)`, `roundCash(n)`, `DAY_CHANGED`, `isActiveStudent`. 잠깐 뜨는 안내는 `src/lib/useFlash.js`.

## 학생 문서 `classes/{id}/students/{sid}`

`pin, name, cash, deposit, depositLastAt, avatar{base,hat,face,acc}, inventory[], walking[], roomLikes[], jobId…, holdings`
공간 8개(`room, garden, classroom, cafe, largeRoom, largeGarden, largeClassroom, largeCafe`): 값은 `{"행-열": {id, rot}}`. `spaceUnlocks{id:true}`, `roomSkin{wall,floor}`.
`rpg{character, pet, name, nameChangeCount, owned[], equipment{slot:id}, enhancements{id:{level,invested,attempts,specialAbility}}, bossProgress{level:damage}, clearedLevel, battleDate, battleCount, lastBattle, shop{date,refreshes}}`
`heroDuel{date,count,last}`, `guestbookRewards{date,count,hostIds,lastReward,updatedAt}`, `archivedAt`.

- `normalizeHero`(`src/lib/hero.js`:400)는 모르는 `rpg` 필드를 지키므로 `rpg` 바로 아래에 새 필드를 둬도 된다.
- `rpg.shop` 은 새로고침 때 `{date, refreshes}` 로 통째로 덮어쓴다(`HeroShopPage.jsx`:134). 여기에 새 값을 넣지 않는다.
- `rpg.enhancements` 는 환불하면 그 아이템 칸이 지워진다.

## 학급 문서 `classes/{id}`

`name, code, currency, salary, …이율, heroBattleLimit, heroWinReward, heroLoseReward, priceInflationMode/Value, taxRate…, economyEvents, seatLayout, bossRaidLevel, bossRaidHp, bossRaidActiveBoss, bossRaidDateKey, bossRaidComplete, bossRaidLastDefeatedDate, bossRaidRewardPool(읽기만)`

- 설정 폼(`TeacherDashboard.jsx` SettingsTab 1821~, 저장 1863~1880)은 학급이 바뀔 때만 초기화되고 저장할 때 모든 칸을 덮어쓴다. 새 설정은 이 폼에 넣지 말고 항목마다 `updateDoc` 으로 바로 저장한다.

## 용사키우기

- 경로: `/student/hero`(HeroPage), `/hero/shop`, `/hero/duel`, `/hero/raid`. 무거운 화면은 `src/lazyPages.js` 에 등록한다. route 는 `src/App.jsx`:65-88.
- `HeroPage.jsx` 전투(164~296): 날짜 확인 → 기본 횟수를 다 썼으면 비용 확인 → `charge` 280ms → `attack` 거래 → `battleFx` 저장 → `win`/`lose` 2.8초 → `idle`.
  - 승패 주사위는 거래 밖(184)에서 굴리고 208에서 `roll < chance`.
  - 거래는 학생 `cash`, `rpg` 전체를 쓴다. 학급 설정은 `getDoc`(191)으로 읽는다.
  - 보스(10단계마다)는 이긴 판만 피해가 `bossProgress[단계]` 에 쌓이고 HP 를 다 깎아야 단계가 오른다. 처치한 판에만 승리 보상.
  - 하루 한도 계산이 화면(39~42)과 거래(191~200) 두 곳에 있다.
  - 화면 순서(298~457): 제목·상점 단추 → 안내문 → 프로필 카드와 장착 장비 → 전투장 → 다음 몬스터 카드(전투 단추) → 마지막 전투 → 강화 창.
- `HeroBattleArena.jsx`: props `hero, power, monster, phase, chance, bossDamage, battleFx`. phase `idle, charge, attack, win, lose`.
- 아이템: 캐릭터 2, 장비 6부위×20단계=120, 펫 20. 필드 `id, slot, level, rarity, visualKey, name, visual, price, power, specialStats[{key,label,value}]`. special key: `battleChance, battlePower, bossDamage, bossCritChance, critDamage`.
- 계산: `heroItemPower`(373) = power + 강화×2 + (10강이면 10). `heroPower`(467) = 캐릭터+장비 6칸+펫. `heroBattlePower`(482) = floor(heroPower × (1 + battlePower합/100)). 승률(562~573) = 내 힘/(내 힘+상대 힘) + battleChance/100.
- 그림: 장비 아이콘·펫·몬스터는 SVG(`HeroItemVisual.jsx`, `MonsterVisual.jsx`), 캐릭터와 입은 모습은 webp(`heroLoadoutArt.js`), 네온 폭스 펫만 webp. `HeroPetVisual` 은 `size` 와 `item.level`(13부터 고리, 17부터 위쪽 장식)로 모습이 달라진다.
- `HeroShopPage.jsx`: 보기 `shop, catalog, inventory`(주소 `?view=`). 구매(80~111)는 오늘 상점 목록에 있는지 검사한다. 환불(166~209)은 `floor((값+강화비)×0.5)`, 장착 중이면 막힌다.
- `HeroDuelPage.jsx`: 학급 학생 전체 구독, 전투력 순위 위아래 2명씩만 도전. 내 문서의 `heroDuel`, `cash` 만 쓴다.
- 보스레이드(`BossRaidPage.jsx`, `src/lib/bossRaid.js`): `classes/{id}/bossRaids/{날짜}` + `participants/{sid}`. 공격 하루 1회, 피해 = `min(heroBattlePower, 남은 HP)`. 공격마다 레이드 문서와 학급 문서를 같이 고친다. 이 화면의 기여도 이어 가기 로직은 12-23 에 고친 것이니 건드리지 않는다.
- 선생님의 단계 초기화: `TeacherDashboard.jsx`:543 근처.

## 내 공간

- `RoomPage.jsx`: 공간 탭 8개(527~547), 3D 장면과 회전·회수 막대(559~591), 아래 탭 `inv/avatar/shop`(594~607). 상점 분류 `CATS`(27~39), 목록은 `ITEMS` 를 슬롯으로 거른 것(907).
  - `purchaseSpace`(125), `buyItem`(167), `buySet`(216), `onPlace`(262), `rotateSelected`(294), `pickupSelected`(317), `toggleWalking`(362), `refundItem`(377).
  - 구매 3종은 세금을 `taxLedger` 에 더한다. 환불은 값의 50%.
- `src/lib/items.js`: `ITEMS` 313개, 항목 `id, slot, model, emoji, name, price, colors{a,b}`. `I(...)` 한 줄로 추가. `FOOTPRINT`(모델별 칸 크기), `LIGHT_SPEC`, `SETS` 9개. 기본 공간 8×6, 넓은 공간 16×12. `canPlaceAt`(517). 여러 개 살 수 있는 슬롯은 room·garden·class·cafe·light.
- 3D: 모두 코드 도형(`src/three/prims.jsx` 의 `B, Cy, Sp, Co, To`). 새 가구는 `src/three/models.jsx` 에 `function 이름({a, b})` 를 만들고 `MODELS` 에 등록, `items.js` 에 `I(...)`. 1칸=1유닛, 바닥 y=0. `trophy` 모델(529)과 `vegpatch`(텃밭, 641, 2×1)가 이미 있다.
- `RoomScene.jsx`: 바닥 클릭(310~322), 가구 클릭(428~433), 돌아다니는 친구·펫 `Wanderer`(`Character3D.jsx`:359), 진짜 광원은 4개까지. dpr 1~1.5.
- 작은 그림(`Thumbs.jsx`)은 화면 밖 캔버스 하나로 그린다. 3D 캔버스를 여러 개 나란히 띄우면 무겁다.
- `VisitPage.jsx`: 목록(32~46), 방문 시 친구 문서와 방명록 최근 30개 구독, 좋아요(66~76, 친구 문서의 `roomLikes`), 방명록(78~141: 하루 첫 글 +2, 이후 +1, 하루 5회, 같은 친구 하루 한 번). 빈 공간이면 장면이 안 뜬다(244). `RoomScene` 에 `onPlace`·`onSelectFurniture` 를 안 넘겨 읽기 전용이 된다.

## 선생님 화면

- `src/pages/teacher/TeacherDashboard.jsx`: 탭 배열 207~221, 렌더링 305~326. 탭 id `students, showcase, shop, alerts, stocks, missions, jobs, fund, lottery, seats, reports, recovery, settings`.
- 이벤트 단추의 본보기: `EconomyEventsPanel.jsx`(trigger 31, clear 116).
- 미션 승인: `MissionsTab.jsx` `approveSubmission`(129~157). 한 거래에서 cash 를 더하고 제출 문서를 `approved` 로 바꾼다.
- 예금 넣기: `BankPage.jsx`:169~190(`cash, deposit, depositLastAt` 만 바꾼다).
- 투표의 본보기: `ClassPage.jsx`:61(`votes.{sid}`).
- 주·월 키: `periodKeys()`(`src/lib/util.js`:20). 날짜 키: `heroDateKey()`(`hero.js`:385).

## 미리보기와 시험

- 주소가 `/preview/…` 면 서버 대신 `src/demo/backend.js` 의 가짜 저장소를 쓴다. 가짜 학급은 `src/demo/seed.js`(`classes/demo`, 학생 `s1`~`s8`). 지금 학생들은 가구와 용사 자료가 비어 있다.
- 기능 안내 글: `src/components/FeatureGuideModal.jsx` 의 `GUIDE_CONTENT`. 튜토리얼 단계: `src/demo/Tour.jsx` 의 `STEPS`.
- 시험: `node dev/money.test.mjs`, `node dev/adapter.test.mjs`, `node dev/demo.test.mjs`, `node src/lib/heroLoadoutAssets.test.js`, `npm run build`. `hero.js` 는 그림 파일을 import 하므로 node 시험은 `dev/money.test.mjs` 처럼 `registerHooks` 로 그림 import 를 건너뛴 뒤 동적 import 한다.
- 로컬 미리보기 서버: vite 5188(`--mode mock`), 가짜 API 3100. 이미 켜져 있으니 끄지 않는다.
