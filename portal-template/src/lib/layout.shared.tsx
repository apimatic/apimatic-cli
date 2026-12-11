import { useEffect, useRef, useState } from 'react';
import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import { underBase } from './base-path';
import { portal } from './portal';

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <>
          <Logo />
          {/* 45vw is the widest that leaves the rest of the header room at every width from 320px. */}
          <span className="max-w-[45vw] truncate">{portal.name}</span>
        </>
      )
    },
    // From lg the header squeezes these into a share of its row; below it they sit in menus, where labels may wrap.
    links: portal.links.map((link) => ({
      text: <span className="lg:text-nowrap">{link.label}</span>,
      url: link.url,
      external: link.external
    })),
    // A portal fixed to one mode has nothing to switch to.
    themeSwitch: { enabled: portal.colorMode === 'both' },
    // Without a title Fumadocs still draws an empty link to the home page, a tab stop with no name; so no slot at all.
    ...(portal.showLogoAndName ? {} : { slots: { navTitle: () => null } })
  };
}

// Without max-w-none, Tailwind's image reset lets the header size the title as if the logo had no width.
const LOGO_SIZE = 'h-6 w-auto max-w-none';

// The name sits beside it, so the image itself says nothing a screen reader needs.
function Logo() {
  const { logo } = portal;
  if (!logo) return null;
  // A file is served under the base; an address is loaded as written.
  const [light, dark] = [underBase(logo.light), underBase(logo.dark)];
  // Each is keyed by its address: `portal serve` swaps the address in place when the block is saved, and the
  // new one must be loaded afresh rather than inherit the old one's failure.
  if (light === dark) return <LogoImage key={light} src={light} setting="portal.brand.logo" />;
  // Both are in the page and CSS shows one, so the right one is there before any script runs.
  return (
    <>
      <LogoImage key={light} src={light} setting="portal.brand.logo.light" mode="dark:hidden" />
      <LogoImage key={dark} src={dark} setting="portal.brand.logo.dark" mode="hidden dark:block" />
    </>
  );
}

interface LogoImageProps {
  src: string;
  /** The classes that keep it to one colour mode; none when it serves both. */
  mode?: string;
}

interface PreviewLogoImageProps extends LogoImageProps {
  /** The setting that names the image, which the preview's report points to. */
  setting: string;
}

const withMode = (classes: string, mode: string | undefined) => (mode ? `${classes} ${mode}` : classes);

// The built portal's: `setting` reaches it too, and goes unread.
function PortalLogoImage({ src, mode }: Readonly<LogoImageProps>) {
  return <img src={src} alt="" className={withMode(LOGO_SIZE, mode)} />;
}

const MARKER = 'rounded border border-dashed border-current px-1.5 py-0.5 text-xs font-normal text-nowrap';

// It stands where the image would, in the image's colour mode, with the address a hover away.
function PreviewLogoImage({ src, setting, mode }: Readonly<PreviewLogoImageProps>) {
  const image = useRef<HTMLImageElement>(null);
  const reported = useRef(false);
  const [failed, setFailed] = useState(false);
  const fail = () => {
    setFailed(true);
    // Once, though the StrictMode `portal serve` runs under mounts the page twice.
    if (reported.current) return;
    reported.current = true;
    console.warn(`${setting}: ${src} did not load.`);
  };
  // An image in the page as served can fail before React is there to hear of it.
  useEffect(() => {
    if (image.current?.complete && image.current.naturalWidth === 0) fail();
  }, []);
  if (failed) {
    return (
      <span title={src} className={withMode(MARKER, mode)}>
        Logo didn't load
      </span>
    );
  }
  return <img ref={image} src={src} alt="" className={withMode(LOGO_SIZE, mode)} onError={fail} />;
}

// A build checks that a file is there and never loads an address, so `portal serve` marks a logo that did
// not load. A built portal draws nothing for one, as a browser does.
const LogoImage = import.meta.env.DEV ? PreviewLogoImage : PortalLogoImage;
