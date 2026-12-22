import { DAY_MS, WEEK_MS } from './util.js';
import { loanLimitMultiplierFor, loanRateAdjustmentFor } from './economyEvents.js';

export const LOAN_TERM_MS = WEEK_MS;
export const DEFAULT_LOAN_RATE = 10;
export const DEFAULT_LOAN_LIMIT = 1000;
export const BANKRUPTCY_GRANT = 200;

/** 예금에 지금까지 쌓인 이자 — 7일이 다 찬 주만 세요. startedAt 이 없으면 이자도 없어요. */
export function depositInterest(deposit, startedAt, rate, now = Date.now()) {
  const weeks = deposit > 0 && startedAt > 0
    ? Math.floor(Math.max(0, now - startedAt) / WEEK_MS)
    : 0;
  return { weeks, interest: Math.floor(deposit * (rate / 100) * weeks) };
}

/** 입금·출금 직전의 정산. 이자가 실제로 나올 때만 다 찬 주를 정산한다.
 *  이율이 0%(은행 점검 이벤트)거나 이자가 1 미만이면 쌓인 기간을 건드리지 않는다 — 기간이 날아가지 않게. */
export function settleDeposit(deposit, startedAt, rate, now = Date.now()) {
  const { weeks, interest } = depositInterest(deposit, startedAt, rate, now);
  return { interest, deposit: deposit + interest, startedAt: interest > 0 ? startedAt + weeks * WEEK_MS : startedAt };
}

/** 돈을 더 넣은 뒤의 이자 시작 시각. 있던 돈이 채운 기간은 지키고 새 돈은 지금부터 센다
 *  (잔액 × 지난 시간이 그대로 유지되도록 시작 시각을 늦춘다). 넣기 직전에 받아 가는 꼼수도 막힌다. */
export function depositClockAfterAdding(deposit, startedAt, added, now = Date.now()) {
  if (!(deposit > 0) || !(startedAt > 0)) return now;
  return Math.round(now - Math.max(0, now - startedAt) * deposit / (deposit + added));
}

/** 아직 갚지 않은 대출 원금의 합 */
export function unpaidPrincipal(loans = []) {
  return loans
    .filter((loan) => ['active', 'overdue'].includes(loan.status))
    .reduce((total, loan) => total + (Number(loan.principal) || 0), 0);
}

export function loanRateFor(klass = {}) {
  const rate = Number(klass.loanRate);
  const base = Number.isFinite(rate) ? rate : DEFAULT_LOAN_RATE;
  return Math.max(0, Math.min(1000, base + loanRateAdjustmentFor(klass)));
}

export function loanLimitFor(klass = {}) {
  const limit = Number(klass.loanLimit);
  const base = Math.max(0, Number.isFinite(limit) ? limit : DEFAULT_LOAN_LIMIT);
  const multiplier = Number(klass.loanLimitMultiplier);
  const configured = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1;
  return Math.floor(base * configured * loanLimitMultiplierFor(klass));
}

export function loanOverdueDays(loan = {}, now = Date.now()) {
  const dueAt = Number(loan.dueAt) || 0;
  if (!dueAt || now <= dueAt) return 0;
  return Math.max(1, Math.ceil((now - dueAt) / DAY_MS));
}

export function loanInterestRate(loan = {}, now = Date.now()) {
  const rate = Math.max(0, Number(loan.rate) || 0);
  return rate + loanOverdueDays(loan, now);
}

export function loanDueAmount(loan = {}, now = Date.now()) {
  const principal = Math.max(0, Number(loan.principal) || 0);
  const rate = loanInterestRate(loan, now);
  return principal + Math.floor(principal * rate / 100);
}

export function loanOutstanding(loan = {}, now = Date.now()) {
  if (!['active', 'overdue'].includes(loan.status)) return 0;
  return loanDueAmount(loan, now);
}

export function loanIsDue(loan = {}, now = Date.now()) {
  return Number(loan.dueAt) <= now;
}

export function loanStatus(loan = {}, now = Date.now()) {
  if (loan.status === 'active' && loanIsDue(loan, now)) return 'overdue';
  return loan.status || 'active';
}
