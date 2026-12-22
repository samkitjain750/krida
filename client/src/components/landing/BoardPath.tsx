import { QrCode, Smartphone, Tv, Trophy } from 'lucide-react';

const STEPS = [
  { icon: QrCode, title: 'Join with a PIN or QR', text: 'Scan the QR on the big screen, or open Krida and type the 6-digit PIN. Add your name and you are in.', color: '#ff3d7f' },
  { icon: Smartphone, title: 'Play on your phone', text: 'Your ticket, secret role, answer sheet or hand appears on your own phone. No app, no account.', color: '#3de0ff' },
  { icon: Tv, title: 'The host runs the show', text: 'Anyone can host from this site: create a game, share the QR, and the big screen keeps everyone in sync.', color: '#ffd23f' },
  { icon: Trophy, title: 'Someone wins. Play again.', text: 'Confetti, a reveal, a crown. Then the host taps Play again and nobody has to rejoin.', color: '#7cff6b' },
];

/** "How it works" as a board-game track: numbered tiles joined by a dashed path, with a pawn on Start. */
export function BoardPath() {
  return (
    <section aria-labelledby="how-title" className="relative">
      <h2 id="how-title" className="font-show text-center text-4xl text-white sm:text-5xl">How a game night goes</h2>
      <p className="mx-auto mt-2 max-w-xl text-center text-base text-white/65">Four squares from “who’s in?” to “one more round!”</p>
      <ol className="relative mt-8 grid gap-5 md:grid-cols-4 md:gap-4">
        {/* dashed track behind the tiles: vertical on phones, horizontal on wide screens */}
        <div aria-hidden="true" className="absolute bottom-6 left-[1.6rem] top-6 border-l-4 border-dashed border-gold-400/35 md:hidden" />
        <div aria-hidden="true" className="absolute left-[12%] right-[12%] top-[2.1rem] hidden border-t-4 border-dashed border-gold-400/35 md:block" />
        {STEPS.map((s, i) => (
          <li key={s.title} className="relative flex gap-4 md:flex-col md:items-center md:text-center">
            <div className="relative shrink-0">
              <span className="board-tile font-show relative z-10 grid size-[3.4rem] place-items-center rounded-2xl text-2xl text-[#14112a]" style={{ background: s.color, transform: `rotate(${i % 2 ? 4 : -4}deg)` }}>{i + 1}</span>
              {i === 0 && (
                <span aria-hidden="true" className="pawn-hop absolute -right-3 -top-6 z-20 block">
                  <svg viewBox="0 0 24 32" className="h-8 w-6 drop-shadow-[0_4px_4px_rgba(0,0,0,.5)]"><circle cx="12" cy="7" r="6" fill="#fff" /><path d="M6 30 Q6 18 12 14 Q18 18 18 30 Z" fill="#fff" /><rect x="3" y="28" width="18" height="4" rx="2" fill="#fff" /></svg>
                </span>
              )}
            </div>
            <div className="glass min-w-0 flex-1 rounded-2xl p-4 md:w-full">
              <div className="flex items-center gap-2 md:justify-center">
                <s.icon className="size-5 shrink-0" style={{ color: s.color }} />
                <span className="font-display text-lg font-semibold text-white">{s.title}</span>
              </div>
              <p className="mt-2 text-[0.95rem] leading-relaxed text-white/75">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
