/* 미리보기 띠와 화면 안내 — 빨간 네모로 짚고, 화살표 끝에 설명을 단다.
 * 실제 화면 위에 얹기만 한다: 화면 쪽에는 data-tour="…" 표시만 있다.
 * 단계를 고치려면 아래 STEPS 만 고치면 된다(target = 화면에 적힌 data-tour 값).
 *   tab   선생님 화면에서 먼저 눌러 둘 메뉴      route  학생 화면에서 먼저 옮겨 갈 주소
 */
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { DEMO_SESSION } from '../lib/demo.js';
import './tour.css';

const STEPS = {
  teacher: [
    { target: 't-code', title: '학급 코드와 초대 QR', body: '학급을 만들면 코드가 하나 생겨요. 학생은 이 코드를 직접 넣거나 초대 QR을 찍어서 들어와요.' },
    { target: 't-tabs', title: '선생님 메뉴', body: '학급 살림이 메뉴로 나뉘어 있어요. 알림 옆 숫자는 선생님 확인을 기다리는 일이에요.' },
    { target: 't-pay', tab: 'students', title: '월급과 빠른 지급', body: '아래 목록에서 학생을 고른 뒤 누르면 바로 들어가요. 칭찬할 때는 빠른 지급, 월급날에는 월급 지급을 써요.' },
    { target: 't-list', tab: 'students', title: '학생별 자산', body: '현금·예금·적금·주식·대출이 학생마다 한 줄로 보여요. 열 제목을 누르면 그 순서로 줄을 세워요.' },
    { target: 't-shop', tab: 'shop', title: '상점', body: '자리 바꾸기 이용권이나 간식처럼 반에서 쓸 상품을 올려요. 예시 상품에서 골라 담을 수도 있어요.' },
    { target: 't-alerts', tab: 'alerts', title: '알림', body: '학생이 물건을 사거나 지급을 요청하면 여기에 쌓여요. 확인하고 건네주면 돼요.' },
    { target: 't-stocks', tab: 'stocks', title: '주식', body: '실제 회사와 우리 반 종목의 값이 오르내려요. 값이 움직이는 때와 횟수는 선생님이 정해요.' },
    { target: 't-settings', tab: 'settings', title: '설정', body: '화폐 이름, 월급, 예금·적금·대출 이율을 우리 반에 맞게 바꿔요.' },
  ],
  student: [
    { target: 's-hero', route: '/student', title: '총자산', body: `${DEMO_SESSION.name} 학생으로 들어온 화면이에요. 현금에 예금·적금·주식을 더한 금액이 맨 위에 보여요.` },
    { target: 's-assets', route: '/student', title: '자산 내역', body: '돈이 어디에 얼마 있는지 한 줄씩 보여요. 줄을 누르면 그 메뉴로 가요.' },
    { target: 's-nav', route: '/student', title: '아래 메뉴', body: '상점, 은행, 주식, 미션, 자리, 내 공간을 여기서 오가요.' },
    { target: 's-shop', route: '/student/shop', title: '상점', body: '선생님이 올린 상품을 학급 화폐로 사요. 사면 선생님 알림에 바로 떠요.' },
    { target: 's-bank', route: '/student/bank', title: '은행', body: '예금은 7일마다 이자가 붙어요. 아래로 내리면 적금과 대출, 환전소도 있어요.' },
    { target: 's-stocks', route: '/student/stocks', title: '주식', body: '가진 주식의 값과 수익이 보여요. 아래 목록에서 종목을 골라 사고팔아요.' },
    { target: 's-mission', route: '/student/missions', title: '오늘 미션', body: '선생님이 낸 미션을 시간 안에 하고 완료를 누르면, 확인 뒤 상금을 받아요. 맨 위 「오늘의 문제」는 다 풀면 바로 받아요.' },
    { target: 's-room', route: '/student/room', title: '내 공간', body: '번 돈으로 방을 꾸며요. 정원·교실·카페로 넓혀 가고 친구 방에 놀러 갈 수도 있어요.' },
  ],
};

const GAP = 38; // 네모와 설명 사이 — 화살표가 들어갈 자리
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const isFixed = (el) => {
  for (let node = el; node && node !== document.body; node = node.parentElement) if (getComputedStyle(node).position === 'fixed') return true;
  return false;
};

