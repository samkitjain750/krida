import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, ApiError } from '@/lib/api';
import { useHostGuard } from '@/hooks/useHostGuard';
import { PlayBackdrop } from '@/components/brand/Brand';
import { Button } from '@/components/ui/button';
import { DEFAULT_CONFIG } from '@/mafia/ConfigForm';

type Kind = 'bingo' | 'mafia' | 'npat' | 'ocho';

const BINGO_DEFAULTS = {
  name: 'Bingo Night',
  maxPlayers: 30,
  uniqueWinners: false,
  autoCall: true,
  autoCallSeconds: 6,
  autoClaims: true,
  patterns: [
    { code: 'ONE_LINE' as const, maxWinners: 1 },
    { code: 'TWO_LINES' as const, maxWinners: 1 },
    { code: 'FOUR_CORNERS' as const, maxWinners: 1 },
    { code: 'FULL_HOUSE' as const, maxWinners: 1 },
  ],
};

/** Survives React Strict Mode remounts so we don't create two lobbies. */
const inflight = new Set<Kind>();

/**
 * Landing “Create” lands here: ensure a host session, create with defaults, open the lobby.
 * Never shows the games list — that’s for coming back later.
 */
export function CreateAndOpen({ kind }: { kind: Kind }) {
  const admin = useHostGuard();
  const nav = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!admin || error) return;
    if (inflight.has(kind)) return;
    inflight.add(kind);
    (async () => {
      try {
        const id = await create(kind);
        nav(lobbyPath(kind, id), { replace: true });
      } catch (e) {
        const msg = e instanceof ApiError ? e.message : 'Could not create the game';
        setError(msg);
        toast.error(msg);
      } finally {
        inflight.delete(kind);
      }
    })();
  }, [admin, kind, nav, error, retry]);

  return (
    <main className="relative grid min-h-dvh place-items-center text-white">
      <PlayBackdrop />
      <div className="relative z-10 mx-auto max-w-sm px-4 text-center">
        {error ? (
          <>
            <p className="text-lg text-white/80">{error}</p>
            <div className="mt-5 flex flex-col gap-2">
              <Button size="lg" onClick={() => { setError(null); setRetry((n) => n + 1); }}>Try again</Button>
              <Button size="lg" variant="outline" className="border-white/20" asChild>
                <Link to={`/host/${kind}`}>Back to games</Link>
              </Button>
            </div>
          </>
        ) : (
          <>
            <Loader2 className="mx-auto size-10 animate-spin text-gold-400" />
            <p className="mt-4 text-sm uppercase tracking-[0.25em] text-gold-300/80">Opening lobby…</p>
          </>
        )}
      </div>
    </main>
  );
}

function lobbyPath(kind: Kind, id: number) {
  return `/host/${kind}/game?id=${id}`;
}

async function create(kind: Kind): Promise<number> {
  if (kind === 'bingo') {
    const r = await api.post<{ id: number }>('/api/host/games', BINGO_DEFAULTS);
    return r.id;
  }
  if (kind === 'mafia') {
    const r = await api.post<{ id: number }>('/api/mafia/host/games', { title: 'Mafia Night', ...DEFAULT_CONFIG });
    return r.id;
  }
  if (kind === 'npat') {
    const r = await api.post<{ id: number }>('/api/npat/host/games', { title: 'Name Place Animal Thing' });
    return r.id;
  }
  const r = await api.post<{ id: number }>('/api/ocho/host/games', { title: 'Ocho night' });
  return r.id;
}
