import { createContext, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { auth, isConfigured } from '../firebase';
import { DEMO, DEMO_SESSION, DEMO_TEACHER } from '../lib/demo.js';

const SESSION_KEY = 'ce_student_session';

const AppContext = createContext(null);

export function AppProvider({ children }) {
  // 미리보기(/preview/…)는 로그인 없이 가짜 선생님과 가짜 학생으로 본다
  const [teacher, setTeacher] = useState(DEMO ? DEMO_TEACHER : null);
  const [authReady, setAuthReady] = useState(DEMO || !isConfigured);
  const [session, setSession] = useState(() => {
    if (DEMO) return DEMO_SESSION;
    try {
      return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (DEMO || !isConfigured) return;
    return onAuthStateChanged(auth, (user) => {
      setTeacher(user);
      setAuthReady(true);
    });
  }, []);

  const saveSession = (s) => {
    setSession(s);
    if (DEMO) return; // 이 기기에 남아 있는 진짜 입장 기록은 그대로 둔다
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
  };

  const logoutTeacher = () => (DEMO ? Promise.resolve() : signOut(auth));

  return (
    <AppContext.Provider value={{ teacher, authReady, session, saveSession, logoutTeacher }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  return useContext(AppContext);
}
