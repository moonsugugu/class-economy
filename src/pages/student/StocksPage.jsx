import { useEffect, useRef, useState } from 'react';
import { useOutletContext, Link } from 'react-router-dom';
import {
  collection, doc, query, where, orderBy, limit as qlimit,
  onSnapshot, getDoc, getDocs, runTransaction, increment, serverTimestamp,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { fmt, parseAmount, periodKeys, rankAssets } from '../../lib/util';
import {
  changePct, MARKET_PATH, MARKET_LABEL, DEFAULT_FX, DEFAULT_KRW_PER_UNIT,
  pendingSchedule, SCHEDULE_LABEL, stockCur, WALLET_FIELD,
  mergeSeedStocks, stockListsEqual, stockNameFor,
} from '../../lib/stocks';
import { applyScheduledTicks, repairMarketStocks } from '../../lib/marketSync';
import { isActiveStudent } from '../../lib/studentState';
import { TAX_LEDGER_ID, stockTradeTax } from '../../lib/taxes';

const stockTaxToClassUnits = (amount, cur, fx, kpu) => {
  const value = Math.max(0, Number(amount) || 0);
  if (cur === 'USD') return Math.floor((value * fx) / kpu);
  if (cur === 'KRW') return Math.floor(value / kpu);
  return Math.floor(value);
};

// 우리가 만든 안내(한글)는 그대로, 통신 오류 같은 영어 메시지는 쉬운 말로 바꿔요.
const errorText = (e) => (/[가-힣]/.test(e?.message || '')
  ? e.message
  : '연결이 불안정해요. 내 주식과 지갑을 확인한 뒤 다시 눌러 주세요.');

/* 미니 차트 */
function Spark({ data, up }) {
  if (!data || data.length < 2) return <div className="w-16" />;
  const min = Math.min(...data), max = Math.max(...data), r = max - min || 1;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * 60},${22 - ((v - min) / r) * 20}`).join(' ');
  return (
    <svg width="60" height="24" viewBox="0 0 60 24" className="shrink-0">
      <polyline points={pts} fill="none" stroke={up ? '#ef4444' : '#3b82f6'} strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

export default function StocksPage() {
  const { klass, student } = useOutletContext();
  const [market, setMarket] = useState(undefined); // undefined = 불러오는 중, null = 시장이 아직 없음
  const [tab, setTab] = useState('market');   // market | rank | log
  const [selId, setSelId] = useState(null); // 종목 코드만 기억하고 가격은 늘 지금 시세로 보여줘요
  const [qty, setQty] = useState(1);
  const [msg, setMsg] = useState(null);
  const [filter, setFilter] = useState('ALL');
  const [busy, setBusy] = useState(null); // buy | sell
  const busyRef = useRef(false);

  const stocks = market
    ? mergeSeedStocks(market.stocks || []).map((s) => ({ id: s.symbol, ...s }))
    : [];
  const sel = stocks.find((s) => s.id === selId) || null;
  const fx = market?.fx || DEFAULT_FX;

  // 시장 전체가 문서 1개 — 읽기 비용이 예전의 1/20이에요
  useEffect(() => {
    return onSnapshot(doc(db, ...MARKET_PATH(klass.id)), (snap) => {
      setMarket(snap.exists() ? snap.data() : null);
    });
  }, [klass.id]);

  // 학생 화면에 들어와도 예전 문서의 누락 종목·??? 이름을 안전하게 복구해요.
  useEffect(() => {
    if (!market?.stocks || stockListsEqual(market.stocks, stocks)) return;
    repairMarketStocks(klass.id).catch(() => { /* 표시에는 이미 복구값을 사용합니다. */ });
  }, [market?.stocks, klass.id]);

  // 예약 시세 변동(아침 8:30 · 오후 3:00) — 밀린 게 있으면 딱 한 번 적용
  useEffect(() => {
    if (market && pendingSchedule(market).length) applyScheduledTicks(klass.id);
  }, [market, klass.id]);

  const flash = (type, text) => {
    setMsg({ type, text });
    setTimeout(() => setMsg(null), 3500);
  };

  const kpu = Number(klass.krwPerUnit) || DEFAULT_KRW_PER_UNIT;
  const isUS = (s) => s?.market === 'US';
  /** 종목 가격을 그 종목의 통화로 표시 */
  const priceLabel = (s) => {
    const c = stockCur(s);
    if (c === 'USD') return `$${fmt(s.price)}`;
    if (c === 'KRW') return `${fmt(s.price)}원`;
    return `${fmt(s.price)} ${klass.currency}`;
  };
  const curMark = (s) => ({ USD: '$', KRW: '', UNIT: '' }[stockCur(s)]);
  const curSuffix = (s) => ({ USD: '', KRW: '원', UNIT: ` ${klass.currency}` }[stockCur(s)]);
  /** 학급화폐로 환산한 값 (총액 비교용) */
  const inUnits = (amount, s) => {
    const c = stockCur(s);
    if (c === 'USD') return (amount * fx) / kpu;
    if (c === 'KRW') return amount / kpu;
    return amount;
  };
  const classPriceLabel = (s) => `(약 ${fmt(Math.max(0, Math.round(inUnits(s.price, s))))}${klass.currency})`;

  const trade = async (side) => {
    if (!sel || busyRef.current) return;
    const n = parseAmount(Math.floor(Number(qty)));
    if (!n) return flash('err', '몇 주인지 1 이상으로 입력해 주세요.');
    const marketRef = doc(db, ...MARKET_PATH(klass.id));
    const studentRef = doc(db, 'classes', klass.id, 'students', student.id);
    const classRef = doc(db, 'classes', klass.id);
    const ledgerRef = doc(db, 'classes', klass.id, 'taxLedger', TAX_LEDGER_ID);
    const tradeRef = doc(collection(db, 'classes', klass.id, 'trades'));
    busyRef.current = true;
    setBusy(side);
    try {
      const logged = await runTransaction(db, async (tx) => {
        const mkt = (await tx.get(marketRef)).data();
        if (!mkt) throw new Error('아직 주식 시장이 열리지 않았어요.');
        const s = (await tx.get(studentRef)).data();
        // 설정만 읽으므로 트랜잭션 밖 읽기 — 학급 문서가 바뀔 때마다 다시 돌지 않게 해요
        const settings = { ...klass, ...((await getDoc(classRef)).data() || {}) };
        const liveStocks = mergeSeedStocks(mkt.stocks || []);
        const st = liveStocks.find((x) => x.symbol === sel.id);
        if (!st) throw new Error('지금은 거래할 수 없는 종목이에요.');
        if (!stockListsEqual(mkt.stocks || [], liveStocks)) {
          tx.update(marketRef, { stocks: liveStocks, updatedAt: Date.now() });
        }
        const price = st.price;
        const cur = stockCur(st);                 // KRW(한국) / USD(미국) / UNIT(우리 반)
        const field = WALLET_FIELD[cur];
        const wallet = s[field] || 0;
        const h = s.holdings?.[sel.id] || { qty: 0, avg: 0 };
        const currentFx = Number(mkt.fx) || fx;
        const currentKpu = Number(settings.krwPerUnit) || kpu;
        const baseAmount = price * n;
        const taxPart = side === 'buy' ? 'stockBuy' : 'stockSell';
        const tradeTax = stockTradeTax(side, price, n, h);
        const taxNative = tradeTax.tax;
        const taxFund = stockTaxToClassUnits(taxNative, cur, currentFx, currentKpu);
        const need = {
          KRW: '원이 부족해요! 은행 환전소에서 원(₩)으로 바꿔 오세요',
          USD: '달러가 부족해요! 은행 환전소에서 달러($)로 바꿔 오세요',
          UNIT: `${klass.currency}가 부족해요!`,
        }[cur];

        let entry;
        if (side === 'buy') {
          const cost = baseAmount;
          const debit = cost;
          if (wallet < debit) throw new Error(need);
          const nq = h.qty + n;
          tx.update(studentRef, {
            [field]: Math.round((wallet - debit) * 100) / 100,
            [`holdings.${sel.id}`]: {
              qty: nq,
              avg: Math.round(((h.avg * h.qty + debit) / nq) * 100) / 100,
              cur,
            },
          });
          entry = { price, total: cost, cur, tax: 0, taxFund: 0, net: -debit, profit: null, grossProfit: 0 };
        } else {
          if (h.qty < n) throw new Error('보유 수량이 부족해요!');
          const nq = h.qty - n;
          const gain = price * n;
          const netGain = gain - taxNative;
          tx.update(studentRef, {
            [field]: Math.round((wallet + netGain) * 100) / 100,
            [`holdings.${sel.id}`]: nq === 0 ? { qty: 0, avg: 0, cur } : { qty: nq, avg: h.avg, cur },
          });
          entry = {
            price, total: gain, cur, tax: taxNative, taxFund, net: netGain,
            grossProfit: Math.round(tradeTax.grossProfit * 100) / 100,
            profit: Math.round((tradeTax.grossProfit - taxNative) * 100) / 100,
          };
        }
        if (taxFund > 0) {
          tx.set(ledgerRef, {
            pending: increment(taxFund),
            [taxPart]: increment(taxFund),
            updatedAt: Date.now(),
          }, { merge: true });
        }
        // 매매일지도 결제와 함께 저장해요 (데이터가 차곡차곡 쌓여요)
        tx.set(tradeRef, {
          studentId: student.id,
          studentName: student.name,
          symbol: sel.id,
          name: sel.name,
          market: sel.market,
          side,
          qty: n,
          price: entry.price,
          total: entry.total,
          tax: entry.tax,
          taxFund: entry.taxFund,
          net: entry.net,
          cur: entry.cur,
          grossProfit: entry.grossProfit,
          profit: entry.profit,
          at: Date.now(),
          createdAt: serverTimestamp(),
        });
        return entry;
      });

      flash('ok', side === 'buy'
        ? `${sel.name} ${n}주 매수 완료! 매수 세금은 없어요.`
        : `${sel.name} ${n}주 매도 완료! 이익 ${fmt(logged.grossProfit)} 중 세금 ${fmt(logged.tax)}${logged.cur}를 누적했어요.`);
      setSelId(null); setQty(1);
    } catch (e) {
      flash('err', errorText(e));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const holdings = Object.entries(student.holdings || {})
    .filter(([, h]) => h.qty > 0)
    .map(([sym, h]) => ({ sym, ...h, stock: stocks.find((s) => s.id === sym) }))
    .filter((h) => h.stock);
  // 전체 평가액을 학급화폐로 환산해서 한 줄로 보여줘요
  const totalValue = holdings.reduce((a, h) => a + inUnits(h.stock.price * h.qty, h.stock), 0);

  const list = stocks.filter((s) => filter === 'ALL' || s.market === filter);
  const previewQty = Math.max(1, Math.floor(Number(qty) || 1));
  const previewHolding = sel ? (student.holdings?.[sel.id] || { qty: 0, avg: 0 }) : { qty: 0, avg: 0 };
  const previewSellTax = sel ? stockTradeTax('sell', sel.price, previewQty, previewHolding) : { tax: 0, grossProfit: 0 };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <h2 className="text-2xl">주식 투자</h2>
        <span className="text-xs bg-white rounded-xl px-3 py-1 text-gray-500 shadow-sm">
          1$ = {fmt(fx)} {klass.currency}
        </span>
        <span className="text-xs text-gray-400 hidden sm:inline">{SCHEDULE_LABEL} 자동 변동</span>
      </div>

      {msg && (
        <div className={`rounded-2xl px-4 py-3 ${msg.type === 'ok' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'}`}>
          {msg.text}
        </div>
      )}

      {/* 탭 */}
      <div className="flex gap-2">
        {[['market', '시장'], ['rank', '랭킹'], ['log', '매매일지']].map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`px-4 py-2 rounded-2xl transition ${tab === id ? 'bg-blue-500 text-white shadow' : 'bg-white text-gray-500'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'rank' && <RankBoard klass={klass} student={student} stocks={stocks} fx={fx} kpu={kpu} />}
      {tab === 'log' && <TradeLog klass={klass} student={student} stocks={stocks} />}

      {tab === 'market' && (
        <>
          {/* 내 지갑 */}
          <div className="bg-white rounded-3xl shadow p-4 flex flex-wrap gap-4 items-center">
            <span className="text-sm text-gray-400">내 지갑</span>
            <span>{fmt(student.cash)} {klass.currency}</span>
            <span>{fmt(student.krw || 0)}원</span>
            <span>${fmt(student.usd || 0)}</span>
            <Link to="/student/bank" className="ml-auto text-sm text-blue-500 underline">환전소 가기 →</Link>
          </div>

          {/* 내 보유 주식 */}
          {holdings.length > 0 && (
            <div data-tour="s-stocks" className="bg-white rounded-3xl shadow p-5">
              <div className="flex justify-between items-center mb-2 flex-wrap gap-2">
                <h3 className="text-lg">내 주식</h3>
                <div className="text-blue-600 tabular-nums text-sm">
                  평가액 {fmt(Math.round(totalValue))} {klass.currency}
                </div>
              </div>
              {holdings.map((h) => {
                const profit = Math.round((h.stock.price - h.avg) * h.qty * 100) / 100;
                return (
                  <button
                    key={h.sym}
                    onClick={() => { setSelId(h.stock.id); setQty(1); }}
                    className="w-full flex items-center gap-2 py-2 border-b border-gray-100 text-left hover:bg-blue-50/50 rounded-lg px-1"
                  >
                    <span className="shrink-0 rounded border border-gray-200 px-1.5 py-0.5 text-[11px] font-medium text-gray-500">{MARKET_LABEL[h.stock.market] || '우리 반'}</span>
                    <span className="flex-1">{h.stock.name} <span className="text-gray-400 text-sm">{h.qty}주</span></span>
                    <span className="tabular-nums text-sm">
                      {curMark(h.stock)}{fmt(Math.round(h.stock.price * h.qty * 100) / 100)}{curSuffix(h.stock)}
                    </span>
                    <span className={`w-24 text-right text-sm tabular-nums ${profit > 0 ? 'text-red-500' : profit < 0 ? 'text-blue-500' : 'text-gray-400'}`}>
                      {profit >= 0 ? '+' : ''}{curMark(h.stock)}{fmt(profit)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* 시장 */}
          <div className="bg-white rounded-3xl shadow p-5">
            <div className="flex gap-2 mb-3 flex-wrap">
              {[['ALL', '전체'], ['KR', '한국'], ['US', '미국($)'], ['CUSTOM', '우리반']].map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setFilter(id)}
                  className={`px-3 py-1 rounded-xl text-sm ${filter === id ? 'bg-blue-500 text-white' : 'bg-gray-100 text-gray-500'}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {list.map((s) => {
              const pct = changePct(s);
              return (
                <button
                  key={s.id}
                  onClick={() => { setSelId(s.id); setQty(1); }}
                  className="w-full flex items-center gap-2 py-2 border-b border-gray-100 text-left hover:bg-blue-50/50 rounded-lg px-1"
                >
                  <span className="shrink-0 rounded border border-gray-200 px-1.5 py-0.5 text-[11px] font-medium text-gray-500">{MARKET_LABEL[s.market] || '우리 반'}</span>
                  <span className="flex-1 min-w-0 break-keep">{s.name}</span>
                  <span className="hidden sm:block shrink-0"><Spark data={s.history} up={pct >= 0} /></span>
                  <span className="sm:w-40 shrink-0 text-right tabular-nums text-sm whitespace-nowrap">
                    {priceLabel(s)} <span className="block sm:inline text-[11px] text-gray-400 font-normal">{classPriceLabel(s)}</span>
                  </span>
                  <span className={`w-14 sm:w-16 shrink-0 text-right text-sm tabular-nums ${pct > 0 ? 'text-red-500' : pct < 0 ? 'text-blue-500' : 'text-gray-400'}`}>
                    {pct > 0 ? '▲' : pct < 0 ? '▼' : '−'}{Math.abs(pct).toFixed(1)}%
                  </span>
                </button>
              );
            })}
            {!stocks.length && (
              <div className="text-center text-gray-400 py-8">{market === undefined ? '시세를 불러오는 중...' : '아직 주식 시장이 열리지 않았어요. 선생님이 곧 열어 주실 거예요!'}</div>
            )}
          </div>
        </>
      )}

      {/* 매매 모달 */}
      {sel && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setSelId(null)}>
          <div className="bg-white rounded-3xl p-6 w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-xl mb-1 flex items-center gap-2">{sel.name} <span className="shrink-0 rounded border border-gray-200 px-1.5 py-0.5 text-[11px] font-medium text-gray-500">{MARKET_LABEL[sel.market] || '우리 반'}</span></h3>
            <div className="text-3xl text-blue-600 tabular-nums mb-1">
              {priceLabel(sel)} <span className="text-sm font-normal text-gray-400">{classPriceLabel(sel)}</span>
            </div>
            <div className="text-sm text-gray-400 mb-4">
              보유 {(student.holdings?.[sel.id]?.qty || 0)}주 · 내 지갑{' '}
              {{
                USD: `$${fmt(student.usd || 0)}`,
                KRW: `${fmt(student.krw || 0)}원`,
                UNIT: `${fmt(student.cash)} ${klass.currency}`,
              }[stockCur(sel)]}
            </div>
            {stockCur(sel) !== 'UNIT' && (
              <div className="bg-emerald-50 text-emerald-700 text-xs rounded-xl px-3 py-2 mb-3">
                {stockCur(sel) === 'USD'
                  ? <>미국 주식은 <b>달러($)</b>로 사고팔아요.</>
                  : <>한국 주식은 <b>원(₩)</b>으로 사고팔아요.</>}
                {' '}없으면 은행 <b>환전소</b>에서 바꿔 오세요!
              </div>
            )}
            <div className="flex items-center gap-2 mb-2">
              <button onClick={() => setQty(Math.max(1, qty - 1))} className="w-10 h-10 rounded-xl bg-gray-100 text-xl">−</button>
              <input
                type="number" min="1" value={qty}
                onChange={(e) => setQty(e.target.value)}
                className="flex-1 text-center rounded-xl border border-gray-200 py-2 text-xl outline-none"
              />
              <button onClick={() => setQty(Number(qty) + 1)} className="w-10 h-10 rounded-xl bg-gray-100 text-xl">+</button>
            </div>
            <div className="text-center text-gray-500 mb-4 tabular-nums">
              총 {curMark(sel)}
              {fmt(Math.round(sel.price * Math.max(1, Math.floor(Number(qty) || 1)) * 100) / 100)}
              {curSuffix(sel)}
            </div>
            <div className="mb-4 rounded-xl bg-emerald-50 px-3 py-2 text-center text-xs text-emerald-700">
              매수 세금 0 · 매도 이익 세금 {fmt(previewSellTax.tax)} (예상 이익 {fmt(previewSellTax.grossProfit)}) {curSuffix(sel) || stockCur(sel)}
            </div>
            {msg?.type === 'err' && (
              <div className="rounded-2xl px-4 py-3 mb-3 bg-rose-50 text-rose-600">{msg.text}</div>
            )}
            <div className="flex gap-2">
              <button disabled={!!busy} onClick={() => trade('buy')} className="flex-1 rounded-2xl py-3 bg-red-500 hover:bg-red-600 text-white text-lg">{busy === 'buy' ? '처리 중...' : '매수'}</button>
              <button disabled={!!busy} onClick={() => trade('sell')} className="flex-1 rounded-2xl py-3 bg-blue-500 hover:bg-blue-600 text-white text-lg">{busy === 'sell' ? '처리 중...' : '매도'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- 우리 반 랭킹 (오늘 / 이번 주 / 이번 달) ---------- */
function RankBoard({ klass, student, stocks, fx, kpu }) {
  const [rows, setRows] = useState(null);
  const [period, setPeriod] = useState('d');

  useEffect(() => {
    (async () => {
      const snap = await getDocs(collection(db, 'classes', klass.id, 'students'));
      setRows(snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter(isActiveStudent));
    })();
  }, [klass.id, period]);

  if (!rows) return <div className="bg-white rounded-3xl shadow p-8 text-center text-gray-400">랭킹을 불러오는 중...</div>;

  const keys = periodKeys();
  const ranked = rows
    .map((r) => {
      const now = rankAssets(r, stocks, fx, kpu);
      const base = r.snap?.[period];
      // 기준 기록이 없거나 기간이 바뀌었으면 아직 변화 없음(0)으로 봐요
      const start = base && base.k === keys[period] ? base.v : now;
      return { ...r, now, gain: now - start, rate: start > 0 ? ((now - start) / start) * 100 : 0 };
    })
    .sort((a, b) => b.gain - a.gain);

  const label = { d: '오늘', w: '이번 주', m: '이번 달' };

  return (
    <div className="bg-white rounded-3xl shadow p-5">
      <div className="flex gap-2 mb-3">
        {[['d', '오늘'], ['w', '이번 주'], ['m', '이번 달']].map(([id, t]) => (
          <button
            key={id}
            onClick={() => setPeriod(id)}
            className={`px-4 py-1.5 rounded-xl text-sm ${period === id ? 'bg-amber-600 text-white' : 'bg-gray-100 text-gray-500'}`}
          >
            {t}
          </button>
        ))}
        <span className="ml-auto text-xs text-gray-400 self-center">{label[period]} 얼마나 늘었나 순위</span>
      </div>
      {ranked.map((r, i) => {
        const me = r.id === student.id;
        return (
          <div
            key={r.id}
            className={`flex items-center gap-2 py-2 border-b border-gray-100 rounded-lg px-2 ${me ? 'bg-amber-50' : ''}`}
          >
            <span className={`w-8 text-center text-sm ${i < 3 ? 'font-bold text-amber-700' : 'text-gray-400'}`}>{i + 1}</span>
            <span className="text-xl">{r.avatar?.base || '🙂'}</span>
            <span className={`flex-1 ${me ? 'text-amber-700' : ''}`}>{r.name}{me && ' (나)'}</span>
            <span className="text-sm text-gray-400 tabular-nums hidden sm:inline">{fmt(r.now)}</span>
            <span className={`w-24 text-right tabular-nums ${r.gain > 0 ? 'text-red-500' : r.gain < 0 ? 'text-blue-500' : 'text-gray-400'}`}>
              {r.gain >= 0 ? '+' : ''}{fmt(r.gain)}
            </span>
          </div>
        );
      })}
      {!ranked.length && <div className="text-center text-gray-400 py-6">아직 친구들이 없어요.</div>}
      <p className="text-xs text-gray-400 mt-3">
        * 총자산 = 현금 + 예금 + 달러 + 주식 평가액. {label[period]} 시작할 때와 비교한 금액이에요.
      </p>
    </div>
  );
}

/* ---------- 매매일지 ---------- */
function TradeLog({ klass, student, stocks }) {
  const [rows, setRows] = useState(null);
  const [mine, setMine] = useState(true);

  useEffect(() => {
    const base = collection(db, 'classes', klass.id, 'trades');
    const q = mine
      ? query(base, where('studentId', '==', student.id), orderBy('at', 'desc'), qlimit(50))
      : query(base, orderBy('at', 'desc'), qlimit(50));
    return onSnapshot(q, (snap) => setRows(snap.docs.map((d) => ({ id: d.id, ...d.data() }))));
  }, [klass.id, student.id, mine]);

  return (
    <div className="bg-white rounded-3xl shadow p-5">
      <div className="flex gap-2 mb-3">
        {[[true, '내 기록'], [false, '우리 반 전체']].map(([v, t]) => (
          <button
            key={String(v)}
            onClick={() => setMine(v)}
            className={`px-4 py-1.5 rounded-xl text-sm ${mine === v ? 'bg-indigo-500 text-white' : 'bg-gray-100 text-gray-500'}`}
          >
            {t}
          </button>
        ))}
      </div>
      {!rows ? (
        <div className="text-center text-gray-400 py-6">불러오는 중...</div>
      ) : !rows.length ? (
        <div className="text-center text-gray-400 py-8">아직 거래 기록이 없어요. 첫 투자를 해보세요!</div>
      ) : (
        rows.map((t) => (
          <div key={t.id} className="flex items-center gap-2 py-2 border-b border-gray-100 text-sm">
            <span className={`px-2 py-0.5 rounded-lg text-xs ${t.side === 'buy' ? 'bg-red-100 text-red-600' : 'bg-blue-100 text-blue-600'}`}>
              {t.side === 'buy' ? '매수' : '매도'}
            </span>
            <span className="flex-1">
              {!mine && <b className="text-gray-500">{t.studentName} </b>}
              {stocks.find((stock) => stock.symbol === t.symbol)?.name
                || stockNameFor({ symbol: t.symbol, name: t.name })} <span className="text-gray-400">{t.qty}주</span>
            </span>
            <span className="tabular-nums text-gray-500">
              {t.cur === 'USD' ? '$' : ''}{fmt(t.total)}
            </span>
            {t.side === 'sell' && t.profit != null && (
              <span className={`w-20 text-right tabular-nums ${t.profit > 0 ? 'text-red-500' : t.profit < 0 ? 'text-blue-500' : 'text-gray-400'}`}>
                {t.profit >= 0 ? '+' : ''}{t.cur === 'USD' ? '$' : ''}{fmt(t.profit)}
              </span>
            )}
            <span className="text-[11px] text-gray-300 w-16 text-right hidden sm:block">
              {new Date(t.at).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })}
            </span>
          </div>
        ))
      )}
    </div>
  );
}
