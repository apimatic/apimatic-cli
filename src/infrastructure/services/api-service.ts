import axios from 'axios';
import { AuthInfo, getAuthInfo } from '../../client-utils/auth-manager.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { SubscriptionInfo } from '../../types/api/account.js';
import { envInfo } from '../env-info.js';
import { err, ok, Result } from 'neverthrow';
import { handleServiceError, ServiceError } from '../service-error.js';

// A sign-in page or a gateway's catch-all route also answers 200, so the status alone proves no account.
function isProfile(body: unknown): body is SubscriptionInfo {
  return typeof body === 'object' && body !== null && 'Email' in body && typeof body.Email === 'string';
}

export class ApiService {
  private readonly apiBaseUrl = 'https://api.apimatic.io' as const;

  public async getAccountInfo(
    configDir: DirectoryPath,
    shell: string,
    authKey: string | null,
    timeoutMs?: number
  ): Promise<Result<SubscriptionInfo, ServiceError>> {
    const authInfo: AuthInfo | null = await getAuthInfo(configDir.toString());
    if (authInfo === null && !authKey) {
      return err(ServiceError.UnAuthorized);
    }

    try {
      const token = authKey || authInfo?.authKey;
      const response = await this.axiosInstance(shell, token, timeoutMs).get('/account/profile');

      if (response.status === 200 && isProfile(response.data)) {
        return ok(response.data);
      }
      return err(ServiceError.unrecognizedProfile());
    } catch (error: unknown) {
      return err(handleServiceError(error));
    }
  }

  public async sendTelemetry(
    payload: string,
    authKey: string,
    shell: string
  ): Promise<Result<string, string | ServiceError>> {
    try {
      const response = await this.axiosInstance(shell, authKey).post('/telemetry/track', payload, {
        headers: { 'Content-Type': 'application/json' }
      });

      if (response.status === 200) {
        return ok('telemetry sent');
      }
      return err('Failed to send telemetry data');
    } catch (error: unknown) {
      return err(handleServiceError(error));
    }
  }

  /** The host requests go to, for a message that names where a check was made. */
  public apiHost(): string {
    const baseUrl = envInfo.getBaseUrl() ?? this.apiBaseUrl;
    try {
      return new URL(baseUrl).host;
    } catch {
      return baseUrl;
    }
  }

  private axiosInstance(shell: string, apiKey: string | undefined, timeoutMs?: number) {
    const headers: Record<string, string> = {
      'User-Agent': envInfo.getUserAgent(shell)
    };

    if (apiKey) {
      headers.Authorization = `X-Auth-Key ${apiKey}`;
    }

    return axios.create({
      baseURL: envInfo.getBaseUrl() ?? this.apiBaseUrl,
      headers,
      ...(timeoutMs === undefined ? {} : { timeout: timeoutMs })
    });
  }
}
