import { Suspense, lazy, useRef, useState } from 'react';
import { doc, getDoc, increment, runTransaction } from 'firebase/firestore';
import { db } from '../firebase';
import { fmt } from '../lib/util';
import { formatHeroSpecialStats, heroDateKey, normalizeHero } from '../lib/hero';
import { itemElement } from '../lib/heroFight';
import { petCareOf } from '../lib/heroPet';
import { SLOT_LABEL } from '../lib/items';
import { limitedBought, merchantOpen, merchantStock, withLimited } from '../lib/merchant';
import { itemPrice } from '../lib/pricing';
import { TAX_LEDGER_ID, taxForPart } from '../lib/taxes';
import { cashOf, roundCash, studentData } from '../lib/studentState';
import { useFlash } from '../lib/useFlash';
import ElementBadge from './ElementBadge.jsx';
import Icon from './Icon.jsx';
import { HeroItemVisual } from './HeroItemVisual.jsx';

// 가구 그림은 3D(three.js)를 쓴다. 용사 상점에서는 창을 열 때만 받도록 따로 부른다.
const ThumbProvider = lazy(() => import('../three/Thumbs.jsx').then((m) => ({ default: m.ThumbProvider })));
const ItemThumb = lazy(() => import('../three/Thumbs.jsx').then((m) => ({ default: m.ItemThumb })));

/* ===== 용사 상점·내 공간·한정 상인이 함께 쓰는 구매 계산 ===== */
/** 물가를 반영한 값과 아이템 세금. 화면과 거래가 같은 함수를 쓴다. */
export function purchaseCost(item, klass) {
  const price = itemPrice(item.price, klass);
  const { tax } = taxForPart(price, klass, 'item');
  return { price, tax, total: price + tax };
}

export const purchaseCostText = ({ price, tax, total }, currency) => (
  `상품가 ${fmt(price)} + 세금 ${fmt(tax)} = 총 ${fmt(total)}${currency}`
);

/** 구매 거래 안에서 아이템 세금을 공동기금 원장에 더한다. */
export function addItemTax(tx, classId, tax) {
  if (!(tax > 0)) return;
  tx.set(doc(db, 'classes', classId, 'taxLedger', TAX_LEDGER_ID), {
    pending: increment(tax),
    item: increment(tax),
    updatedAt: Date.now(),
  }, { merge: true });
}

/** 키우던 펫(성장 점수가 있는 펫)이 있으면 새 펫을 사도 바꾸지 않는다. 자란 만큼의 전투력을 말없이 잃지 않게. */
export const keepsGrownPet = (hero) => Boolean(hero?.pet) && petCareOf(hero).xp > 0;

/** 용사 아이템을 산 뒤의 rpg. 첫 캐릭터와 펫, 빈 칸의 장비는 바로 장착한다. */
export function withHeroItem(current, item) {
  const next = {
    ...current,
    owned: [...current.owned, item.id],
    character: item.slot === 'character' && !current.character ? item.id : current.character,
    equipment: { ...current.equipment },
  };
  if (item.slot === 'pet') {
    if (!keepsGrownPet(current)) next.pet = item.id;
  } else if (item.slot !== 'character' && !next.equipment[item.slot]) next.equipment[item.slot] = item.id;
  return next;
}

/* ===== 한정 물건 ===== */
/** 보관함에 붙이는 "한정 · 12-24 얻음". 한정 물건이 아니면 빈 글. */
export function limitedGotLabel(student, itemId) {
  const date = student?.limitedGot?.[itemId];
  return date ? `한정 · ${String(date).slice(5)} 얻음` : '';
}

/** 한정 물건 하나를 살 때 학생 문서에 쓸 값과 세금. 살 수 없으면 까닭을 담아 멈춘다. 거래 안에서 방금 읽은 값으로 부른다. */
export function limitedPurchase(student, item, klass, now = new Date()) {
  if (!merchantOpen(klass, now)) throw new Error('한정 상인이 떠났어요. 다음에 오면 다시 만나요.');
  const { furniture, gear } = merchantStock(now);
  if (![...furniture, gear].some((entry) => entry.id === item.id)) throw new Error('이번 주 물건이 바뀌었어요. 창을 닫고 다시 열어 주세요.');
  if (limitedBought(student, item.id)) throw new Error('이미 산 물건이에요. 한정 물건은 한 번만 살 수 있어요.');
  const { tax, total } = purchaseCost(item, klass);
  const patch = {
    cash: roundCash(cashOf(student) - total),
    limitedGot: withLimited(student, item.id, heroDateKey(now)),
  };
  if (item.id === gear.id) {
    const current = normalizeHero(student.rpg);
    if (!current.character) throw new Error('먼저 캐릭터를 구매해 주세요.');
    if (current.owned.includes(item.id)) throw new Error('이미 가지고 있는 아이템이에요.');
    patch.rpg = withHeroItem(current, item);
  } else {
    patch.inventory = [...(student.inventory || []), item.id];
  }
  if (cashOf(student) < total) throw new Error('현금이 부족해요.');
  return { patch, tax };
}

