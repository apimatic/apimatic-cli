import { HtmlFileNotice, PortalSettings } from './portal-source.js';
import { PreviewRefusal } from './preview-refusal.js';

export interface ConfigShown {
  applied: boolean;
  notices: HtmlFileNotice[];
}

type ShownSettings = Pick<PortalSettings, 'frame' | 'filesFromStatic'>;

/** A notice is given once, on the save that brings it about, rather than on every save after it. */
export class PreviewConfig {
  private shown: ShownSettings;
  private readonly refusal = new PreviewRefusal();

  // `servesStatic`: the dev server serves `static/` only if it was there at startup.
  constructor(startup: ShownSettings, private readonly servesStatic: boolean) {
    this.shown = startup;
  }

  public refuse(): void {
    this.refusal.refuse();
  }

  public staticDirectoryNotServed(settings: ShownSettings): boolean {
    return !this.servesStatic && settings.filesFromStatic.length > 0 && this.shown.filesFromStatic.length === 0;
  }

  /** Whether to say the save was applied, as one that undoes a refused edit is, and the notices not given before. */
  public show(settings: ShownSettings, written: boolean): ConfigShown {
    const fixed = this.refusal.accept();
    const notices = settings.frame.notices.filter(
      (notice) => !this.shown.frame.notices.some((given) => isSameNotice(notice, given))
    );
    this.shown = settings;
    return { applied: written || fixed, notices };
  }
}

function isSameNotice(left: HtmlFileNotice, right: HtmlFileNotice): boolean {
  if (!left.file.isEqual(right.file) || left.line !== right.line) {
    return false;
  }
  switch (left.kind) {
    case 'linkDropped':
    case 'importDropped':
      return right.kind === left.kind;
    case 'pageSelector':
      return right.kind === left.kind && right.selector === left.selector;
    case 'pathInLink':
      return right.kind === left.kind && right.address === left.address;
  }
}
