import axios from 'axios';
import { SdkLanguages, Status, StabilityLevelTag, V2SdkGenerationController } from '@apimatic/sdk';
import { AuthInfo, getAuthInfo } from '../../client-utils/auth-manager.js';
import { FilePath } from '../../types/file/filePath.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { apiClientFactory } from './api-client-factory.js';
import { CommandMetadata } from '../../types/common/command-metadata.js';
import { err, ok, Result } from 'neverthrow';
import { Language, Stability } from '../../types/sdk/generate.js';
import { handleServiceError, ServiceError } from '../service-error.js';
import { initiateGeneration } from '../generation-initiator.js';
import { GenerationTimings, pollUntilCompleted, TIMING_DEFAULTS } from '../generation-status-poller.js';
import { envInfo } from '../env-info.js';
import { GenerationStatusResponse } from '../../types/api/generation-status.js';

export class SdkGenerationService {
  private readonly apiBaseUrl = 'https://api.apimatic.io' as const;
  private readonly timings: typeof TIMING_DEFAULTS;

  constructor(timings: GenerationTimings = {}) {
    this.timings = { ...TIMING_DEFAULTS, ...timings };
  }

  public async generateSdk(
    buildPath: FilePath,
    language: Language,
    stability: Stability,
    includeTests: boolean,
    configDir: DirectoryPath,
    commandMetadata: CommandMetadata,
    authKey: string | null
  ): Promise<Result<NodeJS.ReadableStream, ServiceError>> {
    const authInfo: AuthInfo | null = await getAuthInfo(configDir.toString());
    const token = authKey || authInfo?.authKey;
    if (!token) {
      return err(ServiceError.unauthorizedWithHint(null));
    }

    const initiated = await initiateGeneration({
      client: this.axiosInstance(commandMetadata.shell, token),
      path: '/sdk/v2',
      build: buildPath,
      fields: {
        language: this.languageSdk[language],
        stability: this.stabilityTag[stability],
        includeTests: String(includeTests)
      }
    });
    if (initiated.isErr()) {
      return err(initiated.error);
    }

    const generationId = initiated.value;
    const statusResult = await pollUntilCompleted({
      pollIntervalMs: this.timings.pollIntervalMs,
      fetchStatus: () => this.getSdkGenerationStatus(generationId, commandMetadata.shell, token),
      timeout: { budgetMs: this.timings.generationTimeoutMs, label: 'SDK generation' }
    });
    if (statusResult.isErr()) {
      return err(statusResult.error);
    }

    const client = apiClientFactory.createApiClient(`X-Auth-Key ${token}`, commandMetadata.shell);
    try {
      const sdkResponse = await new V2SdkGenerationController(client).downloadGeneratedV2Sdk(generationId);
      return ok(sdkResponse.result as NodeJS.ReadableStream);
    } catch (error) {
      return err(handleServiceError(error));
    }
  }

  private async getSdkGenerationStatus(
    requestId: string,
    shell: string,
    token: string
  ): Promise<Result<GenerationStatusResponse, ServiceError>> {
    try {
      const response = await this.axiosInstance(shell, token).get(`/sdk/v2/${requestId}/status`, {
        headers: { Accept: 'application/json' },
        maxRedirects: 0,
        validateStatus: () => true
      });

      if (response.status === 200) {
        return ok(response.data as GenerationStatusResponse);
      }

      // Once generation finishes, the API redirects to the download location.
      if (response.status === 302) {
        return ok({ status: Status.Completed });
      }

      // `validateStatus` above stops axios throwing, so nothing reaches the
      // catch block — classify the status here, or a mistyped endpoint path and
      // an expired auth key both surface as a generic "unexpected error".
      if (response.status === 401) {
        return err(ServiceError.UnAuthorized);
      }
      if (response.status === 404) {
        return err(ServiceError.NotFound);
      }
      if (response.status === 500) {
        return err(ServiceError.ServerError);
      }

      return err(ServiceError.InvalidResponse);
    } catch (error: unknown) {
      return err(handleServiceError(error));
    }
  }

  private axiosInstance(shell: string, apiKey: string) {
    return axios.create({
      baseURL: envInfo.getBaseUrl() ?? this.apiBaseUrl,
      timeout: this.timings.requestTimeoutMs,
      headers: {
        'User-Agent': envInfo.getUserAgent(shell),
        Authorization: `X-Auth-Key ${apiKey}`
      }
    });
  }

  private readonly stabilityTag: Record<Stability, StabilityLevelTag> = {
    [Stability.STABLE]: StabilityLevelTag.Stable,
    [Stability.BETA]: StabilityLevelTag.Beta
  };

  private readonly languageSdk: Record<Language, SdkLanguages> = {
    [Language.CSHARP]: SdkLanguages.Csharp,
    [Language.JAVA]: SdkLanguages.Java,
    [Language.PHP]: SdkLanguages.Php,
    [Language.PYTHON]: SdkLanguages.Python,
    [Language.RUBY]: SdkLanguages.Ruby,
    [Language.TYPESCRIPT]: SdkLanguages.Typescript,
    [Language.GO]: SdkLanguages.Go
  };
}
