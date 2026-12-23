import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { collection, doc, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '../../firebase';
import { useApp } from '../../context/AppContext';
import { fmt, netAssets } from '../../lib/util';
import { MARKET_PATH, DEFAULT_FX, DEFAULT_KRW_PER_UNIT, mergeSeedStocks } from '../../lib/stocks';
import { activeEconomyEvents, eventEffectSummary } from '../../lib/economyEvents.js';
import FeatureGuideModal from '../../components/FeatureGuideModal.jsx';
import Icon from '../../components/Icon.jsx';
import ThemeSwitch from '../../components/ThemeSwitch.jsx';
import { isActiveStudent } from '../../lib/studentState';
import { preloadStudentPages } from '../../lazyPages.js';

const NAV = [
  ['/student', 'home', '마이', true],
  ['/student/shop', 'store', '상점'],
  ['/student/bank', 'bank', '은행'],
  ['/student/stocks', 'chart', '주식'],
  ['/student/missions', 'target', '오늘 미션'],
  ['/student/payment-request', 'receipt', '지급요청'],
  ['/student/lottery', 'ticket', '복권'],
  ['/student/class', 'users', '학급'],
  ['/student/seats', 'chair', '자리'],
  ['/student/room', 'sofa', '내 공간'],
  ['/student/visit', 'door', '놀러가기'],
  ['/student/hero', 'sword', '용사키우기'],
  ['/student/hero/duel', 'duel', '친구 대결'],
  ['/student/hero/raid', 'shield', '보스레이드'],
];

/** 화면을 켜 둔 채 밤을 넘기면 '오늘' 계산이 어제에 머문다. 화면을 다시 볼 때 한 번 다시 그린다. */
function useRedrawOnWake() {
  const [, redraw] = useState(0);
  useEffect(() => {
    const wake = () => { if (!document.hidden) redraw((n) => n + 1); };
    document.addEventListener('visibilitychange', wake);
    return () => document.removeEventListener('visibilitychange', wake);
  }, []);
}

export default function StudentLayout() {
  useRedrawOnWake();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { session, saveSession } = useApp();
  const [klass, setKlass] = useState(null);
  const [student, setStudent] = useState(null);
  const [gone, setGone] = useState(false);
  const [market, setMarket] = useState(null);
  const [savings, setSavings] = useState([]);
  const [loans, setLoans] = useState([]);

  useEffect(() => {
    if (!session) return;
    const unsub1 = onSnapshot(doc(db, 'classes', session.classId), (snap) => {
      if (!snap.exists()) setGone(true);
      else setKlass({ id: snap.id, ...snap.data() });
    });
    const unsub2 = onSnapshot(
      doc(db, 'classes', session.classId, 'students', session.studentId),
      (snap) => {
        // 선생님이 지우거나 보관한 학생은 들어와 있던 화면에서도 내보낸다
        if (!snap.exists() || !isActiveStudent(snap.data())) setGone(true);
        else setStudent({ id: snap.id, ...snap.data() });
      }
    );
    return () => { unsub1(); unsub2(); };
  }, [session?.classId, session?.studentId]);

  // 헤더에 총자산을 보여주기 위해 시세와 적금도 함께 봐요
  useEffect(() => {
    if (!session) return;
    return onSnapshot(doc(db, ...MARKET_PATH(session.classId)), (s) =>
      setMarket(s.exists() ? s.data() : null)
    );
  }, [session?.classId]);

  useEffect(() => {
    if (!session) return;
    const q = query(
      collection(db, 'classes', session.classId, 'accounts'),
      where('studentId', '==', session.studentId),
      where('status', '==', 'active')
    );
    return onSnapshot(q, (s) => setSavings(s.docs.map((d) => ({ id: d.id, ...d.data() }))));
  }, [session?.classId, session?.studentId]);

  useEffect(() => {
    if (!session) return;
    const q = query(
      collection(db, 'classes', session.classId, 'loans'),
      where('studentId', '==', session.studentId)
    );
    return onSnapshot(q, (s) => setLoans(s.docs.map((d) => ({ id: d.id, ...d.data() }))));
  }, [session?.classId, session?.studentId]);

  // 3D 방·용사 화면은 따로 받는 파일이라, 첫 화면이 뜬 뒤 한가할 때 미리 받아 둔다
  useEffect(() => {
    const timer = setTimeout(preloadStudentPages, 2500);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!session || gone) {
      saveSession(null);
      navigate('/', { replace: true });
    }
  }, [gone]);

  // 총자산 = 현금 + 예금 + 적금 + 달러 + 주식 평가액
  const fx = market?.fx || DEFAULT_FX;
  const stockList = mergeSeedStocks(market?.stocks || []);
  const kpu = Number(klass?.krwPerUnit) || DEFAULT_KRW_PER_UNIT;
  const totalAssets = student ? netAssets(student, stockList, fx, kpu, savings, loans) : 0;
  const currentEvents = activeEconomyEvents(klass || {});

  if (!session) return null;
  if (!klass || !student) {
    return <div className="min-h-screen flex items-center justify-center text-xl text-gray-400">교실에 들어가는 중...</div>;
  }

  return (
    <div className="s-page max-w-3xl mx-auto min-h-screen pb-40">
      {/* 머리줄: 누구 통장인지와 총자산만. 종이 위에 선 하나로 나눈다. */}
      <header className="stu-header mx-4 mb-4 flex items-center gap-3 border-b border-gray-300 py-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-white border border-gray-200 text-2xl leading-none">{student.avatar?.base || '🙂'}</span>
        <div className="min-w-0 leading-tight">
          <div className="text-lg font-bold truncate">{student.name}</div>
          <div className="text-xs text-gray-500 truncate">{klass.name}</div>
        </div>
        <div className="ml-auto text-right leading-tight">
          <div className="text-[11px] text-gray-500">총자산</div>
          <div className="text-lg font-bold">{fmt(Math.floor(Number(totalAssets) || 0))} <span className="text-xs font-medium text-gray-500">{klass.currency}</span></div>
        </div>
        <button
          onClick={() => { saveSession(null); navigate('/'); }}
          className="ml-1 rounded-lg border border-gray-300 px-2.5 py-1.5 text-xs text-gray-600 hover:bg-white"
        >
          나가기
        </button>
        <ThemeSwitch />
      </header>

      {currentEvents.length > 0 && (
        <div className="mx-3 mb-4 rounded-2xl border border-amber-200 bg-amber-50 text-amber-900 shadow-sm overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-2 text-xs font-bold">
            <span className="relative z-10 shrink-0 rounded-full bg-amber-600 px-2 py-1 text-white shadow-sm">이벤트 발생</span>
            <div className="relative min-w-0 flex-1 overflow-hidden whitespace-nowrap">
              <div className="event-ticker-track">
                {currentEvents.map((event) => (
                  <span key={`${event.id}-${event.at || ''}`} className="mr-8">
                    <b>{event.title}</b> · {event.description} · <strong className="text-amber-700">효과: {eventEffectSummary(event)}</strong>
                    {Number(event.multiplier) > 1 && <em className="ml-2 not-italic">({event.multiplier}배 적용)</em>}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      <main className="px-4">
        <Outlet context={{ klass, student, session, loans, savings, market }} />
      </main>

      <nav data-tour="s-nav" className="stu-nav fixed bottom-0 inset-x-0 z-40 border-t border-gray-300 bg-white" aria-label="학생 메뉴">
        <div className="student-bottom-nav max-w-3xl mx-auto grid grid-cols-7 gap-0.5 p-1.5">
          {NAV.map(([to, icon, label, end]) => {
            // 아래 화면(예: 용사 상점)에서도 켜 두되, 더 정확한 메뉴(친구 대결·보스레이드)가 있으면 그쪽만 켠다
            const under = (path) => pathname === path || pathname.startsWith(path + '/');
            const active = end ? pathname === to : under(to) && !NAV.some(([other]) => other !== to && other.startsWith(to + '/') && under(other));
            return (
              <Link
                key={to}
                to={to}
                aria-current={active ? 'page' : undefined}
                className={`min-w-0 rounded-lg py-1.5 text-center transition-colors ${
                  active ? 'bg-indigo-700 text-white' : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                <Icon name={icon} size={20} className="mx-auto" />
                <div className="mt-0.5 text-[11px] leading-tight truncate">{label}</div>
              </Link>
            );
          })}
        </div>
      </nav>
      <FeatureGuideModal role="student" />
    </div>
  );
}
