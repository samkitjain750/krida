import { DoorClosed } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** Remembers which game this phone was in, so a later 401 can say "closed" instead of silently showing the Join form. */
export const LAST_GAME_KEY = {
  bingo: 'krida-last-bingo-game',
  mafia: 'krida-last-mafia-game',
  npat: 'krida-last-npat-game',
  ocho: 'krida-last-ocho-game',
} as const;

export function rememberGame(kind: keyof typeof LAST_GAME_KEY, name: string) {
  try { localStorage.setItem(LAST_GAME_KEY[kind], JSON.stringify({ name, at: Date.now() })); } catch { /* private mode */ }
}
export function forgetGame(kind: keyof typeof LAST_GAME_KEY) {
  try { localStorage.removeItem(LAST_GAME_KEY[kind]); } catch { /* ignore */ }
}
/** The game this phone was last in (only if it was seen in the last 24 h). */
export function lastGame(kind: keyof typeof LAST_GAME_KEY): { name: string } | null {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_GAME_KEY[kind]) ?? 'null') as { name: string; at: number } | null;
    return v && Date.now() - v.at < 24 * 3600_000 ? v : null;
  } catch { return null; }
}

export function GameClosed({ name, onJoin, joinLabel, tone = 'bingo' }: { name?: string | null; onJoin: () => void; joinLabel: string; tone?: 'bingo' | 'mafia' }) {
  return (
    <main className={tone === 'mafia' ? 'relative grid min-h-dvh place-items-center bg-black px-6 text-white' : 'relative grid min-h-dvh place-items-center bg-navy-950 px-6 text-white'}>
      <div className="glass w-full max-w-md rounded-3xl p-8 text-center" role="alert">
        <DoorClosed className="mx-auto size-16 text-gold-300" />
        <h1 className="mt-4 font-display text-4xl font-semibold leading-tight">This game has been closed</h1>
        <p className="mt-3 text-lg text-white/75">
          {name ? <>“{name}” is no longer available.</> : 'This game is no longer available.'} The host has closed it or removed you. Thanks for playing! Ask your host if you think this is a mistake.
        </p>
        <Button size="lg" className="mt-6 h-auto min-h-12 w-full whitespace-normal" onClick={onJoin}>{joinLabel}</Button>
      </div>
    </main>
  );
}
