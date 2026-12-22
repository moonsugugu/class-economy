import { lazy } from 'react';

// 무거운 화면은 들어갈 때 따로 받는다: 선생님 화면은 학생에게 필요 없고,
// 3D(three.js)와 용사 그림은 그 화면을 여는 학생만 받으면 된다.
const load = {
  teacher: () => import('./pages/teacher/TeacherDashboard.jsx'),
  room: () => import('./pages/student/RoomPage.jsx'),
  visit: () => import('./pages/student/VisitPage.jsx'),
  hero: () => import('./pages/student/HeroPage.jsx'),
  heroShop: () => import('./pages/student/HeroShopPage.jsx'),
  heroDuel: () => import('./pages/student/HeroDuelPage.jsx'),
  raid: () => import('./pages/student/BossRaidPage.jsx'),
  demo: () => import('./pages/DemoRoom.jsx'),
};

export const TeacherDashboard = lazy(load.teacher);
export const RoomPage = lazy(load.room);
export const VisitPage = lazy(load.visit);
export const HeroPage = lazy(load.hero);
export const HeroShopPage = lazy(load.heroShop);
export const HeroDuelPage = lazy(load.heroDuel);
export const BossRaidPage = lazy(load.raid);
export const DemoRoom = lazy(load.demo);

/** 학생 화면이 한가할 때 미리 받아 둔다 — 메뉴를 눌렀을 때 기다리지 않게. */
export function preloadStudentPages() {
  ['hero', 'heroShop', 'heroDuel', 'raid', 'room', 'visit'].forEach((name) => load[name]().catch(() => {}));
}
