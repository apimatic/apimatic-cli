import { Result } from 'neverthrow';
import { AnalyticsConfig, PortalAnalytics } from './analytics-config.js';
import { allOf, namespace, Parsed, unknownKeys } from './fields.js';

const KNOWN = ['analytics'];

export interface PortalFeedback {
  /** What each page asks at its end, above a Yes and a No. */
  question: string;
}

const QUESTION = 'Was this page helpful?';

/** What the portal collects about how it is read. */
export class InsightsConfig {
  private constructor(private readonly analytics: AnalyticsConfig) {}

  public static readonly defaults = new InsightsConfig(AnalyticsConfig.defaults);

  public static parse(value: unknown, path: string): Parsed<InsightsConfig> {
    return namespace(value, path).andThen((data) =>
      allOf(
        unknownKeys(data, KNOWN, path),
        Result.combineWithAllErrors([AnalyticsConfig.parse(data.analytics, `${path}.analytics`)])
      ).map(([analytics]) => new InsightsConfig(analytics))
    );
  }

  /** `portal generate` and `portal serve` warn when this is true: the customer has a GA4 stream setting to turn off. */
  public usesGoogleAnalytics(): boolean {
    return this.analytics.usesGoogleAnalytics();
  }

  public analyticsIdentity(): PortalAnalytics {
    return this.analytics.identity();
  }

  /** Null where an answer would go nowhere: it is reported to Google Tag Manager and Google Analytics, and to nothing else. */
  public feedbackIdentity(): PortalFeedback | null {
    return this.analytics.hasVendor() ? { question: QUESTION } : null;
  }

  /** For a staging build under `--no-analytics`. */
  public withoutAnalytics(): InsightsConfig {
    return new InsightsConfig(this.analytics.withoutAnalytics());
  }
}
