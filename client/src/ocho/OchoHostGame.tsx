import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Check, Loader2, Pencil, Play, RotateCcw, Settings2, Square, Trash2, UserPlus, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import { api, ApiError, apiUrl } from '@/lib/api';
import { useLive } from '@/hooks/useLive';
import { useHostGuard } from '@/hooks/useHostGuard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { NumberStepper } from '@/components/ui/number-stepper';
import { ConnectionPill } from '@/components/game/ConnectionPill';
import { pageShell } from '@/lib/layout';
import { cn } from '@/lib/utils';
import { OchoCardBack, OchoCardFace, OCHO_COLOR, type OchoColor } from './OchoCard';
import { OCHO_NAME_KEY, OCHO_RECOVERY_KEY } from './OchoJoin';

interface HostState {
  game: {
    id: number; title: string; status: string; maxPlayers: number; lastAction: string | null;
    direction: number; currentColor: string | null; winnerPlayerId: number | null;
    joiningOpen: boolean; pendingDraw?: number;
  };
  pin: string | null;
  joinUrl: string;
  players: { id: number; name: string; seat: number | null; handCount: number; calledLast: boolean; isTurn: boolean }[];
  top: { id: string; color: string | null; rank: string; label: string } | null;
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? '').join('') || '?';
}

function seatKey(gameId: number | string) {
  return `krida-ocho-host-seat:${gameId}`;
}

function preferredHostName(adminName: string | undefined) {
  return adminName === 'Host' ? 'Host' : (adminName ?? 'Host');
}

/** Match the host's seat in the roster (exact name, or "Host 2" style dedupe). */
function rosterSeat(
  players: { name: string }[] | undefined,
  preferred: string,
  known: string | null,
) {
  if (known && players?.some((p) => p.name === known)) return known;
  if (players?.some((p) => p.name === preferred)) return preferred;
  const prefix = `${preferred} `;
  const alt = players?.find((p) => p.name.startsWith(prefix));
  return alt?.name ?? null;
}

