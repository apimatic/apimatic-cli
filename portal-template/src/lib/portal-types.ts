// Kept out of `portal.ts`, which imports the generated `portal.identity.json`, so the CLI's tests
// can compare these with the type the CLI writes that file from, without a prepared project.

export type PortalColorMode = 'light' | 'dark' | 'both';

export interface PortalLink {
  label: string;
  url: string;
  /** Whether it leaves the portal, which opens it in a new tab. */
  external: boolean;
}

/** Portal-relative or an https address, one per colour mode; the same URL twice when one image serves both. */
export interface PortalLogo {
  light: string;
  dark: string;
}

export interface PortalFavicon {
  /** Portal-relative and inside the static directory, or an https address. */
  url: string;
  type: string | null;
}

export interface GoogleTagManagerEnvironment {
  auth: string;
  preview: string;
}

export interface GoogleTagManagerSetting {
  containerId: string;
  environment: GoogleTagManagerEnvironment | null;
}

export interface GoogleAnalyticsSetting {
  measurementId: string;
}

export interface GoogleConsentModeSetting {
  /** What Google's tags take a reader's answer to be until a consent tool gives one. */
  default: 'denied';
}

/** Public values: they sit in every page's scripts. */
export interface PortalAnalytics {
  googleTagManager: GoogleTagManagerSetting | null;
  googleAnalytics: GoogleAnalyticsSetting | null;
  googleConsentMode: GoogleConsentModeSetting | null;
  keepQueryParams: string[];
  /** Off in a build made with `--no-analytics`, which reports no event: none to the data layer, none to a script. */
  events: 'on' | 'off';
}

export interface PortalFeedback {
  /** What each page asks at its end, above a Yes and a No. */
  question: string;
  /** The most characters a reader's comment may hold. */
  maxLength: number;
}

export interface PortalSeo {
  /** The content value of Google's site verification meta tag, for Search Console. */
  googleSiteVerification: string | null;
}

export interface PortalScript {
  src: string;
}

/** The customer's own HTML shown around every page, as the CLI writes it to `portal.frame.json`. */
export interface Frame {
  header: string | null;
  footer: string | null;
}

export interface Portal {
  name: string;
  description: string | null;
  /** The site address, with no trailing slash. */
  siteUrl: string | null;
  logo: PortalLogo | null;
  favicon: PortalFavicon | null;
  colorMode: PortalColorMode;
  /** Whether APIMatic's branding is left off the portal, such as the "Built with APIMatic" badge. */
  whiteLabel: boolean;
  links: PortalLink[];
  showLogoAndName: boolean;
  /** Whether each page offers to open itself in an external AI assistant. */
  pageActions: boolean;
  analytics: PortalAnalytics;
  /** The question each page ends with, or null on a portal that asks for no feedback. */
  feedback: PortalFeedback | null;
  seo: PortalSeo;
  /** In the order the block lists them, which is the order the browser runs them in. */
  scripts: PortalScript[];
}
