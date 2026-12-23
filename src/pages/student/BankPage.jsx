import { useEffect, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  collection, doc, query, where, onSnapshot,
  getDoc, runTransaction, serverTimestamp,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { MARKET_PATH, DEFAULT_FX, DEFAULT_KRW_PER_UNIT, mergeSeedStocks } from '../../lib/stocks';
import {
  fmt, parseAmount, WEEK_MS, DAY_MS, SAVINGS_TERMS, savingsRateFor, savingsPayout, netAssets,
} from '../../lib/util';
import {
  depositRateFor, withdrawalFeeFor, savingsSignupBonusFor,
} from '../../lib/economyEvents.js';
import {
  BANKRUPTCY_GRANT, DEFAULT_LOAN_LIMIT, depositInterest, settleDeposit, depositClockAfterAdding, loanDueAmount, loanInterestRate, loanIsDue,
  loanLimitFor, loanRateFor, LOAN_TERM_MS, unpaidPrincipal,
} from '../../lib/loans.js';
import { heroDateKey } from '../../lib/hero';
import { bumpQuest } from '../../lib/quests';

const numberOf = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

const millisOf = (value) => {
  if (value && typeof value.toMillis === 'function') return value.toMillis();
  return numberOf(value);
};

// 우리가 만든 안내(한글)는 그대로, 통신 오류 같은 영어 메시지는 쉬운 말로 바꿔요.
const errorText = (e) => (/[가-힣]/.test(e?.message || '')
  ? e.message
  : '연결이 불안정해요. 내 돈을 확인한 뒤 다시 눌러 주세요.');

export default function BankPage() {
  const { klass, student } = useOutletContext();
  const [fx, setFx] = useState(DEFAULT_FX);
  const [exAmount, setExAmount] = useState('');
  const [exDir, setExDir] = useState('buy'); // buy=사기, sell=팔기
  const [exCur, setExCur] = useState('KRW'); // KRW=원, USD=달러
  const [amount, setAmount] = useState('');
  const [savAmount, setSavAmount] = useState('');
  const [savDays, setSavDays] = useState(14);
  const [accounts, setAccounts] = useState(null); // null = 아직 불러오는 중
  const [loans, setLoans] = useState([]);
  const [market, setMarket] = useState(undefined); // undefined = 불러오는 중, null = 시장이 아직 없음
  const [loanAmount, setLoanAmount] = useState('');
  const [msg, setMsg] = useState(null);
  const [clock, setClock] = useState(Date.now());
  const [busy, setBusy] = useState(null); // 처리 중인 버튼 이름
  const busyRef = useRef(false);

  const studentRef = doc(db, 'classes', klass.id, 'students', student.id);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const q = query(
      collection(db, 'classes', klass.id, 'accounts'),
      where('studentId', '==', student.id)
    );
    return onSnapshot(q, (snap) =>
      setAccounts(snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.startAt - a.startAt))
    );
  }, [klass.id, student.id]);

  useEffect(() => {
    const q = query(
      collection(db, 'classes', klass.id, 'loans'),
      where('studentId', '==', student.id)
    );
    return onSnapshot(q, (snap) =>
      setLoans(snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.borrowedAt || 0) - (a.borrowedAt || 0)))
    );
  }, [klass.id, student.id]);

  // 환율은 시장 문서에서 실시간으로 받아와요
  useEffect(() => {
    return onSnapshot(doc(db, ...MARKET_PATH(klass.id)), (snap) => {
      setMarket(snap.exists() ? snap.data() : null);
      if (snap.exists()) setFx(snap.data().fx || DEFAULT_FX);
    });
  }, [klass.id]);

  const flash = (type, text) => {
    setMsg({ type, text });
    setTimeout(() => setMsg(null), 3500);
  };

  /** 돈이 움직이는 일은 한 번에 하나만 — 처리 중에 또 누른 것은 무시해요 */
  const locked = async (name, job) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(name);
    try {
      await job();
    } catch (e) {
      flash('err', errorText(e));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const readStudent = async (tx) => {
    const s = (await tx.get(studentRef)).data();
    if (!s) throw new Error('내 정보를 찾지 못했어요. 선생님께 알려 주세요.');
    return s;
  };

  /* ----- 환전소: 학급화폐 ↔ 원(₩) / 달러($) ----- */
  const kpu = Number(klass.krwPerUnit) || DEFAULT_KRW_PER_UNIT; // 학급화폐 1개 = 몇 원
  const classUsdRate = kpu / (Number(fx) || DEFAULT_FX);
  const fmtRate = (value) => Number(value || 0).toLocaleString('ko-KR', { maximumFractionDigits: 2 });
  const depositRate = depositRateFor(klass);
  const withdrawalFee = withdrawalFeeFor(klass);
  // 보너스는 보너스가 붙은 적금이 없을 때 하나에만 준다(1원짜리 적금을 여러 개 만들어 보너스를 거듭 받는 것을 막는다)
  const savingsSignupBonus = (accounts || []).some((a) => a.status === 'active' && numberOf(a.bonus) > 0) ? 0 : savingsSignupBonusFor(klass);
  const currentLoans = loans.filter((loan) => ['active', 'overdue'].includes(loan.status));
  const loanLimit = loanLimitFor(klass) || DEFAULT_LOAN_LIMIT;
  const availableLoan = Math.max(0, loanLimit - unpaidPrincipal(loans));
  const studentNetAssets = netAssets(
    student,
    mergeSeedStocks(market?.stocks || []),
    fx,
    kpu,
    (accounts || []).filter((account) => account.status === 'active'),
    loans
  );
  // 시세와 적금이 오기 전에는 순자산이 실제보다 적게 나와서 파산 판단에 쓰지 않아요
  const assetsReady = market !== undefined && accounts !== null;
  const canGoBankrupt = assetsReady && studentNetAssets < 0;
  // 학급화폐 1개로 살 수 있는 양
  const rate = exCur === 'KRW' ? kpu : kpu / fx;   // 원: kpu원, 달러: kpu/fx달러
  const unitCost = (v, useFx = fx) => (exCur === 'KRW' ? v / kpu : (v * useFx) / kpu); // v를 사는 데 드는 학급화폐

  const exchange = () => locked('exchange', async () => {
    const v = parseAmount(exAmount);
    if (!v) return flash('err', '바꿀 금액은 1 이상의 자연수로 입력해 주세요.');
    const field = exCur === 'KRW' ? 'krw' : 'usd';
    const label = exCur === 'KRW' ? '원' : '달러';
    const received = await runTransaction(db, async (tx) => {
      const s = await readStudent(tx);
      const mkt = (await tx.get(doc(db, ...MARKET_PATH(klass.id)))).data();
      if (!mkt) throw new Error('주식 시장이 열리면 환전할 수 있어요.');
      const liveFx = Number(mkt.fx) || DEFAULT_FX;
      if (exDir === 'buy') {
        const cost = Math.ceil(unitCost(v, liveFx));
        if (numberOf(s.cash) < cost) throw new Error(`${klass.currency}가 부족해요!`);
        tx.update(studentRef, { cash: numberOf(s.cash) - cost, [field]: numberOf(s[field]) + v });
        return v;
      }
      if (numberOf(s[field]) < v) throw new Error(`${label}가 부족해요!`);
      const got = Math.floor(unitCost(v, liveFx));
      if (got < 1) throw new Error(`금액이 너무 적어서 받을 ${klass.currency}가 0이에요. 더 큰 금액을 바꿔 주세요.`);
      tx.update(studentRef, { [field]: numberOf(s[field]) - v, cash: numberOf(s.cash) + got });
      return got;
    });
    flash('ok', exDir === 'buy'
      ? `${fmt(v)}${label}로 바꿨어요! 이제 ${exCur === 'KRW' ? '한국' : '미국'} 주식을 살 수 있어요.`
      : `${fmt(received)} ${klass.currency}로 바꿨어요!`);
    setExAmount('');
  });

  /* ----- 예금: 자유 입출금 + 주 단위 이자 ----- */
  const move = (dir) => locked(dir > 0 ? 'deposit' : 'withdraw', async () => {
    const amt = parseAmount(amount);
    if (!amt) return flash('err', '금액은 1 이상의 자연수로 입력해 주세요.');
    const today = heroDateKey();
    const settled = await runTransaction(db, async (tx) => {
      const s = await readStudent(tx);
      const now = Date.now();
      const cash = numberOf(s.cash);
      // 잔액이 바뀌기 전에 다 찬 주의 이자를 먼저 정산한다. 덜 찬 주의 기간은 버리지 않는다.
      const { interest, deposit, startedAt } = settleDeposit(numberOf(s.deposit), millisOf(s.depositLastAt), depositRate, now);
      if (dir > 0) {
        if (cash < amt) throw new Error('현금이 부족해요.');
        tx.update(studentRef, {
          cash: cash - amt, deposit: deposit + amt, depositLastAt: depositClockAfterAdding(deposit, startedAt, amt, now),
          daily: bumpQuest(s, 'deposit', today),
        });
      } else {
        if (deposit < amt) throw new Error('예금이 부족해요.');
        if (withdrawalFee > amt) throw new Error(`출금 수수료 ${fmt(withdrawalFee)}보다 적은 금액은 출금할 수 없어요.`);
        tx.update(studentRef, { cash: cash + amt - withdrawalFee, deposit: deposit - amt, depositLastAt: startedAt || now });
      }
      return interest;
    });
    setAmount('');
    flash('ok', `${dir > 0 ? '입금 완료!' : '출금 완료!'}${settled > 0 ? ` 그동안 쌓인 이자 ${fmt(settled)}${klass.currency}도 예금에 넣었어요.` : ''}`);
  });

  const { interest: pendingInterest } = depositInterest(
    numberOf(student.deposit), millisOf(student.depositLastAt), depositRate, clock
  );

  const claimInterest = () => locked('interest', async () => {
    await runTransaction(db, async (tx) => {
      const s = await readStudent(tx);
      const deposit = numberOf(s.deposit);
      const startedAt = millisOf(s.depositLastAt);
      const { weeks, interest } = depositInterest(deposit, startedAt, depositRate);
      if (interest < 1) throw new Error('아직 이자가 쌓이지 않았어요. 7일마다 이자가 생겨요!');
      tx.update(studentRef, {
        deposit: deposit + interest,
        depositLastAt: startedAt + weeks * WEEK_MS,
      });
    });
    flash('ok', '이자를 받았어요!');
  });

  /* ----- 적금: 기간 약정 + 높은 이율 ----- */
  const openSavings = () => locked('openSavings', async () => {
    const amt = parseAmount(savAmount);
    if (!amt) return flash('err', '적금 금액은 1 이상의 자연수로 입력해 주세요.');
    const accRef = doc(collection(db, 'classes', klass.id, 'accounts'));
    await runTransaction(db, async (tx) => {
      const s = await readStudent(tx);
      if (numberOf(s.cash) < amt) throw new Error('현금이 부족해요.');
      tx.update(studentRef, { cash: numberOf(s.cash) - amt });
      tx.set(accRef, {
        studentId: student.id,
        type: 'savings',
        amount: amt,
        rate: savingsRateFor(klass.savingsRate, savDays), // 기간이 길수록 높은 이율로 고정
        bonus: savingsSignupBonus, // 이벤트 보너스는 만기 때만 지급 (바로 주면 가입·해지 반복으로 돈이 늘어나요)
        days: Number(savDays),
        startAt: Date.now(),
        status: 'active',
        createdAt: serverTimestamp(),
      });
    });
    setSavAmount('');
    flash('ok', `${savDays}일 적금 가입 완료!${savingsSignupBonus > 0 ? ` 보너스 ${fmt(savingsSignupBonus)}${klass.currency}는 만기 때 함께 받아요.` : ''}`);
  });

  const payout = (a) => savingsPayout(a.amount, a.rate, a.days) + numberOf(a.bonus);

  const closeSavings = (a, mature) => locked(`savings-${a.id}`, async () => {
    if (!mature && !confirm(`중도 해지하면 이자${numberOf(a.bonus) > 0 ? '와 보너스' : ''} 없이 원금만 돌려받아요. 해지할까요?`)) return;
    const back = await runTransaction(db, async (tx) => {
      const accRef = doc(db, 'classes', klass.id, 'accounts', a.id);
      const acc = (await tx.get(accRef)).data();
      if (acc?.status !== 'active') throw new Error('이미 처리된 적금이에요.');
      const s = await readStudent(tx);
      const amt = mature ? payout(acc) : numberOf(acc.amount);
      tx.update(accRef, { status: mature ? 'paid' : 'canceled' });
      tx.update(studentRef, { cash: numberOf(s.cash) + amt });
      return amt;
    });
    flash('ok', mature ? `만기! ${fmt(back)}${klass.currency}를 받았어요!` : '원금을 돌려받았어요.');
  });

  const applyLoan = () => locked('loan', async () => {
    const amt = parseAmount(loanAmount);
    if (!amt) return flash('err', '대출 금액은 1 이상의 자연수로 입력해 주세요.');
    if (amt > availableLoan) return flash('err', `현재 대출 가능 금액은 ${fmt(availableLoan)}${klass.currency}예요.`);
    const now = Date.now();
    const loansRef = collection(db, 'classes', klass.id, 'loans');
    const loanRef = doc(loansRef);
    await runTransaction(db, async (tx) => {
      const s = await readStudent(tx);
      const mine = await tx.get(query(loansRef, where('studentId', '==', student.id)));
      // 설정만 읽으므로 트랜잭션 밖 읽기 — 학급 문서가 바뀔 때마다 다시 돌지 않게 해요
      const classData = (await getDoc(doc(db, 'classes', klass.id))).data() || klass;
      const left = loanLimitFor(classData) - unpaidPrincipal(mine.docs.map((d) => d.data()));
      if (amt > Math.max(0, left)) throw new Error('대출 한도를 초과했어요.');
      tx.set(loanRef, {
        studentId: student.id,
        studentName: s.name || student.name,
        principal: amt,
        rate: loanRateFor(classData),
        borrowedAt: now,
        dueAt: now + LOAN_TERM_MS,
        status: 'active',
        createdAt: serverTimestamp(),
      });
      tx.update(studentRef, { cash: numberOf(s.cash) + amt });
    });
    setLoanAmount('');
    flash('ok', `대출 ${fmt(amt)}${klass.currency}이 실행됐어요. 지금 갚아도 기본 이자율은 그대로 적용돼요.`);
  });

  const repayLoan = (loan) => locked(`loan-${loan.id}`, async () => {
    if (!window.confirm(`${fmt(loanDueAmount(loan, clock))}${klass.currency}을 상환할까요?`)) return;
    const paid = await runTransaction(db, async (tx) => {
      const loanRef = doc(db, 'classes', klass.id, 'loans', loan.id);
      const latestLoan = (await tx.get(loanRef)).data() || {};
      const s = await readStudent(tx);
      if (!['active', 'overdue'].includes(latestLoan.status)) throw new Error('이미 처리된 대출이에요.');
      const latestDue = loanDueAmount(latestLoan, Date.now());
      if (numberOf(s.cash) < latestDue) throw new Error('현금이 부족해요.');
      tx.update(loanRef, { status: 'paid', paidAt: Date.now(), interest: latestDue - numberOf(latestLoan.principal) });
      tx.update(studentRef, { cash: numberOf(s.cash) - latestDue });
      return latestDue;
    });
    flash('ok', `대출 ${fmt(paid)}${klass.currency}을 상환했어요.`);
  });

  const requestBankruptcy = () => locked('bankruptcy', async () => {
    if (!canGoBankrupt) return flash('err', '순자산이 0보다 작을 때만 파산 신청할 수 있어요.');
    await runTransaction(db, async (tx) => {
      const s = await readStudent(tx);
      if (['requested', 'mission', 'submitted'].includes(s.bankruptcy?.status)) throw new Error('이미 진행 중인 파산 신청이 있어요.');
      tx.update(studentRef, {
        bankruptcy: {
          status: 'requested',
          requestedAt: Date.now(),
          assetAtRequest: studentNetAssets,
        },
      });
    });
    flash('ok', '담임 선생님께 파산 신청을 보냈어요.');
  });

  const submitVolunteer = () => locked('volunteer', async () => {
    await runTransaction(db, async (tx) => {
      const s = await readStudent(tx);
      if (s.bankruptcy?.status !== 'mission') throw new Error('선생님이 먼저 봉사 미션을 승인해야 해요.');
      tx.update(studentRef, {
        bankruptcy: { ...s.bankruptcy, status: 'submitted', submittedAt: Date.now() },
      });
    });
    flash('ok', '봉사활동 완료를 제출했어요. 선생님 확인을 기다려 주세요.');
  });

  const active = (accounts || []).filter((a) => a.status === 'active');
  const exValue = parseAmount(exAmount);
  const savValue = parseAmount(savAmount);
  const savPayout = savValue
    ? savingsPayout(savValue, savingsRateFor(klass.savingsRate, savDays), savDays)
    : 0;

  return (
    <div className="space-y-4">
      <h2 className="text-2xl">우리 반 은행</h2>
      <div className="bg-white rounded-3xl shadow p-6 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-xl">대출</h3>
          <span className="text-sm text-gray-500">주 이자 {fmt(loanRateFor(klass))}% · 한도 {fmt(loanLimit)} {klass.currency}</span>
        </div>
        <p className="text-xs text-gray-400">언제든 상환할 수 있고 기본 이자율은 그대로 적용돼요. 만기 후에는 연체 일수마다 이자율이 1%p씩 올라가요. 현재 가능 금액: <b className="text-indigo-600">{fmt(availableLoan)} {klass.currency}</b></p>
        <div className="flex gap-2 flex-wrap">
          <input
            type="number"
            min="1"
            value={loanAmount}
            onChange={(e) => setLoanAmount(e.target.value)}
            placeholder="빌릴 금액"
            className="rounded-xl border border-gray-200 px-3 py-2 w-32 focus:border-indigo-400 outline-none"
          />
          <button disabled={!!busy} onClick={applyLoan} className="rounded-xl px-4 py-2 bg-indigo-500 hover:bg-indigo-600 text-white">{busy === 'loan' ? '처리 중...' : '대출받기'}</button>
        </div>
        {currentLoans.length > 0 && (
          <div className="space-y-2 pt-1">
            {currentLoans.map((loan) => {
              const due = loanDueAmount(loan, clock);
              const dueNow = loanIsDue(loan, clock);
              const currentRate = loanInterestRate(loan, clock);
              return (
                <div key={loan.id} className={`rounded-2xl border p-3 ${dueNow ? 'border-rose-200 bg-rose-50' : 'border-indigo-100 bg-indigo-50/50'}`}>
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="flex-1 text-sm">
                      <b>{fmt(loan.principal)} {klass.currency}</b> 대출 · 상환액 <b>{fmt(due)} {klass.currency}</b>
                      <div className="text-xs text-gray-500 mt-1">{dueNow ? `연체 이자율 ${fmt(currentRate)}%` : `미리 상환 가능 · ${new Date(loan.dueAt).toLocaleDateString('ko-KR')} 만기 · 이자율 ${fmt(currentRate)}%`}</div>
                    </div>
                    <button disabled={!!busy} onClick={() => repayLoan(loan)} className="rounded-xl px-3 py-2 text-sm bg-rose-500 text-white">{busy === `loan-${loan.id}` ? '처리 중...' : '상환하기'}</button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {(canGoBankrupt || student.bankruptcy?.status) && (
        <div className="rounded-3xl border border-rose-200 bg-rose-50 shadow p-6 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-xl">파산 신청·회생</h3>
            <span className="text-sm text-rose-600">현재 순자산 {assetsReady ? `${fmt(studentNetAssets)} ${klass.currency}` : '계산 중...'}</span>
          </div>
          {!student.bankruptcy?.status && <p className="text-sm text-rose-600">순자산이 마이너스예요. 담임 선생님께 파산 신청을 보내고 봉사활동으로 회생할 수 있어요.</p>}
          {student.bankruptcy?.status === 'requested' && <p className="text-sm text-amber-700">신청을 보냈어요. 담임 선생님이 봉사활동 미션을 승인할 때까지 기다려 주세요.</p>}
          {student.bankruptcy?.status === 'mission' && (
            <div className="rounded-2xl bg-white/80 p-4 space-y-2">
              <b className="text-rose-700">봉사 미션: 교실 정리와 교구 정돈</b>
              <p className="text-sm text-gray-600">선생님께 봉사활동을 확인받은 뒤 완료 제출을 눌러 주세요.</p>
              <button disabled={!!busy} onClick={submitVolunteer} className="rounded-xl px-4 py-2 bg-rose-500 hover:bg-rose-600 text-white">{busy === 'volunteer' ? '처리 중...' : '봉사 완료 제출'}</button>
            </div>
          )}
          {student.bankruptcy?.status === 'submitted' && <p className="text-sm text-amber-700">완료 제출을 보냈어요. 선생님 승인 후 기본금 {fmt(BANKRUPTCY_GRANT)}를 받아 회생합니다.</p>}
          {student.bankruptcy?.status === 'rehabilitated' && <p className="text-sm text-emerald-700">회생이 완료됐어요. 기본금 {fmt(BANKRUPTCY_GRANT)}를 받았습니다.</p>}
          {canGoBankrupt && !['requested', 'mission', 'submitted'].includes(student.bankruptcy?.status) && (
            <button disabled={!!busy} onClick={requestBankruptcy} className="rounded-xl px-4 py-2 bg-rose-500 hover:bg-rose-600 text-white">{busy === 'bankruptcy' ? '처리 중...' : '담임 선생님께 파산 신청'}</button>
          )}
        </div>
      )}

      {msg && (
        <div className={`rounded-2xl px-4 py-3 ${msg.type === 'ok' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'}`}>
          {msg.text}
        </div>
      )}

      {/* 예금 */}
      <div data-tour="s-bank" className="bg-white rounded-3xl shadow p-6">
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-xl">예금 통장 <span className="text-sm text-gray-400">(주 {depositRate}% 이자)</span></h3>
          <div className="text-2xl text-emerald-600 tabular-nums">{fmt(student.deposit)} {klass.currency}</div>
        </div>
        <p className="text-xs text-gray-400 mb-3">언제든 넣고 뺄 수 있어요. 7일마다 이자가 쌓여요. 중간에 넣거나 빼면 그때까지 쌓인 이자를 먼저 넣어 드려요. 새로 넣은 돈은 넣은 날부터 세요.</p>
        <div className="flex gap-2 flex-wrap">
          <input
            type="number"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="금액"
            className="rounded-xl border border-gray-200 px-3 py-2 w-32 focus:border-emerald-400 outline-none"
          />
          <button disabled={!!busy} onClick={() => move(1)} className="rounded-xl px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-white">{busy === 'deposit' ? '처리 중...' : '입금'}</button>
          <button disabled={!!busy} onClick={() => move(-1)} className="rounded-xl px-4 py-2 bg-gray-400 hover:bg-gray-700 text-white">{busy === 'withdraw' ? '처리 중...' : '출금'}</button>
          <button
            disabled={!!busy}
            onClick={claimInterest}
            className={`ml-auto rounded-xl px-4 py-2 text-white ${pendingInterest > 0 ? 'bg-amber-600 hover:bg-amber-700 animate-pulse' : 'bg-gray-300'}`}
          >
            {busy === 'interest' ? '처리 중...' : `이자 받기${pendingInterest > 0 ? ` (+${fmt(pendingInterest)})` : ''}`}
          </button>
        </div>
      </div>

      {/* 환율 거래소 */}
      <div className="bg-white rounded-3xl shadow p-6">
        <div className="flex items-center justify-between mb-1 flex-wrap gap-2">
          <h3 className="text-xl">환전소</h3>
          <div className="text-sm text-emerald-600 tabular-nums text-right">
            <div>1 {klass.currency} = {fmt(kpu)} 원</div>
            <div>1 {klass.currency} = {fmtRate(classUsdRate)} 달러</div>
            <div className="text-gray-400">1 달러 = {fmt(fx)} 원</div>
          </div>
        </div>
        <p className="text-xs text-gray-400 mb-3">
          한국 주식은 <b>원(₩)</b>, 미국 주식은 <b>달러($)</b>로 사요. 여기서 미리 바꿔 두세요!
        </p>

        {/* 어떤 돈으로 바꿀지 */}
        <div className="flex gap-2 mb-2">
          {[['KRW', '원'], ['USD', '달러']].map(([id, label]) => (
            <button
              key={id}
              onClick={() => { setExCur(id); setExAmount(''); }}
              className={`flex-1 rounded-xl py-2 transition ${
                exCur === id ? 'bg-emerald-600 text-white shadow' : 'bg-gray-100 text-gray-500'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex gap-2 mb-3">
          {[['buy', '사기'], ['sell', '팔기']].map(([id, label]) => (
            <button
              key={id}
              onClick={() => { setExDir(id); setExAmount(''); }}
              className={`flex-1 rounded-xl py-1.5 text-sm transition ${
                exDir === id ? 'bg-emerald-100 text-emerald-700 ring-2 ring-emerald-300' : 'bg-gray-50 text-gray-400'
              }`}
            >
              {exCur === 'KRW' ? '원' : '달러'} {label}
            </button>
          ))}
        </div>

        <div className="flex gap-2 items-center flex-wrap">
          <input
            type="number"
            value={exAmount}
            onChange={(e) => setExAmount(e.target.value)}
            placeholder={`${exDir === 'buy' ? '살' : '팔'} 금액`}
            className="rounded-xl border border-gray-200 px-3 py-2 w-36 focus:border-emerald-400 outline-none"
          />
          <span className="text-gray-400">{exCur === 'KRW' ? '원' : '달러'}</span>
          <button disabled={!!busy || !market} onClick={exchange} className="rounded-xl px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-white">
            {busy === 'exchange' ? '처리 중...' : '바꾸기'}
          </button>
        </div>

        {!market && (
          <p className="text-sm text-gray-500 mt-2">
            {market === undefined ? '환율을 불러오는 중이에요...' : '주식 시장이 열리면 환전할 수 있어요.'}
          </p>
        )}

        <div className="flex gap-4 mt-3 text-sm">
          <span className="text-gray-500">내 지갑</span>
          <span>{fmt(student.cash)} {klass.currency}</span>
          <span>{fmt(student.krw || 0)}원</span>
          <span>${fmt(student.usd || 0)}</span>
        </div>

        {market && exValue && (
          <p className="text-sm text-gray-500 mt-2">
            {exDir === 'buy'
              ? <>{fmt(Math.ceil(unitCost(exValue)))} {klass.currency} → {fmt(exValue)}{exCur === 'KRW' ? '원' : '달러'}</>
              : <>{fmt(exValue)}{exCur === 'KRW' ? '원' : '달러'} → {fmt(Math.floor(unitCost(exValue)))} {klass.currency}</>}
          </p>
        )}
      </div>

      {/* 적금 가입 */}
      <div className="bg-white rounded-3xl shadow p-6">
        <h3 className="text-xl mb-1">적금 가입 <span className="text-sm text-gray-400">(오래 맡길수록 이율 UP!)</span></h3>
        <p className="text-xs text-gray-400 mb-3">
          기간이 한 주 늘어날 때마다 이율이 1%p씩 높아져요. 중간에 해지하면 이자 없이 원금만 돌려받아요!
          {savingsSignupBonus > 0 && ` 지금 가입하면 만기 때 보너스 ${fmt(savingsSignupBonus)}${klass.currency}를 더 받아요. (적금 하나에만, 중도 해지하면 보너스 없음)`}
        </p>
        <div className="flex gap-2 flex-wrap items-center">
          <input
            type="number"
            value={savAmount}
            onChange={(e) => setSavAmount(e.target.value)}
            placeholder="금액"
            className="rounded-xl border border-gray-200 px-3 py-2 w-32 focus:border-pink-400 outline-none"
          />
          <button disabled={!!busy} onClick={openSavings} className="rounded-xl px-4 py-2 bg-indigo-700 hover:bg-indigo-800 text-white">{busy === 'openSavings' ? '처리 중...' : '가입하기'}</button>
        </div>

        {/* 기간 선택 — 오래 맡길수록 이율이 높아져요 */}
        <div className="grid grid-cols-3 gap-2 mt-3">
          {SAVINGS_TERMS.map((d) => {
            const r = savingsRateFor(klass.savingsRate, d);
            const on = Number(savDays) === d;
            return (
              <button
                key={d}
                onClick={() => setSavDays(d)}
                className={`rounded-2xl border p-3 text-center transition ${
                  on ? 'border-indigo-600 bg-indigo-50' : 'border-gray-200 hover:border-indigo-300'
                }`}
              >
                <div className="text-lg">{d}일</div>
                <div className="text-pink-500">주 {r}%</div>
                {savValue && (
                  <div className="text-[11px] text-gray-400 tabular-nums">
                    → {fmt(savingsPayout(savValue, r, d) + savingsSignupBonus)}
                  </div>
                )}
              </button>
            );
          })}
        </div>
        {savValue && (
          <p className="text-sm text-gray-500 mt-2 text-center">
            {savDays}일 뒤에 <b className="text-pink-600">
              {fmt(savPayout + savingsSignupBonus)} {klass.currency}
            </b>
            를 받아요! (이자 +{fmt(savPayout - savValue)}{savingsSignupBonus > 0 && `, 보너스 +${fmt(savingsSignupBonus)}`})
          </p>
        )}
      </div>

      {/* 내 적금 목록 */}
      {active.length > 0 && (
        <div className="bg-white rounded-3xl shadow p-6 space-y-3">
          <h3 className="text-xl">내 적금</h3>
          {active.map((a) => {
            const end = a.startAt + a.days * DAY_MS;
            const mature = Date.now() >= end;
            const leftDays = Math.max(0, Math.ceil((end - Date.now()) / DAY_MS));
            const progress = Math.min(100, ((Date.now() - a.startAt) / (a.days * DAY_MS)) * 100);
            return (
              <div key={a.id} className="border border-pink-100 rounded-2xl p-4">
                <div className="flex items-center gap-3 flex-wrap">
                  <div className="flex-1">
                    <b>{fmt(a.amount)} {klass.currency}</b> · {a.days}일 적금
                    <span className="text-sm text-gray-400 ml-2">
                      {mature ? '만기 도착!' : `만기까지 ${leftDays}일`}
                    </span>
                  </div>
                  {mature ? (
                    <button disabled={!!busy} onClick={() => closeSavings(a, true)} className="rounded-xl px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white animate-pulse">
                      {busy === `savings-${a.id}` ? '처리 중...' : `${fmt(payout(a))} 받기`}
                    </button>
                  ) : (
                    <button disabled={!!busy} onClick={() => closeSavings(a, false)} className="rounded-xl px-3 py-1 text-sm text-gray-400 border border-gray-200">
                      {busy === `savings-${a.id}` ? '처리 중...' : '중도 해지'}
                    </button>
                  )}
                </div>
                <div className="h-2 bg-gray-100 rounded-full mt-2 overflow-hidden">
                  <div className="h-full bg-indigo-500 rounded-full transition-all" style={{ width: `${progress}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
