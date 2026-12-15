import { portal } from '@/lib/portal';

export function BuiltWithApimatic() {
  if (portal.whiteLabel) return null;
  return (
    <div className="flex items-center justify-center gap-1.5 pt-2 pb-3 text-xs font-medium text-fd-muted-foreground">
      Built with{' '}
      <a
        href="https://www.apimatic.io/"
        target="_blank"
        // Without noreferrer, so apimatic.io can tell which portal sent the visitor.
        rel="noopener"
        className="flex transition-colors hover:text-fd-accent-foreground"
      >
        <span role="img" aria-label="APIMatic" className="apimatic-wordmark" />
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </div>
  );
}
