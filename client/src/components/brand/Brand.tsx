import { cn } from '@/lib/utils';

/*
 * Krida brand. The mark: a geometric "K" in gold with a coral ball, on a navy tile. The wordmark is
 * Fredoka SemiBold converted to outlines (no font needed), with the i-dot in the same coral.
 * Static files with the same artwork live in /public (logo.svg, favicon.svg, icons, og-image).
 */
const MAIN = 'M125.25 9.5Q88.75 9.5 72.875 -1.375Q57.0 -12.25 53.375 -30.0Q49.75 -47.75 49.75 -67.0V-614.5Q49.75 -633.75 53.5 -651.125Q57.25 -668.5 73.125 -679.25Q89 -690 126.25 -690.0Q163.5 -690.0 179.0 -679.125Q194.5 -668.25 198.25 -650.875Q202.0 -633.5 202.0 -613.5V-441L416.25 -664.5Q435.75 -685.25 452.375 -693.25Q469.0 -701.25 486.375 -696.0Q503.75 -690.75 524.25 -670.75Q558.0 -639.75 558.5 -616.5Q559.0 -593.25 530.25 -563.5L300.25 -340.0L532.25 -117.5Q563.25 -87.0 561.625 -62.625Q560.0 -38.25 526.25 -9.5Q502.0 10.5 484.625 15.75Q467.25 21.0 452.125 12.625Q437.0 4.25 418.25 -17.25L202.0 -241.75V-66Q202.0 -46.75 198.25 -29.375Q194.5 -12.0 178.625 -1.25Q162.75 9.5 125.25 9.5Z M720.5 9.5Q684.25 9.5 668.5 -1.375Q652.75 -12.25 649.5 -30.125Q646.25 -48.0 646.25 -67.25V-416.0Q646.25 -436.25 649.875 -453.25Q653.5 -470.25 669.25 -480.5Q685.0 -490.75 721.5 -490.75Q757.0 -490.75 772.5 -481.25Q788.0 -471.75 791.75 -459.25Q795.5 -446.75 795.5 -437.75L783.5 -431.75Q786 -436 794.5 -446.25Q803.0 -456.5 818.125 -468.125Q833.25 -479.75 854.5 -488.0Q875.75 -496.25 903.75 -496.25Q914.5 -496.25 928.0 -494.375Q941.5 -492.5 956.0 -488.25Q970.5 -484.0 982.625 -476.5Q994.75 -469.0 1002.125 -457.75Q1009.5 -446.5 1009.5 -430.75Q1009.5 -390.0 990.625 -361.5Q971.75 -333.0 943.25 -333.0Q926.25 -333.0 918.875 -335.75Q911.5 -338.5 907.375 -341.625Q903.25 -344.75 896.875 -347.5Q890.5 -350.25 875.25 -350.25Q860.25 -350.25 846.375 -346.0Q832.5 -341.75 821.25 -333.25Q810.0 -324.75 803.5 -312.375Q797 -300 797.0 -284.5V-65.25Q797 -46 793.375 -28.625Q789.75 -11.25 773.875 -0.875Q758.0 9.5 720.5 9.5Z M1158.5 9.5Q1122.25 9.5 1106.375 -1.375Q1090.5 -12.25 1087.25 -29.625Q1084 -47 1084.0 -66.25V-415.25Q1084.0 -434.5 1087.625 -451.5Q1091.25 -468.5 1107.125 -479.25Q1123 -490 1159.5 -490.0Q1196 -490 1211.375 -479.125Q1226.75 -468.25 1230.375 -450.875Q1234.0 -433.5 1234.0 -413.25V-65.25Q1234 -46 1230.375 -28.625Q1226.75 -11.25 1211.25 -0.875Q1195.75 9.5 1158.5 9.5Z M1544.75 8.0Q1499.5 8.0 1458.25 -11.625Q1417.0 -31.25 1385.125 -65.875Q1353.25 -100.5 1334.75 -146.125Q1316.25 -191.75 1316.25 -242.75Q1316.25 -292.0 1334.75 -336.625Q1353.25 -381.25 1385.5 -415.75Q1417.75 -450.25 1459.0 -470.25Q1500.25 -490.25 1544.75 -490.25Q1593.0 -490.25 1629.5 -470.625Q1666 -451 1690.75 -416.75Q1715.5 -382.5 1728.25 -337.75Q1741 -293 1741.75 -243.5Q1742.5 -193.25 1730.125 -148.25Q1717.75 -103.25 1693.0 -68.0Q1668.25 -32.75 1631.375 -12.375Q1594.5 8.0 1544.75 8.0Z M1565.0 -140.25Q1591.75 -140.25 1613.5 -153.625Q1635.25 -167.0 1648.5 -189.75Q1661.75 -212.5 1661.75 -240.5Q1661.75 -269.5 1648.875 -292.0Q1636.0 -314.5 1614.125 -327.875Q1592.25 -341.25 1564.25 -341.25Q1537.0 -341.25 1514.625 -328.25Q1492.25 -315.25 1479.375 -292.375Q1466.5 -269.5 1466.5 -240.5Q1466.5 -212.5 1479.75 -189.75Q1493 -167 1515.75 -153.625Q1538.5 -140.25 1565.0 -140.25Z M1739.5 8.75Q1705.5 8.75 1688.875 -2.0Q1672.25 -12.75 1667.0 -36.25V-641.75Q1667.0 -661.25 1669.5 -678.625Q1672 -696 1687.125 -706.875Q1702.25 -717.75 1738.5 -717.75Q1775.75 -717.75 1791.125 -707.25Q1806.5 -696.75 1810.25 -679.75Q1814.0 -662.75 1814.0 -642.75V-67.25Q1814 -48 1810.375 -30.5Q1806.75 -13.0 1791.375 -2.125Q1776.0 8.75 1739.5 8.75Z M2314.0 7.75Q2276.75 7.75 2259.125 -5.25Q2241.5 -18.25 2241.75 -37.25L2252.25 -54.0Q2245.75 -44.0 2229.0 -29.5Q2212.25 -15.0 2184.875 -3.5Q2157.5 8.0 2118 8Q2072 8 2030.5 -12.0Q1989 -32 1956.875 -67.25Q1924.75 -102.5 1906.125 -147.5Q1887.5 -192.5 1887.5 -242.75Q1887.5 -291.75 1906.125 -336.125Q1924.75 -380.5 1957.375 -415.25Q1990 -450 2031.125 -470.0Q2072.25 -490.0 2118 -490Q2155.25 -490.0 2181.25 -479.5Q2207.25 -469.0 2224.5 -454.75Q2241.75 -440.5 2250.75 -427.5L2242.5 -441.75Q2241.75 -465.5 2259.5 -478.125Q2277.25 -490.75 2315.0 -490.75Q2351.25 -490.75 2366.5 -479.75Q2381.75 -468.75 2385.375 -451.0Q2389.0 -433.25 2389.0 -413.25V-68Q2389.0 -48.5 2385.375 -30.875Q2381.75 -13.25 2366.375 -2.75Q2351.0 7.75 2314.0 7.75Z M2139.5 -140.75Q2165.75 -140.75 2187.125 -154.375Q2208.5 -168.0 2221.375 -190.875Q2234.25 -213.75 2234.25 -241.5Q2234.25 -270.75 2221.125 -293.25Q2208.0 -315.75 2186.125 -329.125Q2164.25 -342.5 2137.5 -342.5Q2108.75 -342.5 2086.125 -328.75Q2063.5 -315.0 2050.25 -292.0Q2037 -269 2037.0 -240.25Q2037.0 -212.75 2050.625 -190.25Q2064.25 -167.75 2087.5 -154.25Q2110.75 -140.75 2139.5 -140.75Z';
const DOT = 'M1158.5 -562.75Q1121.25 -562.75 1105.0 -573.875Q1088.75 -585.0 1085.25 -603.0Q1081.75 -621.0 1081.75 -641.0Q1081.75 -661.75 1085.625 -679.125Q1089.5 -696.5 1105.875 -707.125Q1122.25 -717.75 1159.5 -717.75Q1196.75 -717.75 1212.625 -706.625Q1228.5 -695.5 1232.375 -677.625Q1236.25 -659.75 1236.25 -639.5Q1236.25 -619.75 1232.375 -601.875Q1228.5 -584.0 1212.625 -573.375Q1196.75 -562.75 1158.5 -562.75Z';

