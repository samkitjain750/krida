import { useCallback, useEffect, useState } from 'react';
import { Loader2, UserPlus, X } from 'lucide-react';
import { toast } from 'sonner';
import { api, ApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface Cohost { id: number; email: string; name: string }

/** Invite another host account to run this game (claims / God controls) from a second device. */
export function CohostPanel({
  gameId,
  kind,
  canManage,
  initial = [],
}: {
  gameId: number;
  kind: 'bingo' | 'mafia';
  canManage: boolean;
  initial?: Cohost[];
}) {
  const base = kind === 'bingo' ? `/api/host/games/${gameId}/cohosts` : `/api/mafia/host/games/${gameId}/cohosts`;
  const [cohosts, setCohosts] = useState<Cohost[]>(initial);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!canManage) return;
    api.get<{ cohosts: Cohost[] }>(base).then((r) => setCohosts(r.cohosts)).catch(() => undefined);
  }, [base, canManage]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setCohosts(initial); }, [initial]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post(base, { email });
      toast.success('Co-host added');
      setEmail('');
      await load();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not add co-host');
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: number) {
    try {
      await api.delete(`${base}/${id}`);
      toast.success('Co-host removed');
      setCohosts((c) => c.filter((x) => x.id !== id));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not remove co-host');
    }
  }

  if (!canManage && cohosts.length === 0) {
    return (
      <p className="text-sm text-white/60">You are a co-host on this game. Sign in on another device with the owner’s account, or ask them to add more co-hosts.</p>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-white/70">Add another host account so one person can confirm claims while another runs the TV — or use the same account on two devices.</p>
      {cohosts.length > 0 && (
        <ul className="space-y-2">
          {cohosts.map((c) => (
            <li key={c.id} className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-white">{c.name}</div>
                <div className="truncate text-sm text-white/55">{c.email}</div>
              </div>
              {canManage && (
                <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 text-red-300" aria-label={`Remove ${c.name}`} onClick={() => remove(c.id)}>
                  <X />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage && (
        <form onSubmit={add} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1 space-y-1">
            <Label htmlFor={`cohost-${kind}`} className="text-white">Co-host email</Label>
            <Input id={`cohost-${kind}`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="friend@example.com" required className="h-11" />
          </div>
          <Button type="submit" size="lg" disabled={busy} className="shrink-0">{busy ? <Loader2 className="animate-spin" /> : <UserPlus />} Add</Button>
        </form>
      )}
    </div>
  );
}
