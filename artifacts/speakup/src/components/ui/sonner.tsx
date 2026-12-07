'use client';

import * as React from 'react';
import { useTheme } from '@/components/ThemeProvider';
import { Toaster as Sonner } from 'sonner';

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = 'system' } = useTheme();
  const [systemTheme, setSystemTheme] = React.useState<'light' | 'dark'>(() =>
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light',
  );

  React.useEffect(() => {
    if (theme !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const updateTheme = () => setSystemTheme(media.matches ? 'dark' : 'light');
    updateTheme();
    media.addEventListener('change', updateTheme);
    return () => media.removeEventListener('change', updateTheme);
  }, [theme]);

  const resolvedTheme = theme === 'system' ? systemTheme : theme;

  return (
    <Sonner
      theme={resolvedTheme}
      className="toaster group"
      toastOptions={{
        classNames: {
          toast:
            'group toast group-[.toaster]:bg-popover group-[.toaster]:text-popover-foreground group-[.toaster]:border-popover-border group-[.toaster]:shadow-lg',
          description:
            'group-[.toast]:text-muted-foreground dark:group-[.toast]:text-foreground/80',
          actionButton:
            'group-[.toast]:bg-primary group-[.toast]:text-primary-foreground',
          cancelButton:
            'group-[.toast]:border group-[.toast]:border-border group-[.toast]:bg-muted group-[.toast]:text-foreground',
          closeButton:
            'group-[.toaster]:border-popover-border group-[.toaster]:bg-popover group-[.toaster]:text-popover-foreground',
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