/** The "K + ball" mark. `tile` adds the navy rounded square (favicon / app-icon look). */
export function KridaMark({ className, tile = false, title }: { className?: string; tile?: boolean; title?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cn('size-10', className)} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      {tile && <rect width="64" height="64" rx="16" fill="#0B1B3A" />}
      <rect x="15" y="13" width="10" height="38" rx="5" fill="#E6C877" />
      <path d="M29 33 44 48M29 31 37 23" stroke="#E6C877" strokeWidth="10" strokeLinecap="round" fill="none" />
      <circle cx="46" cy="16.5" r="5.5" fill="#FF7A59" />
    </svg>
  );
}

/** "Krida" wordmark in outlines; inherits the text colour (currentColor). */
export function KridaWordmark({ className }: { className?: string }) {
  return (
    <svg viewBox="50 -718 2339 736" className={cn('h-8 w-auto', className)} role="img" aria-label="Krida">
      <path fill="currentColor" d={MAIN} />
      <path fill="#FF7A59" d={DOT} />
    </svg>
  );
}

/** Mark + wordmark (+ optional tagline). Sizes keep the wordmark legible from phone headers to the TV. */
export function BrandLockup({ size = 'md', className, subtitle = true }: { size?: 'sm' | 'md' | 'lg' | 'xl'; className?: string; subtitle?: boolean | string }) {
  const s = {
    sm: { mark: 'size-8', word: 'h-6', sub: 'text-[0.65rem] tracking-[0.2em]' },
    md: { mark: 'size-11', word: 'h-8', sub: 'text-xs tracking-[0.22em]' },
    lg: { mark: 'size-14', word: 'h-11', sub: 'text-sm tracking-[0.24em]' },
    xl: { mark: 'size-24', word: 'h-20', sub: 'text-lg tracking-[0.28em]' },
  }[size];
  return (
    <div className={cn('flex min-w-0 items-center gap-3', className)}>
      <KridaMark className={cn('shrink-0', s.mark)} />
      <div className="min-w-0 leading-none">
        <KridaWordmark className={cn('text-white', s.word)} />
        {subtitle && <div className={cn('mt-1.5 truncate font-medium uppercase text-gold-300/85', s.sub)}>{typeof subtitle === 'string' ? subtitle : 'Play together'}</div>}
      </div>
    </div>
  );
}

/**
 * Light decorative background: two soft glows and a few static "game pieces". No animation, no blur
 * filters, fixed position: cheap to paint on phones.
 */
export function PlayBackdrop({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn('pointer-events-none fixed inset-0 -z-10 overflow-hidden', className)}>
      <div className="absolute inset-0 dot-pattern opacity-60" />
      <span className="absolute right-[8%] top-[12%] size-5 rounded-full bg-coral/70 sm:size-8" />
      <span className="absolute left-[6%] top-[38%] size-3 rounded-full bg-gold-400/50 sm:size-4" />
      <span className="absolute bottom-[14%] right-[14%] size-24 rounded-full border-[10px] border-gold-400/10 sm:size-40 sm:border-[16px]" />
      <span className="absolute bottom-[26%] left-[10%] hidden size-14 rotate-12 rounded-2xl border-[6px] border-coral/15 sm:block" />
    </div>
  );
}

export function GoldDivider({ className }: { className?: string }) {
  return (
    <div className={cn('flex items-center gap-3', className)} aria-hidden="true">
      <div className="gold-rule flex-1" />
      <span className="size-2 rounded-full bg-coral" />
      <div className="gold-rule flex-1" />
    </div>
  );
}
