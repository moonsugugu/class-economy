import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { AppProvider } from './context/AppContext.jsx';
import './index.css';
import './themes/themes.css';
import { applyTheme, currentTheme } from './lib/theme.js';

applyTheme(currentTheme()); // 고른 테마의 글꼴을 받는다

// 새 버전이 배포된 뒤 열려 있던 탭은 이름이 바뀐 옛 파일을 찾다가 실패한다. 그때는 한 번만 새로 고친다.
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  const last = Number(sessionStorage.getItem('reloaded_at') || 0);
  if (Date.now() - last < 60000) return;
  sessionStorage.setItem('reloaded_at', String(Date.now()));
  window.location.reload();
});

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AppProvider>
        <App />
      </AppProvider>
    </BrowserRouter>
  </React.StrictMode>
);
