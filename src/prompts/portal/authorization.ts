import { log } from '@clack/prompts';
import { PortalAuthorizationFailure } from '../../infrastructure/services/portal-authorization-service.js';
import { format as f } from '../format.js';

const PRICING_URL = 'https://www.apimatic.io/pricing';

/**
 * Shared by `portal generate` and `portal serve` so the same refusal always reads the
 * same way, whichever command hit it.
 */
export function reportAuthorizationFailure(failure: PortalAuthorizationFailure): void {
  switch (failure.kind) {
    case 'unauthenticated': {
      // A self-hosted engine has no browser login, so the stored key is the one way in.
      const login = f.cmdAlt('apimatic', 'auth', 'login');
      const remedy = failure.selfHosted
        ? `Run ${login} ${f.flag('auth-key', '{api-key}')} to store your key, or pass one with ${f.flag('auth-key')}.`
        : `Run ${login}, or pass a key with ${f.flag('auth-key')}.`;
      const message = `You need to be signed in to generate a portal. ${remedy}`;
      log.error(message);
      return;
    }
    case 'unverifiable': {
      const message = `Could not verify your subscription with ${f.var(failure.host)}. ${failure.error.errorMessage}`;
      log.error(message);
      return;
    }
    case 'notEntitled': {
      const message =
        `Your subscription does not include portal generation. ` + `See ${f.link(PRICING_URL)} to upgrade.`;
      log.error(message);
      return;
    }
  }
}
