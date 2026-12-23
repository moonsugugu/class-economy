// 첫 화면 「미리보기」 확인 — node dev/demo.test.mjs
// 주소가 /preview/… 일 때 어댑터가 서버 대신 브라우저 안 가짜 저장소로 가는지,
// 가짜 학급이 화면에 필요한 모양으로 들어 있는지 본다.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
// hero.js 는 그림 파일을 import 한다. node 에서는 빈 주소로 바꿔 읽는다. Node 22.15 이상.
registerHooks({
  load: (url, context, next) => (/\.(webp|png|jpe?g|svg)$/.test(url)
    ? { format: 'module', source: 'export default ""', shortCircuit: true }
    : next(url, context)),
});
globalThis.location = { hostname: 'economy.moonsunezip.com', pathname: '/preview/teacher' };
globalThis.fetch = () => { throw new Error('미리보기가 서버로 요청을 보냈어요'); };
globalThis.WebSocket = class { constructor() { throw new Error('미리보기가 실시간 연결을 열었어요'); } };
const { DEMO, DEMO_CLASS_ID, DEMO_STUDENT_ID, DEMO_TEACHER } = await import('../src/lib/demo.js');
const fs = await import('../src/lib/postgres-firestore.js');
const { doc, collection, query, where, onSnapshot, getDocs, updateDoc, runTransaction, increment, writeBatch } = fs;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, label) => { for (let i = 0; i < 100; i++) { if (fn()) return; await sleep(10); } assert.fail(`시간 안에 안 됨: ${label}`); };
let n = 0; const ok = (label) => console.log(`  통과 ${++n}. ${label}`);

assert.equal(DEMO, true);
const C = ['classes', DEMO_CLASS_ID];

// 1. 선생님 화면이 처음 하는 일: 내 학급 목록
let classes = null;
const stopClasses = onSnapshot(query(collection({}, 'classes'), where('teacherUid', '==', DEMO_TEACHER.uid)), (s) => { classes = s.docs.map((d) => d.data()); });
await until(() => classes, '학급 목록');
assert.equal(classes.length, 1);
assert.equal(classes[0].code.length, 6);
ok(`가짜 학급 하나가 보임 (${classes[0].name})`);

// 2. 학생·시장·알림이 화면에 필요한 모양으로 있다
const students = (await getDocs(collection({}, ...C, 'students'))).docs.map((d) => ({ id: d.id, ...d.data() }));
assert.equal(students.length, 8);
for (const s of students) assert.ok(Number.isInteger(s.cash) && s.avatar && Array.isArray(s.inventory) && s.holdings, `학생 모양: ${s.name}`);
const market = (await fs.getDoc(doc({}, ...C, 'market', 'main'))).data();
assert.ok(market.stocks.length > 10 && market.stocks.every((s) => s.history.length > 1), '주식 그래프용 기록');
for (const s of students) for (const symbol of Object.keys(s.holdings)) assert.ok(market.stocks.some((k) => k.symbol === symbol), `없는 종목을 가진 학생: ${s.name} ${symbol}`);
const jobs = (await getDocs(collection({}, ...C, 'jobs'))).docs.map((d) => ({ id: d.id, ...d.data() }));
for (const s of students.filter((x) => x.jobId)) assert.ok(jobs.find((j) => j.id === s.jobId).holders.includes(s.id), `직업 명단과 학생이 어긋남: ${s.name}`);
assert.equal((await getDocs(query(collection({}, ...C, 'purchases'), where('status', '==', 'pending')))).size, 2);
const mission = (await getDocs(collection({}, ...C, 'missions'))).docs[0].data();
assert.ok(mission.deadlineAt > Date.now(), '미션이 아직 진행 중');
ok('학생 8명·주식·직업·알림·미션이 맞물려 있음');

