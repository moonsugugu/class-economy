import { Suspense, lazy, useEffect } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { isConfigured } from './firebase';
import { DEMO } from './lib/demo.js';
import Landing from './pages/Landing.jsx';
import StudentLayout from './pages/student/StudentLayout.jsx';
import MyPage from './pages/student/MyPage.jsx';
import ShopPage from './pages/student/ShopPage.jsx';
import BankPage from './pages/student/BankPage.jsx';
import StocksPage from './pages/student/StocksPage.jsx';
import SeatsPage from './pages/student/SeatsPage.jsx';
import ReportPage from './pages/student/ReportPage.jsx';
import ClassPage from './pages/student/ClassPage.jsx';
import MissionsPage from './pages/student/MissionsPage.jsx';
import PaymentRequestPage from './pages/student/PaymentRequestPage.jsx';
import LotteryPage from './pages/student/LotteryPage.jsx';
import {
  TeacherDashboard, RoomPage, VisitPage, HeroPage, HeroShopPage, HeroDuelPage, BossRaidPage, RecordsPage, ContestPage, ClassSpacePage, DemoRoom,
} from './lazyPages.js';

// 미리보기 띠와 안내는 미리보기에서만 받는다
const DemoTour = lazy(() => import('./demo/Tour.jsx'));
/** 미리보기에서 「첫 화면으로」·「나가기」·「로그아웃」을 누르면 여기로 온다: 진짜 첫 화면을 새로 받아 가짜 자료를 버린다. */
function LeaveDemo() {
  useEffect(() => { window.location.replace('/'); }, []);
  return null;
}

const Loading = () => <div className="py-20 text-center text-gray-400">불러오는 중...</div>;

function SetupGuide() {
  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <div className="bg-white rounded-3xl shadow-xl p-8 max-w-xl w-full space-y-4">
        <h1 className="text-3xl">Firebase 설정이 필요해요</h1>
        <p className="text-gray-600">
          아직 Firebase 연결 정보가 없어서 앱을 시작할 수 없어요. 아래 순서대로 설정해 주세요.
        </p>
        <ol className="list-decimal list-inside space-y-2 text-gray-700">
          <li>
            <a className="text-blue-600 underline" href="https://console.firebase.google.com" target="_blank" rel="noreferrer">
              Firebase 콘솔
            </a>
            에서 새 프로젝트를 만들어요.
          </li>
          <li>빌드 → Authentication → 로그인 방법에서 <b>Google</b>을 사용 설정해요.</li>
          <li>빌드 → Firestore Database를 만들어요. (테스트 모드로 시작)</li>
          <li>프로젝트 설정 → 웹 앱 추가 → 구성(config) 값을 복사해요.</li>
          <li>
            프로젝트 폴더의 <code className="bg-gray-100 px-1 rounded">.env.example</code>을 복사해{' '}
            <code className="bg-gray-100 px-1 rounded">.env</code> 파일을 만들고 값을 붙여넣어요.
          </li>
          <li>개발 서버를 다시 시작하면 끝!</li>
        </ol>
      </div>
    </div>
  );
}

export default function App() {
  if (!isConfigured && !DEMO) return <SetupGuide />;
  return (
    <Suspense fallback={<Loading />}>
    {DEMO && <DemoTour />}
    <Routes>
      <Route path="/" element={DEMO ? <LeaveDemo /> : <Landing />} />
      <Route path="/teacher" element={<TeacherDashboard />} />
      <Route path="/student" element={<StudentLayout />}>
        <Route index element={<MyPage />} />
        <Route path="shop" element={<ShopPage />} />
        <Route path="bank" element={<BankPage />} />
        <Route path="stocks" element={<StocksPage />} />
        <Route path="missions" element={<MissionsPage />} />
        <Route path="payment-request" element={<PaymentRequestPage />} />
        <Route path="lottery" element={<LotteryPage />} />
        <Route path="seats" element={<SeatsPage />} />
        <Route path="class" element={<ClassPage />} />
        <Route path="visit" element={<VisitPage />} />
        <Route path="report" element={<ReportPage />} />
        <Route path="room" element={<RoomPage />} />
        <Route path="hero" element={<HeroPage />} />
        <Route path="hero/shop" element={<HeroShopPage />} />
        <Route path="hero/duel" element={<HeroDuelPage />} />
        <Route path="hero/raid" element={<BossRaidPage />} />
        <Route path="records" element={<RecordsPage />} />
        <Route path="contest" element={<ContestPage />} />
        <Route path="class-space" element={<ClassSpacePage />} />
      </Route>
      <Route path="/demo" element={<DemoRoom />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  );
}
