import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft, Dices, FlaskConical, Hand, Hash, Megaphone, Monitor, RotateCcw, Smartphone, Trophy, UserCog, XCircle } from 'lucide-react';
import { BrandLockup, PlayBackdrop } from '@/components/brand/Brand';
import { CalledBall } from '@/components/game/Ball';
import { Ticket } from '@/components/game/Ticket';
import { Celebration } from '@/components/game/Celebration';
import { AnnounceBanner, DrawOverlay } from '@/components/game/Overlays';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import type { Announcement, BannerInfo, Called, DrawInfo, HostClaim, PatternCode, PublicState } from '@/lib/types';
import { PATTERN_META } from '@/lib/types';
import { cn, letterFor } from '@/lib/utils';
import { ClaimCard } from './HostGame';
import { PatternIcon } from './Play';
import { TvBackdrop, TvGame } from './Tv';
import type { HostAdmin } from './HostHome';

const GRID = [[4, 18, 33, 48, 62], [11, 22, 38, 52, 67], [7, 27, 0, 57, 71], [14, 19, 41, 49, 74], [2, 29, 44, 60, 66]];
const START_CALLED = [62, 4, 18, 33, 48, 11, 22, 52, 27, 57, 14, 49, 2, 29, 9, 36, 55];
const ME = 'Minh';
const PATTERNS: PatternCode[] = ['ONE_LINE', 'TWO_LINES', 'FOUR_CORNERS', 'FULL_HOUSE'];
type Tab = 'tv' | 'phone' | 'host';

const mkCalled = (nums: number[]): Called[] => nums.map((n, i) => ({ number: n, letter: letterFor(n), sequence: i + 1, calledAt: new Date().toISOString() }));