// 2-1. 심어 둔 용사·가구가 모두 실제로 있는 아이템이고 제자리에 놓인다
const { HERO_ITEM_MAP, battleChance, heroBattlePower, monsterForLevel } = await import('../src/lib/hero.js');
const { ITEM_MAP, canPlaceAt } = await import('../src/lib/items.js');
const { claimableRecordCount, recordList } = await import('../src/lib/records.js');
const heroes = students.filter((s) => s.rpg);
assert.deepEqual(heroes.map((s) => s.id).sort(), ['s1', 's2', 's3', 's6']);
assert.equal(new Set(heroes.map((s) => s.rpg.clearedLevel)).size, 4);
for (const { name, rpg } of heroes) {
  for (const id of rpg.owned) assert.ok(HERO_ITEM_MAP[id], `없는 용사 아이템: ${name} ${id}`);
  for (const [slot, id] of Object.entries(rpg.equipment)) assert.equal(HERO_ITEM_MAP[id].slot, slot, `장비 칸이 다름: ${name} ${id}`);
  const chance = battleChance(heroBattlePower(rpg), monsterForLevel(rpg.clearedLevel + 1).power);
  assert.ok(chance > 0.3 && chance < 0.7, `승률이 한쪽으로 쏠림: ${name} ${chance}`);
}
const hana = students.find((s) => s.id === DEMO_STUDENT_ID);
for (const s of students) {
  const bag = [...s.inventory];
  for (const map of [s.room, s.garden]) {
    for (const [key, { id, rot }] of Object.entries(map)) {
      assert.ok(ITEM_MAP[id] && canPlaceAt(map, key, ITEM_MAP[id], rot, key), `없거나 겹치거나 벗어난 가구: ${s.name} ${key} ${id}`);
      assert.ok(bag.includes(id), `보관함에 없는 가구: ${s.name} ${id}`);
      bag.splice(bag.indexOf(id), 1);
    }
  }
}
assert.equal(hana.rpg.tickets, 2);
assert.equal(recordList(hana).find((r) => r.id === 'win50').current, 49);
assert.equal(claimableRecordCount(hana), 2);
const { petCareOf, petStage } = await import('../src/lib/heroPet.js');
const { habitKnown } = await import('../src/lib/heroFight.js');
assert.equal(petStage(petCareOf(hana.rpg).xp).name, '자람');
assert.equal(habitKnown(hana.rpg, monsterForLevel(1)), true);
assert.equal(habitKnown(hana.rpg, monsterForLevel(13)), false);
ok(`용사 ${heroes.length}명·가구 ${Object.keys(hana.room).length}개가 실제 아이템으로 들어 있음`);

// 2-2. 정원의 작물과 꾸미기 대회
const { canBeHelped, cropReady, gardenPlots, growingCrops } = await import('../src/lib/garden.js');
const { periodKeys } = await import('../src/lib/util.js');
assert.equal(gardenPlots(hana).length, 3);
assert.deepEqual(growingCrops(hana).map((crop) => [crop.seed, cropReady(crop)]), [['tomato', true], ['pumpkin', false]]);
assert.equal(canBeHelped(students.find((s) => s.id === 's3'), periodKeys().d), true);
assert.equal(classes[0].decoContest.status, 'voting');
assert.equal(classes[0].decoContest.weekKey, periodKeys().w);
const entries = (await getDocs(collection({}, ...C, 'decoEntries'))).docs;
assert.deepEqual(entries.map((d) => d.id), ['s2', 's3', 's6']);
for (const d of entries) assert.deepEqual(d.data().map, students.find((s) => s.id === d.id).room);
ok('텃밭 3개·이번 주 대회 출품작 3개가 들어 있음');

