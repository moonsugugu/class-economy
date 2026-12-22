// 그림은 모두 배경을 미리 지운 투명 webp예요. 새 그림도 배경을 지워서 넣어 주세요.
export default function HeroCharacterArt({ src, alt = '', className = '', style }) {
  if (!src) return null;
  return <img className={className} src={src} alt={alt} style={style} decoding="async" />;
}
