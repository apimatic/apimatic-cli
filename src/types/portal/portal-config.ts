import { err, Result } from 'neverthrow';
import { isJsonObject } from '../../utils/json-utils.js';
import { UrlPath } from '../file/urlPath.js';
import { AiConfig } from './config/ai-config.js';
import { PortalAnalytics } from './config/analytics-config.js';
import { BrandConfig, ColorMode } from './config/brand-config.js';
import { PortalFeedback } from './config/feedback-config.js';
import { allOf, httpsAddress, optional, unknownKeys } from './config/fields.js';
import { InsightsConfig } from './config/insights-config.js';
import { Link } from './config/link.js';
import { NavigationConfig } from './config/navigation-config.js';
import { PortalScript, Script } from './config/script.js';
import { PortalSeo, SeoConfig } from './config/seo-config.js';
import { SiteAddress } from './config/site-address.js';
import { SiteConfig, SuggestedSite } from './config/site-config.js';
import { StaticAsset } from './config/static-asset.js';

export interface PortalLink {
  label: string;
  url: string;
  /** Whether it leaves the portal, which opens it in a new tab. */
  external: boolean;
}

/**
 * What the browser bundle is told about the portal, written to `portal.identity.json`. Nothing
 * here may address the machine the portal was built on. `portal-template/src/lib/portal-types.ts`
 * declares the same type, and test/portal-template.test.ts holds the two equal.
 */
export interface PortalIdentity {
  name: string;
  description: string | null;
  /** The site address, with no trailing slash. */
  siteUrl: string | null;
  /** Portal-relative or an https address, one per colour mode; the same URL twice when one image serves both. */
  logo: { light: string; dark: string } | null;
  /** Portal-relative or an https address, with the image type its extension names, when it names one. */
  favicon: { url: string; type: string | null } | null;
  colorMode: ColorMode;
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

const BLOCK = 'portal';

const NAMESPACES = ['site', 'brand', 'navigation', 'ai', 'insights', 'seo'];

const SCRIPTS = 'scripts';

/** Where a script for the portal is listed, which messages point to. */
export const SCRIPTS_SETTING = `${BLOCK}.${SCRIPTS}`;

/** The one setting outside the namespaces, named as the portal artifacts endpoint reads it. */
const PLUGIN_URL = 'pluginUrl';

export class PortalConfig {
  private constructor(
    private readonly site: SiteConfig,
    private readonly brand: BrandConfig,
    private readonly navigation: NavigationConfig,
    private readonly ai: AiConfig,
    private readonly insights: InsightsConfig,
    private readonly seo: SeoConfig,
    private readonly scripts: Script[],
    private readonly pluginAddress: UrlPath | null
  ) {}

  /** The block quickstart writes: the specification's own name and description, and every default spelled out. */
  public static scaffolded(site: SuggestedSite): PortalConfig {
    return new PortalConfig(
      SiteConfig.suggested(site),
      BrandConfig.defaults,
      NavigationConfig.defaults,
      AiConfig.defaults,
      InsightsConfig.defaults,
      SeoConfig.defaults,
      [],
      null
    );
  }

  /**
   * `block` is whatever the file holds under `portal`. `suggested` is what the only specification
   * says about itself, or null when there are several; it fills the site's name and description
   * when the block leaves them out.
   */
  public static fromBlock(block: unknown, suggested: SuggestedSite | null): Result<PortalConfig, string[]> {
    if (block === undefined) {
      return err([`'${BLOCK}' is required.`]);
    }
    if (!isJsonObject(block)) {
      return err([`'${BLOCK}' must be a JSON object.`]);
    }

    // Each parser hands back the value it accepted, so the constructor is fed only what
    // validation proved.
    return allOf(
      unknownKeys(block, [...NAMESPACES, SCRIPTS, PLUGIN_URL], BLOCK),
      Result.combineWithAllErrors([
        SiteConfig.parse(block.site, `${BLOCK}.site`, suggested),
        BrandConfig.parse(block.brand, `${BLOCK}.brand`),
        NavigationConfig.parse(block.navigation, `${BLOCK}.navigation`),
        AiConfig.parse(block.ai, `${BLOCK}.ai`),
        InsightsConfig.parse(block.insights, `${BLOCK}.insights`),
        SeoConfig.parse(block.seo, `${BLOCK}.seo`),
        Script.parseList(block.scripts, SCRIPTS_SETTING),
        optional(block.pluginUrl, (value) => httpsAddress(value, `${BLOCK}.${PLUGIN_URL}`, PLUGIN_URL_EXAMPLE))
      ])
    ).map((settings) => new PortalConfig(...settings));
  }

