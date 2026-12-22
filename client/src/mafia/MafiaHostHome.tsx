import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Archive, ChevronRight, Download, KeyRound, Loader2, LogOut, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, ApiError, apiUrl } from '@/lib/api';
import { AppBar, StatusPill } from '@/components/layout/AppBar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { HostAccountDialog } from '@/components/host/HostAccountDialog';
import { GameRulesButton } from '@/components/game/GameRules';
import { hostLogout, useHostGuard } from '@/pages/HostHome';
import { NightBackdrop } from './components';
import { createHostGame } from '@/lib/createHostGame';
import { TEAM_LABEL, type Team } from './types';

interface ListItem {
  id: number; title: string; code: string; status: string; phase: string; totalPlayers: number;
  mafiaCount: number; doctorCount: number; detectiveCount: number; winningTeam: Team | null;
  createdAt: string; players: number; role?: 'owner' | 'cohost'; archivedAt?: string | null;
}

export default function MafiaHostHomePage() {
  const admin = useHostGuard();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const [games, setGames] = useState<ListItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [toDelete, setToDelete] = useState<ListItem | null>(null);
  const [archived, setArchived] = useState<ListItem[] | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [toPurge, setToPurge] = useState<ListItem | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const autoCreate = useRef(false);
  const [opening, setOpening] = useState(sp.get('create') === '1');

  const load = useCallback(() => api.get<{ games: ListItem[] }>('/api/mafia/host/games').then((r) => setGames(r.games)).catch(() => setGames([])), []);
  const loadArchived = useCallback(() => api.get<{ games: ListItem[] }>('/api/mafia/host/games?archived=1').then((r) => setArchived(r.games)).catch(() => setArchived([])), []);
  useEffect(() => { if (admin && !opening) void load(); }, [admin, load, opening]);
  useEffect(() => { if (admin && showArchived) void loadArchived(); }, [admin, showArchived, loadArchived]);

  async function createGame() {
    if (busy) return;
    setBusy(true);
    setOpening(true);
    try {
      nav(await createHostGame('mafia'), { replace: true });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not create the game');
      autoCreate.current = false;
      setOpening(false);
    } finally { setBusy(false); }
  }

  useEffect(() => {
    if (!admin || sp.get('create') !== '1' || autoCreate.current) return;
    autoCreate.current = true;
    setSp({}, { replace: true });
    void createGame();
  }, [admin, sp]); // eslint-disable-line react-hooks/exhaustive-deps

  async function remove() {
    if (!toDelete) return;
    try {
      await api.delete(`/api/mafia/host/games/${toDelete.id}`);
      toast.success('Game archived');
      setToDelete(null);
      await load();
      if (showArchived) await loadArchived();
    } catch (err) { toast.error(err instanceof ApiError ? err.message : 'Could not archive'); }
  }
  async function restore(g: ListItem) {
    try {
      await api.post(`/api/mafia/host/games/${g.id}/restore`);
      toast.success('Game restored');
      await load();
      await loadArchived();
    } catch (err) { toast.error(err instanceof ApiError ? err.message : 'Could not restore'); }
  }
  async function purge() {
    if (!toPurge) return;
    try {
      await api.delete(`/api/mafia/host/games/${toPurge.id}/purge`);
      toast.success('Permanently deleted');
      setToPurge(null);
      await loadArchived();
    } catch (err) { toast.error(err instanceof ApiError ? err.message : 'Could not delete'); }
  }

  if (!admin || opening) {
    return (
      <main className="grid min-h-dvh place-items-center bg-black text-white">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="size-8 animate-spin text-gold-400" />
          <p className="text-sm text-white/70">{opening ? 'Opening lobby…' : 'Loading…'}</p>
        </div>
      </main>
    );
  }
  const guest = !!admin.guest;
  return (
    <main className="relative min-h-dvh text-white">
      <NightBackdrop />
      <AppBar
        tone="mafia" back={guest ? '/' : '/admin'} backLabel={guest ? 'Krida home' : 'Admin'} title="Mafia games"
        status={<><StatusPill tone="red">Mafia</StatusPill><span className="truncate text-white/60">{guest ? 'Hosting on this device' : `Signed in as ${admin.name}`}</span></>}
        actions={[
          ...(!guest ? [{ key: 'account', label: 'Account', icon: <KeyRound />, variant: 'ghost' as const, onClick: () => setAccountOpen(true) }] : []),
          { key: 'out', label: guest ? 'Leave host' : 'Sign out', icon: <LogOut />, variant: 'ghost', onClick: () => hostLogout(nav, guest) },
        ]}
      />
      <div className="mx-auto w-full max-w-7xl px-3 lg:px-8 pt-4 sm:px-5"><GameRulesButton game="mafia" variant="outline" tone="dark" /></div>
      <div className="mx-auto w-full max-w-7xl px-3 lg:px-8 py-5 sm:px-5 sm:py-8">
        <section>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <h2 className="font-display text-3xl font-semibold">Your Mafia games</h2>
            <Button size="xl" disabled={busy} onClick={() => void createGame()}>
              {busy ? <Loader2 className="animate-spin" /> : <Plus />} Create game
            </Button>
          </div>
          <p className="mt-2 text-white/60">Opens the lobby with PIN and QR. Change roles and timers there before you start.</p>
          {!games ? <Loader2 className="mt-6 size-6 animate-spin" /> : games.length === 0 ? <p className="mt-4 text-lg text-white/60">No games yet. Tap Create game to open a lobby.</p> : (
            <ul className="mt-4 space-y-3">
              {games.map((g) => (
                <li key={g.id} className="glass flex items-center gap-3 rounded-2xl p-4">
                  <Link to={`/host/mafia/game?id=${g.id}`} className="min-w-0 flex-1">
                    <div className="truncate text-xl font-semibold">{g.title}{g.role === 'cohost' ? ' · co-host' : ''}</div>
                    <div className="mt-1 text-sm text-white/60">
                      {g.status === 'ENDED' ? (g.winningTeam ? TEAM_LABEL[g.winningTeam] : 'Ended') : g.status === 'LOBBY' ? `Lobby · ${g.players}/${g.totalPlayers} joined` : `Playing · ${g.phase.replace('_', ' ').toLowerCase()}`}
                      {' · '}{g.mafiaCount} Mafia, {g.doctorCount} Doctor, {g.detectiveCount} Detective · {new Date(g.createdAt).toLocaleDateString()}
                    </div>
                  </Link>
                  {g.role !== 'cohost' && <Button variant="ghost" size="icon" aria-label="Archive game" onClick={() => setToDelete(g)}><Archive /></Button>}
                  <Button variant="outline" size="icon" asChild aria-label="Open"><Link to={`/host/mafia/game?id=${g.id}`}><ChevronRight /></Link></Button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="mt-8 text-sm font-semibold text-gold-300 underline-offset-4 hover:underline" onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? 'Hide archived games' : 'Show archived games'}
          </button>
          {showArchived && (
            <div className="mt-4 space-y-3">
              {archived === null && <Loader2 className="size-5 animate-spin" />}
              {archived?.length === 0 && <p className="text-white/60">No archived games.</p>}
              {archived?.map((g) => (
                <div key={g.id} className="glass flex flex-wrap items-center gap-2 rounded-2xl p-4">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">{g.title}</div>
                    <div className="text-sm text-white/55">{g.status} · {g.players} players</div>
                  </div>
                  {g.status !== 'LOBBY' && (
                    <>
                      <Button variant="light" asChild><a href={apiUrl(`/api/mafia/host/games/${g.id}/results.pdf`)} download><Download /> PDF</a></Button>
                      <Button variant="light" asChild><a href={apiUrl(`/api/mafia/host/games/${g.id}/results.xlsx`)} download><Download /> Excel</a></Button>
                    </>
                  )}
                  {g.role !== 'cohost' && (
                    <>
                      <Button variant="outline" onClick={() => restore(g)}><RotateCcw /> Restore</Button>
                      <Button variant="destructive" onClick={() => setToPurge(g)}><Trash2 /> Delete forever</Button>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
      <Dialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <DialogContent>
          <DialogTitle>Archive “{toDelete?.title}”?</DialogTitle>
          <DialogDescription>
            “{toDelete?.title}” will be archived with its players and history. You can restore it later from Archived games.
            {toDelete && toDelete.status === 'IN_PROGRESS' ? ' This game is still running, so players will see a “game closed” message.' : ''}
          </DialogDescription>
          {toDelete && toDelete.status !== 'LOBBY' && (
            <div className="mt-4 flex flex-col gap-2">
              <Button variant="light" asChild className="h-auto min-h-12 w-full whitespace-normal py-2">
                <a href={apiUrl(`/api/mafia/host/games/${toDelete.id}/results.pdf`)} download><Download /> Download results first (PDF)</a>
              </Button>
              <Button variant="outline" asChild className="h-auto min-h-12 w-full whitespace-normal py-2">
                <a href={apiUrl(`/api/mafia/host/games/${toDelete.id}/results.xlsx`)} download><Download /> Download Excel</a>
              </Button>
            </div>
          )}
          <div className="mt-4 flex justify-end gap-2"><Button variant="light" onClick={() => setToDelete(null)}>Keep game</Button><Button variant="destructive" onClick={remove}>Archive</Button></div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!toPurge} onOpenChange={(o) => !o && setToPurge(null)}>
        <DialogContent>
          <DialogTitle>Delete forever?</DialogTitle>
          <DialogDescription>“{toPurge?.title}” and all of its data will be permanently removed. This cannot be undone.</DialogDescription>
          <div className="mt-4 flex justify-end gap-2"><Button variant="light" onClick={() => setToPurge(null)}>Cancel</Button><Button variant="destructive" onClick={purge}>Delete forever</Button></div>
        </DialogContent>
      </Dialog>
      {!guest && <HostAccountDialog open={accountOpen} onClose={() => setAccountOpen(false)} email={admin.email} />}
    </main>
  );
}
