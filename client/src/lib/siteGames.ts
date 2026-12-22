import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

/** Which games the host has switched on for players (Bingo + NPAT shown; Mafia & Ocho hidden by default). */
export interface SiteGames { bingo: boolean; mafia: boolean; npat: boolean; ocho: boolean }
export const DEFAULT_SITE_GAMES: SiteGames = { bingo: true, mafia: false, npat: true, ocho: false };

/**
 * Loads `/api/site/games`. Returns `null` while loading, so pages can wait instead of flashing
 * the wrong content. If the request fails (offline), the built-in defaults are used.
 */
export function useSiteGames(): SiteGames | null {
  const [v, setV] = useState<SiteGames | null>(null);
  useEffect(() => {
    let alive = true;
    api.get<SiteGames>('/api/site/games')
      .then((r) => {
        if (alive) {
          setV({
            bingo: !!r.bingo,
            mafia: !!r.mafia,
            npat: r.npat !== false,
            ocho: !!r.ocho,
          });
        }
      })
      .catch(() => { if (alive) setV(DEFAULT_SITE_GAMES); });
    return () => { alive = false; };
  }, []);
  return v;
}