// 2-3. 모둠·모둠 보스·소환 보스·우리 반 공간
const { attackedToday, currentSummonRaid, currentTeamRaid, raidAttackers, raidHpPercent, teamMembers, teamOf } = await import('../src/lib/teamRaid.js');
const { classSpaceCount, classSpaceGoal, donatableItems, myClassSpaceCount } = await import('../src/lib/classSpace.js');
const { cellsOf } = await import('../src/lib/items.js');
const todayKey = periodKeys().d;
const rowsOf = async (name, key) => (await getDocs(collection({}, ...C, name))).docs.map((d) => ({ ...d.data(), [key]: d.id }));
assert.deepEqual(classes[0].teams.map((team) => teamMembers(students, team.id).length), [4, 4]);
const teamRaids = await rowsOf('teamRaids', 'id');
const summons = await rowsOf('summonRaids', 'id');
assert.deepEqual(summons.map((raid) => raid.id), [todayKey]);
const myRaid = currentTeamRaid(teamRaids.find((raid) => raid.id === teamOf(classes[0], hana).id), periodKeys().w);
for (const raid of [myRaid, currentSummonRaid(summons[0], todayKey)]) {
  assert.ok(raidHpPercent(raid) > 0 && raidHpPercent(raid) < 100, '보스가 조금 깎여 있다');
  assert.equal(raidAttackers(raid).length, 1);
  assert.equal(attackedToday(raid, DEMO_STUDENT_ID, todayKey), false);
}
const space = await rowsOf('classSpace', 'cell');
assert.equal(classSpaceCount(space), 4);
assert.equal(myClassSpaceCount(space, DEMO_STUDENT_ID), 1);
const covered = space.filter((e) => e.id).flatMap((e) => cellsOf(e.cell, ITEM_MAP[e.id], e.rot).map((cell) => [cell, e.cell]));
assert.equal(covered.length, space.length); // 덮는 칸마다 문서가 하나씩
assert.ok(space.some((e) => e.part), '여러 칸을 덮는 가구');
for (const [cell, first] of covered) assert.ok(cell === first || space.find((e) => e.cell === cell).part === first, `덮는 칸: ${cell}`);
assert.ok(classSpaceGoal(classes[0]) > classSpaceCount(space));
assert.deepEqual(donatableItems(hana).map(({ item, spare }) => [item.id, spare]), [['class_plant', 1], ['room_globe', 1]]);
ok('모둠 2개·모둠 보스·소환 보스·우리 반 공간 가구 4개가 들어 있음');

// 3. 저장도 가짜 저장소에서 돈다: 빠른 지급(묶음) → 구독 중인 화면에 바로 반영
const me = doc({}, ...C, 'students', DEMO_STUDENT_ID);
let cash = null;
const stopMe = onSnapshot(me, (s) => { cash = s.data().cash; });
await until(() => cash !== null, '학생 구독');
const before = cash;
const batch = writeBatch({});
batch.update(me, { cash: increment(50) });
await batch.commit();
await until(() => cash === before + 50, '빠른 지급 반영');
await runTransaction({}, async (tx) => { const s = await tx.get(me); tx.update(me, { cash: s.data().cash - 20 }); });
await until(() => cash === before + 30, '거래 반영');
await updateDoc(me, { 'holdings.CDEMO1.qty': 5 });
assert.equal((await fs.getDoc(me)).data().holdings.CDEMO1.qty, 5);
ok(`지급·거래가 화면에 반영됨 (${before} → ${cash})`);

