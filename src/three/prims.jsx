// 3D 기본 도형 헬퍼 — 모든 가구/아이템은 이 도형들의 조합으로 만든다
const Mat = ({ c = '#ccc', e, o, m = 0.05, rough = 0.6 }) => (
  <meshStandardMaterial
    color={c}
    emissive={e || '#000000'}
    emissiveIntensity={e ? 0.7 : 0}
    transparent={o !== undefined}
    opacity={o ?? 1}
    roughness={rough}
    metalness={m}
  />
);

// 그림자 지도에서 몇 칸도 안 되는 아주 작은 부품(눈동자 하이라이트 등)은 그림자를 만들지 않습니다.
const casts = (size) => size >= 0.06;

export const B = ({ p = [0, 0, 0], s = [1, 1, 1], r = [0, 0, 0], c, e, o, m }) => (
  <mesh position={p} rotation={r} castShadow={casts(Math.max(...s))} receiveShadow>
    <boxGeometry args={s} />
    <Mat c={c} e={e} o={o} m={m} />
  </mesh>
);

export const Cy = ({ p = [0, 0, 0], rad = 0.5, rTop, rBot, h = 1, c, r = [0, 0, 0], seg = 24, e, o, m }) => (
  <mesh position={p} rotation={r} castShadow={casts(Math.max(2 * (rTop ?? rad), 2 * (rBot ?? rad), h))} receiveShadow>
    <cylinderGeometry args={[rTop ?? rad, rBot ?? rad, h, seg]} />
    <Mat c={c} e={e} o={o} m={m} />
  </mesh>
);

export const Sp = ({ p = [0, 0, 0], rad = 0.5, c, sc = [1, 1, 1], r = [0, 0, 0], e, o, m }) => (
  <mesh position={p} rotation={r} scale={sc} castShadow={casts(2 * rad * Math.max(...sc))} receiveShadow>
    <sphereGeometry args={rad < 0.03 ? [rad, 12, 9] : [rad, 24, 18]} />
    <Mat c={c} e={e} o={o} m={m} />
  </mesh>
);

export const Co = ({ p = [0, 0, 0], rad = 0.5, h = 1, c, r = [0, 0, 0], seg = 24, e, o }) => (
  <mesh position={p} rotation={r} castShadow={casts(Math.max(2 * rad, h))} receiveShadow>
    <coneGeometry args={[rad, h, seg]} />
    <Mat c={c} e={e} o={o} />
  </mesh>
);

export const To = ({ p = [0, 0, 0], rad = 0.5, tube = 0.06, c, r = [0, 0, 0], e, o, m }) => (
  <mesh position={p} rotation={r} castShadow={casts(2 * (rad + tube))} receiveShadow>
    <torusGeometry args={[rad, tube, 12, 28]} />
    <Mat c={c} e={e} o={o} m={m} />
  </mesh>
);
