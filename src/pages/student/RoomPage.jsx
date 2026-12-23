import { useEffect, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { doc, getDoc, onSnapshot, updateDoc, runTransaction, increment, arrayUnion, arrayRemove, deleteField } from 'firebase/firestore';
import { db } from '../../firebase';
import { fmt } from '../../lib/util';
import {
  SPECIES_GROUP, CHAR_ITEMS, FRIEND_ITEMS, isCompanion,
  ITEMS, ITEM_MAP, SLOT_LABEL, SETS, isHiddenItem,
  normalizeRoom, canPlaceAt, isStackableRoomItem, ROOM_COLS, ROOM_ROWS,
} from '../../lib/items';
import { heroDateKey, heroPetLook } from '../../lib/hero';
import {
  GARDEN_SPACES, PLOT_ITEM, POTION_MAX, SEEDS, canWaterOwn, cropKey, cropReady, cropsWithout,
  gardenPlots, growingCrops, harvestCrop, harvestSellOn, heroPotions, plantCrop, sceneCrops, waterOwn,
} from '../../lib/garden';
import { spaceGrade, spaceNextGrade, spaceScore, totalSpaceScore } from '../../lib/spacePlus';
import RoomScene from '../../three/RoomScene.jsx';
import { ThumbProvider, ItemThumb } from '../../three/Thumbs.jsx';
import { itemPrice, pricePolicyLabel, refundBase } from '../../lib/pricing';
import { TAX_LEDGER_ID, taxForPart } from '../../lib/taxes';
import {
  SPACE_TABS, SPACE_UNLOCK_PRICE, spaceConfig, isSpaceUnlocked,
} from '../../lib/spaces';
import { spaceBackdropFor } from '../../lib/spaceBackdrops';
import Icon from '../../components/Icon.jsx';
import LimitedMerchant, {
  addItemTax, limitedGotLabel, purchaseCost, purchaseCostText,
} from '../../components/LimitedMerchant.jsx';
import { bumpQuest } from '../../lib/quests';
import { studentData, cashOf, roundCash } from '../../lib/studentState';
import { useFlash } from '../../lib/useFlash';

const SPACES = SPACE_TABS.map(({ id, label }) => [id, label]);
const SPACE_KEYS = SPACE_TABS.map(({ id }) => id);

// 상점 분류 → 아이템 슬롯
const CATS = [
  ['char', '캐릭터', ['char']],
  ['friend', '친구', ['friend']],
  ['pet', '애완동물', ['pet']],
  ['deco', '꾸미기', ['hat', 'face', 'acc']],
  ['room', '가구', ['room']],
  ['garden', '정원', ['garden']],
  ['class', '교실', ['class']],
  ['cafe', '카페', ['cafe']],
  ['light', '조명', ['light']],
  ['skin', '벽지·바닥', ['wall', 'floor']],
  ['set', '세트', null],
];

const MAX_WALKING = 8; // 한 번에 데리고 다닐 수 있는 수

// 공간 머리말에 보여 줄 한 줄 소개(기본 공간 기준, 넓은 공간도 같은 소개를 씁니다)
const SPACE_DESC = {
  room: '좋아하는 가구와 소품으로 나만의 방을 꾸며요.',
  garden: '나무·꽃·놀이기구로 싱그러운 정원을 가꿔요.',
  classroom: '책상과 칠판을 놓아 우리만의 교실을 만들어요.',
  cafe: '테이블과 조명으로 아늑한 카페를 열어요.',
};

/** 보관함에 keep 개만 남길 때 치워야 할 배치 [공간, 칸] 목록. 텃밭은 작물이 없는 것부터 치운다. */
function excessPlacements(student, itemId, keep) {
  const planted = growingCrops(student).map((crop) => crop.key);
  const placed = SPACE_KEYS.flatMap((sp) => {
    const map = normalizeRoom(student[sp]);
    return Object.keys(map).filter((key) => map[key].id === itemId).map((key) => [sp, key]);
  });
  const isPlanted = ([sp, key]) => planted.includes(cropKey(sp, key));
  return [...placed.filter((entry) => !isPlanted(entry)), ...placed.filter(isPlanted)]
    .slice(0, Math.max(0, placed.length - keep));
}

/** 그 배치들을 치우면 사라지는 작물. */
const cropsOn = (student, placements) => growingCrops(student)
  .filter((crop) => placements.some(([sp, key]) => crop.key === cropKey(sp, key)));

const CROP_CHANGED = '그사이 텃밭이 바뀌었어요. 확인하고 다시 눌러 주세요.';

export default function RoomPage() {
  const ctx = useOutletContext();
  return (
    <ThumbProvider>
      <RoomInner {...ctx} />
    </ThumbProvider>
  );
}

function RoomInner({ klass, student }) {
  const [tab, setTab] = useState('inv');      // inv | avatar | shop
  const [space, setSpace] = useState('room'); // room | garden | classroom
  const [placing, setPlacing] = useState(null);
  const [selected, setSelected] = useState(null);
  const [shopCat, setShopCat] = useState('char');
  const [msg, showMsg] = useFlash(3000);
  const [previewItem, setPreviewItem] = useState(null);
  const [spaceBusy, setSpaceBusy] = useState(null);
  const [purchaseBusy, setPurchaseBusy] = useState(null);
  const [placementBusy, setPlacementBusy] = useState(false);
  const [refundBusy, setRefundBusy] = useState(null);
  const [seedFor, setSeedFor] = useState(null); // 씨앗을 고르고 있는 텃밭
  const [myEntry, setMyEntry] = useState(null); // 꾸미기 대회에 낸 내 출품작
  const [helper, setHelper] = useState(null);   // 오늘 내 정원에 물을 준 친구 {id, name}
  const purchaseBusyRef = useRef(false);
  const placementBusyRef = useRef(false);
  const refundBusyRef = useRef(false);
  const glRef = useRef(null);

  const studentRef = doc(db, 'classes', klass.id, 'students', student.id);
  const classRef = doc(db, 'classes', klass.id);
  const ledgerRef = doc(db, 'classes', klass.id, 'taxLedger', TAX_LEDGER_ID);
  const inventory = student.inventory || [];
  const costOf = (item) => itemPrice(item.price, klass);
  const setPriceFor = (set, inv) => {
    const need = set.items.filter((id) => !inv.includes(id) && ITEM_MAP[id]);
    const full = need.reduce((sum, id) => sum + costOf(ITEM_MAP[id]), 0);
    const price = Math.floor(full * (1 - set.off));
    return { need, full, price, saved: full - price };
  };
  const avatar = student.avatar || {};
  const maps = Object.fromEntries(SPACE_TABS.map(({ id, mapField }) => [id, normalizeRoom(student[mapField])]));
  const activeMap = maps[space] || {};
  const activeSpace = spaceConfig(space);
  const grid = activeSpace.wide
    ? { cols: ROOM_COLS * 2, rows: ROOM_ROWS * 2 }
    : { cols: ROOM_COLS, rows: ROOM_ROWS };
  const skin = student.roomSkin || {};

  // 인증샷에 쓸 공간 배경 이미지를 미리 불러 둡니다(같은 출처라 캔버스에 그려도 저장할 수 있어요).
  const backdropRef = useRef(null);
  useEffect(() => {
    const image = new Image();
    image.src = spaceBackdropFor(activeSpace.baseId);
    backdropRef.current = image;
  }, [activeSpace.baseId]);

  // 함께 다니는 친구·애완동물 (없으면 가진 것 전부)
  const walking = student.walking || [];
  const companions = walking
    .map((id) => ITEM_MAP[id])
    .filter((i) => i && inventory.includes(i.id))
    .slice(0, MAX_WALKING);

  const flash = (type, text) => showMsg({ type, text });

  // 공간 점수와 등급
  const totalScore = totalSpaceScore(student);
  const nextGrade = spaceNextGrade(totalScore);

  // 꾸미기 대회
  const contest = klass.decoContest;
  const contestOpen = contest?.status === 'open';
  const entered = contestOpen && myEntry?.weekKey === contest.weekKey ? myEntry : null;
  useEffect(() => {
    if (!contestOpen) return undefined;
    return onSnapshot(doc(db, 'classes', klass.id, 'decoEntries', student.id), (snap) => {
      setMyEntry(snap.exists() ? snap.data() : null);
    });
  }, [klass.id, student.id, contestOpen]);

  // 정원 가꾸기
  const today = heroDateKey();
  const inGarden = GARDEN_SPACES.includes(space);
  const crops = growingCrops(student);
  const plotSelected = Boolean(selected) && activeMap[selected]?.id === PLOT_ITEM;
  const plotKey = plotSelected ? cropKey(space, selected) : null;
  const plotCrop = plotSelected ? crops.find((crop) => crop.key === plotKey) : null;
  const water = student.gardenWater?.date === today ? student.gardenWater : null;
  const helperId = water?.helper || '';
  useEffect(() => {
    if (!helperId) return undefined;
    let alive = true;
    getDoc(doc(db, 'classes', klass.id, 'students', helperId))
      .then((snap) => { if (alive) setHelper({ id: helperId, name: snap.data()?.name || '' }); })
      .catch(() => {}); // 이름을 못 읽으면 "친구가"로 보여 준다
    return () => { alive = false; };
  }, [klass.id, helperId]);

  const selectSpace = (entry) => {
    if (spaceBusy) return;
    if (entry.wide && !isSpaceUnlocked(student, entry.id)) {
      purchaseSpace(entry);
      return;
    }
    setSpace(entry.id);
    setPlacing(null);
    setSelected(null);
  };

  const purchaseSpace = async (entry) => {
    if (!entry.wide || isSpaceUnlocked(student, entry.id) || spaceBusy) return;
    const previewPrice = itemPrice(entry.unlockPrice || SPACE_UNLOCK_PRICE, klass);
    const previewTax = taxForPart(previewPrice, klass, 'item').tax;
    const previewTotal = previewPrice + previewTax;
    if (!confirm(`'${entry.label}'을(를) 열까요?\n공간 가격 ${fmt(previewPrice)} + 세금 ${fmt(previewTax)} = 총 ${fmt(previewTotal)}${klass.currency}`)) return;
    setSpaceBusy(entry.id);
    try {
      await runTransaction(db, async (tx) => {
        const studentSnap = await tx.get(studentRef);
        const classSnap = await getDoc(classRef);
        const current = studentSnap.data() || {};
        const settings = { ...klass, ...(classSnap.data() || {}) };
        if (isSpaceUnlocked(current, entry.id)) throw new Error('이미 열려 있는 공간이에요.');
        const price = itemPrice(entry.unlockPrice || SPACE_UNLOCK_PRICE, settings);
        const tax = taxForPart(price, settings, 'item').tax;
        const total = price + tax;
        if ((Number(current.cash) || 0) < total) throw new Error('현금이 부족해요.');
        tx.update(studentRef, {
          cash: roundCash(cashOf(current) - total),
          [`spaceUnlocks.${entry.id}`]: true,
        });
        if (tax > 0) {
          tx.set(ledgerRef, {
            pending: increment(tax),
            item: increment(tax),
            updatedAt: Date.now(),
          }, { merge: true });
        }
      });
      setSpace(entry.id);
      setPlacing(null);
      setSelected(null);
      flash('ok', `${entry.label}을(를) 열었어요! 이제 ${fmt(previewTotal)}${klass.currency}가 사용됐어요.`);
    } catch (e) {
      flash('err', e.message);
    } finally {
      setSpaceBusy(null);
    }
  };

  /* ----- 구매 ----- */
  const buyItem = async (item) => {
    if (purchaseBusyRef.current) return;
    const stackable = isStackableRoomItem(item.slot);
    if (inventory.includes(item.id) && !stackable) return;
    if (!confirm(`'${item.name}'을(를) 살까요?\n${purchaseCostText(purchaseCost(item, klass), klass.currency)}`)) return;
    purchaseBusyRef.current = true;
    setPurchaseBusy(item.id);
    try {
      await runTransaction(db, async (tx) => {
        const s = studentData(await tx.get(studentRef));
        const settings = { ...klass, ...((await getDoc(classRef)).data() || {}) };
        const { tax, total } = purchaseCost(item, settings);
        const inv = s.inventory || [];
        if (inv.includes(item.id) && !stackable) throw new Error('이미 가지고 있어요!');
        if (cashOf(s) < total) throw new Error('현금이 부족해요!');
        const upd = {
          cash: roundCash(cashOf(s) - total),
          inventory: stackable ? [...inv, item.id] : arrayUnion(item.id),
        };
        // 캐릭터를 처음 사면 바로 그 모습으로 바뀌어요
        if (item.slot === 'char' && !s.avatar?.base) upd['avatar.base'] = item.base;
        // 친구·애완동물은 사자마자 함께 다녀요
        if (isCompanion(item.slot) && (s.walking || []).length < MAX_WALKING) {
          upd.walking = arrayUnion(item.id);
        }
        tx.update(studentRef, upd);
        addItemTax(tx, klass.id, tax);
      });
      flash('ok', `'${item.name}' 구매 완료!`);
    } catch (e) {
      flash('err', e.message);
    } finally {
      purchaseBusyRef.current = false;
      setPurchaseBusy(null);
    }
  };

  /* ----- 세트 구매 ----- */
  const buySet = async (set) => {
    if (purchaseBusyRef.current) return;
    const { need, full, price, saved } = setPriceFor(set, inventory);
    if (!need.length) return flash('err', '이미 세트를 다 가지고 있어요!');
    const previewTax = taxForPart(price, klass, 'item').tax;
    const previewTotal = price + previewTax;
    if (!confirm(`${set.name}\n${need.length}개 아이템을 살까요?\n상품가 ${fmt(price)} + 세금 ${fmt(previewTax)} = 총 ${fmt(previewTotal)}${klass.currency}\n(따로 사면 ${fmt(full)} → ${fmt(saved)} 절약!)`)) return;
    purchaseBusyRef.current = true;
    setPurchaseBusy(set.id);
    try {
      await runTransaction(db, async (tx) => {
        const s = studentData(await tx.get(studentRef));
        const settings = { ...klass, ...((await getDoc(classRef)).data() || {}) };
        const inv = s.inventory || [];
        const stillNeed = set.items.filter((id) => !inv.includes(id) && ITEM_MAP[id]);
        if (!stillNeed.length) throw new Error('이미 다 가지고 있어요!');
        const cost = Math.floor(stillNeed.reduce((a, id) => a + itemPrice(ITEM_MAP[id].price, settings), 0) * (1 - set.off));
        const tax = taxForPart(cost, settings, 'item').tax;
        const total = cost + tax;
        if (cashOf(s) < total) throw new Error('현금이 부족해요!');
        const upd = { cash: roundCash(cashOf(s) - total), inventory: [...inv, ...stillNeed] };
        // 낱개로 살 때처럼, 세트에 든 친구·애완동물도 빈자리가 있는 만큼 바로 함께 다닌다.
        const walkingNow = Array.isArray(s.walking) ? s.walking : [];
        const joining = stillNeed
          .filter((id) => isCompanion(ITEM_MAP[id].slot) && !walkingNow.includes(id))
          .slice(0, Math.max(0, MAX_WALKING - walkingNow.length));
        if (joining.length) upd.walking = [...walkingNow, ...joining];
        tx.update(studentRef, upd);
        if (tax > 0) {
          tx.set(ledgerRef, {
            pending: increment(tax),
            item: increment(tax),
            updatedAt: Date.now(),
          }, { merge: true });
        }
      });
      flash('ok', `${set.name} 구매 완료! ${fmt(saved)}${klass.currency} 아꼈어요.`);
    } catch (e) {
      flash('err', e.message);
    } finally {
      purchaseBusyRef.current = false;
      setPurchaseBusy(null);
    }
  };

  /* ----- 배치 ----- */
  const onPlace = async (key) => {
    if (placementBusyRef.current) return;
    const item = ITEM_MAP[placing];
    if (!item) return;
    placementBusyRef.current = true;
    setPlacementBusy(true);
    const today = heroDateKey();
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(studentRef);
        const current = snap.data() || {};
        const currentInventory = Array.isArray(current.inventory) ? current.inventory : [];
        const placedCount = SPACE_KEYS.reduce((count, sp) =>
          count + Object.values(normalizeRoom(current[sp])).filter((placed) => placed.id === placing).length, 0);
        const ownedCount = currentInventory.filter((id) => id === placing).length;
        if (placedCount >= ownedCount) {
          throw new Error('가지고 있는 수량만큼 모두 배치했어요. 기존 배치를 먼저 집어 주세요.');
        }
        const currentMap = normalizeRoom(current[space]);
        if (!canPlaceAt(currentMap, key, item, 0, null, grid.cols, grid.rows)) {
          throw new Error('거기엔 놓을 수 없어요! (공간이 부족해요)');
        }
        const upd = { [`${space}.${key}`]: { id: placing, rot: 0 }, daily: bumpQuest(current, 'place', today) };
        // 예전에 치운 텃밭의 작물 기록이 이 칸에 남아 있으면 새 텃밭에 되살아나지 않게 지워요.
        const cleared = cropsWithout(current, space, key);
        if (cleared) upd.crops = cleared;
        tx.update(studentRef, upd);
      });
      setPlacing(null);
    } catch (e) {
      flash('err', e.message);
    } finally {
      placementBusyRef.current = false;
      setPlacementBusy(false);
    }
  };

  const rotateSelected = async () => {
    if (placementBusyRef.current || !activeMap[selected]) return;
    placementBusyRef.current = true;
    setPlacementBusy(true);
    try {
      await runTransaction(db, async (tx) => {
        const currentMap = normalizeRoom((await tx.get(studentRef)).data()?.[space]);
        const pl = currentMap[selected];
        if (!pl) throw new Error('이미 회수한 물건이에요.');
        const newRot = ((pl.rot || 0) + 1) % 4;
        if (!canPlaceAt(currentMap, selected, ITEM_MAP[pl.id], newRot, selected, grid.cols, grid.rows)) {
          throw new Error('회전할 공간이 없어요!');
        }
        tx.update(studentRef, { [`${space}.${selected}`]: { id: pl.id, rot: newRot } });
      });
    } catch (e) {
      flash('err', e.message);
    } finally {
      placementBusyRef.current = false;
      setPlacementBusy(false);
    }
  };

  const pickupSelected = async () => {
    const picked = activeMap[selected];
    if (placementBusyRef.current || !picked) return;
    if (plotCrop && !confirm(`텃밭을 회수하면 심어 둔 작물(${plotCrop.info.name})이 사라져요.\n회수할까요?`)) return;
    placementBusyRef.current = true;
    setPlacementBusy(true);
    try {
      await runTransaction(db, async (tx) => {
        const current = (await tx.get(studentRef)).data() || {};
        const currentMap = normalizeRoom(current[space]);
        // 다른 기기에서 이미 회수했거나 다른 물건을 놓은 자리는 건드리지 않아요.
        if (currentMap[selected]?.id !== picked.id) throw new Error('이미 회수한 물건이에요.');
        if (!plotCrop && cropsOn(current, [[space, selected]]).length) throw new Error(CROP_CHANGED);
        const upd = { [`${space}.${selected}`]: deleteField() };
        const cleared = cropsWithout(current, space, selected);
        if (cleared) upd.crops = cleared;
        tx.update(studentRef, upd);
      });
      setSelected(null);
    } catch (e) {
      flash('err', e.message);
    } finally {
      placementBusyRef.current = false;
      setPlacementBusy(false);
    }
  };

  /* ----- 정원 가꾸기·대회 출품 ----- */
  // 두 번 눌러도 한 번만 처리하고, 거래 안에서 방금 읽은 문서로 규칙을 다시 확인해요.
  const runOnce = async (work, done) => {
    if (placementBusyRef.current) return;
    placementBusyRef.current = true;
    setPlacementBusy(true);
    try {
      flash('ok', done(await runTransaction(db, work)));
    } catch (e) {
      flash('err', e.message);
    } finally {
      placementBusyRef.current = false;
      setPlacementBusy(false);
    }
  };
  const ruled = (result) => {
    if (typeof result === 'string') throw new Error(result);
    return result;
  };

  const plantSeed = (seed) => {
    if (placementBusyRef.current) return;
    if (!confirm(`${seed.name} 씨앗을 심을까요?\n씨앗 값 ${fmt(seed.cost)}${klass.currency}`)) return;
    runOnce(async (tx) => {
      const s = studentData(await tx.get(studentRef));
      const planted = ruled(plantCrop(s, plotKey, seed.id));
      if (cashOf(s) < seed.cost) throw new Error('현금이 부족해요!');
      tx.update(studentRef, { crops: planted.crops, cash: roundCash(cashOf(s) - seed.cost) });
    }, () => {
      setSeedFor(null);
      return `${seed.name} 씨앗을 심었어요! 날마다 물을 주면 자라요.`;
    });
  };

  const waterGarden = () => runOnce(async (tx) => {
    const s = studentData(await tx.get(studentRef));
    tx.update(studentRef, ruled(waterOwn(s, heroDateKey())));
  }, () => '정원에 물을 줬어요! 작물이 하루만큼 자랐어요.');

  const harvest = (mode) => {
    if (placementBusyRef.current || !plotCrop) return;
    const { info } = plotCrop;
    const room = POTION_MAX - heroPotions(student.rpg);
    if (mode === 'potion' && room > 0 && room < info.potions
      && !confirm(`물약은 ${POTION_MAX}개까지만 가질 수 있어서 ${room}개만 받아요.\n그래도 바꿀까요?`)) return;
    runOnce(async (tx) => {
      const s = studentData(await tx.get(studentRef));
      const settings = { ...klass, ...((await getDoc(classRef)).data() || {}) };
      const got = ruled(harvestCrop({ student: s, key: plotKey, mode, klass: settings }));
      const upd = { crops: got.crops };
      if (got.cash) upd.cash = roundCash(cashOf(s) + got.cash);
      if (got.potions !== null) upd.rpg = { ...(s.rpg || {}), potions: got.potions };
      if (got.item) upd.inventory = [...(s.inventory || []), got.item];
      tx.update(studentRef, upd);
      return got.potions === null ? got : { ...got, gained: got.potions - heroPotions(s.rpg) };
    }, (got) => {
      if (got.item) return `'${ITEM_MAP[got.item].name}'을 받았어요! 인벤토리에서 정원에 놓아 보세요.`;
      return got.gained
        ? `${info.name}을(를) 물약 ${got.gained}개로 바꿨어요! 용사 전투에서 쓸 수 있어요.`
        : `${info.name}을(를) 팔아 ${fmt(got.cash)}${klass.currency}를 받았어요!`;
    });
  };

  const enterContest = () => {
    if (placementBusyRef.current) return;
    if (!spaceScore(activeMap)) return flash('err', '빈 공간은 출품할 수 없어요. 먼저 물건을 놓아 보세요.');
    if (entered && !confirm(`이미 '${spaceConfig(entered.spaceId).label}' 공간을 출품했어요.\n지금 보는 '${activeSpace.label}' 공간으로 바꿀까요?`)) return;
    runOnce(async (tx) => {
      const s = studentData(await tx.get(studentRef));
      const current = (await tx.get(classRef)).data()?.decoContest;
      if (current?.status !== 'open') throw new Error('출품 시간이 끝났어요.');
      const map = normalizeRoom(s[space]);
      if (!spaceScore(map)) throw new Error('빈 공간은 출품할 수 없어요. 먼저 물건을 놓아 보세요.');
      tx.set(doc(db, 'classes', klass.id, 'decoEntries', student.id), {
        sid: student.id,
        weekKey: current.weekKey,
        name: s.name || student.name,
        spaceId: space,
        map,
        wallId: s.roomSkin?.wall || null,
        floorId: s.roomSkin?.floor || null,
        at: Date.now(),
      });
    }, () => `'${activeSpace.label}' 공간을 출품했어요!`);
  };

  const saveLook = async (changes) => {
    try {
      await updateDoc(studentRef, changes);
    } catch (e) {
      flash('err', `저장하지 못했어요. 다시 눌러 주세요. (${e.message})`);
    }
  };

  // 아이템 종류에 맞는 공간으로 자동 전환하며 배치 시작
  const SLOT_SPACE = { garden: 'garden', class: 'classroom', cafe: 'cafe' };
  const startPlacing = (item) => {
    const currentBase = spaceConfig(space).baseId;
    const slotDest = SLOT_SPACE[item.slot];
    const dest = item.slot === 'room' && currentBase !== 'room'
      ? 'room'
      : slotDest
        ? (currentBase === slotDest ? space : slotDest)
        : space; // 조명은 지금 공간에 그대로
    if (dest !== space) setSpace(dest);
    setPlacing(placing === item.id ? null : item.id);
    setSelected(null);
  };

  /* ----- 함께 다니기 켜고 끄기 ----- */
  const toggleWalking = async (item) => {
    const on = walking.includes(item.id);
    if (!on && walking.length >= MAX_WALKING) {
      return flash('err', `한 번에 ${MAX_WALKING}마리까지만 데리고 다닐 수 있어요!`);
    }
    await saveLook({ walking: on ? arrayRemove(item.id) : arrayUnion(item.id) });
  };

  /* ----- 아바타 / 스킨 ----- */
  const equipChar = (base) => saveLook({ 'avatar.base': base });
  const equip = (item) =>
    saveLook({ [`avatar.${item.slot}`]: avatar[item.slot] === item.id ? null : item.id });
  const applySkin = (item) =>
    saveLook({ [`roomSkin.${item.slot}`]: skin[item.slot] === item.id ? null : item.id });

  const refundItem = async (item) => {
    if (refundBusyRef.current) return;
    if (isHiddenItem(item.id)) return flash('err', ITEM_MAP[item.id]?.limited ? '한정 물건은 환불할 수 없어요.' : '기록 책에서 받은 물건은 환불할 수 없어요.');
    const previewRefund = Math.floor(refundBase(item.price, klass) * 0.5);
    const keepAfter = inventory.filter((id) => id === item.id).length - 1;
    const losing = cropsOn(student, excessPlacements(student, item.id, keepAfter));
    const cropNote = losing.length ? `\n심어 둔 작물(${losing.map((crop) => crop.info.name).join(', ')})이 사라져요.` : '';
    if (!confirm(`'${item.name}'을(를) 물가 인상분을 뺀 가격의 50%인 ${fmt(previewRefund)}${klass.currency}에 환불할까요?${cropNote}`)) return;
    refundBusyRef.current = true;
    setRefundBusy(`${item.id}:${item.inventoryIndex}`);
    try {
      let refundPrice = previewRefund;
      await runTransaction(db, async (tx) => {
        const studentSnap = await tx.get(studentRef);
        const classSnap = await getDoc(classRef);
        const s = studentSnap.data() || {};
        const settings = { ...klass, ...(classSnap.data() || {}) };
        const catalogItem = ITEM_MAP[item.id] || item;
        refundPrice = Math.floor(refundBase(catalogItem.price, settings) * 0.5);
        const inv = [...(s.inventory || [])];
        const inventoryIndex = Number.isInteger(item.inventoryIndex) && inv[item.inventoryIndex] === item.id
          ? item.inventoryIndex
          : inv.indexOf(item.id);
        if (inventoryIndex < 0) throw new Error('환불할 아이템을 찾지 못했어요.');
        inv.splice(inventoryIndex, 1);
        const upd = {
          cash: roundCash(cashOf(s) + refundPrice),
          inventory: inv,
        };

        // One inventory entry can represent one placement. If older rapid
        // clicks already created ghost placements, remove the excess too so
        // a refund can never leave an item that is no longer owned.
        // 보유 수는 모든 공간이 함께 쓰므로 배치 수도 모든 공간을 합쳐서 세요.
        const removing = excessPlacements(s, item.id, inv.filter((id) => id === item.id).length);
        // 확인 창에서 알린 것보다 많은 작물이 사라지게 되면 멈추고 다시 묻게 해요.
        if (cropsOn(s, removing).length > losing.length) throw new Error(CROP_CHANGED);
        removing.forEach(([sp, key]) => {
          const cleared = cropsWithout(upd.crops ? { crops: upd.crops } : s, sp, key);
          if (cleared) upd.crops = cleared;
        });
        for (const sp of SPACE_KEYS) {
          const removeKeys = removing.filter(([from]) => from === sp).map(([, key]) => key);
          if (removeKeys.length) {
            // 중첩 deleteField에 의존하지 않고 공간 맵 전체를 다시 저장해요.
            // 운영 API가 점 표기법 삭제를 놓쳐도 환불한 물건이 공간에 남지 않습니다.
            const nextMap = { ...(s[sp] && typeof s[sp] === 'object' ? s[sp] : {}) };
            removeKeys.forEach((key) => delete nextMap[key]);
            upd[sp] = nextMap;
          }
        }
        if (isCompanion(item.slot)) {
          const nextWalking = Array.isArray(s.walking) ? s.walking.filter((id) => id !== item.id) : [];
          upd.walking = nextWalking;
        }
        const nextAvatar = { ...(s.avatar && typeof s.avatar === 'object' ? s.avatar : {}) };
        let avatarChanged = false;
        if (item.slot === 'char' && nextAvatar.base === item.base) {
          delete nextAvatar.base;
          avatarChanged = true;
        }
        if (nextAvatar[item.slot] === item.id) {
          delete nextAvatar[item.slot];
          avatarChanged = true;
        }
        if (avatarChanged) upd.avatar = nextAvatar;

        const nextRoomSkin = { ...(s.roomSkin && typeof s.roomSkin === 'object' ? s.roomSkin : {}) };
        if (nextRoomSkin[item.slot] === item.id) {
          delete nextRoomSkin[item.slot];
          upd.roomSkin = nextRoomSkin;
        }
        tx.update(studentRef, upd);
      });
      setSelected(null);
      setPlacing(null);
      flash('ok', `'${item.name}' 환불 완료! ${fmt(refundPrice)}${klass.currency}를 돌려받았어요.`);
    } catch (e) {
      flash('err', e.message);
    } finally {
      refundBusyRef.current = false;
      setRefundBusy(null);
    }
  };

  /* ----- 인증샷 ----- */
  const screenshot = () => {
    const gl = glRef.current;
    if (!gl) return flash('err', '아직 준비 중이에요. 잠시 후 다시 눌러 주세요.');
    const src = gl.domElement;
    const cv = document.createElement('canvas');
    cv.width = src.width;
    cv.height = src.height + 110;
    const c = cv.getContext('2d');
    c.fillStyle = '#fdf6e9';
    c.fillRect(0, 0, cv.width, cv.height);
    // 화면처럼 공간 일러스트 배경을 먼저 깔고(가득 채우기) 그 위에 3D 장면을 그립니다.
    const backdrop = backdropRef.current;
    if (backdrop?.complete && backdrop.naturalWidth) {
      const scale = Math.max(src.width / backdrop.naturalWidth, src.height / backdrop.naturalHeight);
      const w = backdrop.naturalWidth * scale;
      const h = backdrop.naturalHeight * scale;
      c.save();
      c.beginPath();
      c.rect(0, 70, src.width, src.height);
      c.clip();
      c.drawImage(backdrop, (src.width - w) / 2, 70 + (src.height - h) / 2, w, h);
      c.restore();
    }
    c.drawImage(src, 0, 70);
    const title = SPACES.find(([id]) => id === space)[1];
    c.fillStyle = '#4338ca';
    c.font = `700 ${Math.round(cv.width / 22)}px 'IBM Plex Sans KR', sans-serif`;
    c.textAlign = 'center';
    c.fillText(`${student.name}의 ${title}`, cv.width / 2, 48);
    c.fillStyle = '#94a3b8';
    c.font = `${Math.round(cv.width / 50)}px 'IBM Plex Sans KR', sans-serif`;
    c.textAlign = 'right';
    c.fillText(`${klass.name} · ${new Date().toLocaleDateString('ko-KR')}`, cv.width - 18, cv.height - 16);
    const a = document.createElement('a');
    a.href = cv.toDataURL('image/png');
    a.download = `${student.name}_${title}.png`;
    a.click();
    flash('ok', '인증샷을 저장했어요!');
  };

  const owned = (slot) => inventory.flatMap((id, inventoryIndex) => {
    const item = ITEM_MAP[id];
    return item?.slot === slot ? [{ ...item, inventoryIndex }] : [];
  });
  const refundableItems = inventory.flatMap((id, inventoryIndex) => {
    const item = ITEM_MAP[id];
    return item && !isHiddenItem(id) ? [{ ...item, inventoryIndex }] : [];
  });
  const selectedItem = selected && activeMap[selected] ? ITEM_MAP[activeMap[selected].id] : null;
  const myChars = CHAR_ITEMS.filter((c) => inventory.includes(c.id));
  const spaceLabel = SPACES.find(([id]) => id === space)?.[1] || '내 방';

  return (
    <div className="room-page space-y-4">
      {/* 상단: 지금 꾸미는 공간 소개 + 한눈에 보는 현황 */}
      <section className={`room-hero room-hero-${activeSpace.baseId}${activeSpace.wide ? ' room-hero-wide' : ''}`}>
        <div className="room-hero-main">
          <h2 className="room-hero-title">{spaceLabel}</h2>
          <p className="room-hero-desc">{SPACE_DESC[activeSpace.baseId]}{activeSpace.wide ? ' 넓은 공간이라 더 많이 놓을 수 있어요.' : ''}</p>
          <p className="room-hero-grade">
            {spaceGrade(totalScore).name} · {fmt(totalScore)}점{nextGrade ? ` · ${nextGrade.name}까지 ${fmt(nextGrade.from - totalScore)}점` : ''} · 이 공간 {fmt(spaceScore(activeMap))}점
            <br />등급 보상은 <Link to="/student/records">기록 책</Link>에서 받아요.
          </p>
        </div>
        <div className="room-hero-stats">
          <div className="room-hero-stat"><span>배치한 물건</span><b>{Object.keys(activeMap).length}</b></div>
          <div className="room-hero-stat"><span>함께 다니는 친구</span><b>{companions.length}<em>/{MAX_WALKING}</em></b></div>
          <div className="room-hero-stat"><span>열린 공간</span><b>{SPACE_TABS.filter((entry) => isSpaceUnlocked(student, entry.id)).length}<em>/{SPACE_TABS.length}</em></b></div>
        </div>
        <button type="button" onClick={screenshot} className="room-hero-shot">인증샷</button>
      </section>

      <nav className="room-space-tabs" aria-label="공간 선택">
        {SPACE_TABS.map((entry) => {
          const unlocked = isSpaceUnlocked(student, entry.id);
          const unlockPrice = itemPrice(entry.unlockPrice || SPACE_UNLOCK_PRICE, klass);
          return (
            <button
              key={entry.id}
              type="button"
              onClick={() => selectSpace(entry)}
              disabled={spaceBusy === entry.id}
              title={entry.wide && !unlocked ? `${fmt(unlockPrice)}${klass.currency}에 잠금 해제` : entry.label}
              aria-pressed={space === entry.id}
              className={`room-space-tab${space === entry.id ? ' is-active' : ''}${unlocked ? '' : ' is-locked'}`}
            >
              {!unlocked && <span className="room-space-tab-icon" aria-hidden="true"><Icon name="lock" size={15} /></span>}
              <span className="room-space-tab-label">{entry.label}</span>
              {!unlocked && <small>{fmt(unlockPrice)}{klass.currency}</small>}
            </button>
          );
        })}
      </nav>
      <p className="room-price-note">
        공간 아이템 물가: {pricePolicyLabel(klass, klass.currency)} · 환불은 물가 인상분을 뺀 가격의 50%예요.
      </p>

      {msg && (
        <div className={`rounded-2xl px-4 py-3 ${msg.type === 'ok' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'}`}>
          {msg.text}
        </div>
      )}

      {/* 꾸미기 대회 */}
      {contestOpen && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-700">
          <span className="min-w-0 flex-1">
            이번 주 꾸미기 대회 · 주제: {contest.theme}
            {entered && <><br />{spaceConfig(entered.spaceId).label} 공간을 출품했어요 · 다시 출품하면 바뀌어요</>}
          </span>
          <button type="button" onClick={enterContest} disabled={placementBusy} className="rounded-xl px-4 py-2 bg-indigo-500 hover:bg-indigo-600 text-white disabled:opacity-40">이 공간 출품하기</button>
        </div>
      )}
      {(contest?.status === 'voting' || contest?.status === 'closed') && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-700">
          <span className="min-w-0 flex-1">
            꾸미기 대회 · 주제: {contest.theme} · {contest.status === 'voting' ? '지금 투표하고 있어요' : '대회가 끝났어요'}
          </span>
          <Link to="/student/contest" className="rounded-xl px-4 py-2 bg-indigo-500 hover:bg-indigo-600 text-white">
            {contest.status === 'voting' ? '투표하러 가기' : '결과 보기'}
          </Link>
        </div>
      )}

      {/* 정원 물 주기 */}
      {inGarden && gardenPlots(student).length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          <span className="min-w-0 flex-1">
            {!crops.length ? '텃밭을 누르면 씨앗을 심을 수 있어요.'
              : canWaterOwn(student, today) ? '오늘은 아직 물을 주지 않았어요.'
              : crops.every(cropReady) ? '작물이 다 자랐어요. 텃밭을 눌러 수확해요.'
              : '오늘은 물을 줬어요. 내일 또 만나요.'}
            {helperId && <><br />{helper?.id === helperId && helper.name ? `${helper.name} 친구가` : '친구가'} 물을 줬어요.</>}
          </span>
          {canWaterOwn(student, today) && (
            <button type="button" onClick={waterGarden} disabled={placementBusy} className="rounded-xl px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-white disabled:opacity-40">물 주기</button>
          )}
        </div>
      )}

      {/* 3D 공간 */}
      <div data-tour="s-room" className="room-stage">
        <RoomScene
          key={space}
          mode={space}
          avatar={avatar}
          roomMap={activeMap}
          wallId={skin.wall}
          floorId={skin.floor}
          placing={placing}
          onPlace={onPlace}
          selectedKey={selected}
          onSelectFurniture={setSelected}
          companions={companions}
          heroPet={heroPetLook(student.rpg)}
          crops={sceneCrops(student, space)}
          glRef={glRef}
        />
        {placing && (
          <div className="room-stage-hint" role="status">
            <span>'{ITEM_MAP[placing]?.name}' 놓을 곳을 바닥에서 눌러 주세요</span>
            <button type="button" onClick={() => setPlacing(null)}>취소</button>
          </div>
        )}
        {selectedItem && !placing && inGarden && plotSelected && !plotCrop && seedFor === plotKey && (
          <div className="room-stage-toolbar room-stage-toolbar-plot">
            <span className="room-stage-toolbar-name">어떤 씨앗을 심을까요?</span>
            <button type="button" onClick={() => setSeedFor(null)} className="room-stage-btn-close" aria-label="씨앗 고르기 닫기">✕</button>
            <div className="room-seed-list">
              {SEEDS.map((seed) => (
                <button key={seed.id} type="button" onClick={() => plantSeed(seed)} disabled={placementBusy} className="room-seed">
                  {seed.name} · {fmt(seed.cost)}{klass.currency}
                  <small>물 {seed.days}일</small>
                  <small>
                    {seed.item ? ITEM_MAP[seed.item].name
                      : `${harvestSellOn(klass) ? `${fmt(seed.sell)}${klass.currency} 또는 ` : ''}물약 ${seed.potions}개`}
                  </small>
                </button>
              ))}
            </div>
          </div>
        )}
        {selectedItem && !placing && !(inGarden && plotSelected && !plotCrop && seedFor === plotKey) && (
          <div className={`room-stage-toolbar${plotSelected ? ' room-stage-toolbar-plot' : ''}`}>
            <span className="room-stage-toolbar-name">
              {plotCrop
                ? `${plotCrop.info.name} · ${cropReady(plotCrop) ? '다 자랐어요' : `${Number(plotCrop.growth) || 0}/${plotCrop.info.days}일`}`
                : selectedItem.name}
            </span>
            {plotSelected && !inGarden && <span className="room-stage-toolbar-note">정원에 놓으면 씨앗을 심을 수 있어요</span>}
            {plotSelected && inGarden && !plotCrop && (
              <button type="button" onClick={() => setSeedFor(plotKey)} disabled={placementBusy} className="room-stage-btn room-stage-btn-crop">씨앗 심기</button>
            )}
            {plotCrop && cropReady(plotCrop) && (plotCrop.info.item ? (
              <button type="button" onClick={() => harvest('item')} disabled={placementBusy} className="room-stage-btn room-stage-btn-crop">{ITEM_MAP[plotCrop.info.item].name} 받기</button>
            ) : (
              <>
                {harvestSellOn(klass) && (
                  <button type="button" onClick={() => harvest('sell')} disabled={placementBusy} className="room-stage-btn room-stage-btn-crop">팔기 {fmt(plotCrop.info.sell)}{klass.currency}</button>
                )}
                <button type="button" onClick={() => harvest('potion')} disabled={placementBusy} className="room-stage-btn room-stage-btn-crop">물약 {plotCrop.info.potions}개로 바꾸기</button>
              </>
            ))}
            <button type="button" onClick={rotateSelected} disabled={placementBusy} className="room-stage-btn room-stage-btn-rotate">회전</button>
            <button type="button" onClick={pickupSelected} disabled={placementBusy} className="room-stage-btn room-stage-btn-pickup">회수</button>
            <button type="button" onClick={() => setSelected(null)} className="room-stage-btn-close" aria-label="선택 해제">✕</button>
          </div>
        )}
        {!placing && !selectedItem && (
          <div className="room-stage-help" aria-hidden="true">드래그해서 돌려 보고, 바닥을 누르면 캐릭터가 걸어가요</div>
        )}
      </div>

      {/* 탭 */}
      <div className="room-tabs" role="tablist" aria-label="공간 꾸미기 메뉴">
        {[['inv', '인벤토리'], ['avatar', '캐릭터'], ['shop', '상점']].map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => { setTab(id); setPlacing(null); setSelected(null); }}
            className={`room-tab${tab === id ? ' is-active' : ''}`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 인벤토리 */}
      {tab === 'inv' && (
        <div className="room-panel">
          {/* 함께 다니는 친구·애완동물 */}
          <section className="room-section">
            <div className="room-section-head">
              <h4>친구 · 애완동물</h4>
              <span>눌러서 함께 다니기 켜고 끄기 · {walking.length}/{MAX_WALKING}</span>
            </div>
            {[...owned('friend'), ...owned('pet')].length ? (
              <div className="room-tile-grid">
                {[...owned('friend'), ...owned('pet')].map((item) => {
                  const on = walking.includes(item.id);
                  return (
                    <button
                      key={`${item.id}-${item.inventoryIndex}`}
                      type="button"
                      onClick={() => toggleWalking(item)}
                      aria-pressed={on}
                      className={`room-tile${on ? ' is-on' : ' is-off'}`}
                    >
                      <ItemThumb id={item.id} size={56} />
                      <span className="room-tile-name">{item.name}</span>
                      <span className="room-tile-badge">{on ? '함께 다니는 중' : '집에서 쉬는 중'}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="room-empty">아직 친구가 없어요. 상점의친구 ·애완동물에서 데려오면 내 공간을 돌아다녀요!</p>
            )}
          </section>

          {[['room', '가구·소품'], ['garden', '정원'], ['class', '교실'], ['cafe', '카페'], ['light', '조명']].map(([slot, label]) => (
            <section key={slot} className="room-section">
              <div className="room-section-head">
                <h4>{label}</h4>
                <span>누른 다음 바닥을 누르면 배치돼요</span>
              </div>
              {owned(slot).length ? (
                <div className="room-tile-grid">
                  {owned(slot).map((item) => {
                    const placedIn = SPACE_KEYS.find((sp) =>
                      Object.values(maps[sp]).some((p) => p.id === item.id));
                    const placedCount = SPACE_KEYS.reduce((count, sp) =>
                      count + Object.values(maps[sp]).filter((p) => p.id === item.id).length, 0);
                    const ownedCount = inventory.filter((id) => id === item.id).length;
                    return (
                      <button
                        key={`${item.id}-${item.inventoryIndex}`}
                        type="button"
                        onClick={() => startPlacing(item)}
                        className={`room-tile${placing === item.id ? ' is-placing' : placedIn ? ' is-placed' : ''}`}
                      >
                        <ItemThumb id={item.id} size={56} />
                        <span className="room-tile-name">{item.name}</span>
                        <span className="room-tile-badge">
                          {placedIn ? `${SPACE_TABS.find((entry) => entry.id === placedIn).visitLabel} · ${placedCount}/${ownedCount}` : `보유 ${ownedCount}개`}
                        </span>
                        {limitedGotLabel(student, item.id) && <span className="room-tile-badge">{limitedGotLabel(student, item.id)}</span>}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="room-empty">아직 없어요. 상점에서 사 보세요!</p>
              )}
            </section>
          ))}
          {['wall', 'floor'].map((slot) => (
            <section key={slot} className="room-section">
              <div className="room-section-head">
                <h4>{SLOT_LABEL[slot]}</h4>
                <span>내 방에 적용돼요</span>
              </div>
              {owned(slot).length ? (
                <div className="flex flex-wrap gap-2">
                  {owned(slot).map((item) => (
                    <button
                      key={`${item.id}-${item.inventoryIndex}`}
                      type="button"
                      onClick={() => applySkin(item)}
                      aria-pressed={skin[slot] === item.id}
                      className={`room-skin-chip${skin[slot] === item.id ? ' is-active' : ''}`}
                    >
                      <span className="room-skin-swatch" style={{ background: item.colors.b ? `linear-gradient(135deg, ${item.colors.a} 50%, ${item.colors.b} 50%)` : item.colors.a }} />
                      <span>{item.name}</span>
                      {skin[slot] === item.id && <em>적용 중</em>}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="room-empty">상점에서 사면 방 분위기를 바꿀 수 있어요!</p>
              )}
            </section>
          ))}
          <section className="room-section room-section-refund">
            <div className="room-section-head">
              <h4>아이템 환불</h4>
              <span>상점에서 산 내 공간 아이템은 물가 인상분을 뺀 가격의 50%로 환불할 수 있어요.</span>
            </div>
            {refundableItems.length ? (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {refundableItems.map((item) => (
                  <div key={`${item.id}-${item.inventoryIndex}`} className="room-refund-card">
                    <ItemThumb id={item.id} size={40} />
                    <div className="min-w-0 flex-1">
                      <div className="room-refund-name">{item.name}</div>
                      <div className="room-refund-price">+{fmt(Math.floor(refundBase(item.price, klass) * 0.5))} {klass.currency}</div>
                      <button type="button" onClick={() => refundItem(item)} disabled={Boolean(refundBusy)} className="room-refund-btn">
                        {refundBusy === `${item.id}:${item.inventoryIndex}` ? '처리 중...' : '환불하기'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="room-empty">아직 환불할 아이템이 없어요.</p>
            )}
          </section>
        </div>
      )}

      {/* 캐릭터 */}
      {tab === 'avatar' && (
        <div className="room-panel">
          <section className="room-section">
            <div className="room-section-head">
              <h4>내 캐릭터 ({myChars.length}/{CHAR_ITEMS.length}종)</h4>
              <span>상점에서 산 캐릭터는 언제든 바꿔 가며 놀 수 있어요.</span>
            </div>
            {myChars.length ? (
              <div className="room-tile-grid">
                {myChars.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => equipChar(c.base)}
                    aria-pressed={avatar.base === c.base}
                    className={`room-tile${avatar.base === c.base ? ' is-placing' : ''}`}
                  >
                    <ItemThumb id={c.id} size={60} />
                    <span className="room-tile-name">{c.name}</span>
                    {avatar.base === c.base && <span className="room-tile-badge">사용 중</span>}
                  </button>
                ))}
              </div>
            ) : (
              <div className="room-callout">
                아직 캐릭터가 없어요! 상점 → 캐릭터에서 마음에 드는 친구를 데려오세요.
              </div>
            )}
          </section>
          {['hat', 'face', 'acc'].map((slot) => (
            <section key={slot} className="room-section">
              <div className="room-section-head"><h4>{SLOT_LABEL[slot]}</h4></div>
              {owned(slot).length ? (
                <div className="room-tile-grid room-tile-grid-sm">
                  {owned(slot).map((item) => (
                    <button
                      key={`${item.id}-${item.inventoryIndex}`}
                      type="button"
                      onClick={() => equip(item)}
                      title={item.name}
                      aria-pressed={avatar[slot] === item.id}
                      className={`room-tile${avatar[slot] === item.id ? ' is-placing' : ''}`}
                    >
                      <ItemThumb id={item.id} size={48} />
                      <span className="room-tile-name">{item.name}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="room-empty">아직 없는 종류예요. 상점에서 사 보세요!</p>
              )}
            </section>
          ))}
        </div>
      )}

      {previewItem && (
        <div className="fixed inset-0 bg-black/45 flex items-center justify-center p-4 z-50" onClick={() => setPreviewItem(null)}>
          <div className="bg-white rounded-3xl shadow-xl p-6 w-full max-w-sm text-center space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="text-sm text-gray-400">캐릭터 3D 미리보기</div>
            <ItemThumb id={previewItem.id} size={190} />
            <h3 className="text-2xl">{previewItem.name}</h3>
            <p className="text-sm text-gray-500">구매하면 내 캐릭터로 선택해서 사용할 수 있어요.</p>
            <div className="text-amber-600">총 {fmt(costOf(previewItem) + taxForPart(costOf(previewItem), klass, 'item').tax)} {klass.currency}</div>
            <div className="flex gap-2">
              {!inventory.includes(previewItem.id) && (
                <button onClick={() => { setPreviewItem(null); buyItem(previewItem); }} disabled={Boolean(purchaseBusy)} className="flex-1 rounded-xl py-2 bg-purple-500 text-white disabled:opacity-40">구매하기</button>
              )}
              <button onClick={() => setPreviewItem(null)} className="flex-1 rounded-xl py-2 bg-gray-100 text-gray-500">닫기</button>
            </div>
          </div>
        </div>
      )}

      {/* 상점 */}
      {tab === 'shop' && (
        <div className="space-y-3">
          <LimitedMerchant klass={klass} student={student} />
          <div className="room-cat-chips">
            {CATS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setShopCat(id)}
                aria-pressed={shopCat === id}
                className={`room-cat-chip${shopCat === id ? ' is-active' : ''}`}
              >
                {label}
              </button>
            ))}
          </div>

          {shopCat === 'set' ? (
            <div className="grid sm:grid-cols-2 gap-3">
              {SETS.map((set) => {
                const { need, full, price, saved } = setPriceFor(set, inventory);
                const tax = taxForPart(price, klass, 'item').tax;
                const total = price + tax;
                const done = !need.length;
                return (
                  <div key={set.id} className={`room-shop-card room-set-card${done ? ' is-owned' : ''}`}>
                    <h4 className="room-set-title">{set.name}</h4>
                    <p className="room-set-desc">{set.desc}</p>
                    <div className="flex flex-wrap gap-1 mb-3">
                      {set.items.map((id) => ITEM_MAP[id] && (
                        <div key={id} className="text-center" style={{ width: 58 }}>
                          <ItemThumb id={id} size={42} />
                          <div className="room-set-item-name">{ITEM_MAP[id].name}</div>
                        </div>
                      ))}
                    </div>
                    {done ? (
                      <div className="room-owned-mark">세트 완성! ✓</div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => buySet(set)}
                        disabled={Boolean(purchaseBusy)}
                        className={`room-buy-btn${student.cash >= total ? '' : ' is-short'}`}
                      >
                        {fmt(total)} {klass.currency}
                        {tax > 0 && <span className="text-xs opacity-80 ml-1">(세금 {fmt(tax)})</span>}
                        <span className="text-xs line-through opacity-70 ml-2">{fmt(full)}</span>
                        <span className="text-xs ml-1">({set.off * 100}% 할인)</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : shopCat === 'char' ? (
            Object.entries(SPECIES_GROUP).map(([g, gLabel]) => (
              <div key={g}>
                <h4 className="room-shop-group">{gLabel}</h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3 mb-3">
                  {CHAR_ITEMS.filter((c) => c.group === g).map((c) => {
                    const has = inventory.includes(c.id);
                    const price = costOf(c);
                    const tax = taxForPart(price, klass, 'item').tax;
                    const total = price + tax;
                    return (
                      <div key={c.id} className={`room-shop-card${has ? ' is-owned' : ''}`}>
                        <ItemThumb id={c.id} size={68} />
                        <div className="room-shop-name">{c.name}</div>
                        {has ? (
                          <div className="flex gap-1 mt-2">
                            <button type="button" onClick={() => setPreviewItem(c)} className="room-mini-btn room-mini-btn-info">자세히 보기</button>
                            <button
                              type="button"
                              onClick={() => equipChar(c.base)}
                              className={`room-mini-btn ${avatar.base === c.base ? 'room-mini-btn-using' : 'room-mini-btn-switch'}`}
                            >
                              {avatar.base === c.base ? '사용 중 ✓' : '바꾸기'}
                            </button>
                          </div>
                        ) : (
                          <div className="flex gap-1 mt-2">
                            <button type="button" onClick={() => setPreviewItem(c)} className="room-mini-btn room-mini-btn-info">자세히 보기</button>
                            <button
                              type="button"
                              onClick={() => buyItem(c)}
                              disabled={Boolean(purchaseBusy)}
                              className={`room-mini-btn room-mini-btn-buy${student.cash >= total ? '' : ' is-short'}`}
                            >
                              <Icon name="lock" size={14} className="-mt-0.5" /> {fmt(total)}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3">
              {ITEMS.filter((i) => (CATS.find(([id]) => id === shopCat)[2] || []).includes(i.slot)).map((item) => {
                const has = inventory.includes(item.id);
                const stackable = isStackableRoomItem(item.slot);
                const ownedCount = inventory.filter((id) => id === item.id).length;
                const price = costOf(item);
                const tax = taxForPart(price, klass, 'item').tax;
                const total = price + tax;
                return (
                  <div key={item.id} className={`room-shop-card${has && !stackable ? ' is-owned' : ''}`}>
                    <ItemThumb id={item.id} size={60} />
                    <div className="room-shop-name">{item.name}</div>
                    <div className="room-shop-slot">{SLOT_LABEL[item.slot]}</div>
                    {has && !stackable ? (
                      <div className="room-owned-mark">보유 중 ✓</div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => buyItem(item)}
                        disabled={Boolean(purchaseBusy)}
                        className={`room-buy-btn${student.cash >= total ? '' : ' is-short'}`}
                      >
                        {stackable && has ? `＋ 하나 더 구매 (${ownedCount}개 보유)` : `${fmt(total)} ${klass.currency}`}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
