import type { TableGames } from './tableTypes';

/**
 * Still picture of the same game-night table, drawn in SVG. Used when 3D is off (reduced motion,
 * data saver, low-memory phones, no WebGL) or when the 3D scene fails to load — not as a preload flash.
 */
export function TableFallback({ games }: { games: TableGames }) {
  return (
    <svg viewBox="0 0 800 520" className="absolute inset-0 h-full w-full" role="img" aria-label="A game-night table with a bingo cage, role cards and game props">
      <defs>
        <radialGradient id="kt-felt" cx="50%" cy="42%" r="60%"><stop offset="0" stopColor="#2a8a5f" /><stop offset=".6" stopColor="#1a6343" /><stop offset="1" stopColor="#0f3d29" /></radialGradient>
        <radialGradient id="kt-lamp" cx="50%" cy="30%" r="55%"><stop offset="0" stopColor="#ffd89a" stopOpacity=".16" /><stop offset="1" stopColor="#ffd89a" stopOpacity="0" /></radialGradient>
        <linearGradient id="kt-wood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#8a4d20" /><stop offset="1" stopColor="#4a250c" /></linearGradient>
        <radialGradient id="kt-ball" cx="35%" cy="30%" r="70%"><stop offset="0" stopColor="#fff" /><stop offset=".25" stopColor="#fff" /><stop offset="1" stopColor="#d9d9d9" /></radialGradient>
        <linearGradient id="kt-card" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2a0a0c" /><stop offset="1" stopColor="#0c0204" /></linearGradient>
      </defs>
      <ellipse cx="400" cy="270" rx="400" ry="230" fill="url(#kt-lamp)" />
      <ellipse cx="400" cy="470" rx="300" ry="34" fill="#000" opacity=".35" />
      <path d="M340 360 L460 360 L430 470 L370 470 Z" fill="url(#kt-wood)" />
      <ellipse cx="400" cy="318" rx="372" ry="150" fill="url(#kt-wood)" />
      <ellipse cx="400" cy="300" rx="350" ry="134" fill="url(#kt-felt)" />
      <ellipse cx="400" cy="300" rx="260" ry="96" fill="none" stroke="#f1dc9e" strokeOpacity=".3" strokeWidth="3" strokeDasharray="10 10" />
      <text x="400" y="312" textAnchor="middle" fontFamily="Lilita One, sans-serif" fontSize="44" fill="#f1dc9e" fillOpacity=".2">KRIDA</text>

      {games.bingo && (
        <g>
          <rect x="150" y="262" width="170" height="16" rx="4" fill="#5a3418" />
          <rect x="160" y="160" width="8" height="104" fill="#d9b45a" /><rect x="302" y="160" width="8" height="104" fill="#d9b45a" />
          <g stroke="#d9b45a" strokeWidth="3" fill="none">
            <circle cx="235" cy="170" r="62" />
            <ellipse cx="235" cy="170" rx="22" ry="62" /><ellipse cx="235" cy="170" rx="44" ry="62" />
            <ellipse cx="235" cy="170" rx="62" ry="20" />
          </g>
          <line x1="164" y1="170" x2="306" y2="170" stroke="#d9b45a" strokeWidth="4" />
          {[[214, 196, '#ff3d7f', 12], [246, 204, '#ffd23f', 33], [232, 182, '#3de0ff', 58], [262, 186, '#7cff6b', 7]].map(([x, y, c, n]) => (
            <g key={String(n)}><circle cx={x as number} cy={y as number} r="13" fill={c as string} /><circle cx={x as number} cy={y as number} r="7.5" fill="#fff" />
              <text x={x as number} y={(y as number) + 3.5} textAnchor="middle" fontSize="9" fontFamily="Lilita One, sans-serif" fill="#111">{n}</text></g>
          ))}
          {[[350, 320, '#ff8a3d', 22], [392, 344, '#b98cff', 41], [318, 350, '#ff3d7f', 64]].map(([x, y, c, n]) => (
            <g key={String(n)}><circle cx={x as number} cy={y as number} r="15" fill={c as string} /><circle cx={x as number} cy={y as number} r="8.5" fill="#fff" />
              <text x={x as number} y={(y as number) + 4} textAnchor="middle" fontSize="10" fontFamily="Lilita One, sans-serif" fill="#111">{n}</text></g>
          ))}
        </g>
      )}

      {games.mafia && (
        <g>
          {[-2, -1, 0, 1, 2].map((i) => (
            <g key={i} transform={`translate(${560 + i * 30} ${330 + Math.abs(i) * 6}) rotate(${i * 9}) skewX(-18)`}>
              <rect x="-26" y="-36" width="52" height="72" rx="6" fill="url(#kt-card)" stroke="#c9a24a" strokeWidth="2" />
              <ellipse cx="0" cy="4" rx="16" ry="4" fill="#c9a24a" /><path d="M-11 4 Q-10 -14 0 -13 Q10 -14 11 4 Z" fill="#c9a24a" />
            </g>
          ))}
          <g transform="translate(600 250) rotate(-8)">
            <rect x="-30" y="-42" width="60" height="84" rx="6" fill="#efe6d2" stroke="#b31717" strokeWidth="3" />
            <text x="0" y="6" textAnchor="middle" fontFamily="Lilita One, sans-serif" fontSize="17" fill="#b31717" transform="rotate(-8)">MAFIA</text>
          </g>
        </g>
      )}

      {games.npat && (
        <g transform="translate(250 360) rotate(-6)">
          <rect x="-58" y="-40" width="116" height="80" rx="4" fill="#fdf8ea" />
          {[-14, 2, 18, 34].map((y) => <line key={y} x1="-58" x2="58" y1={y} y2={y} stroke="#a9c8e8" strokeWidth="1.5" />)}
          <line x1="-44" x2="-44" y1="-40" y2="40" stroke="#e5484d" strokeWidth="1.5" />
          {['N', 'P', 'A', 'T'].map((l, i) => <text key={l} x={-30 + i * 24} y="-20" fontFamily="Lilita One, sans-serif" fontSize="14" fill="#1d2b4f">{l}</text>)}
          <g transform="translate(70 0) rotate(-35)"><rect x="-4" y="-46" width="8" height="80" fill="#f5b301" /><path d="M-4 34 L4 34 L0 46 Z" fill="#e9c89a" /><rect x="-4" y="-54" width="8" height="9" fill="#f08a9a" /></g>
          <g transform="translate(-92 -18)"><rect x="-16" y="-30" width="32" height="5" fill="#6b3a17" /><rect x="-16" y="26" width="32" height="5" fill="#6b3a17" />
            <path d="M-12 -25 L12 -25 L0 0 L12 26 L-12 26 L0 0 Z" fill="#cfe8ff" fillOpacity=".5" /><path d="M-6 -12 L6 -12 L0 0 Z M-9 26 L9 26 L0 14 Z" fill="#e9b85a" /></g>
        </g>
      )}

      {games.ocho && (
        <g>
          {[0, 1, 2, 3, 4].map((i) => <rect key={i} x="470" y={196 - i * 3} width="50" height="72" rx="7" fill="#102321" stroke="#fff" strokeWidth="3" transform="skewX(-14)" />)}
          {([['#E34245', '2'], ['#E8BF37', '4'], ['#15915A', '6'], ['#1679D8', '8']] as const).map(([c, n], i) => (
            <g key={n} transform={`translate(${560 + i * 22} 230) rotate(${(i - 1.5) * 12})`}>
              <rect x="-24" y="-36" width="48" height="70" rx="7" fill={c} stroke="#fff" strokeWidth="3" />
              <ellipse cx="0" cy="0" rx="14" ry="22" fill="#fff" transform="rotate(25)" />
              <text x="0" y="7" textAnchor="middle" fontFamily="Lilita One, sans-serif" fontSize="20" fill={c}>{n}</text>
            </g>
          ))}
        </g>
      )}
    </svg>
  );
}
