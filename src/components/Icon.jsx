// 선으로 그린 아이콘 한 벌 — 24칸 격자, 선 굵기 1.75, 색은 글자색을 따른다.
// 메뉴·탭·버튼의 그림은 이모지 대신 여기 것만 쓴다(굵기와 모양이 한 가지로 맞는다).
const PATHS = {
  home: <><path d="M3.5 10.5 12 4l8.5 6.5" /><path d="M5.5 9.5V20h13V9.5" /><path d="M10 20v-5.5h4V20" /></>,
  store: <><path d="M5 4.5h14l1.5 5a2.75 2.75 0 0 1-5.5.5 3 3 0 0 1-6 0 2.75 2.75 0 0 1-5.5-.5z" /><path d="M5.5 12.5V20h13v-7.5" /><path d="M10 20v-4.5h4V20" /></>,
  bank: <><path d="M3.5 9.5 12 4l8.5 5.5z" /><path d="M6.5 12.5v4.5M10.2 12.5v4.5M13.8 12.5v4.5M17.5 12.5v4.5" /><path d="M4 20h16" /></>,
  chart: <><path d="M4 4v16h16" /><path d="m7.5 15.5 3.5-4.5 3 2.5 5-6.5" /></>,
  target: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="0.9" fill="currentColor" /></>,
  receipt: <><path d="M6.5 3.5h11v17l-2.75-1.75L12 20.5l-2.75-1.75L6.5 20.5z" /><path d="M9.5 8.5h5M9.5 12h5" /></>,
  ticket: <><path d="M4 8a1.5 1.5 0 0 1 1.5-1.5h13A1.5 1.5 0 0 1 20 8v2a2 2 0 0 0 0 4v2a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 16v-2a2 2 0 0 0 0-4z" /><path d="M14 9v1.5M14 13.5V15" /></>,
  users: <><circle cx="9" cy="8.5" r="3" /><path d="M3.5 19.5a5.5 5.5 0 0 1 11 0" /><path d="M15.5 6a2.75 2.75 0 0 1 0 5.4M17 14.2a5 5 0 0 1 3.5 4.8" /></>,
  chair: <><path d="M7.5 12V6A1.5 1.5 0 0 1 9 4.5h6A1.5 1.5 0 0 1 16.5 6v6" /><path d="M5.5 12h13v3.5h-13z" /><path d="M7.5 15.5V20M16.5 15.5V20" /></>,
  sofa: <><path d="M6.5 11V8.5A2.5 2.5 0 0 1 9 6h6a2.5 2.5 0 0 1 2.5 2.5V11" /><path d="M4 12.5a2 2 0 0 1 4 0v2h8v-2a2 2 0 0 1 4 0V18H4z" /><path d="M6.5 18v2M17.5 18v2" /></>,
  door: <><path d="M6.5 20.5v-16h11v16" /><path d="M4 20.5h16" /><circle cx="14" cy="12.5" r="0.9" fill="currentColor" /></>,
  sword: <><path d="M4 4h3.5l9 9-3.5 3.5-9-9z" /><path d="m11.5 18.5 7-7" /><path d="m16.5 16.5 3.5 3.5" /></>,
  duel: <><path d="m4.5 4.5 10 10M19.5 4.5l-10 10" /><path d="m13 17.5 4.5-4.5M6.5 13l4.5 4.5" /><path d="m16 16 3.5 3.5M8 16l-3.5 3.5" /></>,
  shield: <path d="M12 3.5 5 6v5.5c0 4.3 2.9 7.6 7 9 4.1-1.4 7-4.7 7-9V6z" />,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>,
  bell: <><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></>,
  briefcase: <><rect x="3.5" y="8" width="17" height="11.5" rx="1.5" /><path d="M9 8V5.5h6V8" /><path d="M3.5 13h17" /></>,
  coins: <><ellipse cx="12" cy="7" rx="7" ry="3" /><path d="M5 7v5c0 1.66 3.13 3 7 3s7-1.34 7-3V7" /><path d="M5 12v5c0 1.66 3.13 3 7 3s7-1.34 7-3v-5" /></>,
  message: <path d="M4.5 5.5h15V16H10l-4 3.5V16H4.5z" />,
  lifebuoy: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="3.5" /><path d="m6 6 3.5 3.5M14.5 14.5 18 18M18 6l-3.5 3.5M9.5 14.5 6 18" /></>,
  settings: <><path d="M4 7h8M16 7h4M4 12h2M10 12h10M4 17h10M18 17h2" /><circle cx="14" cy="7" r="2" /><circle cx="8" cy="12" r="2" /><circle cx="16" cy="17" r="2" /></>,
  key: <><circle cx="8" cy="15.5" r="3.5" /><path d="m10.5 13 8.5-8.5M15.5 8l2.5 2.5" /></>,
  qr: <><path d="M4.5 4.5h6v6h-6zM13.5 4.5h6v6h-6zM4.5 13.5h6v6h-6z" /><path d="M13.5 13.5h2.5v2.5h-2.5zM19.5 13.5v2M17.5 19.5h2v-1.5M13.5 19.5h1.5" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  logout: <><path d="M14 4.5h4.5v15H14" /><path d="M4.5 12h10M11 8.5l3.5 3.5-3.5 3.5" /></>,
  bolt: <path d="M13 3.5 5.5 13.5H11l-1 7 7.5-10H12z" />,
  megaphone: <><path d="M4 10v4h3l7 4V6l-7 4z" /><path d="M17 9.5a3.5 3.5 0 0 1 0 5" /></>,
  list: <><path d="M8.5 7h11M8.5 12h11M8.5 17h11" /><path d="M4.5 7h.01M4.5 12h.01M4.5 17h.01" /></>,
  wallet: <><path d="M4 7.5A1.5 1.5 0 0 1 5.5 6H18v3" /><rect x="4" y="9" width="16" height="10" rx="1.5" /><path d="M16 14h.01" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  flag: <><path d="M5.5 20.5v-16" /><path d="M5.5 5h11l-2 3.5 2 3.5h-11" /></>,
  trophy: <><path d="M8 4.5h8V10a4 4 0 0 1-8 0z" /><path d="M8 6H5v1.5A3 3 0 0 0 8 10.5M16 6h3v1.5a3 3 0 0 1-3 3" /><path d="M12 14v3.5M8.5 20h7" /></>,
  lock: <><rect x="5.5" y="10.5" width="13" height="9.5" rx="1.5" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></>,
  pin: <><path d="M12 21s6.5-6 6.5-11a6.5 6.5 0 0 0-13 0c0 5 6.5 11 6.5 11z" /><circle cx="12" cy="10" r="2.25" /></>,
  heart: <path d="M12 20.5S4 15.5 4 9.5a4.25 4.25 0 0 1 8-2 4.25 4.25 0 0 1 8 2c0 6-8 11-8 11z" />,
  trash: <><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" /><path d="M10 11v5.5M14 11v5.5" /></>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  help: <><circle cx="12" cy="12" r="8.5" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1.9-1.1 1.8" /><path d="M12 16.5h.01" /></>,
  palette: <><path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.4 0 2-.9 2-1.8 0-1.4-1.1-1.7-1.1-2.9 0-1 .8-1.8 1.9-1.8h2.2a3.5 3.5 0 0 0 3.5-3.5c0-3.9-3.8-7-8.5-7z" /><path d="M7.5 12.5h.01M9.5 8.5h.01M14 7.5h.01" strokeWidth="2.4" /></>,
  camera: <><path d="M4 8.5h3.5l1.5-2h6l1.5 2H20v10.5H4z" /><circle cx="12" cy="13.5" r="3" /></>,
};

export default function Icon({ name, size = 20, className = '' }) {
  return (
    <svg
      viewBox="0 0 24 24" width={size} height={size} className={`inline-block shrink-0 ${className}`}
      fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}
