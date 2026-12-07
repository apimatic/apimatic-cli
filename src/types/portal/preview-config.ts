import { PortalConfig } from './portal-config.js';
import { HtmlNotice, PortalSettings } from './portal-source.js';
import { PreviewRefusal } from './preview-refusal.js';

/** What to say of a save the preview accepts: whether it was applied, and the warnings it brings. */
export interface ConfigShown {
  applied: boolean;
  notices: HtmlNotice[];
}

/** What the preview shows of a save's settings, and what it says of them. */
type ShownSettings = Pick<PortalSettings, 'config' | 'htmlNotices'>;

/** A notice is given once, on the save that brings it about, rather than on every save after it. */
export class PreviewConfig {
  private shown: PortalConfig;
  private notices: HtmlNotice[];
  private readonly refusal = new PreviewRefusal();

  /**
   * `servesStatic`: the dev server serves `static/` only if it was there at startup, and a
   * block that names a file in it was refused unless it was.
   */
  constructor(startup: ShownSettings, private readonly servesStatic: boolean) {
    this.shown = startup.config;
    this.notices = startup.htmlNotices;
  }

  public refuse(): void {
    this.refusal.refuse();
  }

  public staticDirectoryNotServed(config: PortalConfig): boolean {
    return !this.servesStatic && config.staticFiles().length > 0 && this.shown.staticFiles().length === 0;
  }

  /**
   * Records the edit as shown, and answers whether to say it was applied: a file fixed back to
   * what the preview shows writes nothing, but the user was told it was refused, so hears that
   * it is accepted again. The warnings are those not given before.
   */
  public show(settings: ShownSettings, written: boolean): ConfigShown {
    const fixed = this.refusal.accept();
    const notices = settings.htmlNotices.filter((notice) => !this.notices.some((given) => isSameNotice(notice, given)));
    this.shown = settings.config;
    this.notices = settings.htmlNotices;
    return { applied: written || fixed, notices };
  }
}

/** The same notice on the same line of the same file: of the same selector, or of the same link. */
function isSameNotice(left: HtmlNotice, right: HtmlNotice): boolean {
  if (!left.file.isEqual(right.file) || left.line !== right.line) {
    return false;
  }
  switch (left.kind) {
    case 'linkDropped':
    case 'importDropped':
      return right.kind === left.kind;
    case 'pageSelectorReplaced':
      return right.kind === left.kind && right.selector === left.selector;
    case 'unmatchedLink':
    case 'pathInLink':
      return right.kind === left.kind && right.address === left.address;
  }
}
