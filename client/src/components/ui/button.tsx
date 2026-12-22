import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl font-semibold transition-all duration-200 disabled:pointer-events-none disabled:opacity-45 select-none active:scale-[0.98] [&_svg]:shrink-0 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-gold-400/50',
  {
    variants: {
      variant: {
        // Buzzer press (index.css .btn-buzzer): sits on a solid base and sinks into it on press. Same box size.
        default: 'btn-buzzer bg-gradient-to-b from-gold-400 to-gold-500 text-navy-950 hover:from-gold-300 hover:to-gold-400',
        navy: 'bg-navy-800 text-white hover:bg-navy-700 border border-gold-500/30',
        outline: 'btn-buzzer-outline border-2 border-gold-500/60 bg-transparent text-gold-300 hover:bg-gold-500/10',
        light: 'bg-white text-navy-900 border border-border hover:bg-sand',
        ghost: 'bg-transparent text-white/80 hover:bg-white/10 hover:text-white',
        destructive: 'bg-destructive text-white hover:bg-destructive/90',
        success: 'bg-jade text-white hover:bg-jade/90',
      },
      size: {
        default: 'h-12 px-5 text-base [&_svg]:size-5',
        sm: 'h-11 px-3 text-sm [&_svg]:size-4',
        lg: 'h-14 px-7 text-lg [&_svg]:size-6',
        xl: 'h-16 px-8 text-xl [&_svg]:size-7',
        icon: 'size-12 [&_svg]:size-5',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> { asChild?: boolean }

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, asChild = false, ...props }, ref) => {
  const Comp = asChild ? Slot : 'button';
  return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />;
});
Button.displayName = 'Button';
export { buttonVariants };
