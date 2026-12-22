import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold whitespace-nowrap', {
  variants: {
    variant: {
      default: 'bg-gold-500/15 text-gold-300 border border-gold-500/40',
      light: 'bg-sand text-navy-900 border border-border',
      success: 'bg-jade/15 text-jade border border-jade/40',
      successDark: 'bg-emerald-400/15 text-emerald-300 border border-emerald-400/40',
      warning: 'bg-amber-400/15 text-amber-300 border border-amber-400/40',
      danger: 'bg-red-500/15 text-red-300 border border-red-400/40',
      navy: 'bg-navy-800 text-white border border-gold-500/30',
    },
  },
  defaultVariants: { variant: 'default' },
});

export function Badge({ className, variant, ...props }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
