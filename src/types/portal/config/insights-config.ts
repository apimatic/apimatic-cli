import { err, ok, Result } from 'neverthrow';
import { AnalyticsConfig, PortalAnalytics } from './analytics-config.js';
import { FeedbackConfig, PortalFeedback } from './feedback-config.js';
import { allOf, namespace, Parsed, unknownKeys } from './fields.js';

const KNOWN = ['analytics', 'feedback'];

/** What the portal collects about how it is read. */
export class InsightsConfig {
  private constructor(private readonly analytics: AnalyticsConfig, private readonly feedback: FeedbackConfig) {}

  public static readonly defaults = new InsightsConfig(AnalyticsConfig.defaults, FeedbackConfig.defaults);

  public static parse(value: unknown, path: string): Parsed<InsightsConfig> {
    return namespace(value, path).andThen((data) =>
      allOf(
        unknownKeys(data, KNOWN, path),
        Result.combineWithAllErrors([
          AnalyticsConfig.parse(data.analytics, `${path}.analytics`),
          FeedbackConfig.parse(data.feedback, `${path}.feedback`)
        ])
      ).andThen(([analytics, feedback]) =>
        // Left out, the question is dropped quietly where an answer would go nowhere. Written, it was asked for.
        feedback.isWritten() && !analytics.hasVendor()
          ? err([
              `'${path}.feedback' is set, but '${path}.analytics' sets neither 'googleTagManager' nor 'googleAnalytics'. Set one of them, or remove 'feedback'.`
            ])
          : ok(new InsightsConfig(analytics, feedback))
      )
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
    return this.analytics.hasVendor() ? this.feedback.identity() : null;
  }

  /** For a staging build under `--no-analytics`. */
  public withoutAnalytics(): InsightsConfig {
    return new InsightsConfig(this.analytics.withoutAnalytics(), this.feedback);
  }
}
