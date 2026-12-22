// 로컬 시험용 가짜 로그인 — `vite --mode mock` 에서만 firebase/auth 자리에 들어간다.
// 운영 빌드에는 들어가지 않는다(vite.config.js 의 alias 참고).
const KEY = 'mock_teacher';
const listeners = new Set();
const user = () => (localStorage.getItem(KEY) ? { uid: 'mock-teacher', displayName: '시험', email: 'teacher@example.com' } : null);
const tell = () => listeners.forEach((cb) => cb(user()));

export const getAuth = () => ({});
export class GoogleAuthProvider {}
export const onAuthStateChanged = (_auth, cb) => { listeners.add(cb); setTimeout(() => cb(user()), 0); return () => listeners.delete(cb); };
export const signInWithPopup = async () => { localStorage.setItem(KEY, '1'); tell(); };
export const signOut = async () => { localStorage.removeItem(KEY); tell(); };
