import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Equal, Loader2, Play, RotateCcw, X } from 'lucide-react';
import { toast } from 'sonner';
import { api, ApiError } from '@/lib/api';
import { useLive } from '@/hooks/useLive';
import { PlayBackdrop } from '@/components/brand/Brand';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PlayerBar, playerPage } from '@/components/game/PlayerBar';
import { forgetGame, rememberGame } from '@/components/game/GameClosed';
import { cn } from '@/lib/utils';
import { NpatAutoNextPanel } from './NpatAutoNext';
import { NpatResults } from './NpatResults';

type Cats = { name: string; place: string; animal: string; thing: string };
type CatKey = keyof Cats;
type Verdict = 'ok' | 'no' | 'same';
type Verdicts = Record<CatKey, Verdict>;

interface PlayerState {
  game: {
    id: number; title: string; status: string; phase: string;
    currentRound: number; totalRounds: number; letter: string | null; roundEndsAt: string | null;
    autoNextRound?: boolean; nextRoundAt?: string | null; autoNextCountdownSec?: number;
  };
  me: { id: number; name: string; score: number };
  players: { id: number; name: string; score: number }[];
  myAnswers: null | (Cats & {
    submitted: boolean;
    points?: { name: number; place: number; animal: number; thing: number };
  });
  review: null | {
    authorName: string; authorId: number; answers: Cats; myAnswers: Cats; done: boolean;
    oks: { name: boolean | null; place: boolean | null; animal: boolean | null; thing: boolean | null } | null;
    sames: { name: boolean; place: boolean; animal: boolean; thing: boolean } | null;
  };
  reveal: null | {
    rows: {
      playerId: number; name: string; score: number; checkedBy: string | null;
      answers: Cats; points: { total: number };
    }[];
  };
  submittedCount?: number;
  reviewCount?: number;
  playerCount: number;
  isHostPlayer?: boolean;
}

const empty: Cats = { name: '', place: '', animal: '', thing: '' };
const CATS: CatKey[] = ['name', 'place', 'animal', 'thing'];
const defaultVerdicts = (): Verdicts => ({ name: 'ok', place: 'ok', animal: 'ok', thing: 'ok' });

