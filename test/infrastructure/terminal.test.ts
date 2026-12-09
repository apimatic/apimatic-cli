import { expect } from 'chai';
import sinon from 'sinon';
import { terminal } from '../../src/infrastructure/terminal.js';

describe('terminal', () => {
  describe('releaseInput', () => {
    let setRawMode: sinon.SinonStub;
    let pause: sinon.SinonStub;

    const on = (platform: NodeJS.Platform, interactive: boolean) => {
      sinon.stub(process, 'platform').value(platform);
      sinon.stub(terminal, 'isInteractive').returns(interactive);
    };

    beforeEach(() => {
      setRawMode = sinon.stub();
      Object.defineProperty(process.stdin, 'setRawMode', { value: setRawMode, configurable: true });
      pause = sinon.stub(process.stdin, 'pause');
    });

    afterEach(() => {
      Reflect.deleteProperty(process.stdin, 'setRawMode');
      sinon.restore();
    });

    for (const platform of ['win32', 'linux'] as const) {
      it(`takes stdin out of raw mode and pauses it on ${platform}, where a spinner leaves it swallowing CTRL+C`, () => {
        on(platform, true);

        terminal.releaseInput();

        expect([setRawMode.args, pause.callCount]).to.deep.equal([[[false]], 1]);
      });
    }

    it('leaves stdin alone on macOS', () => {
      on('darwin', true);

      terminal.releaseInput();

      expect([setRawMode.callCount, pause.callCount]).to.deep.equal([0, 0]);
    });

    it('leaves stdin alone where no terminal is attached, since a pipe has no raw mode', () => {
      on('win32', false);

      terminal.releaseInput();

      expect([setRawMode.callCount, pause.callCount]).to.deep.equal([0, 0]);
    });
  });
});
