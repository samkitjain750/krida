import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

export type HostAdmin = { name: string; email: string; guest?: boolean };

/**
 * Ensures a host cookie on this device. Guests are created automatically — no login required.
 * Returns the admin once ready, or `undefined` while loading / `null` if session setup failed.
 */
export function useHostGuard(): HostAdmin | null | undefined {
  const [admin, setAdmin] = useState<HostAdmin | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await api.get<{ admin: HostAdmin }>('/api/host/me');
        if (alive) setAdmin(r.admin);
      } catch {
        try {
          const r = await api.post<{ admin: HostAdmin }>('/api/host/guest-session', {});
          if (alive) setAdmin(r.admin);
        } catch {
          if (alive) setAdmin(null);
        }
      }
    })();
    return () => { alive = false; };
  }, []);

  return admin;
}
