import { isDeepStrictEqual } from 'node:util';
import { FilePath } from '../file/filePath.js';
import { ContentNotices, NoTabsListed, PageHtmlFileNotice } from './content-notices.js';
import { isSameTabEntry } from './portal-navigation.js';
import { SharedTabName, TabOwner } from './portal-tabs.js';

/** What to say of a save the preview accepts: the notices it brings. */
export interface ContentShown {
  notices: ContentNotices;
}

/** A notice is given once, on the save that brings it about, rather than on every save after it. */
export class PreviewContent {
  private shown: ContentNotices;

  /** `startup`: what the checks before the preview started reported. */
  constructor(startup: ContentNotices) {
    this.shown = startup;
  }

  /** Records the content as shown, and answers what to say: each kind of notice in full when any of it is new. */
  public show(notices: ContentNotices): ContentShown {
    const shown = { notices: PreviewContent.since(notices, this.shown) };
    this.shown = notices;
    return shown;
  }

  private static since(current: ContentNotices, previous: ContentNotices): ContentNotices {
    return {
      hiddenPages: whenAnyNew(current.hiddenPages, previous.hiddenPages, (left, right) => left.isEqual(right)),
      unpublishedPages: whenAnyNew(current.unpublishedPages, previous.unpublishedPages, (left, right) =>
        left.isEqual(right)
      ),
      // Its line moves with every line written above it.
      unreadIncludes: whenAnyNew(current.unreadIncludes, previous.unreadIncludes, (left, right) =>
        left.file.isEqual(right.file)
      ),
      ignoredNavigationFiles: whenAnyNew(
        current.ignoredNavigationFiles,
        previous.ignoredNavigationFiles,
        (left, right) => left.isEqual(right)
      ),
      sharedTabNames: whenAnyNew(current.sharedTabNames, previous.sharedTabNames, isSameSharedName),
      noTabsListed: whenNew(current.noTabsListed, previous.noTabsListed, isSameNoTabs),
      unseenHomeTitle: whenNew(current.unseenHomeTitle, previous.unseenHomeTitle, isSameFile),
      pageHtml: whenAnyMore(current.pageHtml, previous.pageHtml, isSamePageHtml)
    };
  }
}

function whenAnyNew<T>(current: T[], previous: T[], isSame: (left: T, right: T) => boolean): T[] {
  return current.some((item) => !previous.some((earlier) => isSame(item, earlier))) ? current : [];
}

/** `current` when it holds more of an item than `previous` did, for items a save can add a second of with the same words. */
function whenAnyMore<T>(current: T[], previous: T[], isSame: (left: T, right: T) => boolean): T[] {
  const countIn = (items: T[], item: T) => items.filter((other) => isSame(item, other)).length;
  return current.some((item) => countIn(current, item) > countIn(previous, item)) ? current : [];
}

function whenNew<T>(
  current: T | undefined,
  previous: T | undefined,
  isSame: (left: T, right: T) => boolean
): T | undefined {
  return current !== undefined && (previous === undefined || !isSame(current, previous)) ? current : undefined;
}

function isSameFile(left: FilePath | undefined, right: FilePath | undefined): boolean {
  return left === undefined || right === undefined ? left === right : left.isEqual(right);
}

// What a notice says, without where: its line moves with every line written above it.
const saidBy = (notice: PageHtmlFileNotice) => ({ ...notice, file: undefined, line: undefined });

function isSamePageHtml(left: PageHtmlFileNotice, right: PageHtmlFileNotice): boolean {
  return left.file.isEqual(right.file) && isDeepStrictEqual(saidBy(left), saidBy(right));
}

function isSameNoTabs(left: NoTabsListed, right: NoTabsListed): boolean {
  return (
    isSameFile(left.file, right.file) &&
    left.unplaced.length === right.unplaced.length &&
    left.unplaced.every((entry, index) => isSameTabEntry(entry, right.unplaced[index]))
  );
}

/** The same name on the same tabs, whichever file gives it to each. */
function isSameSharedName(left: SharedTabName, right: SharedTabName): boolean {
  return (
    left.name === right.name &&
    left.tabs.length === right.tabs.length &&
    left.tabs.every((tab) => right.tabs.some((other) => isSameOwner(tab.owner, other.owner)))
  );
}

function isSameOwner(left: TabOwner, right: TabOwner): boolean {
  switch (left.kind) {
    case 'folder':
      return right.kind === 'folder' && left.directory.isEqual(right.directory);
    case 'generated':
      return right.kind === 'generated' && left.section === right.section;
    default:
      return left.kind === right.kind;
  }
}
