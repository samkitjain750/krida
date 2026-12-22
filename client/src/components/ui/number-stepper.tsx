import { useEffect, useState } from 'react';
import { Minus, Plus } from 'lucide-react';

/** Big number field: type freely (draft string), commit valid integers live, clamp on blur / Enter. */
function NumberField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setDraft(String(value)); }, [value, focused]);
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const commit = () => {
    const n = parseInt(draft, 10);
    const v = Number.isFinite(n) ? clamp(n) : value;
    setDraft(String(v));
    if (v !== value) onChange(v);
  };
  return (
    <input
      type="text" inputMode="numeric" pattern="[0-9]*" aria-label={label} value={draft}
      className="num h-11 w-16 rounded-xl border border-white/15 bg-white/5 text-center text-2xl font-bold text-gold-300 outline-none focus:border-gold-400 focus:bg-white/10"
      onFocus={(e) => { setFocused(true); e.currentTarget.select(); }}
      onChange={(e) => {
        const d = e.target.value.replace(/\D/g, '').slice(0, 4);
        setDraft(d);
        if (d !== '') { const n = parseInt(d, 10); if (n !== value) onChange(n); }
      }}
      onBlur={() => { setFocused(false); commit(); }}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); e.currentTarget.blur(); } }}
    />
  );
}

/** Minus / value / plus row used on dark host setup screens (Mafia, NPAT, Ocho). */
export function NumberStepper({ label, value, min, max, step = 1, onChange, suffix }: {
  label: string; value: number; min: number; max: number; step?: number; onChange: (n: number) => void; suffix?: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl bg-white/5 px-3 py-2">
      <span className="min-w-0 text-base font-medium text-white">{label}</span>
      <div className="ml-auto flex items-center gap-1.5">
        <button type="button" aria-label={`Less ${label}`} className="grid size-11 place-items-center rounded-full bg-white/10 text-white disabled:opacity-30" disabled={value <= min} onClick={() => onChange(Math.max(min, Math.min(max, value - step)))}><Minus className="size-5" /></button>
        <span className="flex items-center gap-1">
          <NumberField label={label} value={value} min={min} max={max} onChange={onChange} />
          {suffix && <span className="text-lg font-semibold text-gold-300/80">{suffix}</span>}
        </span>
        <button type="button" aria-label={`More ${label}`} className="grid size-11 place-items-center rounded-full bg-white/10 text-white disabled:opacity-30" disabled={value >= max} onClick={() => onChange(Math.min(max, Math.max(min, value + step)))}><Plus className="size-5" /></button>
      </div>
    </div>
  );
}
