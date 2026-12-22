import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, ApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { PasswordInput } from '@/components/ui/password-input';
import { Label } from '@/components/ui/label';

export function HostAccountDialog({ open, onClose, email }: { open: boolean; onClose: () => void; email: string }) {
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword !== again) return toast.error('The two new passwords do not match');
    setBusy(true);
    try {
      await api.post('/api/host/password', { currentPassword, newPassword });
      toast.success('Password updated. Other devices were signed out.');
      setCurrent(''); setNew(''); setAgain('');
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not change password');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogTitle>Account</DialogTitle>
        <DialogDescription>Signed in as {email}. Change your password here — other signed-in devices will be signed out.</DialogDescription>
        <form onSubmit={submit} className="mt-4 space-y-4">
          <div className="space-y-2">
            <Label htmlFor="cur">Current password</Label>
            <PasswordInput id="cur" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrent(e.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="npw">New password</Label>
            <PasswordInput id="npw" autoComplete="new-password" value={newPassword} onChange={(e) => setNew(e.target.value)} minLength={12} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="npw2">Repeat new password</Label>
            <PasswordInput id="npw2" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} minLength={12} required />
          </div>
          <div className="grid grid-cols-2 gap-3 pt-2">
            <Button type="button" variant="light" size="lg" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" size="lg" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : 'Save password'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
