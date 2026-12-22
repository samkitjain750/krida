import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Eye, EyeOff, Loader2, Moon, Spade, Ticket, Type } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import type { SiteGames } from '@/lib/siteGames';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

const GAMES = [
  { key: 'bingo' as const, name: 'Bingo', icon: Ticket, where: '“Join the game” on the home page and /join' },
  { key: 'mafia' as const, name: 'Mafia', icon: Moon, where: 'the Mafia card on the home page and /mafia/join' },
  { key: 'npat' as const, name: 'NPAT', icon: Type, where: 'the NPAT card on the home page and /npat/join' },
  { key: 'ocho' as const, name: 'Ocho', icon: Spade, where: 'the Ocho card on the home page and /ocho/join' },
];

const LABEL: Record<keyof SiteGames, string> = { bingo: 'Bingo', mafia: 'Mafia', npat: 'NPAT', ocho: 'Ocho' };

/** Host-only switches for which games players can see and newly join. Saved on the server for everyone. */
export function GamesShownPanel() {
  const [v, setV] = useState<SiteGames | null>(null);
  const [saving, setSaving] = useState<keyof SiteGames | null>(null);
  useEffect(() => { api.get<SiteGames>('/api/host/site/games').then(setV).catch(() => toast.error('Could not load which games are shown')); }, []);

  async function toggle(key: keyof SiteGames, on: boolean) {
    if (!v) return;
    const prev = v;
    setV({ ...v, [key]: on });
    setSaving(key);
    try {
      setV(await api.put<SiteGames>('/api/host/site/games', { [key]: on }));
      toast.success(`${LABEL[key]} is now ${on ? 'shown to players' : 'hidden from players'}`);
    } catch (e) {
      setV(prev);
      toast.error(e instanceof ApiError ? e.message : 'Could not save. Please try again.');
    } finally { setSaving(null); }
  }

  return (
    <section className="glass rounded-3xl p-4 sm:p-6" aria-labelledby="games-shown-title">
      <h2 id="games-shown-title" className="font-display text-3xl font-semibold text-white">Games shown to players</h2>
      <p className="mt-2 max-w-3xl text-base text-white/70">
        Controls which games are featured on the public home page. Host Create links still work either way.
        Anyone already in a game keeps playing.
      </p>
      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        {GAMES.map((g) => {
          const on = v?.[g.key];
          return (
            <label key={g.key} className={cn('flex min-h-16 cursor-pointer items-center gap-3 rounded-2xl border p-3 sm:p-4', on ? 'border-gold-500/50 bg-gold-500/10' : 'border-white/15 bg-white/5')}>
              <g.icon className="size-7 shrink-0 text-gold-300" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-2 text-xl font-semibold text-white">
                  {g.name}
                  {v && (on
                    ? <span className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-300"><Eye className="size-4" /> Shown</span>
                    : <span className="inline-flex items-center gap-1 text-sm font-semibold text-white/55"><EyeOff className="size-4" /> Hidden</span>)}
                </span>
                <span className="block text-sm text-white/60">Controls {g.where}.</span>
              </span>
              {!v || saving === g.key ? <Loader2 className="size-6 shrink-0 animate-spin text-gold-300" aria-label="Saving" /> : null}
              <Switch checked={!!on} disabled={!v || !!saving} onCheckedChange={(x) => void toggle(g.key, x)} aria-label={`Show ${g.name} to players`} />
            </label>
          );
        })}
      </div>
    </section>
  );
}
