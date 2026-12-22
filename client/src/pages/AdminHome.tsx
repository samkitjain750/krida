import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FlaskConical, KeyRound, Loader2, LogOut } from 'lucide-react';
import { api } from '@/lib/api';
import { PlayBackdrop } from '@/components/brand/Brand';
import { AppBar, StatusPill } from '@/components/layout/AppBar';
import { GamesShownPanel } from '@/components/host/GamesShownPanel';
import { HostAccountDialog } from '@/components/host/HostAccountDialog';
import { hostLogout, type HostAdmin } from '@/pages/HostHome';

/**
 * Site admin hub after sign-in: games visibility + account (+ Test visuals in DEV).
 * Hosting is done from the home page Create flow — not here.
 */
export default function AdminHomePage() {
  const nav = useNavigate();
  const [admin, setAdmin] = useState<HostAdmin | null | undefined>(undefined);
  const [accountOpen, setAccountOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await api.get<{ admin: HostAdmin }>('/api/host/me');
        if (!alive) return;
        if (r.admin.guest) {
          nav('/', { replace: true });
          return;
        }
        setAdmin(r.admin);
      } catch {
        if (alive) nav('/admin/login', { replace: true });
      }
    })();
    return () => { alive = false; };
  }, [nav]);

  if (!admin) {
    return (
      <main className="grid min-h-dvh place-items-center bg-navy-950 text-white">
        <Loader2 className="size-8 animate-spin text-gold-400" />
      </main>
    );
  }

  return (
    <main className="relative min-h-dvh text-white">
      <PlayBackdrop />
      <AppBar
        title="Admin"
        status={<><StatusPill>Admin</StatusPill><span className="truncate text-white/60">Signed in as {admin.name}</span></>}
        actions={[
          ...(import.meta.env.DEV
            ? [{ key: 'demo', label: 'Test visuals', icon: <FlaskConical />, variant: 'outline' as const, href: '/admin/demo' }]
            : []),
          { key: 'account', label: 'Account', icon: <KeyRound />, variant: 'ghost', onClick: () => setAccountOpen(true) },
          { key: 'out', label: 'Sign out', icon: <LogOut />, variant: 'ghost', onClick: () => hostLogout(nav, false) },
        ]}
      />

      <div className="mx-auto w-full max-w-7xl space-y-8 px-3 py-6 sm:px-5 lg:px-8">
        <section>
          <h1 className="font-display text-4xl font-semibold">Site admin</h1>
          <p className="mt-2 max-w-2xl text-white/70">
            Control what players see on the home page.
          </p>
        </section>

        <GamesShownPanel />
      </div>

      <HostAccountDialog open={accountOpen} onClose={() => setAccountOpen(false)} email={admin.email} />
    </main>
  );
}
