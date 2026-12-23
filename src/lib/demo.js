/* 첫 화면의 「미리보기」 — 주소가 /preview/… 인 동안만 켜진다.
 *
 * 켜져 있으면 로그인 없이 가짜 학급 하나를 보여 준다. 서버에는 아무것도 보내지 않고,
 * 저장은 브라우저 메모리의 가짜 저장소(src/demo/backend.js)에만 쌓였다가 새로 고치면 사라진다.
 * 주소로만 켜고 끄므로(들어올 때·나갈 때 모두 페이지를 새로 받는다) 진짜 자료와 한 화면에서 섞이지 않는다.
 */
export const DEMO_BASE = '/preview';
export const DEMO = typeof location !== 'undefined' && /^\/preview(\/|$)/.test(location.pathname || '');

export const DEMO_CLASS_ID = 'demo';
export const DEMO_STUDENT_ID = 's1';
export const DEMO_TEACHER = { uid: 'demo-teacher', displayName: '미리보기', email: '' };
export const DEMO_SESSION = { classId: DEMO_CLASS_ID, studentId: DEMO_STUDENT_ID, name: '김하나', className: '6학년 1반' };