// 4. 한정 상인 구매 계산: 값·세금은 보통 구매와 같고, 물건마다 한 번, 상인이 온 날에만 산다
// 화면 파일(jsx) 안의 함수라 esbuild(vite 에 들어 있다)로 묶어서 읽는다.
const { build } = await import('esbuild');
const bundle = await build({
  entryPoints: ['src/components/LimitedMerchant.jsx'], absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
  bundle: true, write: false, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'error',
  loader: { '.webp': 'empty', '.png': 'empty', '.jpg': 'empty', '.svg': 'empty' }, define: { 'import.meta.env': '{}' },
  alias: { 'firebase/firestore': fileURLToPath(new URL('../src/lib/postgres-firestore.js', import.meta.url)) },
  external: ['*/three/Thumbs.jsx'], banner: { js: `import { createRequire } from 'node:module'; const require = createRequire(${JSON.stringify(import.meta.url)});` },
});
const { limitedPurchase, purchaseCost, addItemTax, withHeroItem, keepsGrownPet } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
const { merchantOpen, merchantStock } = await import('../src/lib/merchant.js');
const week = [21, 22, 23, 24, 25].map((d) => new Date(2026, 11, d, 12));
const klass = { id: DEMO_CLASS_ID, priceInflationMode: 'percent', priceInflationValue: 10, taxItemRate: 5 };
const openDay = week.find((d) => merchantOpen(klass, d)), closedDay = week.find((d) => !merchantOpen(klass, d));
const { furniture: [sofa], gear } = merchantStock(openDay);
const price = Math.round(sofa.price * 1.1), tax = Math.floor(price * 0.05);
assert.deepEqual(purchaseCost(sofa, klass), { price, tax, total: price + tax });
const old = { cash: price + tax }; // 새 칸도 보관함도 없는 옛 학생, 현금은 딱 맞게
const bought = limitedPurchase(old, sofa, klass, openDay);
assert.equal(bought.tax, tax);
assert.equal(bought.patch.cash, 0);
assert.deepEqual(bought.patch.inventory, [sofa.id]);
assert.equal(bought.patch.rpg, undefined);
const rich = { ...hana, cash: 99999 };
const withGear = limitedPurchase(rich, gear, klass, openDay).patch;
assert.ok(withGear.rpg.owned.includes(gear.id) && withGear.inventory === undefined);
assert.equal(withGear.rpg.equipment[gear.slot], hana.rpg.equipment[gear.slot]); // 이미 낀 장비는 바꾸지 않는다
assert.deepEqual(withGear.rpg.petCare, hana.rpg.petCare);
assert.throws(() => limitedPurchase({ ...old, ...bought.patch, cash: 99999 }, sofa, klass, openDay), /한 번만/);
assert.throws(() => limitedPurchase({ cash: price + tax - 1 }, sofa, klass, openDay), /현금/);
assert.throws(() => limitedPurchase({ cash: 99999 }, gear, klass, openDay), /캐릭터/);
assert.throws(() => limitedPurchase(rich, sofa, klass, closedDay), /떠났어요/);
assert.throws(() => limitedPurchase(rich, ITEM_MAP.room_bed, klass, openDay), /바뀌었어요/);
const writes = [];
addItemTax({ set: (...args) => writes.push(args) }, DEMO_CLASS_ID, tax);
addItemTax({ set: (...args) => writes.push(args) }, DEMO_CLASS_ID, 0); // 세금이 없으면 쓰지 않는다
assert.equal(writes.length, 1);
assert.equal(writes[0][0].path, `classes/${DEMO_CLASS_ID}/taxLedger/pending`);
assert.deepEqual([writes[0][1].pending.value, writes[0][1].item.value], [tax, tax]);
// 키우던 펫이 있으면 새 펫을 사도 바꾸지 않는다(자란 전투력을 말없이 잃지 않게). 안 키운 펫은 전처럼 새 펫으로 바꾼다.
const petBase = { owned: ['hero_male', 'hero_pet_1'], character: 'hero_male', equipment: {}, pet: 'hero_pet_1' };
const newPet = { id: 'hero_pet_2', slot: 'pet' };
assert.equal(withHeroItem({ ...petBase, petCare: { hero_pet_1: { xp: 30 } } }, newPet).pet, 'hero_pet_1');
assert.equal(withHeroItem(petBase, newPet).pet, 'hero_pet_2');
assert.equal(withHeroItem({ ...petBase, pet: null }, newPet).pet, 'hero_pet_2');
assert.deepEqual([keepsGrownPet({ ...petBase, petCare: { hero_pet_1: { xp: 1 } } }), keepsGrownPet(petBase)], [true, false]);
ok('한정 상인: 값·세금, 한 번만, 상인이 온 날만');

