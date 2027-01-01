import axios from 'axios';
import FormData from 'form-data';
import { err, ok, Result } from 'neverthrow';
import { AuthInfo, getAuthInfo } from '../../client-utils/auth-manager.js';
import { REQUEST_TIMEOUT_MS } from '../../config/axios-config.js';
import { CommandMetadata } from '../../types/common/command-metadata.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';
import { FilePath } from '../../types/file/filePath.js';
import { Language } from '../../types/sdk/generate.js';
import { envInfo } from '../env-info.js';
import { FileService } from '../file-service.js';
import { mapTransportError, ServiceError } from '../service-error.js';

/** The `request` part of `POST /artifacts/language`. The engine checks both package values, so they go as the project wrote them. */
export interface LanguageRequest {
  language: Language;
  includeTests: boolean;
  packageConfiguration?: unknown;
  packageVersion?: unknown;
}

/** The entry of the engine's answer that holds the SDK. */
export const SDK_ARCHIVE_NAME = 'sdk.zip';

export class SdkGenerationService {
  private readonly apiBaseUrl = 'https://api.apimatic.io' as const;
  private readonly fileService = new FileService();

  constructor(private readonly requestTimeoutMs: number = REQUEST_TIMEOUT_MS) {}

  /** Answers the engine's archive, which names each output: the SDK is its `sdk.zip`. `spec` is the zipped contents of `spec/`. */
  public async generateSdk(
    spec: FilePath,
    request: LanguageRequest,
    configDir: DirectoryPath,
    commandMetadata: CommandMetadata,
    authKey: string | null
  ): Promise<Result<Uint8Array, ServiceError>> {
    const authInfo: AuthInfo | null = await getAuthInfo(configDir.toString());
    const token = authKey || authInfo?.authKey;
    if (!token) {
      return err(ServiceError.unauthorizedWithHint(null));
    }

    const specStream = await this.fileService.getStream(spec);
    try {
      const form = new FormData();
      form.append('spec', specStream, { filename: 'spec.zip', contentType: 'application/zip' });
      form.append('request', JSON.stringify(request));

      const response = await axios.post<Uint8Array>('/artifacts/language', form, {
        baseURL: envInfo.getBaseUrl() ?? this.apiBaseUrl,
        timeout: this.requestTimeoutMs,
        headers: {
          ...form.getHeaders(),
          'User-Agent': envInfo.getUserAgent(commandMetadata.shell),
          Authorization: `X-Auth-Key ${token}`
        },
        responseType: 'arraybuffer'
      });
      return ok(response.data);
    } catch (error) {
      return err(mapTransportError(error));
    } finally {
      specStream.close();
    }
  }
}
