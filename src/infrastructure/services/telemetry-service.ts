import process from 'process';
import os from 'os';
import fs from 'fs-extra';
import { DomainEvent } from '../../types/events/domain-event.js';
import { AuthInfo } from '../../client-utils/auth-manager.js';
import { envInfo } from '../env-info.js';
import path from 'path';
import { ApiService } from './api-service.js';
import { DirectoryPath } from '../../types/file/directoryPath.js';

type TelemetryPayload = {
  payload: DomainEvent;
  timestamp: string;
  cliVersion: string;
  platform: string;
  releaseVersion: string;
  nodeVersion: string;
};

export class TelemetryService {
  private readonly apiService = new ApiService();

  constructor(private readonly configDirectory: DirectoryPath) {}

  public async trackEvent<T extends DomainEvent>(event: T, shell: string): Promise<void> {
    const authInfo = await this.getAuthInfo(this.configDirectory.toString());
    const telemetryOptedOut = process.env.APIMATIC_CLI_TELEMETRY_OPTOUT === '1';
    const authKey = authInfo?.authKey;
    const selfHosted = envInfo.selfHostedEngineUrl() !== undefined;

    if (selfHosted || telemetryOptedOut || authInfo?.APIMATIC_CLI_TELEMETRY_OPTOUT === '1' || !authKey) {
      return;
    }

    const payload: TelemetryPayload = {
      payload: event,
      timestamp: new Date().toISOString(),
      cliVersion: envInfo.getCLIVersion(),
      platform: os.platform(),
      releaseVersion: os.release(),
      nodeVersion: process.version
    };

    await this.apiService.sendTelemetry(JSON.stringify(payload), authKey, shell);
  }

  private async getAuthInfo(configDirectory: string): Promise<AuthInfo | null> {
    try {
      return JSON.parse(await fs.readFile(path.join(configDirectory, 'config.json'), 'utf8'));
    } catch {
      return null;
    }
  }
}