export default function NpatPlayPage() {
  const nav = useNavigate();
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [verdict, setVerdict] = useState<Verdicts>(defaultVerdicts);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const formRef = useRef(form);
  formRef.current = form;

  const live = useLive<PlayerState>({
    fetcher: () => api.get<PlayerState>('/api/npat/me'),
    auth: { role: 'npat-player' },
    events: ['npat:update'],
    pollMs: 2500,
  });
  const s = live.data;

  useEffect(() => {
    if (live.error?.status === 401) nav('/npat/join', { replace: true });
  }, [live.error, nav]);
  useEffect(() => { if (s) rememberGame('npat', s.game.title); }, [s?.game.title]); // eslint-disable-line react-hooks/exhaustive-deps

  // iOS Chrome keeps the sticky bar under its toolbar if the page stays scrolled mid-way after a phase change.
  useEffect(() => {
    if (!s?.game.phase) return;
    window.scrollTo(0, 0);
  }, [s?.game.phase, s?.game.currentRound]);

  useEffect(() => {
    if (s?.game.phase === 'ANSWERING') {
      if (s.myAnswers) {
        setForm({ name: s.myAnswers.name, place: s.myAnswers.place, animal: s.myAnswers.animal, thing: s.myAnswers.thing });
      } else {
        setForm(empty);
      }
    }
  }, [s?.game.phase, s?.game.currentRound]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (s?.review?.oks) {
      const next = defaultVerdicts();
      for (const k of CATS) {
        if (s.review.sames?.[k]) next[k] = 'same';
        else if (s.review.oks[k]) next[k] = 'ok';
        else next[k] = 'no';
      }
      setVerdict(next);
    } else if (s?.game.phase === 'REVIEW') {
      setVerdict(defaultVerdicts());
    }
  }, [s?.game.phase, s?.game.currentRound, s?.review?.done]); // eslint-disable-line react-hooks/exhaustive-deps

  const [now, setNow] = useState(Date.now());
  const tickPhases = s?.game.phase === 'ANSWERING' || (s?.game.phase === 'REVEAL' && !!s.game.nextRoundAt);
  useEffect(() => {
    if (!tickPhases) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [tickPhases, s?.game.roundEndsAt, s?.game.nextRoundAt]);
  const remain = s?.game.roundEndsAt && s.game.phase === 'ANSWERING'
    ? Math.max(0, Math.ceil((new Date(s.game.roundEndsAt).getTime() - now) / 1000))
    : null;
  useEffect(() => {
    if (remain === 0) void live.refresh();
  }, [remain]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (s?.game.phase !== 'REVEAL' || !s.game.nextRoundAt) return;
    if (new Date(s.game.nextRoundAt).getTime() <= now) void live.refresh();
  }, [now, s?.game.phase, s?.game.nextRoundAt]); // eslint-disable-line react-hooks/exhaustive-deps

  async function hostAct(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      await live.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not update');
    } finally { setBusy(false); }
  }

  function scheduleDraft(next: Cats) {
    if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => {
      void api.post('/api/npat/draft', next).catch(() => undefined);
    }, 400);
  }

  function updateField(k: keyof Cats, v: string) {
    setForm((f) => {
      const next = { ...f, [k]: v };
      scheduleDraft(next);
      return next;
    });
  }

  const allFilled = CATS.every((k) => form[k].trim().length > 0);
  const locked = !!s?.myAnswers?.submitted;

  async function submit() {
    if (!allFilled) return toast.error('Fill all four answers first.');
    setBusy(true);
    try {
      if (draftTimer.current) clearTimeout(draftTimer.current);
      await api.post('/api/npat/answers', form);
      toast.success('Submitted — round locked for everyone');
      await live.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not submit');
    } finally { setBusy(false); }
  }

  async function sendReview() {
    setBusy(true);
    try {
      await api.post('/api/npat/review', {
        nameOk: verdict.name === 'ok', placeOk: verdict.place === 'ok',
        animalOk: verdict.animal === 'ok', thingOk: verdict.thing === 'ok',
        nameSame: verdict.name === 'same', placeSame: verdict.place === 'same',
        animalSame: verdict.animal === 'same', thingSame: verdict.thing === 'same',
      });
      toast.success('Checks sent');
      await live.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not send checks');
    } finally { setBusy(false); }
  }

  if (!s) {
    return (
      <main className="grid min-h-dvh place-items-center bg-navy-950 text-white">
        {live.error ? live.error.message : <Loader2 className="animate-spin text-gold-400" />}
      </main>
    );
  }

  const g = s.game;
  const letter = g.letter ?? '—';

  async function leave() {
    await api.post('/api/npat/leave').catch(() => undefined);
    forgetGame('npat');
    nav('/', { replace: true });
  }

  return (
    <main className="relative min-h-dvh text-white">
      <PlayBackdrop />
      <PlayerBar
        title={s.me.name}
        subtitle={`${g.title} · ${s.me.score} pts`}
        connected={live.connected}
        onBack={() => void leave()}
      />

      <div className={cn(playerPage, 'space-y-4 pt-4')}>
        {g.status === 'LOBBY' && (
          <section className="glass rounded-3xl p-6 text-center">
            <h1 className="font-display text-3xl font-semibold">
              {s.isHostPlayer ? 'Lobby ready' : 'Waiting for host'}
            </h1>
            <p className="mt-2 text-white/70">{s.playerCount} players in the lobby</p>
            {s.isHostPlayer && (
              <Button size="xl" className="mt-5 w-full sm:max-w-md sm:mx-auto sm:flex" disabled={busy || s.playerCount < 2}
                onClick={() => void hostAct(async () => {
                  await api.post('/api/npat/start');
                })}>
                {busy ? <Loader2 className="animate-spin" /> : <Play />}
                Start game ({s.playerCount})
              </Button>
            )}
            {s.isHostPlayer && (
              <Button size="lg" variant="outline" className="mt-3 w-full border-white/20 sm:max-w-md sm:mx-auto sm:flex"
                onClick={() => nav(`/host/npat/game?id=${g.id}`)}>
                Host tools & QR
              </Button>
            )}
          </section>
        )}

        {g.phase === 'ANSWERING' && (
          <section className="glass space-y-4 rounded-3xl p-5">
            <div className="flex items-end justify-between">
              <div>
                <div className="text-xs uppercase tracking-[0.25em] text-gold-300/80">Round {g.currentRound}/{g.totalRounds}</div>
                <div key={`${g.currentRound}-${letter}`} className="npat-tile letter-slam font-show mt-1 grid size-[4.5rem] -rotate-3 place-items-center rounded-2xl text-6xl leading-none" aria-label={`Letter ${letter}`}>{letter}</div>
              </div>
              <div className="text-right">
                <div className="text-3xl tabular font-bold">{remain != null ? `${remain}s` : '—'}</div>
                <div className="text-sm text-white/60">{s.submittedCount ?? 0} submitted</div>
              </div>
            </div>
            {locked ? (
              <p className="rounded-xl bg-emerald-500/15 px-4 py-3 text-center text-emerald-200">You submitted. Waiting for others / peer checks…</p>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  {CATS.map((k) => (
                    <div key={k}>
                      <Label className="capitalize text-white">{k}</Label>
                      <Input
                        value={form[k]}
                        maxLength={60}
                        placeholder={`${letter}…`}
                        onChange={(e) => updateField(k, e.target.value)}
                        className="mt-1.5 h-12 text-lg"
                        disabled={busy}
                      />
                    </div>
                  ))}
                </div>
                <Button size="xl" className="w-full sm:max-w-md sm:mx-auto sm:flex" disabled={busy || !allFilled} onClick={() => void submit()}>
                  {busy ? <Loader2 className="animate-spin" /> : null}
                  Submit all four
                </Button>
                <p className="text-center text-sm text-white/55">
                  First full submit ends the round. Your draft is saved as you type. Answers should start with {letter}.
                </p>
              </>
            )}
          </section>
        )}

        {g.phase === 'REVIEW' && (
          <section className="glass space-y-4 rounded-3xl p-5">
            <h2 className="font-display text-2xl font-semibold">Check answers</h2>
            <p className="text-white/70">
              You are checking <span className="font-semibold text-gold-300">{s.review?.authorName ?? '…'}</span>
              {' '}for letter <span className="font-semibold text-gold-300">{letter}</span>.
            </p>
            {!s.review ? (
              <p className="text-white/60">Waiting for your sheet…</p>
            ) : s.review.done ? (
              <p className="rounded-xl bg-emerald-500/15 px-4 py-3 text-center text-emerald-200">
                Done — waiting for others ({s.reviewCount ?? 0}/{s.playerCount})
              </p>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  {CATS.map((k) => {
                    const ans = s.review!.answers[k];
                    const mine = s.review!.myAnswers?.[k] ?? '';
                    const v = verdict[k];
                    return (
                      <div key={k} className="rounded-2xl border border-white/10 bg-white/5 p-3 sm:p-4">
                        <div className="text-xs uppercase tracking-wide text-white/45">{k}</div>
                        <div className="mt-1 text-xl font-semibold">{ans || <span className="text-white/35">(blank)</span>}</div>
                        {mine ? (
                          <div className="mt-1 text-sm text-white/50">Yours: <span className="text-white/80">{mine}</span></div>
                        ) : null}
                        <div className="mt-3 grid grid-cols-3 gap-2">
                          <Button type="button" size="sm" variant={v === 'ok' ? 'default' : 'outline'}
                            className={cn(v !== 'ok' && 'border-white/20 bg-white/5 text-white')}
                            onClick={() => setVerdict((cur) => ({ ...cur, [k]: 'ok' }))}>
                            <Check className="size-4" /> OK
                          </Button>
                          <Button type="button" size="sm" variant={v === 'same' ? 'default' : 'outline'}
                            className={cn(v !== 'same' && 'border-white/20 bg-white/5 text-white')}
                            onClick={() => setVerdict((cur) => ({ ...cur, [k]: 'same' }))}>
                            <Equal className="size-4" /> Same
                          </Button>
                          <Button type="button" size="sm" variant={v === 'no' ? 'destructive' : 'outline'}
                            className={cn(v !== 'no' && 'border-white/20 bg-white/5 text-white')}
                            onClick={() => setVerdict((cur) => ({ ...cur, [k]: 'no' }))}>
                            <X className="size-4" /> No
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <Button size="xl" className="w-full sm:max-w-md sm:mx-auto sm:flex" disabled={busy} onClick={() => void sendReview()}>
                  {busy ? <Loader2 className="animate-spin" /> : null}
                  Send checks
                </Button>
                <p className="text-center text-sm text-white/55">
                  OK = accept as written. Same = treat as matching yours (typos). No = reject. Unique accepted = 10; shared = 5.
                </p>
              </>
            )}
          </section>
        )}

        {g.phase === 'REVEAL' && s.reveal && (
          <section className="glass space-y-3 rounded-3xl p-5">
            <h2 className="font-display text-2xl font-semibold">Round {g.currentRound} scores</h2>
            {s.reveal.rows.map((r, i) => (
              <div key={r.playerId} className={`rounded-xl px-3 py-2 ${r.playerId === s.me.id ? 'bg-gold-500/15' : 'bg-white/5'}`}>
                <div className="flex items-center gap-3">
                  <span className="w-6 text-white/40">{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate font-semibold">{r.name}</span>
                  <span className="text-gold-300">+{r.points.total}</span>
                  <span className="tabular w-10 text-right">{r.score}</span>
                </div>
              </div>
            ))}
            <NpatAutoNextPanel
              nextRoundAt={g.nextRoundAt}
              autoNextRound={!!g.autoNextRound}
              countdownSec={g.autoNextCountdownSec ?? 5}
              nowMs={now}
              canControl={!!s.isHostPlayer}
              busy={busy}
              onStartNow={() => void hostAct(() => api.post('/api/npat/next-round'))}
              onToggleAuto={(enabled) => void hostAct(() => api.post('/api/npat/auto-next', { enabled }))}
            />
          </section>
        )}

        {g.phase === 'ENDED' && s.reveal && (
          <section className="space-y-4">
            <NpatResults rows={s.reveal.rows} meId={s.me.id} />
            {s.isHostPlayer && (
              <div className="space-y-3">
                <Button size="xl" className="w-full" disabled={busy || s.playerCount < 2}
                  onClick={() => void hostAct(async () => {
                    await api.post('/api/npat/play-again');
                    nav(`/host/npat/game?id=${g.id}`, { replace: true });
                  })}>
                  {busy ? <Loader2 className="animate-spin" /> : <RotateCcw />}
                  Play again
                </Button>
                <p className="text-center text-sm text-white/55">Same players stay seated — scores reset for a new lobby.</p>
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
