import { cn } from '@/lib/utils';
import { Switch } from '@/components/ui/switch';
import { NumberStepper } from '@/components/ui/number-stepper';
import type { MafiaConfig } from './types';

export const DEFAULT_CONFIG: MafiaConfig = {
  totalPlayers: 6, mafiaCount: 1, doctorCount: 1, detectiveCount: 1, discussionSeconds: 180, votingSeconds: 60,
  roleRevealEnabled: true, doctorSelfSaveEnabled: true, doctorConsecutiveProtectionEnabled: false, tieRule: 'REVOTE_THEN_NONE',
  selfVoteEnabled: false, voteChangeEnabled: true, mafiaChatEnabled: true, mafiaDecisionRule: 'MAJORITY',
};

/** Mirrors the server's validateConfig so the host sees problems before submitting (the server re-checks). */
export function validateConfig(c: MafiaConfig): string[] {
  const e: string[] = [];
  if (c.totalPlayers < 6) e.push('At least 6 players are required.');
  if (c.totalPlayers > 30) e.push('At most 30 players are supported.');
  if (c.mafiaCount < 1) e.push('At least 1 Mafia member is required.');
  const special = c.mafiaCount + c.doctorCount + c.detectiveCount;
  if (special > c.totalPlayers) e.push('Role counts cannot be more than the total number of players.');
  else if (special >= c.totalPlayers) e.push('At least one Citizen must remain.');
  if (c.mafiaCount >= 1 && c.mafiaCount >= c.totalPlayers - c.mafiaCount) e.push('Mafia must be fewer than everyone else, otherwise the Mafia win immediately.');
  if (c.discussionSeconds < 30 || c.discussionSeconds > 1800) e.push('Discussion must be between 30 seconds and 30 minutes.');
  if (c.votingSeconds < 15 || c.votingSeconds > 600) e.push('Voting must be between 15 seconds and 10 minutes.');
  return e;
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl bg-white/5 px-3 py-3">
      <span><span className="block text-base font-medium text-white">{label}</span>{hint && <span className="block text-sm text-white/55">{hint}</span>}</span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

export function RolePreview({ c }: { c: MafiaConfig }) {
  const citizens = c.totalPlayers - c.mafiaCount - c.doctorCount - c.detectiveCount;
  const items = [
    { label: 'Mafia', n: c.mafiaCount, cls: 'text-red-300 bg-red-600/20' }, { label: 'Doctor', n: c.doctorCount, cls: 'text-emerald-300 bg-emerald-500/15' },
    { label: 'Detective', n: c.detectiveCount, cls: 'text-sky-300 bg-sky-500/15' }, { label: 'Citizens', n: citizens, cls: 'text-gold-300 bg-gold-500/15' },
  ];
  return (
    <div className="rounded-2xl border border-gold-500/30 bg-navy-950/60 p-4">
      <div className="text-sm uppercase tracking-[0.2em] text-white/60">Role preview</div>
      <div className="mt-1 text-xl font-semibold text-white">{c.totalPlayers} players:</div>
      <div className="mt-3 grid grid-cols-4 gap-2 text-center">
        {items.map((i) => <div key={i.label} className={cn('rounded-xl py-2', i.cls)}><div className={cn('num text-3xl font-bold', i.n < 0 && 'text-red-500')}>{i.n}</div><div className="text-xs font-semibold">{i.label}</div></div>)}
      </div>
    </div>
  );
}

export function ConfigForm({ value: c, onChange, minTotal = 6 }: { value: MafiaConfig; onChange: (c: MafiaConfig) => void; minTotal?: number }) {
  const set = <K extends keyof MafiaConfig>(k: K, v: MafiaConfig[K]) => onChange({ ...c, [k]: v });
  const errors = validateConfig(c);
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <NumberStepper label="Total players" value={c.totalPlayers} min={Math.max(6, minTotal)} max={30} onChange={(n) => set('totalPlayers', n)} />
        <NumberStepper label="Mafia" value={c.mafiaCount} min={1} max={14} onChange={(n) => set('mafiaCount', n)} />
        <NumberStepper label="Doctors" value={c.doctorCount} min={0} max={5} onChange={(n) => set('doctorCount', n)} />
        <NumberStepper label="Detectives" value={c.detectiveCount} min={0} max={5} onChange={(n) => set('detectiveCount', n)} />
      </div>
      <RolePreview c={c} />
      {errors.length > 0 && <ul role="alert" className="space-y-1 rounded-xl bg-red-600/20 p-3 text-base text-red-200">{errors.map((e) => <li key={e}>• {e}</li>)}</ul>}
      <div className="space-y-2">
        <NumberStepper label="Discussion" value={c.discussionSeconds} min={30} max={1800} step={30} suffix="s" onChange={(n) => set('discussionSeconds', n)} />
        <NumberStepper label="Voting" value={c.votingSeconds} min={15} max={600} step={15} suffix="s" onChange={(n) => set('votingSeconds', n)} />
      </div>
      <div className="space-y-2">
        <Toggle label="Role reveal animation" checked={c.roleRevealEnabled} onChange={(v) => set('roleRevealEnabled', v)} />
        <Toggle label="Doctor can save themselves" checked={c.doctorSelfSaveEnabled} onChange={(v) => set('doctorSelfSaveEnabled', v)} />
        <Toggle label="Doctor may protect the same person two nights in a row" checked={c.doctorConsecutiveProtectionEnabled} onChange={(v) => set('doctorConsecutiveProtectionEnabled', v)} />
        <Toggle label="Players may vote for themselves" checked={c.selfVoteEnabled} onChange={(v) => set('selfVoteEnabled', v)} />
        <Toggle label="Players may change their vote" hint="Until voting closes" checked={c.voteChangeEnabled} onChange={(v) => set('voteChangeEnabled', v)} />
        <Toggle label="Secret Mafia chat" checked={c.mafiaChatEnabled} onChange={(v) => set('mafiaChatEnabled', v)} />
        <Toggle label="Tie: revote first" hint={c.tieRule === 'REVOTE_THEN_NONE' ? 'Revote among the tied players; still tied = nobody leaves' : 'A tie means nobody is eliminated'} checked={c.tieRule === 'REVOTE_THEN_NONE'} onChange={(v) => set('tieRule', v ? 'REVOTE_THEN_NONE' : 'NO_ELIMINATION')} />
        <Toggle label="Mafia must all agree" hint={c.mafiaDecisionRule === 'UNANIMOUS' ? 'Every living Mafia member picks the same person' : 'Majority of the living Mafia decides'} checked={c.mafiaDecisionRule === 'UNANIMOUS'} onChange={(v) => set('mafiaDecisionRule', v ? 'UNANIMOUS' : 'MAJORITY')} />
      </div>
    </div>
  );
}
