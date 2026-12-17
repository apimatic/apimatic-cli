import { portal } from '@/lib/portal';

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
        <span
          // A mask, not an <img>, so the logo takes the link's colour; the text after it names the link.
          aria-hidden="true"
          className="apimatic-wordmark"
        />
        <span className="sr-only">APIMatic (opens in a new tab)</span>
      </a>
    </div>
  );
}
