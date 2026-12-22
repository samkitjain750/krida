import { ChevronRight, Sparkles, ShieldCheck, Heart } from 'lucide-react';
import { GoldDivider, PlayBackdrop } from '@/components/brand/Brand';
import { PublicHeader } from '@/components/layout/PublicHeader';
import { Button } from '@/components/ui/button';
import { useSiteGames } from '@/lib/siteGames';
import { TableHero } from '@/components/landing/TableHero';
import { GameFlipCard, type GameCardInfo } from '@/components/landing/GameFlipCard';
import { BoardPath } from '@/components/landing/BoardPath';
import { cn } from '@/lib/utils';

/** `flag` = the host's "Games shown to players" switch for that game. */
const GAMES: (GameCardInfo & { flag?: 'bingo' | 'mafia' | 'npat' | 'ocho' })[] = [
  {
    game: 'bingo', flag: 'bingo', title: 'Bingo', tagline: 'Classic 75-ball · all ages', players: 'Any size',
    quick: ['The host calls numbers; your ticket is on your phone.', 'Tap numbers to mark them as they come up.', 'Finish the pattern, hit Claim, and the host checks your win.'],
    joinTo: '/join', hostTo: '/host/bingo',
  },
  {
    game: 'mafia', flag: 'mafia', title: 'Mafia', tagline: 'Secret roles · bluff and vote', players: '6–30',
    quick: ['Flip your card in secret: Mafia, Doctor, Detective or Villager.', 'By night the Mafia picks a target; the Doctor tries to save them.', 'By day everyone argues and votes someone out.'],
    joinTo: '/mafia/join', hostTo: '/host/mafia',
  },
  {
    game: 'npat', flag: 'npat', title: 'NPAT', tagline: 'Name · Place · Animal · Thing', players: '2–40',
    quick: ['A letter drops each round, say K.', 'Fill a name, place, animal and thing that start with it before time runs out.', 'Unique answers score more than ones others also wrote.'],
    joinTo: '/npat/join', hostTo: '/host/npat',
  },
  {
    game: 'ocho', flag: 'ocho', title: 'Ocho', tagline: 'Uno-style card game', players: '2–6',
    quick: ['Match the top card by colour or number.', 'Stack Draw 2 and Wild +4.', 'First to empty their hand wins.'],
    joinTo: '/ocho/join', hostTo: '/host/ocho',
  },
];

const FAQ = [
  { q: 'Do I need an account?', a: 'No. Players never sign up. Hosts don’t need an account either — tap Create, share the PIN, and run the night on this device.' },
  { q: 'How do I join a game?', a: 'Scan the QR code your host shows, or tap Join and enter the 6-digit PIN. The host shares both when the game opens.' },
  { q: 'I lost connection or closed the tab. What now?', a: 'Nothing is lost: the game keeps your place on this phone. Open Krida again and tap Join — it takes you straight back into the same game.' },
  { q: 'How many people can play?', a: 'Bingo and NPAT work for small groups and bigger parties (the host sets the limit). Mafia is best with 6 to 30.' },
  { q: 'Who can host a game?', a: 'Anyone. Tap Create on a game — no email or password. The host tools stay on this device until you sign out.' },
];

function joinList(names: string[]) {
  if (names.length <= 1) return names[0] ?? 'games';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export default function WelcomePage() {
  const siteGames = useSiteGames();
  // Switched games wait for the setting (no flash of a hidden game); Bingo + NPAT show by default meanwhile.
  const shown = GAMES.filter((g) => !g.flag || (siteGames ? siteGames[g.flag] : g.flag === 'bingo' || g.flag === 'npat'));
  const has = (k: string) => shown.some((g) => g.game === k);
  const table = { bingo: has('bingo'), mafia: has('mafia'), npat: has('npat'), ocho: has('ocho') };

  return (
    <main className="relative min-h-dvh overflow-x-clip">
      <PlayBackdrop />
      <div className="mx-auto w-full max-w-3xl px-3 pb-[max(2.5rem,env(safe-area-inset-bottom))] sm:max-w-5xl sm:px-5 md:max-w-6xl lg:max-w-7xl lg:px-8">
        <PublicHeader />

        {/* Hero: the game-night table */}
        <section className="kt-hero grid items-center gap-2 pb-6 pt-6 lg:grid-cols-[5fr_7fr] lg:gap-6 lg:pb-10 lg:pt-10">
          <div className="animate-rise text-center lg:text-left">
            <div className="inline-flex items-center gap-2 rounded-full border border-gold-400/30 bg-gold-400/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.2em] text-gold-200">
              <Sparkles className="size-3.5" /> Tonight’s table is open
            </div>
            <h1 className="font-show mx-auto mt-4 max-w-xl text-[2.9rem] leading-[0.98] text-white sm:text-7xl lg:mx-0 lg:text-[3.6rem]">
              Play together, <span className="gold-text">wherever you are.</span>
            </h1>
            <p className="mx-auto mt-4 max-w-lg text-lg leading-relaxed text-white/80 lg:mx-0">
              Pull up a chair for {joinList(shown.map((g) => g.title))}. Create a game in one tap or join with a PIN. No app, no account.
            </p>
            <div className="mx-auto mt-6 w-full max-w-md lg:mx-0">
              <Button asChild size="xl" className="w-full text-xl"><a href="#games">Pick a game <ChevronRight /></a></Button>
            </div>
          </div>
          <TableHero games={table} className="-mx-3 w-auto sm:mx-0" />
        </section>

        <section id="games" className="scroll-mt-20" aria-labelledby="games-title">
          <h2 id="games-title" className="font-show text-center text-4xl text-white sm:text-5xl">Pick your game</h2>
          <p className="mx-auto mt-2 max-w-2xl text-center text-base text-white/70">Create to host on this device, or Join with the PIN your host shared. Tap “Quick rules” to flip a card.</p>
          <div className={cn('mt-6 grid items-stretch gap-4 sm:grid-cols-2', shown.length >= 4 ? 'xl:grid-cols-4' : shown.length === 3 ? 'xl:grid-cols-3' : '')}>
            {shown.map((g) => <GameFlipCard key={g.game} info={g} />)}
          </div>
        </section>

        <GoldDivider className="my-12" />

        <BoardPath />

        <section className="mt-14" aria-labelledby="faq-title">
          <h2 id="faq-title" className="font-show text-center text-4xl text-white sm:text-5xl">Questions</h2>
          <div className="mx-auto mt-6 max-w-4xl space-y-3">
            {FAQ.map((f) => (
              <details key={f.q} className="group glass rounded-2xl px-5 open:pb-4">
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 py-3 text-lg font-semibold text-white [&::-webkit-details-marker]:hidden">
                  {f.q}
                  <ChevronRight className="size-5 shrink-0 text-gold-300 transition group-open:rotate-90" />
                </summary>
                <p className="text-base leading-relaxed text-white/75">{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        <footer className="mt-14 border-t border-white/10 pt-6 text-center text-sm text-white/55">
          <p className="flex items-center justify-center gap-2"><ShieldCheck className="size-4 text-gold-300" /> Privacy-friendly: we only use the name you type for the game and a cookie to keep your spot. No ads, no tracking.</p>
          <p className="mt-3 flex items-center justify-center gap-1.5">© {new Date().getFullYear()} Krida · Made with <Heart className="size-3.5 fill-coral text-coral" aria-label="love" /> for game nights</p>
        </footer>
      </div>
    </main>
  );
}
