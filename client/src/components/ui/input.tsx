import * as React from 'react';
import { cn } from '@/lib/utils';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'flex h-14 w-full rounded-xl border-2 border-input bg-white px-4 text-lg text-navy-900 placeholder:text-slate-400 shadow-sm transition-colors focus-visible:outline-none focus-visible:border-gold-500 focus-visible:ring-4 focus-visible:ring-gold-400/30 disabled:opacity-50',
      className,
    )}
    {...props}
  />
));
Input.displayName = 'Input';