// 5. 대회 시상: 트로피와 상금은 한 번만 나가고, 출품작·표가 없거나 학생이 지워졌어도 멈추지 않는다
// 묶음 안에는 어댑터와 가짜 학급이 따로 하나 더 들어 있어, 위 시험의 자료와 섞이지 않는다.
const contestBundle = await build({
  stdin: { contents: "export * from './src/pages/teacher/DecoContestPanel.jsx'; export * as fs from 'firebase/firestore';", resolveDir: fileURLToPath(new URL('..', import.meta.url)) },
  bundle: true, write: false, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'error',
  loader: { '.webp': 'empty', '.png': 'empty', '.jpg': 'empty', '.svg': 'empty' }, define: { 'import.meta.env': '{}' },
  alias: { 'firebase/firestore': fileURLToPath(new URL('../src/lib/postgres-firestore.js', import.meta.url)) },
  external: ['*/three/RoomScene.jsx'], banner: { js: `import { createRequire } from 'node:module'; const require = createRequire(${JSON.stringify(import.meta.url)});` },
});
const { openContest, moveOpenContest, awardContest, fs: cfs } = await import(`data:text/javascript;base64,${Buffer.from(contestBundle.outputFiles[0].text).toString('base64')}`);
const at = (...path) => cfs.doc({}, ...C, ...path);
const read = async (...path) => (await cfs.getDoc(at(...path))).data();
const thisWeek = periodKeys().w;
const kids = async () => Promise.all(['s2', 's3', 's6'].map((id) => read('students', id)));
const start = await kids();
await cfs.updateDoc(at(), { decoPrize: 50 });
const tries = await Promise.allSettled([awardContest(DEMO_CLASS_ID, thisWeek), awardContest(DEMO_CLASS_ID, thisWeek)]); // 두 번 누름
assert.deepEqual(tries.map((t) => t.status).sort(), ['fulfilled', 'rejected']);
await assert.rejects(awardContest(DEMO_CLASS_ID, thisWeek), /그사이/);
const end = await kids();
assert.deepEqual(end.map((s, i) => s.cash - start[i].cash), [12, 50, 25]);
assert.deepEqual(end.map((s, i) => s.inventory.slice(start[i].inventory.length)), [['contest_cup_bronze'], ['contest_cup_gold'], ['contest_cup_silver']]);
assert.deepEqual((await read()).decoContest.winners.map((w) => [w.sid, w.votes, w.rank]), [['s3', 3, 1], ['s6', 2, 2], ['s2', 1, 3]]);
const hallDoc = await read('decoHall', thisWeek);
assert.deepEqual([hallDoc.sid, hallDoc.votes, hallDoc.map], ['s3', 3, start[1].room]);
// 다음 대회: 지난주 출품작·표는 세지 않는다. 한 명만 출품했고 표는 없고, 그 학생은 삭제됐다.
await openContest(DEMO_CLASS_ID, 'W-next', '새 주제');
await cfs.setDoc(at('decoEntries', 'gone'), { sid: 'gone', weekKey: 'W-next', name: '떠난 학생', spaceId: 'room', map: {}, at: 1 });
await moveOpenContest(DEMO_CLASS_ID, 'W-next', 'voting');
await assert.rejects(moveOpenContest(DEMO_CLASS_ID, 'W-next', 'closed'), /그사이/);
assert.deepEqual(await awardContest(DEMO_CLASS_ID, 'W-next'), { winners: [] }); // 떠난 학생의 출품작은 등수에서 빠진다
assert.equal(await read('students', 'gone'), undefined);
assert.equal(await read('decoHall', 'W-next'), undefined);
// 출품작이 하나도 없는 대회와, 대회 칸이 아예 없는 옛 학급
await openContest(DEMO_CLASS_ID, 'W-empty', '새 주제');
await moveOpenContest(DEMO_CLASS_ID, 'W-empty', 'voting');
assert.deepEqual(await awardContest(DEMO_CLASS_ID, 'W-empty'), { winners: [] });
// 보관된 학생의 출품작도 빠져서, 지금 반에 있는 아이가 밀려나지 않는다
await openContest(DEMO_CLASS_ID, 'W-arch', '새 주제');
await cfs.setDoc(at('decoEntries', 's7'), { sid: 's7', weekKey: 'W-arch', name: '윤하람', spaceId: 'room', map: {}, at: 1 });
await cfs.setDoc(at('decoEntries', 's8'), { sid: 's8', weekKey: 'W-arch', name: '한지우', spaceId: 'room', map: {}, at: 2 });
await cfs.updateDoc(at('students', 's7'), { archivedAt: 1 });
await moveOpenContest(DEMO_CLASS_ID, 'W-arch', 'voting');
assert.deepEqual((await awardContest(DEMO_CLASS_ID, 'W-arch')).winners.map((w) => [w.sid, w.rank]), [['s8', 1]]);
await cfs.updateDoc(at('students', 's7'), { archivedAt: cfs.deleteField() });
assert.equal(await read('decoHall', 'W-empty'), undefined);
await cfs.updateDoc(at(), { decoContest: cfs.deleteField() });
await assert.rejects(awardContest(DEMO_CLASS_ID, thisWeek), /그사이/);
await openContest(DEMO_CLASS_ID, thisWeek, '첫 대회');
assert.equal((await read()).decoContest.status, 'open');
await assert.rejects(openContest(DEMO_CLASS_ID, 'W-other', '겹친 대회'), /그사이/); // 진행 중에는 새로 열 수 없다
// 취소하면 학생 화면에는 대회가 없는 것으로 보이고, 바로 새 대회를 열 수 있다
await moveOpenContest(DEMO_CLASS_ID, thisWeek, 'cancelled');
assert.equal((await read()).decoContest.status, 'cancelled');
await openContest(DEMO_CLASS_ID, 'W-again', '다시 연 대회');
assert.deepEqual([(await read()).decoContest.status, (await read()).decoContest.weekKey], ['open', 'W-again']);
ok('꾸미기 대회: 시상은 한 번만, 출품 0~1개·0표·삭제된 학생도 처리');