export default function DemoTour() {
  const { pathname } = useLocation();
  const role = pathname.startsWith('/student') ? 'student' : pathname.startsWith('/teacher') ? 'teacher' : null;
  return role ? <Guide key={role} role={role} /> : null; // 선생님 ↔ 학생을 오가면 안내를 처음부터
}

function Guide({ role }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const steps = STEPS[role];
  const [at, setAt] = useState(0); // 지금 단계. -1 = 안내를 끄고 둘러보는 중
  const step = steps[at];
  const ring = useRef(null), arrow = useRef(null), card = useRef(null), go = useRef(null);
  const [otherPath, otherLabel] = role === 'teacher' ? ['/student', '학생 화면 보기'] : ['/teacher', '선생님 화면 보기'];

  // 네모·화살표·설명의 자리를 화면이 그려질 때마다 다시 잰다(스크롤·창 크기·늦게 뜨는 자료를 한 번에 따라간다).
  useEffect(() => {
    if (!step) return undefined;
    if (step.route && pathname !== step.route) navigate(step.route);
    go.current?.focus({ preventScroll: true });
    const born = performance.now();
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0, last = '', tabDone = !step.tab, seen = null, seenAt = 0, fixed = false, aim = '', hands = false;
    const byHand = () => { hands = true; }; // 사용자가 직접 화면을 움직이면 더는 자리를 맞추지 않는다
    window.addEventListener('wheel', byHand, { passive: true });
    window.addEventListener('touchmove', byHand, { passive: true });
    const place = () => {
      raf = requestAnimationFrame(place);
      const R = ring.current, A = arrow.current, K = card.current;
      if (!R || !A || !K) return;
      if (!tabDone) {
        const button = document.querySelector(`[data-tour="tab-${step.tab}"]`);
        if (button) { tabDone = true; if (button.getAttribute('aria-current') !== 'page') button.click(); }
      }
      // 같은 표시가 여러 곳에 붙어 있으면 모두를 감싸는 네모로
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, first = null;
      document.querySelectorAll(`[data-tour="${step.target}"]`).forEach((el) => {
        const r = el.getBoundingClientRect();
        if (!r.width && !r.height) return;
        first = first || el;
        x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom);
      });
      if (!first && performance.now() - born < 900) return; // 화면이 바뀌는 동안은 잠깐 기다린다
      if (first !== seen) { seen = first; seenAt = performance.now(); fixed = !!first && isFixed(first); }

      const vw = window.innerWidth, vh = window.innerHeight;
      const top0 = document.querySelector('.demo-bar')?.offsetHeight || 0;            // 위 띠가 가리는 높이
      const nav = fixed ? 0 : (document.querySelector('.stu-nav')?.offsetHeight || 0); // 학생 화면 아래 메뉴가 가리는 높이
      const kw = K.offsetWidth, kh = K.offsetHeight;
      // 네모와 그 아래 설명이 함께 보이는 자리로 옮긴다(긴 것은 윗부분이 띠 바로 아래에 오게).
      // 탭을 바꾸면 내용이 몇 번에 나눠 그려져 자리가 달라지므로, 처음 보인 뒤 잠깐은 달라질 때마다 다시 맞춘다.
      if (first && !fixed && !hands && performance.now() - seenAt < 1200) {
        const spare = vh - top0 - nav - 16 - GAP - kh - (y1 - y0 + 12);
        const to = Math.round(window.scrollY + y0 - (top0 + 14 + Math.max(0, spare / 2)));
        const key = to + '/' + document.documentElement.scrollHeight;
        if (key !== aim) { aim = key; window.scrollTo({ top: to, behavior: calm ? 'auto' : 'smooth' }); }
      }
      const rx0 = Math.max(4, x0 - 6), rx1 = Math.min(vw - 4, x1 + 6);
      const ry0 = Math.max(top0 + 4, y0 - 6);
      let ry1 = Math.min(vh - nav - 4, y1 + 6);
      const show = !!first && rx1 - rx0 > 12 && ry1 - ry0 > 12;
      const mid = show ? (rx0 + rx1) / 2 : vw / 2;
      const left = clamp(mid - kw / 2, 12, Math.max(12, vw - kw - 12));
      // 설명은 네모 아래에 단다. 네모가 길어 자리가 없으면 윗부분만 감싸고 그 아래에,
      // 화면 맨 아래에 붙은 것(학생 화면 아래 메뉴)은 위에 단다. 대상이 안 보이면 화면 아래쪽에 둔다.
      const lowest = vh - nav - 8 - kh - GAP; // 설명을 아래에 달려면 네모가 여기서 끝나야 한다
      let top = Math.max(top0 + 8, vh - nav - kh - 14), dir = 0;
      if (show && ry1 <= lowest) dir = 1;
      else if (show && lowest - ry0 >= 140) { ry1 = lowest; dir = 1; }
      else if (show && ry0 - GAP - kh >= top0 + 8) dir = -1;
      if (dir) top = dir > 0 ? ry1 + GAP : ry0 - GAP - kh;
      const ax = clamp(mid, left + 26, left + kw - 26);

      const sig = [rx0, ry0, rx1, ry1, left, top, dir, show].map((n) => Math.round(Number(n))).join();
      if (sig === last) return;
      last = sig;
      R.style.opacity = show ? 1 : 0;
      R.style.transform = `translate(${rx0}px, ${ry0}px)`;
      R.style.width = `${rx1 - rx0}px`;
      R.style.height = `${ry1 - ry0}px`;
      A.style.opacity = dir ? 1 : 0;
      A.style.transform = dir > 0 ? `translate(${ax - 12}px, ${ry1 + 3}px)` : `translate(${ax - 12}px, ${ry0 - GAP + 3}px) rotate(180deg)`;
      K.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
      K.style.visibility = 'visible';
    };
    place();
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('wheel', byHand);
      window.removeEventListener('touchmove', byHand);
    };
  }, [at]);

  // 글자판: ← → 로 앞뒤, Esc 로 끄기(무언가 입력하는 중이면 건드리지 않는다)
  useEffect(() => {
    if (at < 0) return undefined;
    const onKey = (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (event.key === 'ArrowRight' && at < steps.length - 1) setAt(at + 1);
      else if (event.key === 'ArrowLeft' && at > 0) setAt(at - 1);
      else if (event.key === 'Escape') setAt(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [at]);

  return (
    <>
      <div className="demo-bar">
        <b className="demo-tag">미리보기</b>
        <span className="demo-note">가짜 학급이에요. 무엇을 눌러도 저장되지 않아요.</span>
        <div className="demo-bar-actions">
          <div className="demo-seg" role="group" aria-label="미리보기 화면 고르기">
            <button type="button" aria-pressed={role === 'teacher'} onClick={() => navigate('/teacher')}>선생님 화면</button>
            <button type="button" aria-pressed={role === 'student'} onClick={() => navigate('/student')}>학생 화면</button>
          </div>
          {at < 0 && <button type="button" className="demo-btn" onClick={() => setAt(0)}>안내 다시 보기</button>}
          {/* 일반 링크라 페이지를 새로 받는다 → 가짜 자료가 사라지고 진짜 첫 화면이 뜬다 */}
          <a className="demo-btn" href="/">끝내기</a>
        </div>
      </div>

      {step && (
        <div className="demo-tour">
          <div ref={ring} className="demo-ring" aria-hidden="true"><i key={at} /></div>
          <svg ref={arrow} className="demo-arrow" width="24" height="32" viewBox="0 0 24 32" aria-hidden="true">
            <path d="M12 31V5M4 13l8-9 8 9" fill="none" stroke="#fff" strokeWidth="7.5" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M12 31V5M4 13l8-9 8 9" fill="none" stroke="#e0242c" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <section ref={card} className="demo-card" role="region" aria-live="polite" aria-label={`화면 안내 ${at + 1} / ${steps.length}`}>
            <div className="demo-card-head">
              <b className="demo-num">{at + 1}</b>
              <strong className="demo-title">{step.title}</strong>
              <span className="demo-count">{at + 1} / {steps.length}</span>
            </div>
            <p className="demo-body">{step.body}</p>
            <div className="demo-card-foot">
              {at > 0 && <button type="button" className="demo-btn" onClick={() => setAt(at - 1)}>이전</button>}
              <button type="button" className="demo-link" onClick={() => setAt(-1)}>안내 끄기</button>
              {at < steps.length - 1
                ? <button ref={go} type="button" className="demo-btn demo-btn-go" onClick={() => setAt(at + 1)}>다음</button>
                : <button ref={go} type="button" className="demo-btn demo-btn-go" onClick={() => navigate(otherPath)}>{otherLabel}</button>}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
