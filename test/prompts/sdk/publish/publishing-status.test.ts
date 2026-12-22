import { stripVTControlCharacters } from 'node:util';
import { expect } from 'chai';
import { ok } from 'neverthrow';
import sinon from 'sinon';
import { SdkPublishPrompts } from '../../../../src/prompts/sdk/publish.js';
import { PublishLogEventItem } from '../../../../src/types/publish-api/publish-log.js';

const event = (fields: Partial<PublishLogEventItem>): PublishLogEventItem => ({
  sdkLanguage: 'TypeScript',
  languageVersion: '1.2.3',
  publishType: 'Package',
  eventType: 'Succeeded',
  inProgressTimeStamp: null,
  timeStamp: '2026-12-20T10:00:00Z',
  logUrl: null,
  sdkUrl: null,
  packageUrl: null,
  sourceUrl: null,
  ...fields
});

describe('SdkPublishPrompts.pollPublishingStatus', () => {
  const approvalUrl = 'https://www.npmjs.com/package/acme-sdk?activeTab=versions';
  const staged = event({ awaitingApproval: true, approvalUrl });

  const poll = async (events: PublishLogEventItem[]) => {
    const write = sinon.stub(process.stdout, 'write').returns(true);
    try {
      const outcome = await new SdkPublishPrompts().pollPublishingStatus(async () =>
        ok({ publishLogId: 'log', events })
      );
      return { outcome, printed: stripVTControlCharacters(write.args.map(([chunk]) => String(chunk)).join('')) };
    } finally {
      write.restore();
    }
  };

  it('calls a package npm holds for approval staged, and hands back where to approve it', async () => {
    const { outcome, printed } = await poll([staged, event({ publishType: 'SourceCode' })]);

    expect(printed).to.contain('Source Code: [Published] | Package: [Staged]');
    expect(outcome).to.deep.equal({ status: 'succeeded', approvalUrl });
  });

  it('hands back the approval link of a staged package when another target failed, and none when nothing was staged', async () => {
    const failed = await poll([staged, event({ publishType: 'SourceCode', eventType: 'Failed' })]);
    const published = await poll([event({})]);

    expect(failed.outcome).to.deep.equal({ status: 'failed', approvalUrl });
    expect(published.printed).to.contain('Package: [Published]');
    expect(published.outcome).to.deep.equal({ status: 'succeeded', approvalUrl: null });
  });
});