export default function OchoHostGamePage() {
  const admin = useHostGuard();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const params = useParams();
  const gameId = Number(params.id || sp.get('id'));
  const [busy, setBusy] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [playName, setPlayName] = useState(() => {
    try { return localStorage.getItem(OCHO_NAME_KEY) || ''; } catch { return ''; }
  });
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [hostSeat, setHostSeat] = useState<string | null>(() => {
    try {
      const raw = sessionStorage.getItem(seatKey(params.id || sp.get('id') || ''));
      return raw || null;
    } catch { return null; }
  });
  /** Prevents the roster-sync effect from wiping a seat mid-join before refresh lands. */
  const seatingRef = useRef(false);
  const sentToTable = useRef(false);

  const live = useLive<HostState>({
    fetcher: () => api.get<HostState>(`/api/ocho/host/games/${gameId}`),
    auth: admin && gameId ? { role: 'ocho-host', gameId } : null,
    events: ['ocho:update'],
  });
  const s = live.data;

  useEffect(() => {
    if (s?.game.title) setTitleDraft(s.game.title);
  }, [s?.game.title]);

  // Restore seat badge from roster if session flag was lost (race / refresh).
  useEffect(() => {
    if (!gameId || !s || seatingRef.current) return;
    const preferred = preferredHostName(admin?.name);
    const fromRoster = rosterSeat(s.players, preferred, hostSeat);
    if (fromRoster && fromRoster !== hostSeat) {
      setHostSeat(fromRoster);
      try { sessionStorage.setItem(seatKey(gameId), fromRoster); } catch { /* ignore */ }
      return;
    }
    if (s.game.status !== 'LOBBY' || !hostSeat) return;
    // Drop the seat badge only once the roster is loaded and that name is gone.
    if (s.players.length > 0 && !s.players.some((p) => p.name === hostSeat)) {
      setHostSeat(null);
      try { sessionStorage.removeItem(seatKey(gameId)); } catch { /* ignore */ }
    }
  }, [admin?.name, gameId, hostSeat, s]);

  // If the host is seated and the game is live, leave the host table for their hand.
  useEffect(() => {
    if (!gameId || !s || sentToTable.current) return;
    if (s.game.status !== 'IN_PROGRESS') return;
    const preferred = preferredHostName(admin?.name);
    const seat = rosterSeat(s.players, preferred, hostSeat)
      || (() => { try { return sessionStorage.getItem(seatKey(gameId)); } catch { return null; } })();
    if (!seat) return;
    let cancelled = false;
    void (async () => {
      try {
        // Ensure player cookie is fresh before opening the play page.
        await api.post(`/api/ocho/host/games/${gameId}/join-as-player`, { name: seat });
        const session = await api.get<{ ok: boolean; name?: string }>('/api/ocho/session');
        if (cancelled || !session.ok) return;
        sentToTable.current = true;
        setHostSeat(session.name ?? seat);
        try { sessionStorage.setItem(seatKey(gameId), session.name ?? seat); } catch { /* ignore */ }
        nav('/ocho/play', { replace: true });
      } catch { /* stay on host table if cookie can't be issued */ }
    })();
    return () => { cancelled = true; };
  }, [admin?.name, gameId, hostSeat, nav, s]);

  async function act(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    try { await fn(); await live.refresh(); }
    catch (e) { toast.error(e instanceof ApiError ? e.message : 'Failed'); }
    finally { setBusy(null); }
  }

  function patchSettings(body: Record<string, unknown>) {
    return act('settings', () => api.patch(`/api/ocho/host/games/${gameId}/settings`, body));
  }

  function seatedName() {
    if (hostSeat) return hostSeat;
    try { return sessionStorage.getItem(seatKey(gameId)); } catch { return null; }
  }

  function rememberSeat(name: string) {
    setHostSeat(name);
    try { sessionStorage.setItem(seatKey(gameId), name); } catch { /* ignore */ }
  }

  async function playToo() {
    const chosen = playName.trim() || preferredHostName(admin?.name);
    setBusy('play-too');
    seatingRef.current = true;
    try {
      const r = await api.post<{ name: string; resumed?: boolean }>(
        `/api/ocho/host/games/${gameId}/join-as-player`,
        { name: chosen },
      );
      localStorage.setItem(OCHO_NAME_KEY, r.name);
      localStorage.removeItem(OCHO_RECOVERY_KEY);
      setPlayName(r.name);
      rememberSeat(r.name);
      toast.success(r.resumed ? `You’re still seated as ${r.name}` : `Joined the lobby as ${r.name}`);
      await live.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not join as a player');
    } finally {
      seatingRef.current = false;
      setBusy(null);
    }
  }

  async function saveRename(playerId: number, currentName: string) {
    const next = renameDraft.trim();
    if (!next || next === currentName) {
      setRenamingId(null);
      return;
    }
    setBusy(`rename-${playerId}`);
    try {
      const r = await api.patch<{ name: string }>(`/api/ocho/host/games/${gameId}/players/${playerId}`, { name: next });
      if (hostSeat === currentName || currentName === seatedName()) {
        rememberSeat(r.name);
        setPlayName(r.name);
        localStorage.setItem(OCHO_NAME_KEY, r.name);
      }
      setRenamingId(null);
      toast.success(`Renamed to ${r.name}`);
      await live.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not rename');
    } finally {
      setBusy(null);
    }
  }

  async function startGame() {
    setBusy('start');
    seatingRef.current = true;
    try {
      const preferred = preferredHostName(admin?.name);
      const seat = rosterSeat(s?.players, preferred, seatedName()) ?? seatedName();
      let playingAlong = !!seat;
      if (playingAlong && seat) {
        try {
          const r = await api.post<{ name: string }>(
            `/api/ocho/host/games/${gameId}/join-as-player`,
            { name: seat },
          );
          rememberSeat(r.name);
        } catch { /* still try to start; play page will error if cookie missing */ }
      }
      await api.post(`/api/ocho/host/games/${gameId}/start`);
      const session = await api.get<{ ok: boolean; name?: string }>('/api/ocho/session')
        .catch((): { ok: boolean; name?: string } => ({ ok: false }));
      if (session.ok || playingAlong || seatedName()) {
        if (session.name) rememberSeat(session.name);
        sentToTable.current = true;
        nav('/ocho/play', { replace: true });
      } else {
        await live.refresh();
      }
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Failed');
    } finally {
      seatingRef.current = false;
      setBusy(null);
    }
  }

  if (!gameId) {
    return (
      <main className="ocho-table grid min-h-dvh place-items-center px-4 text-white">
        <div className="max-w-sm text-center">
          <p className="font-display text-xl font-semibold">Missing game</p>
          <p className="mt-2 text-sm text-[#B7C4C1]">Open a game from the Ocho host list.</p>
          <Button className="mt-4" asChild><Link to="/host/ocho">Back to games</Link></Button>
        </div>
      </main>
    );
  }
  if (admin === undefined) {
    return (
      <main className="ocho-table grid min-h-dvh place-items-center text-white" aria-busy="true">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="size-10 animate-spin text-[#E8BD57]" />
          <span className="text-sm uppercase tracking-[0.3em] text-[#E8BD57]/80">Loading…</span>
        </div>
      </main>
    );
  }
  if (admin === null) {
    return (
      <main className="ocho-table grid min-h-dvh place-items-center px-4 text-white">
        <div className="max-w-sm text-center">
          <p className="font-display text-xl font-semibold">Couldn’t start host session</p>
          <p className="mt-2 text-sm text-[#B7C4C1]">Check that the API is running, then refresh.</p>
          <Button className="mt-4" onClick={() => window.location.reload()}>Refresh</Button>
        </div>
      </main>
    );
  }
  if (!s) {
    return (
      <main className="ocho-table grid min-h-dvh place-items-center px-4 text-white" aria-busy={!live.error}>
        {live.error ? (
          <div className="max-w-sm text-center">
            <p className="font-display text-xl font-semibold">Couldn’t load lobby</p>
            <p className="mt-2 text-sm text-[#B7C4C1]">{live.error.message}</p>
            <div className="mt-4 flex justify-center gap-2">
              <Button variant="outline" className="border-white/20" asChild><Link to="/host/ocho">Back</Link></Button>
              <Button onClick={() => void live.refresh()}>Retry</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <Loader2 className="size-10 animate-spin text-[#E8BD57]" />
            <span className="text-sm uppercase tracking-[0.3em] text-[#E8BD57]/80">Loading lobby…</span>
          </div>
        )}
      </main>
    );
  }
  const g = s.game;
  const pending = g.pendingDraw && g.pendingDraw > 0 ? g.pendingDraw : 0;
  const turnPlayer = s.players.find((p) => p.isTurn);
  const winner = g.winnerPlayerId ? s.players.find((p) => p.id === g.winnerPlayerId) : null;

  return (
    <main className="ocho-table relative min-h-dvh text-white">
      <header className="sticky top-0 z-20 border-b border-white/10 bg-[#102321] pt-[env(safe-area-inset-top,0px)]">
        <div className={cn(pageShell, 'flex h-14 items-center gap-1 !px-2 sm:!px-5 lg:!px-8')}>
          <Button variant="ghost" size="icon" className="size-11 shrink-0 text-white" asChild>
            <Link to="/host/ocho" aria-label="Back to Ocho games"><ArrowLeft className="size-5" /></Link>
          </Button>
          <div className="min-w-0 flex-1">
            <div className="truncate font-display text-lg font-semibold sm:text-xl">{g.title}</div>
            <div className="text-xs text-[#B7C4C1] sm:text-sm">
              {g.status === 'LOBBY' ? 'Lobby' : g.status === 'ENDED' ? 'Ended' : 'Playing · host table'}
            </div>
          </div>
          <ConnectionPill connected={live.connected} compact />
        </div>
      </header>

      <div className={cn(pageShell, 'space-y-4 py-3 sm:py-5')}>
        {g.status === 'LOBBY' && (
          <section className="rounded-3xl border border-[#E8BD57]/25 bg-[#102321] p-3 text-center shadow-lg sm:p-5">
            <div className="text-xs uppercase tracking-[0.25em] text-[#E8BD57]/80">PIN</div>
            <div className="num mt-1 text-5xl font-extrabold tracking-widest text-white sm:text-6xl">{s.pin ?? '————'}</div>
            <img src={apiUrl(`/api/ocho/host/games/${gameId}/qr.svg`)} alt="QR" className="mx-auto mt-4 w-full max-w-[20rem] rounded-2xl bg-white p-2 sm:max-w-[18rem]" />
            <p className="mt-3 break-all text-sm text-[#B7C4C1]">{s.joinUrl}</p>
            <Button size="xl" className="mt-5 w-full" disabled={!!busy || s.players.length < 2}
              onClick={() => void startGame()}>
              {busy === 'start' ? <Loader2 className="animate-spin" /> : <Play />} Deal & start ({s.players.length})
            </Button>
            {hostSeat ? (
              <div className="mt-3 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-left text-emerald-50">
                <div className="font-semibold">You’re playing too</div>
                <p className="mt-1 text-sm text-emerald-100/80">Seated as {hostSeat}. When you deal, this tab opens your hand. Tap the pencil on your name below to rename.</p>
              </div>
            ) : (
              <div className="mt-3 space-y-2 text-left">
                <Label className="text-white/80">Your player name</Label>
                <Input
                  value={playName}
                  maxLength={40}
                  placeholder={preferredHostName(admin?.name)}
                  onChange={(e) => setPlayName(e.target.value)}
                  className="h-12 text-lg"
                />
                <Button size="lg" variant="outline" className="w-full border-white/20" disabled={!!busy || s.players.length >= 6}
                  onClick={() => void playToo()}>
                  {busy === 'play-too' ? <Loader2 className="animate-spin" /> : <UserPlus />}
                  I play too
                </Button>
              </div>
            )}
            <p className="mt-2 text-sm text-[#B7C4C1]">Or share the QR — PIN fills in on the other phone.</p>
          </section>
        )}

        {g.status === 'LOBBY' && (
          <section className="space-y-4 rounded-3xl border border-[#E8BD57]/25 bg-[#102321] p-4 shadow-lg sm:p-5">
            <h2 className="flex items-center gap-2 font-display text-2xl font-semibold"><Settings2 className="size-5 text-[#E8BD57]" /> Settings</h2>
            <div>
              <Label className="text-white">Game name</Label>
              <div className="mt-2 flex gap-2">
                <Input value={titleDraft} maxLength={80} onChange={(e) => setTitleDraft(e.target.value)} className="h-12 text-lg" />
                <Button variant="outline" className="h-12 shrink-0 border-white/20" disabled={!!busy || titleDraft.trim() === g.title || titleDraft.trim().length < 2}
                  onClick={() => void patchSettings({ title: titleDraft.trim() })}>Save</Button>
              </div>
            </div>
            <NumberStepper label="Max players" value={g.maxPlayers} min={Math.max(2, s.players.length)} max={6}
              onChange={(n) => void patchSettings({ maxPlayers: n })} />
            <label className="flex items-center justify-between gap-3 rounded-xl bg-white/5 px-3 py-3">
              <span>
                <span className="block font-medium text-white">Joining open</span>
                <span className="text-sm text-[#B7C4C1]">{g.joiningOpen ? 'New players can join' : 'Nobody new can join'}</span>
              </span>
              <Switch checked={g.joiningOpen} disabled={!!busy}
                onCheckedChange={(v) => void patchSettings({ joiningOpen: v })} />
            </label>
          </section>
        )}

        {g.status !== 'LOBBY' && (
          <section className="ocho-felt relative flex flex-col items-center gap-2.5 rounded-[1.5rem] px-2.5 py-3 sm:gap-4 sm:rounded-[2rem] sm:px-5 sm:py-5">
            <div className="flex w-full items-center justify-between gap-2 px-0.5 text-[0.6rem] uppercase tracking-[0.16em] text-[#AAB6CC] sm:px-1 sm:text-xs sm:tracking-[0.18em]">
              <span className="inline-flex items-center gap-1 sm:gap-1.5">
                <span className={cn(g.direction >= 0 ? 'ocho-dir-cw' : 'ocho-dir-ccw', 'text-sm text-[#E5BF61] sm:text-base')}>
                  {g.direction >= 0 ? '↻' : '↺'}
                </span>
                {g.direction >= 0 ? 'CW' : 'CCW'}
              </span>
              {pending > 0 && (
                <span className="rounded-full bg-[#E5BF61] px-2 py-0.5 text-[0.65rem] font-black normal-case tracking-wide text-[#071329] shadow-[0_0_16px_rgba(229,191,97,0.45)] sm:px-2.5 sm:text-[0.7rem]">
                  Penalty +{pending}
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 normal-case tracking-normal">
                <span className="text-[#AAB6CC]">Colour</span>
                <ColorDot c={g.currentColor} />
              </span>
            </div>

            <div className="flex items-end justify-center gap-3 sm:gap-8">
              <div className="flex flex-col items-center gap-1 sm:gap-1.5">
                <div className="relative">
                  <OchoCardBack size="md" stacked className="pointer-events-none absolute -left-1 -top-1 sm:hidden" />
                  <OchoCardBack size="md" className="sm:hidden" />
                  <OchoCardBack size="lg" stacked className="pointer-events-none absolute -left-1.5 -top-1.5 hidden sm:block" />
                  <OchoCardBack size="lg" className="hidden sm:block" />
                </div>
                <span className="text-[0.6rem] font-semibold text-[#E5BF61] sm:text-xs">Draw</span>
              </div>
              <div className="flex flex-col items-center gap-1 sm:gap-1.5">
                {s.top ? (
                  <div key={s.top.id} className="ocho-fly-in">
                    <OchoCardFace color={s.top.color} rank={s.top.rank} label={s.top.label} size="lg" className="sm:hidden" />
                    <OchoCardFace color={s.top.color} rank={s.top.rank} label={s.top.label} size="xl" className="hidden sm:flex" />
                  </div>
                ) : (
                  <div className="grid h-[7.5rem] w-[5rem] place-items-center rounded-xl border border-dashed border-white/25 text-sm text-[#AAB6CC] sm:h-[10.125rem] sm:w-[6.75rem] sm:rounded-2xl">—</div>
                )}
                <span className="text-[0.6rem] font-semibold text-white/70 sm:text-xs">Discard</span>
              </div>
            </div>

            {(g.lastAction || turnPlayer || winner) && (
              <div className="w-full max-w-md rounded-2xl bg-black/30 px-3 py-2.5 text-center">
                {g.status === 'ENDED' ? (
                  <>
                    <div className="font-display text-lg font-bold text-[#E5BF61]">{winner?.name ?? 'Someone'} wins</div>
                    {g.lastAction && <div className="mt-0.5 text-sm text-[#AAB6CC]">{g.lastAction}</div>}
                  </>
                ) : (
                  <>
                    {g.lastAction && <div className="text-sm text-white/85">{g.lastAction}</div>}
                    {turnPlayer && (
                      <div className="mt-1 text-xs font-semibold uppercase tracking-[0.16em] text-[#E5BF61]">
                        {turnPlayer.name}&apos;s turn
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </section>
        )}

        <section className="rounded-3xl border border-white/10 bg-[#102321] p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-display text-xl font-semibold sm:text-2xl">
              <Users className="size-5 text-[#E8BD57]" /> Players
            </h2>
            <span className="text-xs text-[#B7C4C1] sm:text-sm">{s.players.length}/{g.maxPlayers}</span>
          </div>

          {g.status === 'LOBBY' ? (
            <ul className="mt-3 space-y-2">
              {s.players.map((p) => {
                const mine = !!hostSeat && p.name === hostSeat;
                const editing = renamingId === p.id;
                return (
                  <li key={p.id} className={cn(
                    'flex items-center gap-3 rounded-xl px-3 py-2.5',
                    mine ? 'bg-emerald-500/10 ring-1 ring-emerald-400/30' : 'bg-white/5',
                  )}>
                    <Avatar name={editing ? renameDraft || p.name : p.name} active={mine} />
                    {editing ? (
                      <Input
                        value={renameDraft}
                        maxLength={40}
                        autoFocus
                        className="h-10 min-w-0 flex-1 text-base"
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void saveRename(p.id, p.name);
                          if (e.key === 'Escape') setRenamingId(null);
                        }}
                      />
                    ) : (
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {p.name}
                        {mine && <span className="ml-2 text-xs font-normal text-emerald-300/80">(you)</span>}
                      </span>
                    )}
                    {editing ? (
                      <>
                        <Button size="icon" variant="ghost" aria-label="Save name" disabled={!!busy}
                          onClick={() => void saveRename(p.id, p.name)}>
                          {busy === `rename-${p.id}` ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4 text-emerald-300" />}
                        </Button>
                        <Button size="icon" variant="ghost" aria-label="Cancel rename" disabled={!!busy}
                          onClick={() => setRenamingId(null)}>
                          <X className="size-4" />
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button size="icon" variant="ghost" aria-label={`Rename ${p.name}`} disabled={!!busy}
                          onClick={() => { setRenamingId(p.id); setRenameDraft(p.name); }}>
                          <Pencil className="size-4" />
                        </Button>
                        <Button size="icon" variant="ghost" aria-label={`Remove ${p.name}`}
                          onClick={() => act(`rm-${p.id}`, () => api.delete(`/api/ocho/host/games/${gameId}/players/${p.id}`))}>
                          <Trash2 className="size-4" />
                        </Button>
                      </>
                    )}
                  </li>
                );
              })}
              {!s.players.length && <li className="py-6 text-center text-sm text-[#AAB6CC]">Waiting for players to join…</li>}
            </ul>
          ) : (
            <ul className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {s.players.map((p) => (
                <li
                  key={p.id}
                  className={cn(
                    'flex flex-col items-center gap-2 rounded-2xl px-3 py-3 transition',
                    p.isTurn
                      ? 'bg-[#E5BF61]/15 ring-1 ring-[#E5BF61]/55'
                      : 'bg-white/[0.04] ring-1 ring-white/10',
                    g.winnerPlayerId === p.id && 'bg-[#E5BF61]/20 ring-[#E5BF61]',
                  )}
                >
                  <Avatar name={p.name} active={p.isTurn || g.winnerPlayerId === p.id} count={p.handCount} />
                  <div className={cn('w-full truncate text-center text-sm font-semibold', p.isTurn ? 'text-[#E5BF61]' : 'text-white')}>
                    {p.name}
                  </div>
                  {p.isTurn && g.status === 'IN_PROGRESS' && (
                    <span className="rounded-full bg-[#E5BF61] px-2 py-0.5 text-[0.65rem] font-bold uppercase tracking-wide text-[#071329]">
                      Turn
                    </span>
                  )}
                  {g.winnerPlayerId === p.id && (
                    <span className="rounded-full bg-[#E5BF61] px-2 py-0.5 text-[0.65rem] font-bold uppercase tracking-wide text-[#071329]">
                      Winner
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {g.status === 'IN_PROGRESS' && (
          <Button
            variant="outline"
            className="h-12 w-full border-red-400/35 bg-red-500/10 text-red-100 hover:bg-red-500/20 hover:text-white"
            disabled={!!busy}
            onClick={() => act('end', () => api.post(`/api/ocho/host/games/${gameId}/end`))}
          >
            {busy === 'end' ? <Loader2 className="animate-spin" /> : <Square className="size-4" />}
            End game
          </Button>
        )}
        {g.status === 'ENDED' && (
          <div className="space-y-3">
            <Button size="xl" className="w-full" disabled={!!busy || s.players.length < 2}
              onClick={() => act('again', () => api.post(`/api/ocho/host/games/${gameId}/play-again`))}>
              {busy === 'again' ? <Loader2 className="animate-spin" /> : <RotateCcw />}
              Play again
            </Button>
            <p className="text-center text-sm text-[#AAB6CC]">Same players stay seated — no need to rejoin. Hands reset for a new lobby.</p>
            <Button variant="outline" className="w-full border-white/20" onClick={() => nav('/host/ocho')}>Back to games</Button>
          </div>
        )}
      </div>
    </main>
  );
}

function Avatar({ name, active, count }: { name: string; active: boolean; count?: number }) {
  return (
    <div className="relative">
      <div
        className={cn(
          'grid size-12 place-items-center rounded-full border-2 font-display text-sm font-bold text-[#071329]',
          active ? 'border-[#E5BF61] bg-[#E5BF61] ocho-turn-ring' : 'border-white/25 bg-[#AAB6CC]',
        )}
      >
        {initials(name)}
      </div>
      {typeof count === 'number' && (
        <span className="absolute -bottom-0.5 -right-1 grid min-w-5 place-items-center rounded-full bg-[#071329] px-1 text-[0.65rem] font-bold tabular-nums text-white ring-1 ring-[#E8BD57]/55">
          {count}
        </span>
      )}
    </div>
  );
}

function ColorDot({ c }: { c: string | null }) {
  const bg = c && OCHO_COLOR[c as OchoColor] ? OCHO_COLOR[c as OchoColor] : '#AAB6CC';
  return <span className="inline-block size-3.5 rounded-full ring-2 ring-white/30" style={{ background: bg }} />;
}
