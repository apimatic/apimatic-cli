import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect } from 'chai';
import { ok } from 'neverthrow';
import sinon from 'sinon';
import { ApiService } from '../../../src/infrastructure/services/api-service.js';
import { TelemetryService } from '../../../src/infrastructure/services/telemetry-service.js';
import { DomainEvent } from '../../../src/types/events/domain-event.js';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';

class SampleEvent extends DomainEvent {
  protected readonly eventName = 'SampleEvent';

  constructor() {
    super('message', 'sdk:generate', {});
  }
}

describe('TelemetryService', () => {
  const optOut = process.env.APIMATIC_CLI_TELEMETRY_OPTOUT;
  let configDirectory: string;
  let sendTelemetry: sinon.SinonStub;

  const track = () => new TelemetryService(new DirectoryPath(configDirectory)).trackEvent(new SampleEvent(), 'bash');

  beforeEach(() => {
    delete process.env.APIMATIC_CLI_TELEMETRY_OPTOUT;
    configDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'telemetry-'));
    fs.writeFileSync(path.join(configDirectory, 'config.json'), JSON.stringify({ authKey: 'auth-key' }));
    sendTelemetry = sinon.stub(ApiService.prototype, 'sendTelemetry').resolves(ok('telemetry sent'));
  });

  afterEach(() => {
    delete process.env.APIMATIC_ENGINE_URL;
    if (optOut !== undefined) {
      process.env.APIMATIC_CLI_TELEMETRY_OPTOUT = optOut;
    }
    sinon.restore();
    fs.rmSync(configDirectory, { recursive: true, force: true });
  });

  it('sends an event for a logged-in user', async () => {
    await track();

    expect(sendTelemetry.calledOnce).to.be.true;
  });

  // The event would go to the customer's engine, which has no use for it.
  it('sends nothing with a self-hosted engine', async () => {
    process.env.APIMATIC_ENGINE_URL = 'http://engine.internal:8080';

    await track();

    expect(sendTelemetry.called).to.be.false;
  });
});
