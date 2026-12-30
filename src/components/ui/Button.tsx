import React, { type ButtonHTMLAttributes } from 'react';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'dark'
  | 'ghost'
  | 'outline'
  | 'icon'
  | 'icon-secondary'
  | 'icon-ghost'
  | 'ghost-text';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon' | 'icon-sm' | 'none';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { className = '', variant = 'primary', size = 'md', fullWidth = false, children, ...props },
    ref,
  ) => {
    const baseClasses =
      'inline-flex justify-center items-center transition-all focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed';

    const variants = {
      primary:
        'bg-brand hover:bg-[#324c37] text-white font-bold shadow-md transform active:scale-[0.98]',
      secondary: 'bg-surface-muted hover:bg-[#e4ddd0] text-brand font-bold shadow-sm',
      dark: 'bg-ink hover:bg-[#2c2a25] text-white font-bold shadow',
      ghost:
        'bg-transparent hover:bg-surface-muted text-ink-secondary hover:text-ink font-semibold shadow-none',
      'ghost-text':
        'bg-transparent text-ink-secondary hover:text-brand font-medium shadow-none cursor-pointer',
      outline:
        'bg-surface border border-border-subtle hover:bg-canvas text-ink font-bold shadow-sm',
      icon: 'bg-surface hover:bg-canvas text-ink shadow-md border border-border-subtle',
      'icon-secondary': 'bg-surface-muted hover:bg-[#e4ddd0] text-brand',
      'icon-ghost': 'text-ink-tertiary hover:text-ink hover:bg-surface-muted',
    };

    const sizes = {
      sm: 'py-2 px-3 text-sm rounded-full gap-1.5',
      md: 'py-2.5 px-4 rounded-full gap-2',
      lg: 'py-3 px-6 rounded-full gap-2',
      icon: 'h-11 w-11 rounded-full',
      'icon-sm': 'h-9 w-9 rounded-full',
      none: '',
    };

    const isPrimary = variant === 'primary';
    const shadowClasses = isPrimary
      ? size === 'lg' || size === 'md'
        ? 'shadow-lg hover:shadow-xl'
        : 'shadow'
      : '';

    const classes = [
      baseClasses,
      variants[variant],
      sizes[size],
      shadowClasses,
      fullWidth ? 'w-full' : '',
      className,
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <button ref={ref} className={classes} {...props}>
        {children}
      </button>
    );
  },
);

Button.displayName = 'Button';
