import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Archive, KeyRound, LogOut, Plus, RotateCcw, Users, ChevronRight, Loader2, Pencil, Trash2, Download } from 'lucide-react';
import { api, ApiError, apiUrl } from '@/lib/api';
import { PlayBackdrop } from '@/components/brand/Brand';
import { AppBar, StatusPill } from '@/components/layout/AppBar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { HostAccountDialog } from '@/components/host/HostAccountDialog';
import { GameRulesButton } from '@/components/game/GameRules';
import { PATTERN_META, STATUS_LABEL, type GameStatus, type HostState } from '@/lib/types';
import { createHostGame } from '@/lib/createHostGame';

interface GameListItem { id: number; name: string; code: string; status: GameStatus; maxPlayers: number; callsMade: number; createdAt: string; players: number; role?: 'owner' | 'cohost'; archivedAt?: string | null }

import { useHostGuard } from '@/hooks/useHostGuard';
export type { HostAdmin } from '@/hooks/useHostGuard';
export { useHostGuard } from '@/hooks/useHostGuard';

export async function hostLogout(nav: (p: string) => void, guest?: boolean) {
  // Guests keep their cookie so Mafia/Bingo games on this device stay listed when they come back.
  if (!guest) await api.post('/api/host/logout').catch(() => undefined);
  nav(guest ? '/' : '/admin/login');
}

export function statusVariant(s: GameStatus) {
  return s === 'IN_PROGRESS' ? 'successDark' : s === 'PAUSED' ? 'warning' : s === 'CANCELLED' ? 'danger' : s === 'COMPLETED' ? 'navy' : 'default';
}

