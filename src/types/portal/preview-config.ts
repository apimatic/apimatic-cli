import { isDeepStrictEqual } from 'node:util';
import { MissingArtifacts } from './generated-pages.js';
import { HtmlNotice, PortalSettings, PortalSourceProblem } from './portal-source.js';
import { PreviewRefusal } from './preview-refusal.js';

/** What to say of a save the preview accepts: whether it was applied, and the warnings it brings. */
export interface ConfigShown {
  applied: boolean;
  notices: HtmlNotice[];
}

/** What the preview shows of a save's settings, and what it says of them. */
type ShownSettings = Pick<PortalSettings, 'htmlNotices' | 'staticFiles'>;

// Each file of a Save All has a watch of its own, which reports its save a moment after the last one's.
const ONE_SAVE_MS = 1000;

/** A notice is given once, on the save that brings it about, rather than on every save after it. */
export class PreviewConfig {
  private shown: ShownSettings;
  private told: { refusal: PortalSourceProblem | MissingArtifacts; at: number } | null = null;
  private readonly refusal = new PreviewRefusal();

  /**
   * `servesStatic`: the dev server serves `static/` only if it was there at startup, and a
   * block that names a file in it was refused unless it was.
   */
  constructor(startup: ShownSettings, private readonly servesStatic: boolean) {
    this.shown = startup;
  }

  /** Records a refusal, and answers whether to tell it: the one a Save All brings about for each file is told once. */
  public refuse(refusal: PortalSourceProblem | MissingArtifacts): boolean {
    this.refusal.refuse();
    const toldForThisSave =
      this.told !== null && Date.now() - this.told.at < ONE_SAVE_MS && isDeepStrictEqual(refusal, this.told.refusal);
    this.told = { refusal, at: Date.now() };
    return !toldForThisSave;
  }

  public staticDirectoryNotServed(settings: ShownSettings): boolean {
    return !this.servesStatic && settings.staticFiles.length > 0 && this.shown.staticFiles.length === 0;
  }

  /**
   * Records the edit as shown, and answers whether to say it was applied: a file fixed back to
   * what the preview shows writes nothing, but the user was told it was refused, so hears that
   * it is accepted again. The warnings are those not given before.
   */
  public show(settings: ShownSettings, written: boolean): ConfigShown {
    const fixed = this.refusal.accept();
    const notices = settings.htmlNotices.filter(
      (notice) => !this.shown.htmlNotices.some((given) => isSameNotice(notice, given))
    );
    this.shown = settings;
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
    case 'pageSelector':
      return right.kind === left.kind && right.selector === left.selector;
    case 'pathInLink':
      return right.kind === left.kind && right.address === left.address;
  }
}
