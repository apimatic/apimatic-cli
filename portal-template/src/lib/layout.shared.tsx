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
  const [light, dark] = [underBase(logo.light), underBase(logo.dark)];
  // Keyed by mode and address, so one that `portal serve` changes or swaps loads and reports afresh.
  if (light === dark) return <LogoImage key={light} src={light} setting="portal.brand.logo" />;
  // Both are in the page and CSS shows one, so the right one is there before any script runs.
  return (
    <>
      <LogoImage key={`light ${light}`} src={light} setting="portal.brand.logo.light" modeClasses="dark:hidden" />
      <LogoImage key={`dark ${dark}`} src={dark} setting="portal.brand.logo.dark" modeClasses="hidden dark:block" />
    </>
  );
}

interface LogoImageProps {
  src: string;
  modeClasses?: string;
}

interface PreviewLogoImageProps extends LogoImageProps {
  /** The setting that names the image, which the preview's report points to. */
  setting: string;
}

const withMode = (classes: string, modeClasses?: string) => (modeClasses ? `${classes} ${modeClasses}` : classes);

function PortalLogoImage({ src, modeClasses }: Readonly<LogoImageProps>) {
  return <img src={src} alt="" className={withMode(LOGO_SIZE, modeClasses)} />;
}

const MARKER = 'rounded border border-dashed border-current px-1.5 py-0.5 text-xs font-normal text-nowrap';

function PreviewLogoImage({ src, setting, modeClasses }: Readonly<PreviewLogoImageProps>) {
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
      <span title={src} className={withMode(MARKER, modeClasses)}>
        Logo didn't load
      </span>
    );
  }
  return <img ref={image} src={src} alt="" className={withMode(LOGO_SIZE, modeClasses)} onError={fail} />;
}

// Only `portal serve` marks a logo that didn't load: a build never loads an address, and a built portal draws nothing.
const LogoImage = import.meta.env.DEV ? PreviewLogoImage : PortalLogoImage;