export default function HostHomePage() {
  const admin = useHostGuard();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const [games, setGames] = useState<GameListItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [toDelete, setToDelete] = useState<GameListItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [toEdit, setToEdit] = useState<GameListItem | null>(null);
  const [archived, setArchived] = useState<GameListItem[] | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [toPurge, setToPurge] = useState<GameListItem | null>(null);
  const autoCreate = useRef(false);
  const [opening, setOpening] = useState(sp.get('create') === '1');
  const loadGames = () => api.get<{ games: GameListItem[] }>('/api/host/games').then((r) => setGames(r.games)).catch(() => setGames([]));
  const loadArchived = () => api.get<{ games: GameListItem[] }>('/api/host/games?archived=1').then((r) => setArchived(r.games)).catch(() => setArchived([]));
  useEffect(() => { if (admin && !opening) void loadGames(); }, [admin, opening]);
  useEffect(() => { if (admin && showArchived) void loadArchived(); }, [admin, showArchived]);

  useEffect(() => {
    if (!admin || sp.get('create') !== '1' || autoCreate.current) return;
    autoCreate.current = true;
    setSp({}, { replace: true });
    void createGame();
  }, [admin, sp]); // eslint-disable-line react-hooks/exhaustive-deps

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await api.delete(`/api/host/games/${toDelete.id}`);
      toast.success(`Archived “${toDelete.name}”`);
      setToDelete(null);
      await loadGames();
      if (showArchived) await loadArchived();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not archive the game');
    } finally {
      setDeleting(false);
    }
  }

  async function restore(g: GameListItem) {
    try {
      await api.post(`/api/host/games/${g.id}/restore`);
      toast.success(`Restored “${g.name}”`);
      await loadGames();
      await loadArchived();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not restore');
    }
  }

  async function confirmPurge() {
    if (!toPurge) return;
    setDeleting(true);
    try {
      await api.delete(`/api/host/games/${toPurge.id}/purge`);
      toast.success(`Permanently deleted “${toPurge.name}”`);
      setToPurge(null);
      await loadArchived();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not delete');
    } finally {
      setDeleting(false);
    }
  }

  async function createGame() {
    if (busy) return;
    setBusy(true);
    setOpening(true);
    try {
      const path = await createHostGame('bingo');
      nav(path, { replace: true });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not create game');
      autoCreate.current = false;
      setOpening(false);
    } finally {
      setBusy(false);
    }
  }

  if (!admin || opening) {
    return (
      <main className="grid min-h-dvh place-items-center bg-navy-950 text-white">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="size-8 animate-spin text-gold-400" />
          <p className="text-sm text-white/70">{opening ? 'Opening lobby…' : 'Loading…'}</p>
        </div>
      </main>
    );
  }
  const guest = !!admin.guest;

  return (
    <main className="relative min-h-dvh">
      <PlayBackdrop />
      <AppBar
        back={guest ? '/' : '/admin'} backLabel={guest ? 'Krida home' : 'Admin'} title="Bingo games"
        status={<><StatusPill>Bingo</StatusPill><span className="truncate text-white/60">{guest ? 'Hosting on this device' : `Signed in as ${admin.name}`}</span></>}
        actions={[
          ...(!guest ? [{ key: 'account', label: 'Account', icon: <KeyRound />, variant: 'ghost' as const, onClick: () => setAccountOpen(true) }] : []),
          { key: 'out', label: guest ? 'Leave host' : 'Sign out', icon: <LogOut />, variant: 'ghost', onClick: () => hostLogout(nav, guest) },
        ]}
      />
      <div className="mx-auto w-full max-w-7xl px-3 lg:px-8 pt-4 sm:px-6"><GameRulesButton game="bingo" variant="outline" className="border-white/20 bg-white/5 text-white hover:bg-white/10" /></div>
      <div className="mx-auto w-full max-w-7xl px-3 lg:px-8 py-5 sm:px-6 sm:py-10">
        <section>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <h2 className="font-display text-4xl font-semibold text-white">Your Bingo games</h2>
            <Button size="xl" disabled={busy} onClick={() => void createGame()}>
              {busy ? <Loader2 className="animate-spin" /> : <Plus />} Create game
            </Button>
          </div>
          <p className="mt-2 text-white/60">Opens the lobby with PIN and QR. Change patterns and limits there before you start.</p>
          <div className="mt-5 space-y-3">
            {games === null && <div className="text-white/60">Loading…</div>}
            {games?.length === 0 && (
              <div className="glass rounded-2xl p-6 text-lg text-white/70">
                No Bingo games yet. Tap Create game to open a lobby.
              </div>
            )}
            {games?.map((g) => (
              <div key={g.id} className="glass flex items-center gap-2 rounded-2xl p-3 pr-4 transition hover:border-gold-400/60 sm:gap-3">
                <Link to={`/host/bingo/game?id=${g.id}`} className="flex min-w-0 flex-1 items-center justify-between gap-4 rounded-xl p-2 sm:p-3">
                  <div className="min-w-0">
                    <div className="truncate font-display text-2xl font-semibold leading-tight text-white" title={g.name}>{g.name}{g.role === 'cohost' ? ' · co-host' : ''}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-sm text-white/60">
                      <Badge variant={statusVariant(g.status) as any}>{STATUS_LABEL[g.status]}</Badge>
                      <span className="inline-flex items-center gap-1"><Users className="size-4" /> {g.players}/{g.maxPlayers}</span>
                      <span>{g.callsMade} called</span>
                      <span>{new Date(g.createdAt).toLocaleString()}</span>
                    </div>
                  </div>
                  <ChevronRight className="size-6 shrink-0 text-gold-400" />
                </Link>
                <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
                  <Button variant="ghost" size="icon" className="size-11 border border-white/15" aria-label={`Edit ${g.name}`} title="Edit game" onClick={() => setToEdit(g)}><Pencil /></Button>
                  {g.role !== 'cohost' && (
                    <Button variant="ghost" size="icon" className="size-11 border border-white/15 text-red-300 hover:bg-red-500/15 hover:text-red-200" aria-label={`Archive ${g.name}`} title="Archive game" onClick={() => setToDelete(g)}><Archive /></Button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <button type="button" className="mt-8 text-sm font-semibold text-gold-300 underline-offset-4 hover:underline" onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? 'Hide archived games' : 'Show archived games'}
          </button>
          {showArchived && (
            <div className="mt-4 space-y-3">
              {archived === null && <div className="text-white/60">Loading…</div>}
              {archived?.length === 0 && <div className="glass rounded-2xl p-5 text-white/70">No archived games.</div>}
              {archived?.map((g) => (
                <div key={g.id} className="glass flex flex-wrap items-center gap-2 rounded-2xl p-4">
                  <div className="min-w-0 flex-1">
                    <div className="font-display text-xl font-semibold text-white">{g.name}</div>
                    <div className="text-sm text-white/55">{STATUS_LABEL[g.status]} · {g.players} players · archived {g.archivedAt ? new Date(g.archivedAt).toLocaleDateString() : ''}</div>
                  </div>
                  {g.status !== 'LOBBY' && (
                    <Button variant="light" size="sm" asChild><a href={apiUrl(`/api/host/games/${g.id}/results.csv`)} download><Download /> CSV</a></Button>
                  )}
                  {g.role !== 'cohost' && (
                    <>
                      <Button variant="outline" size="sm" onClick={() => restore(g)}><RotateCcw /> Restore</Button>
                      <Button variant="destructive" size="sm" onClick={() => setToPurge(g)}><Trash2 /> Delete forever</Button>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <Dialog open={!!toDelete} onOpenChange={(o) => { if (!o && !deleting) setToDelete(null); }}>
        <DialogContent>
          <DialogTitle>Archive this game?</DialogTitle>
          <DialogDescription>
            “{toDelete?.name}” ({toDelete ? STATUS_LABEL[toDelete.status] : ''}) will be archived with its {toDelete?.players} player{toDelete?.players === 1 ? '' : 's'}, tickets and winners. You can restore it later.
            {toDelete && (toDelete.status === 'IN_PROGRESS' || toDelete.status === 'PAUSED') ? ' This game is still running, so players will see a “game closed” message.' : ''}
          </DialogDescription>
          {toDelete && toDelete.status !== 'LOBBY' && (
            <Button variant="light" asChild className="mt-4 h-auto min-h-12 w-full whitespace-normal py-2">
              <a href={apiUrl(`/api/host/games/${toDelete.id}/results.csv`)} download><Download /> Download results first (CSV)</a>
            </Button>
          )}
          <div className="mt-6 grid grid-cols-2 gap-3">
            <Button variant="light" size="lg" disabled={deleting} onClick={() => setToDelete(null)}>Keep game</Button>
            <Button variant="destructive" size="lg" disabled={deleting} onClick={confirmDelete}>{deleting ? <Loader2 className="animate-spin" /> : <Archive />} Archive</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!toPurge} onOpenChange={(o) => { if (!o && !deleting) setToPurge(null); }}>
        <DialogContent>
          <DialogTitle>Delete forever?</DialogTitle>
          <DialogDescription>“{toPurge?.name}” and all of its data will be permanently removed. This cannot be undone.</DialogDescription>
          <div className="mt-6 grid grid-cols-2 gap-3">
            <Button variant="light" size="lg" disabled={deleting} onClick={() => setToPurge(null)}>Cancel</Button>
            <Button variant="destructive" size="lg" disabled={deleting} onClick={confirmPurge}>{deleting ? <Loader2 className="animate-spin" /> : <Trash2 />} Delete forever</Button>
          </div>
        </DialogContent>
      </Dialog>

      {!guest && <HostAccountDialog open={accountOpen} onClose={() => setAccountOpen(false)} email={admin.email} />}
      {toEdit && <EditGameDialog game={toEdit} onClose={() => setToEdit(null)} onSaved={() => { setToEdit(null); void loadGames(); }} />}
    </main>
  );
}

function EditGameDialog({ game, onClose, onSaved }: { game: GameListItem; onClose: () => void; onSaved: () => void }) {
  const [state, setState] = useState<HostState | null>(null);
  const [name, setName] = useState(game.name);
  const [maxPlayers, setMaxPlayers] = useState(game.maxPlayers);
  const [unique, setUnique] = useState(false);
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [winners, setWinners] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const lobby = game.status === 'LOBBY';

  useEffect(() => {
    api.get<HostState>(`/api/host/games/${game.id}`).then((r) => {
      setState(r);
      setName(r.game.name);
      setMaxPlayers(r.game.maxPlayers);
      setUnique(!!r.game.uniqueWinners);
      setOn(Object.fromEntries(r.patterns.map((p) => [p.code, !!p.enabled])));
      setWinners(Object.fromEntries(r.patterns.map((p) => [p.code, p.maxWinners ?? 1])));
    }).catch(() => { toast.error('Could not load the game'); onClose(); });
  }, [game.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!state) return;
    setSaving(true);
    try {
      const body: Record<string, unknown> = { name };
      if (lobby) {
        body.maxPlayers = maxPlayers;
        body.uniqueWinners = unique;
        body.patterns = state.patterns.filter((p) => on[p.code]).map((p) => ({ code: p.code, maxWinners: Math.max(1, winners[p.code] ?? 1) }));
      }
      await api.patch(`/api/host/games/${game.id}/settings`, body);
      toast.success('Game updated');
      onSaved();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not save changes');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogTitle>Edit game</DialogTitle>
        <DialogDescription className="text-base">
          {lobby ? 'The game has not started, so everything can be changed.' : 'This game has already started, so only its name can be changed. Open it from the list to see results.'}
        </DialogDescription>
        {!state ? (
          <div className="grid h-40 place-items-center"><Loader2 className="size-8 animate-spin text-gold-500" /></div>
        ) : (
          <form onSubmit={save} className="mt-5 space-y-5">
            <div className="space-y-2">
              <Label htmlFor="ename">Game name</Label>
              <Input id="ename" value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={80} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="emax">Participant limit</Label>
              <Input id="emax" type="number" min={Math.max(2, state.playerCount)} max={200} value={maxPlayers} disabled={!lobby} onChange={(e) => setMaxPlayers(Number(e.target.value))} required />
              {lobby && state.playerCount > 0 && <p className="text-sm text-slate-500">{state.playerCount} players have already joined.</p>}
            </div>
            <fieldset className="space-y-3" disabled={!lobby}>
              <legend className="text-base font-semibold text-navy-900">Winning patterns</legend>
              {state.patterns.map((p) => (
                <label key={p.code} className="flex cursor-pointer items-center gap-3 rounded-xl border border-border p-3">
                  <Checkbox checked={!!on[p.code]} disabled={!lobby} onCheckedChange={(v) => setOn((m) => ({ ...m, [p.code]: !!v }))} />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-navy-900">{PATTERN_META[p.code].name}</div>
                    <div className="text-sm text-slate-500">{PATTERN_META[p.code].description}</div>
                  </div>
                  {on[p.code] && (
                    <div className="shrink-0 text-right" onClick={(e) => e.preventDefault()}>
                      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Winners</div>
                      <Input type="number" min={1} max={100} aria-label={`Number of ${PATTERN_META[p.code].name} winners`} className="mt-1 h-11 w-16 text-center" value={winners[p.code] ?? 1} disabled={!lobby}
                        onChange={(e) => setWinners((m) => ({ ...m, [p.code]: Math.max(1, Number(e.target.value) || 1) }))} />
                    </div>
                  )}
                </label>
              ))}
            </fieldset>
            <label className="flex items-start justify-between gap-4 rounded-xl border border-border p-3">
              <span>
                <span className="block font-semibold text-navy-900">Unique winners only</span>
                <span className="text-sm text-slate-500">On: each player wins at most one prize. Off: the same person can win several types.</span>
              </span>
              <Switch checked={unique} disabled={!lobby} onCheckedChange={setUnique} className="mt-1" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <Button type="button" variant="light" size="lg" disabled={saving} onClick={onClose}>Cancel</Button>
              <Button type="submit" size="lg" disabled={saving || (lobby && !Object.values(on).some(Boolean))}>{saving && <Loader2 className="animate-spin" />} Save changes</Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
