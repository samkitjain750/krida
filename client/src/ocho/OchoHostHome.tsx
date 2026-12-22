import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Archive, ChevronRight, Loader2, LogOut, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, ApiError } from '@/lib/api';
import { AppBar, StatusPill } from '@/components/layout/AppBar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { GameRulesButton } from '@/components/game/GameRules';
import { PlayBackdrop } from '@/components/brand/Brand';
import { hostLogout, useHostGuard } from '@/pages/HostHome';
import { createHostGame } from '@/lib/createHostGame';

interface ListItem {
  id: number; title: string; code: string; status: string; maxPlayers: number;
  createdAt: string; players: number; archivedAt?: string | null;
}

export default function OchoHostHomePage() {
  const admin = useHostGuard();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const [games, setGames] = useState<ListItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [toDelete, setToDelete] = useState<ListItem | null>(null);
  const [archived, setArchived] = useState<ListItem[] | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [toPurge, setToPurge] = useState<ListItem | null>(null);
  const autoCreate = useRef(false);
  const [opening, setOpening] = useState(sp.get('create') === '1');

  const load = useCallback(() => api.get<{ games: ListItem[] }>('/api/ocho/host/games').then((r) => setGames(r.games)).catch(() => setGames([])), []);
  const loadArchived = useCallback(() => api.get<{ games: ListItem[] }>('/api/ocho/host/games?archived=1').then((r) => setArchived(r.games)).catch(() => setArchived([])), []);
  useEffect(() => { if (admin && !opening) void load(); }, [admin, load, opening]);
  useEffect(() => { if (admin && showArchived) void loadArchived(); }, [admin, showArchived, loadArchived]);

  async function createGame() {
    if (busy) return;
    setBusy(true);
    setOpening(true);
    try {
      nav(await createHostGame('ocho'), { replace: true });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not create');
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
    <main className="relative min-h-dvh text-white">
      <PlayBackdrop />
      <AppBar
        tone="bingo" back={guest ? '/' : '/admin'} backLabel={guest ? 'Krida home' : 'Admin'} title="Ocho games"
        status={<><StatusPill>Ocho</StatusPill><span className="truncate text-white/60">{guest ? 'Hosting on this device' : admin.name}</span></>}
        actions={[{ key: 'out', label: guest ? 'Leave host' : 'Sign out', icon: <LogOut />, variant: 'ghost', onClick: () => hostLogout(nav, guest) }]}
      />
      <div className="mx-auto w-full max-w-7xl px-3 lg:px-8 pt-4 sm:px-5"><GameRulesButton game="ocho" variant="outline" /></div>
      <div className="mx-auto w-full max-w-7xl px-3 lg:px-8 py-5 sm:px-5 sm:py-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 className="font-display text-3xl font-semibold">Your Ocho games</h2>
          <Button size="xl" disabled={busy} onClick={() => void createGame()}>
            {busy ? <Loader2 className="animate-spin" /> : <Plus />} Create game
          </Button>
        </div>
        <p className="mt-2 text-white/60">Opens the lobby with PIN and QR. Change the player limit there before you deal.</p>
        {!games ? <Loader2 className="mt-6 animate-spin" /> : games.length === 0 ? (
          <p className="mt-4 text-white/60">No games yet. Tap Create game to open a lobby.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {games.map((g) => (
              <li key={g.id} className="glass flex items-center gap-3 rounded-2xl p-4">
                <Link to={`/host/ocho/game?id=${g.id}`} className="min-w-0 flex-1">
                  <div className="truncate text-xl font-semibold">{g.title}</div>
                  <div className="text-sm text-white/60">{g.status} · {g.players}/{g.maxPlayers} · {new Date(g.createdAt).toLocaleDateString()}</div>
                </Link>
                <Button variant="ghost" size="icon" onClick={() => setToDelete(g)}><Archive /></Button>
                <Button variant="outline" size="icon" asChild><Link to={`/host/ocho/game?id=${g.id}`}><ChevronRight /></Link></Button>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="mt-6 text-sm text-gold-300 underline-offset-4 hover:underline" onClick={() => setShowArchived((v) => !v)}>
          {showArchived ? 'Hide archived' : 'Show archived'}
        </button>
        {showArchived && archived && (
          <ul className="mt-3 space-y-2">
            {archived.map((g) => (
              <li key={g.id} className="flex items-center gap-2 rounded-xl bg-white/5 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{g.title}</span>
                <Button size="sm" variant="outline" onClick={() => api.post(`/api/ocho/host/games/${g.id}/restore`).then(load).then(loadArchived)}>Restore</Button>
                <Button size="sm" variant="ghost" onClick={() => setToPurge(g)}><Trash2 className="size-4" /></Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Dialog open={!!toDelete} onOpenChange={() => setToDelete(null)}>
        <DialogContent>
          <DialogTitle>Archive?</DialogTitle>
          <DialogDescription>“{toDelete?.title}” will close for players.</DialogDescription>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setToDelete(null)}>Cancel</Button>
            <Button onClick={() => toDelete && api.delete(`/api/ocho/host/games/${toDelete.id}`).then(() => { setToDelete(null); void load(); toast.success('Archived'); })}>Archive</Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!toPurge} onOpenChange={() => setToPurge(null)}>
        <DialogContent>
          <DialogTitle>Delete forever?</DialogTitle>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setToPurge(null)}>Cancel</Button>
            <Button variant="destructive" onClick={() => toPurge && api.delete(`/api/ocho/host/games/${toPurge.id}/purge`).then(() => { setToPurge(null); void loadArchived(); })}>Delete</Button>
          </div>
        </DialogContent>
      </Dialog>
    </main>
  );
}