/** Test page: every screen and animation, driven by buttons, with no real game needed. Nothing here touches the database. Admin-only. */
export default function DemoPage() {
  const nav = useNavigate();
  const [admin, setAdmin] = useState<HostAdmin | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>('tv');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await api.get<{ admin: HostAdmin }>('/api/host/me');
        if (!alive) return;
        if (r.admin.guest) {
          nav('/admin/login', { replace: true });
          return;
        }
        setAdmin(r.admin);
      } catch {
        if (alive) nav('/admin/login', { replace: true });
      }
    })();
    return () => { alive = false; };
  }, [nav]);
  const [nums, setNums] = useState<number[]>(START_CALLED);
  const [banner, setBanner] = useState<BannerInfo | null>(null);
  const [draw, setDraw] = useState<DrawInfo | null>(null);
  const [ann, setAnn] = useState<Announcement | null>(null);
  const [claimState, setClaimState] = useState<'none' | 'pending' | 'wrong'>('none');

  const called = useMemo(() => new Set(nums), [nums]);
  const callsList = useMemo(() => mkCalled(nums), [nums]);
  const current = callsList.at(-1) ?? null;

  const clearOverlays = () => { setBanner(null); setDraw(null); setAnn(null); };
  const showBanner = (kind: 'claim' | 'wrong', playerName: string, pattern: PatternCode) => { clearOverlays(); setBanner({ id: Date.now(), kind, playerName, patternName: PATTERN_META[pattern].name }); };
  const runDraw = (candidates: string[], places: number, forceWinner?: string) => {
    clearOverlays();
    const pool = [...candidates].sort(() => Math.random() - 0.5);
    const winners = forceWinner ? [forceWinner, ...pool.filter((c) => c !== forceWinner)].slice(0, places) : pool.slice(0, places);
    setDraw({ drawId: String(Date.now()), pattern: 'FULL_HOUSE', patternName: 'Full House', candidates, winners, durationMs: 7000 });
  };
  const callNext = () => {
    const left = Array.from({ length: 75 }, (_, i) => i + 1).filter((n) => !called.has(n));
    if (left.length) setNums((x) => [...x, left[Math.floor(Math.random() * left.length)]]);
  };
  const reset = () => { clearOverlays(); setNums(START_CALLED); setClaimState('none'); };

  const publicState: PublicState = useMemo(() => ({
    game: { name: 'Demo Bingo Night', code: 'DEMO', status: 'IN_PROGRESS', joiningOpen: false, maxPlayers: 30, callsMade: nums.length, startedAt: null, completedAt: null },
    pin: null, joinUrl: null, playerCount: 28, called: callsList, current,
    patterns: PATTERNS.map((p) => ({ code: p, name: PATTERN_META[p].name, won: p === 'ONE_LINE', enabled: true })),
    winners: [{ id: 1, playerName: 'Linh', pattern: 'ONE_LINE', patternName: 'One Line', confirmedAt: new Date().toISOString() }],
  }), [callsList, current, nums.length]);

  const demoClaims: HostClaim[] = useMemo(() => {
    const base = { playerId: 1, ticketNumber: 7, status: 'PENDING' as const, lastNumberAtClaim: 62, rejectReason: null, createdAt: new Date().toISOString(), reviewedAt: null, grid: GRID, marks: START_CALLED.filter((n) => GRID.flat().includes(n)).concat([38]) };
    return [
      { ...base, id: 1, playerName: 'Priya', pattern: 'ONE_LINE', patternName: 'One Line', callsAtClaim: 17, detail: { valid: true, message: 'Row 1 is complete', winningNumbers: GRID[0], missingNumbers: [], completeRows: [0], completeColumns: [] } },
      { ...base, id: 2, playerName: 'Hoa', ticketNumber: 12, pattern: 'FULL_HOUSE', patternName: 'Full House', callsAtClaim: 17, detail: { valid: false, message: 'Not every number is called yet', winningNumbers: [], missingNumbers: [38, 41, 44, 60, 66, 67, 71, 74], completeRows: [0], completeColumns: [] } },
    ];
  }, []);

  if (!admin) return <main className="grid min-h-dvh place-items-center text-white/70"><PlayBackdrop />Loading…</main>;

  const Btn = ({ icon: I, children, onClick, variant = 'outline' }: { icon: any; children: React.ReactNode; onClick: () => void; variant?: 'outline' | 'default' | 'ghost' }) => (
    <Button variant={variant} size="lg" className="h-auto min-h-12 w-full min-w-0 justify-start whitespace-normal py-2.5 text-left leading-snug" onClick={onClick}><I /> <span className="min-w-0 flex-1">{children}</span></Button>
  );

  const overlays = (tv: boolean) => (
    <>
      <AnnounceBanner banner={banner} onClose={() => setBanner(null)} tv={tv} />
      <DrawOverlay draw={draw} onDone={() => setDraw(null)} tv={tv} myName={tab === 'phone' ? ME : undefined} contained />
      <Celebration announcement={ann} isMe={tab === 'phone' && ann?.playerName === ME} onClose={() => setAnn(null)} tv={tv} contained />
    </>
  );

  return (
    <main className="relative min-h-dvh pb-16">
      <PlayBackdrop />
      <header className="sticky top-0 z-40 border-b border-gold-500/40 bg-navy-950">
        <div className="mx-auto flex max-w-[1500px] flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2 sm:px-5 sm:py-3">
          <div className="flex min-w-0 items-center gap-2 sm:gap-4">
            <Link to="/admin" className="grid size-11 shrink-0 place-items-center rounded-lg text-white/70 hover:bg-white/10" aria-label="Back to Admin"><ArrowLeft /></Link>
            <BrandLockup size="sm" />
          </div>
          <div className="flex min-w-0 items-center gap-2 rounded-2xl border border-gold-500/50 bg-gold-500/10 px-3 py-1.5 text-sm text-gold-200 sm:rounded-full sm:px-4 sm:text-base"><FlaskConical className="size-5 shrink-0" /> <span>Test page: nothing here affects a real game</span></div>
        </div>
      </header>

      <div className="mx-auto grid max-w-[1500px] grid-cols-1 gap-6 px-3 pt-4 sm:px-5 sm:pt-6 lg:grid-cols-[340px_minmax(0,1fr)] [&>*]:min-w-0">
        <aside className="glass h-fit min-w-0 space-y-3 overflow-hidden rounded-3xl p-4 sm:p-5">
          <h2 className="font-display text-2xl font-semibold text-white">Try it</h2>
          <p className="text-sm text-white/65">Pick a screen, then press the buttons to see exactly what players, the TV and you will see.</p>
          <Btn icon={Hash} onClick={callNext}>Call the next number</Btn>
          <Btn icon={Hand} onClick={() => { showBanner('claim', 'Priya', 'FULL_HOUSE'); setClaimState('pending'); }}>A player calls "Full House"</Btn>
          <Btn icon={XCircle} onClick={() => { showBanner('wrong', 'Priya', 'FULL_HOUSE'); setClaimState('wrong'); }}>Host announces a wrong claim</Btn>
          <Btn icon={Trophy} onClick={() => { clearOverlays(); setAnn({ playerName: tab === 'phone' ? ME : 'Linh', pattern: 'ONE_LINE', patternName: 'One Line' }); }}>Winner celebration</Btn>
          <Btn icon={Dices} onClick={() => runDraw(['Priya', 'Minh', 'Hoa'], 1)}>Random draw: 3 players, 1 place</Btn>
          <Btn icon={Dices} onClick={() => runDraw(['Priya', 'Minh', 'Hoa', 'Linh', 'Tuan'], 2)}>Random draw: 5 players, 2 places</Btn>
          <Btn icon={Dices} onClick={() => runDraw(['Priya', ME, 'Hoa'], 1, ME)}>Random draw where "Minh" (the phone) wins</Btn>
          <Btn icon={RotateCcw} variant="ghost" onClick={reset}>Reset everything</Btn>
        </aside>

        <section className="min-w-0">
          <div className="mb-4 grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
            {([['tv', 'TV screen', Monitor], ['phone', 'Player phone', Smartphone], ['host', 'Host dashboard', UserCog]] as const).map(([k, label, I]) => (
              <Button key={k} variant={tab === k ? 'default' : 'outline'} className="h-auto min-h-12 min-w-0 whitespace-normal px-2 py-2 text-sm leading-tight sm:flex-none sm:px-4 sm:text-base" onClick={() => { setTab(k); clearOverlays(); }}><I /> {label}</Button>
            ))}
          </div>
          {tab === 'tv' && <TvFrame>{<>
            <TvBackdrop />
            <div className="relative flex h-full flex-col px-16 pb-10 pt-10"><div className="mb-6 flex items-center justify-between"><BrandLockup size="lg" /><div className="font-display text-4xl font-semibold text-white">Demo Bingo Night</div></div>
              <TvGame s={publicState} calledSet={called} flash={0} /></div>
            {overlays(true)}
          </>}</TvFrame>}
          {tab === 'phone' && <PhoneFrame>
            <div className="space-y-3 px-3 pb-8 pt-3">
              <div className="flex items-end justify-between"><div><div className="text-xs uppercase tracking-[0.25em] text-gold-300/80">Player</div><div className="font-display text-2xl font-semibold text-white">{ME}</div></div><div className="num text-lg font-bold text-white">No. 07</div></div>
              <div className="glass flex items-center gap-3 rounded-2xl p-3"><CalledBall number={current?.number ?? null} size="sm" animKey={current?.sequence} /><div><div className="text-xs uppercase tracking-[0.25em] text-gold-300/80">Current number</div><div className="num text-3xl font-extrabold text-white">{current ? `${current.letter} ${current.number}` : '-'}</div></div></div>
              <Ticket grid={GRID} marks={called} ticketNumber={7} />
              <h2 className="font-display text-2xl font-semibold text-white">Claim a win</h2>
              {PATTERNS.map((p) => (
                <div key={p} className="rounded-2xl border border-gold-500/40 bg-white/[0.07] p-3">
                  <div className="flex items-start justify-between"><div className="font-display text-xl font-semibold text-white">{PATTERN_META[p].name}</div><PatternIcon code={p} /></div>
                  {p === 'FULL_HOUSE' && claimState !== 'none'
                    ? <div className={cn('mt-2 rounded-xl px-3 py-2 font-semibold', claimState === 'wrong' ? 'bg-red-500/15 text-red-200' : 'bg-gold-500/15 text-gold-200')}>{claimState === 'wrong' ? "Wrong claim: you can't claim this again" : 'Sent! The host is checking…'}</div>
                    : <Button size="lg" className="mt-2 w-full" onClick={() => { setClaimState('pending'); showBanner('claim', ME, p); }}>Claim {PATTERN_META[p].name}</Button>}
                </div>
              ))}
            </div>
            {overlays(false)}
          </PhoneFrame>}
          {tab === 'host' && (
            <div className="relative space-y-4 overflow-hidden rounded-3xl" style={{ transform: 'translateZ(0)' }}>
              <div className="glass rounded-3xl p-4 sm:p-5">
                <h2 className="font-display text-2xl font-semibold text-white">Claims to review (sample)</h2>
                <p className="mb-3 text-sm text-white/65">These buttons are for show: they only pop up a message here.</p>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 [&>*]:min-w-0">
                  {demoClaims.map((c) => (
                    <ClaimCard key={c.id} c={c} busy={false}
                      onConfirm={() => toast.success('Demo only: this would confirm and announce the winner')}
                      onDismiss={() => { toast('Demo only: this would ask whether to also tell everyone, then reject the claim'); showBanner('wrong', c.playerName, c.pattern); }} />
                  ))}
                </div>
              </div>
              <div className="rounded-2xl border-2 border-gold-400 bg-gold-500/15 p-4">
                <div className="flex items-center gap-2 text-lg font-semibold text-gold-100"><Dices className="size-6" /> 3 players claimed Full House at the same time</div>
                <p className="mt-1 text-sm text-white/75">There is only 1 place left. Press the button to pick the winner at random. Everyone sees the animated draw on their phone and the TV.</p>
                <Button size="lg" className="mt-3 w-full" onClick={() => runDraw(['Priya', 'Minh', 'Hoa'], 1)}><Dices /> Start the random draw</Button>
              </div>
              <div className="glass rounded-3xl p-5 text-white/80"><Megaphone className="mr-2 inline size-5 text-gold-300" /> Use the buttons on the left to see the banner players get when a claim is wrong, and the draw animation.</div>
              {overlays(false)}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

/** A 1920×1080 TV stage scaled to the available width. The transform also keeps the overlays inside the frame. */
function TvFrame({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  useEffect(() => {
    const fit = () => setScale((ref.current?.clientWidth ?? 960) / 1920);
    fit();
    const ro = new ResizeObserver(fit);
    if (ref.current) ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="relative w-full overflow-hidden rounded-2xl border-4 border-navy-700 bg-navy-950" style={{ height: 1080 * scale }}>
      <div className="absolute left-0 top-0 h-[1080px] w-[1920px] origin-top-left overflow-hidden" style={{ transform: `scale(${scale})` }}>{children}</div>
    </div>
  );
}

function PhoneFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-[390px] max-w-full rounded-[2.5rem] border-[10px] border-navy-800 bg-navy-950 shadow-2xl">
      <div className="relative h-[780px] overflow-y-auto rounded-[1.8rem] bg-navy-950" style={{ transform: 'translateZ(0)' }}>{children}</div>
    </div>
  );
}
