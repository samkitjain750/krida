import { useState } from 'react';
import { BookOpen, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { PATTERN_META } from '@/lib/types';
import { RoleIcon } from '@/mafia/components';
import { ROLE_INFO, type Role } from '@/mafia/types';
import { cn } from '@/lib/utils';

export type RulesGame = 'bingo' | 'mafia' | 'npat' | 'ocho';

const BINGO_STEPS = [
  'Scan the QR (PIN fills in) or type the PIN, then your name.',
  'You get a 5×5 ticket on your phone. The centre square is free.',
  'When the host calls a number, tap it on your ticket to mark it.',
  'Complete a prize pattern (see below), then tap Claim. The host checks and confirms.',
  'Keep playing until the host ends. Play again keeps everyone seated for a new lobby.',
];

const MAFIA_STEPS = [
  'Scan the QR (PIN fills in) or type the PIN. Look at your secret role privately — then put the phone away.',
  'The host reads the night script out loud. Mafia, Doctor and Detective act in person (eyes closed for everyone else).',
  'At dawn the host announces who was eliminated. By day, talk and vote as a group; the host records eliminations.',
  'Mafia win when they equal or outnumber the villagers. Villagers win when all Mafia are gone. Play again keeps everyone seated.',
];

const NPAT_STEPS = [
  'Scan the QR (PIN fills in) or type the PIN. The host can tap “I play too”. Everyone waits in the lobby until the host starts.',
  'Each round a letter appears. Type Name, Place, Animal and Thing. Drafts save as you type. The first player to submit all four locks the round (or the timer ends).',
  'Each player checks the next person’s answers (1→2→3→1). Use OK, No, or Same as mine (for typos like loin ≈ lion). Unique accepted answers score 10; shared answers score 5.',
  'After scores show, the host starts the next round. Highest total wins. When the game ends, Play again keeps everyone seated.',
];

const OCHO_STEPS = [
  'Scan the QR (PIN fills in) or type the PIN (2–6 players). The host can tap “I play too”. Everyone gets 8 cards when the host deals.',
  'Be first to discard every card. Match colour, number, or symbol — or play a Wild. There is no UNO call.',
  'On your turn: play a match, play a Wild / Wild +4, or draw from the deck. Drawing ends your turn.',
  'Draw 2 and Wild +4 stack. See Standard / Special tabs for every card.',
];

type OchoCardRule = { name: string; lines: string[] };

const OCHO_BASIC = [
  'Krida Ocho is Crazy 8s / Uno-style play for up to 6 players.',
  'Object: be the first to discard all of your cards.',
  'The deck is shuffled and each player is dealt 8 cards. The top card starts the discard pile in the centre.',
  'Turn order follows the curved arrows around the discard pile. A Reverse card flips that direction.',
  'On your turn you must either (1) play a matching colour, number, or symbol, (2) play a Wild / Wild +4, or (3) draw a card from the deck.',
  'If you draw a card, your turn ends — you cannot play that card (or any other) until your next turn.',
  'If the draw pile runs out, leave the top discard card and reshuffle the rest into a new deck.',
  'There is no UNO call — empty your hand to win. Play again keeps everyone seated.',
];

const OCHO_STANDARD: OchoCardRule[] = [
  {
    name: 'Ocho Wild',
    lines: [
      'Change the colour of the next card to be played.',
      'Playable at any time, even if you have other matching cards.',
    ],
  },
  {
    name: 'Skip',
    lines: ['Skips the turn of the next player in sequence.'],
  },
  {
    name: 'Reverse',
    lines: ['Changes the direction of play (clockwise ↔ counter-clockwise).'],
  },
  {
    name: 'Draw 2',
    lines: [
      'Next player must draw 2 cards, unless they play another Draw 2 or Wild +4 (stacking).',
    ],
  },
  {
    name: 'Wild +4',
    lines: [
      'Choose the next colour.',
      'Next player must draw 4, unless they play another Draw 2 or Wild +4.',
    ],
  },
];

const OCHO_SPECIAL: OchoCardRule[] = [
  {
    name: 'Stacking draws',
    lines: [
      'Draw penalties add up when Draw 2 / Wild +4 are played consecutively.',
      'Example: Draw 2 then Wild +4 → the next player without a draw card takes 6.',
    ],
  },
];

const META: Record<RulesGame, { title: string; blurb: string; steps: string[] }> = {
  bingo: { title: 'Bingo', blurb: 'Classic 75-ball Bingo for phones and a shared TV.', steps: BINGO_STEPS },
  mafia: { title: 'Mafia', blurb: 'Secret roles on your phone, then play in person with the host.', steps: MAFIA_STEPS },
  npat: { title: 'NPAT', blurb: 'Name, Place, Animal, Thing — write fast, then check the next player’s sheet.', steps: NPAT_STEPS },
  ocho: { title: 'Krida Ocho', blurb: 'Plato-style Ocho for 2–6 players: 8 cards each, stackable draws. First to empty their hand wins.', steps: OCHO_STEPS },
};

function OchoRulesBody() {
  const [tab, setTab] = useState<'basic' | 'standard' | 'special'>('basic');
  const tabs = [
    { id: 'basic' as const, label: 'Basic rules' },
    { id: 'standard' as const, label: 'Standard cards' },
    { id: 'special' as const, label: 'Special cards' },
  ];
  return (
    <div className="mt-4">
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [-webkit-overflow-scrolling:touch]">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              'shrink-0 rounded-full px-3 py-1.5 text-sm font-semibold transition',
              tab === t.id
                ? 'bg-[#1679D8] text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-white/10 dark:text-white/70',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'basic' && (
        <ol className="mt-4 list-decimal space-y-2 pl-5 text-base leading-relaxed text-slate-700">
          {OCHO_BASIC.map((t) => <li key={t}>{t}</li>)}
        </ol>
      )}

      {tab === 'standard' && (
        <ul className="mt-4 space-y-3">
          {OCHO_STANDARD.map((c) => (
            <li key={c.name} className="rounded-xl bg-slate-50 px-3 py-2.5">
              <div className="font-semibold text-navy-900">{c.name}</div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-sm text-slate-600">
                {c.lines.map((line) => <li key={line}>{line}</li>)}
              </ul>
            </li>
          ))}
        </ul>
      )}

      {tab === 'special' && (
        <ul className="mt-4 space-y-3">
          {OCHO_SPECIAL.map((c) => (
            <li key={c.name} className="rounded-xl bg-slate-50 px-3 py-2.5">
              <div className="font-semibold text-navy-900">{c.name}</div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-sm text-slate-600">
                {c.lines.map((line) => <li key={line}>{line}</li>)}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RulesBody({ game }: { game: RulesGame }) {
  const meta = META[game];
  if (game === 'ocho') return <OchoRulesBody />;
  return (
    <>
      <ol className="mt-4 list-decimal space-y-2 pl-5 text-base leading-relaxed text-slate-700">
        {meta.steps.map((t) => <li key={t}>{t}</li>)}
      </ol>
      {game === 'bingo' && (
        <>
          <h3 className="mt-6 font-display text-xl font-semibold text-navy-900">Prize patterns</h3>
          <ul className="mt-2 space-y-2">
            {(Object.keys(PATTERN_META) as (keyof typeof PATTERN_META)[]).map((code) => (
              <li key={code} className="rounded-xl bg-slate-50 px-3 py-2">
                <span className="font-semibold text-navy-900">{PATTERN_META[code].name}</span>
                <span className="mt-0.5 block text-sm text-slate-600">{PATTERN_META[code].description}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm text-slate-500">The host chooses which patterns are on for each game. Diagonals never count for lines.</p>
        </>
      )}
      {game === 'mafia' && (
        <>
          <h3 className="mt-6 font-display text-xl font-semibold text-navy-900">Roles</h3>
          <ul className="mt-2 space-y-2">
            {(Object.keys(ROLE_INFO) as Role[]).map((r) => (
              <li key={r} className="rounded-xl bg-slate-50 px-3 py-2">
                <span className={cn('inline-flex items-center gap-2 font-semibold', ROLE_INFO[r].color)}>
                  <RoleIcon role={r} className="size-5" /> {ROLE_INFO[r].label}
                </span>
                <span className="mt-0.5 block text-sm text-slate-600">{ROLE_INFO[r].lines.join(' ')}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm text-slate-500">God (the host) runs the night and day from their screen. Phones are only for your secret role.</p>
        </>
      )}
    </>
  );
}

export function GameRulesDialog({ game, open, onClose }: { game: RulesGame; open: boolean; onClose: () => void }) {
  const meta = META[game];
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[min(90dvh,40rem)] max-w-lg overflow-y-auto">
        <DialogTitle>{meta.title} rules</DialogTitle>
        <DialogDescription>{meta.blurb}</DialogDescription>
        <RulesBody game={game} />
      </DialogContent>
    </Dialog>
  );
}

export function GameRulesButton({ game, className, variant = 'ghost', label = 'How to play', tone, layout = 'button' }: {
  game: RulesGame;
  className?: string;
  variant?: 'ghost' | 'outline' | 'light' | 'navy';
  label?: string;
  tone?: 'light' | 'dark';
  layout?: 'button' | 'row' | 'icon';
}) {
  const [open, setOpen] = useState(false);
  const title = META[game].title;
  return (
    <>
      {layout === 'row' ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={cn(
            'glass flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl px-5 py-3 text-left text-lg font-semibold text-white transition hover:border-gold-400/40',
            className,
          )}
        >
          <span className="inline-flex items-center gap-2"><BookOpen className="size-5 text-gold-300" /> How to play {title}</span>
          <ChevronRight className="size-5 shrink-0 text-gold-300" />
        </button>
      ) : layout === 'icon' ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`How to play ${title}`}
          title={`How to play ${title}`}
          className={cn(
            'grid size-11 shrink-0 place-items-center rounded-full text-gold-300 transition hover:bg-white/10 hover:text-gold-200',
            className,
          )}
        >
          <BookOpen className="size-5" />
        </button>
      ) : (
        <Button
          type="button"
          variant={variant}
          size="sm"
          className={cn(tone === 'dark' && 'border-white/25 bg-white/5 text-white hover:bg-white/10', className)}
          onClick={() => setOpen(true)}
        >
          <BookOpen className="size-4" /> {label}
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[min(90dvh,40rem)] max-w-lg overflow-y-auto">
          <DialogTitle>{title} rules</DialogTitle>
          <DialogDescription>{META[game].blurb}</DialogDescription>
          <RulesBody game={game} />
        </DialogContent>
      </Dialog>
    </>
  );
}

export function GameRulesPanel({ game, className, defaultOpen = false }: { game: RulesGame; className?: string; defaultOpen?: boolean }) {
  return (
    <details className={cn('group glass rounded-2xl px-5 open:pb-4', className)} open={defaultOpen || undefined}>
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 py-3 text-lg font-semibold text-white [&::-webkit-details-marker]:hidden">
        <span className="inline-flex items-center gap-2"><BookOpen className="size-5 text-gold-300" /> How to play {META[game].title}</span>
        <ChevronRight className="size-5 shrink-0 text-gold-300 transition group-open:rotate-90" />
      </summary>
      <div className="pb-2 text-white [&_h3]:text-white [&_li]:text-white/80 [&_ol]:text-white/80 [&_p]:text-white/55 [&_span]:text-white/80 [&_.bg-slate-50]:bg-white/5 [&_.text-navy-900]:text-white [&_.text-slate-600]:text-white/65 [&_.text-slate-500]:text-white/50 [&_.text-slate-700]:text-white/80">
        <RulesBody game={game} />
      </div>
    </details>
  );
}