function MerchantWindow({ klass, student, onClose }) {
  const [busyId, setBusyId] = useState(null);
  const [msg, showMsg] = useFlash(3000);
  const busyRef = useRef(false);
  const { furniture, gear } = merchantStock();
  const hasHero = Boolean(normalizeHero(student.rpg).character);

  const buy = async (item) => {
    if (busyRef.current) return;
    if (!confirm(`'${item.name}'을(를) 살까요?\n${purchaseCostText(purchaseCost(item, klass), klass.currency)}\n한 번만 살 수 있고 환불은 안 돼요.`)) return;
    busyRef.current = true;
    setBusyId(item.id);
    try {
      const studentRef = doc(db, 'classes', klass.id, 'students', student.id);
      await runTransaction(db, async (tx) => {
        const s = studentData(await tx.get(studentRef));
        const settings = { ...klass, ...((await getDoc(doc(db, 'classes', klass.id))).data() || {}) };
        const { patch, tax } = limitedPurchase(s, item, settings);
        tx.update(studentRef, patch);
        addItemTax(tx, klass.id, tax);
      });
      showMsg({ type: 'ok', text: `'${item.name}' 구매 완료!` });
    } catch (e) {
      showMsg({ type: 'err', text: e.message });
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  };

  const card = (item) => {
    const isGear = item.id === gear.id;
    const { price, tax, total } = purchaseCost(item, klass);
    const boughtAt = student.limitedGot?.[item.id];
    const locked = isGear && !hasHero;
    return (
      <div key={item.id} className={`room-shop-card${boughtAt ? ' is-owned' : ''}`}>
        {isGear ? (
          <HeroItemVisual item={item} size={72} className="mx-auto" />
        ) : (
          <Suspense fallback={<div style={{ width: 72, height: 72 }} className="mx-auto rounded-xl bg-gray-100" />}>
            <ItemThumb id={item.id} size={72} />
          </Suspense>
        )}
        <div className="room-shop-name">{item.name}</div>
        <div className="room-shop-slot">
          {isGear ? (
            <>
              <div>용사 장비 · 전투력 +{item.power} <ElementBadge element={itemElement(item)} /></div>
              {formatHeroSpecialStats(item).map((stat) => <div key={stat}>{stat}</div>)}
            </>
          ) : `내 공간 · ${SLOT_LABEL[item.slot]}`}
          {tax > 0 && <div>상품 {fmt(price)} + 세금 {fmt(tax)}</div>}
        </div>
        {boughtAt ? (
          <div className="room-owned-mark">샀어요 ({String(boughtAt).slice(5)})</div>
        ) : (
          <button
            type="button"
            onClick={() => buy(item)}
            disabled={Boolean(busyId) || locked}
            className={`room-buy-btn${!locked && cashOf(student) >= total ? '' : ' is-short'}`}
          >
            {locked ? '캐릭터 먼저 구매' : busyId === item.id ? '사는 중...' : `${fmt(total)} ${klass.currency}`}
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="한정 상인"
        className="max-h-full w-full max-w-2xl space-y-4 overflow-y-auto rounded-3xl bg-white p-6 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div>
          <h3 className="text-2xl">한정 상인</h3>
          <p className="text-sm text-gray-500">물건마다 한 번만 살 수 있고 환불은 안 돼요. 다음 주에는 다른 물건을 가져와요.</p>
          <p className="text-sm text-gray-500">내 현금 {fmt(student.cash)} {klass.currency}</p>
        </div>
        {msg && (
          <div role="status" className={`rounded-2xl px-4 py-3 ${msg.type === 'ok' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'}`}>{msg.text}</div>
        )}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{[...furniture, gear].map(card)}</div>
        <button type="button" onClick={onClose} className="w-full rounded-xl bg-gray-100 py-2 text-gray-500">닫기</button>
      </div>
    </div>
  );
}

/**
 * 한정 상인이 온 날에만 보이는 띠와 창.
 * ownThumbs: 가구 그림을 그리는 ThumbProvider 가 바깥에 없는 화면(용사 상점)에서 켠다.
 */
export default function LimitedMerchant({ klass, student, ownThumbs = false }) {
  const [open, setOpen] = useState(false);
  if (!merchantOpen(klass)) return null;
  const merchantWindow = <MerchantWindow klass={klass} student={student} onClose={() => setOpen(false)} />;
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-left text-sm text-amber-700"
      >
        <Icon name="store" size={18} />
        <span className="flex-1"><b>오늘 한정 상인이 왔어요</b> · 이번 주 물건 3개</span>
        <span className="underline">구경하기</span>
      </button>
      {open && (
        <Suspense fallback={null}>
          {ownThumbs ? <ThumbProvider>{merchantWindow}</ThumbProvider> : merchantWindow}
        </Suspense>
      )}
    </div>
  );
}
