import * as React from 'react';
import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export const Checkbox = React.forwardRef<React.ElementRef<typeof CheckboxPrimitive.Root>, React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>>(
  ({ className, ...props }, ref) => (
    <CheckboxPrimitive.Root
      ref={ref}
      className={cn('peer relative size-7 shrink-0 rounded-md before:absolute before:-inset-2 before:content-[""] border-2 border-gold-500 bg-white data-[state=checked]:bg-gold-500 data-[state=checked]:text-navy-950 disabled:opacity-50', className)}
      {...props}
    >
      <CheckboxPrimitive.Indicator className="flex items-center justify-center"><Check className="size-5" strokeWidth={3} /></CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  ),
);
Checkbox.displayName = 'Checkbox';
