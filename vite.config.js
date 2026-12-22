import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import quotesHandler from './api/quotes.js';

function quotesApiPlugin() {
  const middleware = (req, res, next) => {
    const pathname = String(req.url || '').split('?')[0];
    if (pathname !== '/api/quotes') return next();

    const response = {
      setHeader(name, value) { res.setHeader(name, value); },
      status(code) { res.statusCode = code; return this; },
      json(payload) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify(payload));
      },
      end() { res.end(); },
    };
    return quotesHandler(req, response);
  };

  return {
    name: 'quotes-api',
    configureServer(server) { server.middlewares.use(middleware); },
    configurePreviewServer(server) { server.middlewares.use(middleware); },
  };
}

// `vite --mode mock` 은 로컬 시험용이다: 구글 로그인 없이 선생님 화면에 들어가고,
// 데이터는 dev/mock-backend.mjs(가짜 저장 서버)에 쌓인다. 운영 빌드와는 상관없다.
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), quotesApiPlugin()],
  resolve: {
    alias: {
      'firebase/firestore': path.resolve(__dirname, 'src/lib/postgres-firestore.js'),
      ...(mode === 'mock' ? { 'firebase/auth': path.resolve(__dirname, 'dev/mock-auth.js') } : {}),
    },
  },
  // 업데이트가 막힌 학교 태블릿 브라우저도 코드를 읽을 수 있게 문법을 낮춘다(?. ?? 같은 새 문법이 옛 문법으로 바뀐다).
  build: { target: 'es2019' },
}));
