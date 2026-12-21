import { portal } from '@/lib/portal';
import { ApimaticLogo } from './logos';

/** A page gives the space it leaves around the badge as `className`, so a white-labelled portal leaves none. */
export function BuiltWithApimatic({ className = '' }: Readonly<{ className?: string }>) {
  if (portal.whiteLabel) return null;
  return (
    <div
      className={`flex items-center justify-center gap-1.5 pt-2 pb-3 text-xs font-medium text-fd-muted-foreground ${className}`}
    >
      Built with{' '}
      <a
        href="https://www.apimatic.io/"
        target="_blank"
        // Without noreferrer, so apimatic.io can tell which portal sent the visitor.
        rel="noopener"
        className="flex transition-colors hover:text-fd-accent-foreground"
      >
        <ApimaticLogo className="h-3.5 w-auto" />
        <span className="sr-only">APIMatic (opens in a new tab)</span>
      </a>
    </div>
  );
}