// 6. 「용사·공간」 탭의 모둠·보스 소환·우리 반 공간. 새 칸이 없는 옛 학급에서 시작한다.
const togetherBundle = await build({
  stdin: { contents: "export * from './src/pages/teacher/TogetherPanels.jsx'; export * as fs from 'firebase/firestore';", resolveDir: fileURLToPath(new URL('..', import.meta.url)) },
  bundle: true, write: false, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'error',
  loader: { '.webp': 'empty', '.png': 'empty', '.jpg': 'empty', '.svg': 'empty' }, define: { 'import.meta.env': '{}' },
  alias: { 'firebase/firestore': fileURLToPath(new URL('../src/lib/postgres-firestore.js', import.meta.url)) },
  external: ['*/three/RoomScene.jsx'], banner: { js: `import { createRequire } from 'node:module'; const require = createRequire(${JSON.stringify(import.meta.url)});` },
});
const { byNumber, splitTeams, assignTeam, summonBoss, clearClassSpaceItem, fs: tfs } = await import(`data:text/javascript;base64,${Buffer.from(togetherBundle.outputFiles[0].text).toString('base64')}`);
const tat = (...path) => tfs.doc({}, ...C, ...path);
const tread = async (...path) => (await tfs.getDoc(tat(...path))).data();
assert.deepEqual([{ name: '나래' }, { name: '10번 가' }, { name: '2번 나' }, { name: '가람' }].sort(byNumber).map((s) => s.name), ['2번 나', '10번 가', '가람', '나래']);
await tfs.updateDoc(tat(), { teams: tfs.deleteField(), classSpaceGoal: tfs.deleteField() });
await splitTeams(DEMO_CLASS_ID, ['s1', 's2', 's3', 's4', 's5', 'gone'], 3); // 그사이 삭제된 학생(gone)은 빼고 나눈다
assert.deepEqual((await tread()).teams.map((team) => team.id), ['t1', 't2', 't3']);
const split = await Promise.all(['s1', 's2', 's3', 's4', 's5'].map((id) => tread('students', id)));
assert.deepEqual(split.map((s) => s.teamId), ['t1', 't2', 't3', 't1', 't2']);
assert.deepEqual([split[0].cash, split[0].inventory], [hana.cash, hana.inventory]); // 다른 칸은 그대로
await assignTeam(DEMO_CLASS_ID, 's1', null);
assert.equal((await tread('students', 's1')).teamId, null);
await assert.rejects(assignTeam(DEMO_CLASS_ID, 'gone', 't1'), /삭제된/);
assert.equal(await tread('students', 'gone'), undefined);
// 소환: 두 번 눌러도 하나만, 이미 깎인 보스를 새로 바꾸지 않는다. 보관된 학생의 전투력은 세지 않는다.
await assert.rejects(summonBoss(DEMO_CLASS_ID, 0, todayKey), /이미/);
assert.deepEqual(await tread('summonRaids', todayKey), (({ id, ...raid }) => raid)(summons[0]));
await tfs.updateDoc(tat('students', 's3'), { archivedAt: 1 });
const summonTries = await Promise.allSettled([summonBoss(DEMO_CLASS_ID, 100, '2099-01-01'), summonBoss(DEMO_CLASS_ID, 7, '2099-01-01')]);
assert.deepEqual(summonTries.map((t) => t.status).sort(), ['fulfilled', 'rejected']);
const called = await tread('summonRaids', '2099-01-01');
assert.deepEqual(called, summonTries.find((t) => t.status === 'fulfilled').value);
assert.equal(called.maxHp, Math.floor(['s1', 's2', 's6'].reduce((total, id) => total + heroBattlePower(students.find((s) => s.id === id).rpg), 0) * 0.6));
for (const id of ['s1', 's2', 's6']) await tfs.updateDoc(tat('students', id), { rpg: tfs.deleteField() });
await assert.rejects(summonBoss(DEMO_CLASS_ID, 0, '2099-01-02'), /용사가 있는/);
// 치우기: 두 번 눌러도 주인에게 한 번만, 두 칸짜리는 두 칸 모두 비운다
const cellsLeft = async () => (await tfs.getDocs(tfs.collection({}, ...C, 'classSpace'))).docs.map((d) => d.id);
const spaceNow = (await tfs.getDocs(tfs.collection({}, ...C, 'classSpace'))).docs.map((d) => ({ ...d.data(), cell: d.id })); // 이 묶음의 가짜 학급은 만든 시각이 달라 다시 읽는다
const notice = spaceNow.find((e) => e.id === 'class_notice');
const bagBefore = (await tread('students', 's3')).inventory;
const clears = await Promise.allSettled([clearClassSpaceItem(DEMO_CLASS_ID, notice), clearClassSpaceItem(DEMO_CLASS_ID, notice)]);
assert.deepEqual(clears.map((t) => t.status).sort(), ['fulfilled', 'rejected']);
assert.deepEqual((await tread('students', 's3')).inventory, [...bagBefore, 'class_notice']);
assert.equal((await cellsLeft()).length, space.length - 2);
// 그사이 같은 칸에 다른 물건이 놓였으면 치우지 않는다
const library = spaceNow.find((e) => e.id === 'class_library');
await assert.rejects(clearClassSpaceItem(DEMO_CLASS_ID, { ...library, at: library.at - 1 }), /그사이/);
// 주인이 삭제된 학생이면 치우기만 하고 학생 문서를 새로 만들지 않는다
await tfs.deleteDoc(tat('students', 's2'));
assert.equal(await clearClassSpaceItem(DEMO_CLASS_ID, library), false);
assert.equal(await tread('students', 's2'), undefined);
assert.equal((await cellsLeft()).includes(library.cell), false);
ok('모둠 나누기·보스 소환 한 번만·치운 물건은 주인에게 한 번만');

stopClasses(); stopMe();
console.log(`\n모두 통과 (${n}개) — 서버 요청 0건`);
process.exit(0);
