import { useEffect, useMemo, useRef, useState } from 'react';
import { OchoCardFace, type OchoCardSize } from './OchoCard';

export interface HandCard {
  id: string;
  color: string | null;
  rank: string;
  label: string;
  playable: boolean;
}

const CARD_W: Record<OchoCardSize, number> = { sm: 53.6, md: 80, lg: 92, xl: 108 };
const CARD_H: Record<OchoCardSize, number> = { sm: 80, md: 120, lg: 138, xl: 162 };

/** Plato-inspired fan hand — cards sit on the bottom edge; middle lifts up. */
export function OchoHand({
  cards, canAct, busy, selectedId, onSelect, onPlay, size: sizeHint = 'md',
}: {
  cards: HandCard[];
  canAct: boolean;
  busy: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onPlay: (card: HandCard) => void;
  size?: OchoCardSize;
}) {
  const [shakeId, setShakeId] = useState<string | null>(null);
  const shakeTimer = useRef<number | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [fitSize, setFitSize] = useState<OchoCardSize>(sizeHint);
  const n = cards.length;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const pick = () => {
      const avail = Math.max(240, el.clientWidth - 16);
      const order: OchoCardSize[] = sizeHint === 'lg' || sizeHint === 'xl'
        ? ['lg', 'md', 'sm']
        : sizeHint === 'sm' ? ['sm'] : ['md', 'sm'];
      for (const s of order) {
        const w = CARD_W[s];
        // Slightly more of each card visible so faces stay readable.
        const visibleFrac = n > 10 ? 0.5 : n > 7 ? 0.56 : n > 5 ? 0.62 : n > 3 ? 0.7 : 0.82;
        const span = n <= 1 ? w : w + (n - 1) * w * visibleFrac;
        if (span <= avail || s === order[order.length - 1]) {
          setFitSize(s);
          return;
        }
      }
    };
    pick();
    const ro = new ResizeObserver(pick);
    ro.observe(el);
    return () => ro.disconnect();
  }, [n, sizeHint]);

  const w = CARD_W[fitSize];
  const h = CARD_H[fitSize];

  const layout = useMemo(() => {
    if (n === 0) return [] as { rot: number; y: number; z: number; ml: number }[];
    const maxSpread = Math.min(22, 4 + n * 1.1);
    const step = n === 1 ? 0 : (maxSpread * 2) / (n - 1);
    const visibleFrac = n > 12 ? 0.5 : n > 9 ? 0.56 : n > 6 ? 0.62 : n > 3 ? 0.7 : 0.82;
    const ml = n === 1 ? 0 : -(w * (1 - visibleFrac));
    const mid = (n - 1) / 2;
    return cards.map((_, i) => {
      const rot = n === 1 ? 0 : -maxSpread + i * step;
      const dist = Math.abs(i - mid);
      // Lift the middle of the fan; edges stay on the baseline (no downward sink → no clip).
      const lift = n === 1 ? 0 : Math.max(0, (1 - dist / Math.max(mid, 1)) * 14);
      return { rot, y: -lift, z: i, ml };
    });
  }, [cards, n, w]);

  function bumpShake(id: string) {
    if (shakeTimer.current) window.clearTimeout(shakeTimer.current);
    setShakeId(id);
    shakeTimer.current = window.setTimeout(() => setShakeId(null), 450);
  }

  function handleCard(card: HandCard) {
    if (busy || !canAct) return;
    if (!card.playable) {
      bumpShake(card.id);
      return;
    }
    if (selectedId === card.id) {
      onPlay(card);
      return;
    }
    onSelect(card.id);
  }

  if (!n) {
    return <div className="flex h-24 items-center justify-center text-sm text-white/50">No cards</div>;
  }

  // Room for the fan lift + selected raise + safe area — never clip card bottoms.
  const padTop = 36;
  const padBottom = 8;

  return (
    <div
      ref={wrapRef}
      className="ocho-hand relative w-full overflow-x-auto overflow-y-visible overscroll-x-contain px-1 [-webkit-overflow-scrolling:touch]"
      style={{ touchAction: 'pan-x', paddingTop: padTop, paddingBottom: padBottom, minHeight: h + padTop + padBottom }}
    >
      <div className="mx-auto flex w-max min-w-full items-end justify-center px-3 sm:px-6">
        {cards.map((card, i) => {
          const L = layout[i]!;
          const selected = selectedId === card.id;
          return (
            <div
              key={card.id}
              className="relative origin-bottom transition-transform duration-200 ease-out will-change-transform"
              style={{
                marginLeft: i === 0 ? 0 : L.ml,
                zIndex: selected ? 50 : L.z + 1,
                transform: `rotate(${L.rot}deg) translateY(${selected ? L.y - 22 : L.y}px)`,
              }}
            >
              <OchoCardFace
                color={card.color}
                rank={card.rank}
                label={card.label}
                size={fitSize}
                playable={card.playable && canAct}
                selected={selected}
                disabled={busy || !canAct}
                shake={shakeId === card.id}
                onClick={() => handleCard(card)}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
