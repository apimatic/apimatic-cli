import type { PortalEvents } from './analytics';

export type Rating = 'yes' | 'no';

interface Reason {
  /** What a report counts, so it never changes once shipped. */
  id: string;
  /** What the reader sees. */
  text: string;
}

/** The reason that asks for the reader's own words. Both lists end with it. */
export const OTHER = 'other';

/** What a reader is asked after each answer, to pick one. */
export const REASONS: Record<Rating, { heading: string; reasons: readonly Reason[] }> = {
  yes: {
    heading: 'What did you like?',
    reasons: [
      { id: 'worked', text: 'It worked as described' },
      { id: 'clear', text: 'Clear and easy to follow' },
      { id: 'code_samples', text: 'The code samples helped' },
      { id: 'found_quickly', text: 'Found what I needed quickly' },
      { id: OTHER, text: 'Something else' }
    ]
  },
  no: {
    heading: 'What could be improved?',
    reasons: [
      { id: 'incorrect', text: 'Something is wrong or out of date' },
      { id: 'missing', text: 'Information is missing' },
      { id: 'unclear', text: 'Hard to follow' },
      { id: 'code_failed', text: "A code sample didn't work" },
      { id: OTHER, text: 'Something else' }
    ]
  }
};

/** A reader's answer so far, before Submit. */
export interface Answer {
  rating: Rating;
  /** The ID of the reason picked, or null while none is. */
  reason: string | null;
  /** Null until a reason is first picked, which is what opens the comment box. */
  comment: string | null;
}

/** After a click on Yes or No. The other answer has other reasons, so none stays picked; what was typed stays. */
export function rated(answer: Answer | null, rating: Rating): Answer {
  if (answer === null) return { rating, reason: null, comment: null };
  return answer.rating === rating ? answer : { ...answer, rating, reason: null };
}

export function withReason(answer: Answer, reason: string): Answer {
  return { ...answer, reason, comment: answer.comment ?? '' };
}

/** Whether Submit has anything to send: the vote itself was reported at the first click. */
export function hasDetails(answer: Answer): boolean {
  return answer.reason !== null || (answer.comment ?? '').trim() !== '';
}

export function detailsOf(answer: Answer, at: Date): PortalEvents['docs_page_feedback_details'] {
  return {
    rating: answer.rating,
    reason: answer.reason ?? '',
    comment: (answer.comment ?? '').trim(),
    submitted_at: at.toISOString()
  };
}

/** Where a browser tab keeps its rating of a page: one entry a page, named by this and the page's path. */
const SAVED_UNDER = 'apimatic.portal.feedback:';

function entryFor(page: string): string {
  // A static host may add a slash to the address it serves a page at. It is the same page.
  return SAVED_UNDER + (page.endsWith('/') ? page.slice(0, -1) : page);
}

/**
 * The rating this tab gave `page` before, so a page opened again neither asks nor reports a second time.
 * A tab that lets no script read its storage remembers none.
 */
export function savedRating(page: string): Rating | null {
  try {
    const saved = sessionStorage.getItem(entryFor(page));
    return saved === 'yes' || saved === 'no' ? saved : null;
  } catch {
    return null;
  }
}

/** The rating alone: a reason and a comment are never kept in the browser. */
export function saveRating(page: string, rating: Rating): void {
  try {
    sessionStorage.setItem(entryFor(page), rating);
  } catch {
    // The storage is blocked or full. The page asks again when it is opened again, and nothing else is lost.
  }
}