  public siteTitle(): string {
    return this.site.siteName();
  }

  /** Where the portal is hosted, or null when `site.url` is left out. */
  public siteAddress(): SiteAddress | null {
    return this.site.siteAddress();
  }

  /** Where the context plugin is hosted when it is not bundled into the portal, or null when it is. */
  public pluginUrl(): UrlPath | null {
    return this.pluginAddress;
  }

  public brandSettings(): BrandConfig {
    return this.brand;
  }

  public staticFiles(): StaticAsset[] {
    return [...this.brand.files(), ...this.scripts.flatMap((script) => script.staticFiles())];
  }

  /** `portal generate` and `portal serve` warn when this is true: the customer has a GA4 stream setting to turn off. */
  public usesGoogleAnalytics(): boolean {
    return this.insights.usesGoogleAnalytics();
  }

  public identity(): PortalIdentity {
    const address = this.site.siteAddress();
    const logo = this.brand.logoImages();
    const favicon = this.brand.faviconImage();
    return {
      name: this.site.siteName(),
      description: this.site.siteDescription(),
      siteUrl: address === null ? null : address.toString(),
      logo: logo === null ? null : { light: logo.light().address(), dark: logo.dark().address() },
      favicon: favicon === null ? null : { url: favicon.address(), type: favicon.imageType() },
      colorMode: this.brand.mode(),
      whiteLabel: this.brand.isWhiteLabelled(),
      links: this.navigation.headerLinks().map(portalLink),
      showLogoAndName: this.navigation.showsLogoAndName(),
      pageActions: this.ai.offersPageActions(),
      analytics: this.insights.analyticsIdentity(),
      feedback: this.insights.feedbackIdentity(),
      seo: this.seo.identity(),
      scripts: this.scripts.map((script) => script.identity())
    };
  }

  /** For a staging build under `--no-analytics`: no vendor tag, no feedback question, no `analytics` or `marketing` script, no event for the rest. */
  public withoutAnalytics(): PortalConfig {
    return new PortalConfig(
      this.site,
      this.brand,
      this.navigation,
      this.ai,
      this.insights.withoutAnalytics(),
      this.seo,
      this.scripts.filter((script) => script.loadsWithoutAnalytics()),
      this.pluginAddress
    );
  }

  /** Every namespace included, defaults and all, which is what quickstart writes; `insights`, `seo` and `scripts` start unset. */
  public toJSON(): PortalBlock {
    return {
      site: this.site.toJSON(),
      brand: this.brand.toJSON(),
      navigation: this.navigation.toJSON(),
      ai: this.ai.toJSON(),
      ...(this.pluginAddress === null ? {} : { pluginUrl: this.pluginAddress.toString() })
    };
  }
}

function portalLink(link: Link): PortalLink {
  return { label: link.text(), url: link.href(), external: link.isExternal() };
}

const PLUGIN_URL_EXAMPLE = 'https://example.com/acme-plugin.zip';

export interface PortalBlock {
  site: ReturnType<SiteConfig['toJSON']>;
  brand: ReturnType<BrandConfig['toJSON']>;
  navigation: ReturnType<NavigationConfig['toJSON']>;
  ai: ReturnType<AiConfig['toJSON']>;
  pluginUrl?: string;
}
