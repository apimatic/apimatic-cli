import { type SyntheticEvent, useEffect, useId, useRef, useState } from 'react';
import { usePathname } from 'fumadocs-core/framework';
import { buttonVariants } from 'fumadocs-ui/components/ui/button';
import { Collapsible, CollapsibleContent } from 'fumadocs-ui/components/ui/collapsible';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import type { Rating } from '@/lib/analytics';
import { withBasePath } from '@/lib/base-path';
import {
  type Answer,
  detailsOf,
  hasDetails,
  OTHER,
  rated,
  REASONS,
  savedRating,
  saveRating,
  withReason
} from '@/lib/page-feedback';
import { portal } from '@/lib/portal';
import { analytics } from '@/lib/portal-analytics';

// Adapted from Fumadocs' feedback component (see NOTICE): its layout, its rate buttons and its comment box, as plain classes.
const RATE =
  'inline-flex items-center gap-2 px-3 py-2 rounded-full font-medium border text-sm [&_svg]:size-4 disabled:cursor-not-allowed';
const CHOSEN = 'bg-fd-accent text-fd-accent-foreground [&_svg]:fill-current';
const NOT_CHOSEN = 'text-fd-muted-foreground';
const COMMENT =
  'border rounded-lg bg-fd-secondary text-fd-secondary-foreground text-sm p-3 resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring placeholder:text-fd-muted-foreground';
const THANKS = 'block px-3 py-6 bg-fd-card text-fd-muted-foreground text-sm text-center rounded-xl';

const ANSWERS: readonly { rating: Rating; label: string; Icon: typeof ThumbsUp }[] = [
  { rating: 'yes', label: 'Yes', Icon: ThumbsUp },
  { rating: 'no', label: 'No', Icon: ThumbsDown }
];

/** The question a page ends with, on a portal that has somewhere to send the answer. */
export function PageFeedback() {
  const pathname = usePathname();
  if (portal.feedback === null) return null;
  // Keyed, so a new page starts at the question, not at the last page's thanks.
  // Under the base path: one site may hold two portals, and a tab's storage is the site's.
  return (
    <Question
      key={pathname}
      page={withBasePath(pathname)}
      question={portal.feedback.question}
      maxLength={portal.feedback.maxLength}
    />
  );
}

function Question({ page, question, maxLength }: Readonly<{ page: string; question: string; maxLength: number }>) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  // After Submit, and from the start on a page this tab has rated before.
  const [closed, setClosed] = useState(false);
  const comment = useRef<HTMLTextAreaElement>(null);
  // True while a key that picks a reason is held down on one.
  const picking = useRef(false);
  const reasonGroup = useId();
  const wantsOwnWords = answer?.reason === OTHER;

  // The cursor follows a click or a tap to where those words are typed. A reader on the keyboard keeps their place
  // among the reasons: the arrow keys pick each one they pass.
  useEffect(() => {
    if (wantsOwnWords && !picking.current) comment.current?.focus();
  }, [wantsOwnWords]);

  // After the first render, which has to match the prerendered page: that one was built knowing no reader.
  useEffect(() => {
    const saved = savedRating(page);
    if (saved === null) return;
    setAnswer(rated(null, saved));
    setClosed(true);
  }, [page]);

  const rate = (rating: Rating) => {
    // Reported at the first click alone: a reader who changes the answer before Submit is still one reader.
    if (answer === null) {
      analytics.report('docs_page_feedback', { rating, submitted_at: new Date().toISOString() });
    }
    saveRating(page, rating);
    setAnswer(rated(answer, rating));
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (answer === null || !hasDetails(answer)) return;
    analytics.report('docs_page_feedback_details', detailsOf(answer, new Date()));
    setClosed(true);
  };

  return (
    <Collapsible open={answer !== null} className="border-y py-3">
      <div className="flex flex-row flex-wrap items-center gap-2">
        <p className="text-sm font-medium pe-2">{question}</p>
        {ANSWERS.map(({ rating, label, Icon }) => (
          <button
            key={rating}
            type="button"
            disabled={closed}
            aria-pressed={answer?.rating === rating}
            className={`${RATE} ${answer?.rating === rating ? CHOSEN : NOT_CHOSEN}`}
            onClick={() => rate(rating)}
          >
            <Icon />
            {label}
          </button>
        ))}
      </div>
      {/* The content clips what leaves it, so it is 4px wider than what it holds: a focus ring at its edge stays whole. */}
      <CollapsibleContent className="-mx-1 -mb-1 mt-2 p-1">
        {answer !== null && !closed ? (
          // Not a <form>: Google Analytics reports a reader's first touch of one as an event of its own, with the
          // page's address as the browser has it, not as the portal reports it.
          <div className="flex flex-col gap-3">
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-medium">{REASONS[answer.rating].heading}</legend>
              {REASONS[answer.rating].reasons.map(({ id, text: reason }) => (
                <label key={id} className="flex w-fit items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name={reasonGroup}
                    value={id}
                    checked={answer.reason === id}
                    onChange={() => setAnswer(withReason(answer, id))}
                    onKeyDown={(event) => {
                      picking.current = event.key === ' ' || event.key.startsWith('Arrow');
                      // What a form does by itself for Enter on a field of its own.
                      if (event.key === 'Enter') submit(event);
                    }}
                    onKeyUp={() => {
                      picking.current = false;
                    }}
                    className="accent-fd-primary"
                  />
                  {reason}
                </label>
              ))}
            </fieldset>
            {answer.comment !== null ? (
              <textarea
                ref={comment}
                value={answer.comment}
                maxLength={maxLength}
                rows={3}
                // Enter sends here, so a phone's keyboard says so on its key.
                enterKeyHint="send"
                aria-label="Your comment"
                placeholder="(Optional) Please tell us about your experience"
                className={COMMENT}
                onChange={(event) => setAnswer({ ...answer, comment: event.target.value })}
                onKeyDown={(event) => {
                  // keyCode 229: Safari fires `compositionend` before this keydown, when `isComposing` is already false.
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === 'Enter' && !event.shiftKey) submit(event);
                }}
              />
            ) : null}
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                disabled={!hasDetails(answer)}
                className={buttonVariants({ color: 'outline', className: 'w-fit px-3' })}
                onClick={submit}
              >
                Submit
              </button>
              {answer.comment !== null ? (
                <span className="text-xs text-fd-muted-foreground tabular-nums">
                  {answer.comment.length} / {maxLength}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
        {/* On the page before its words are: a screen reader can miss a status that arrives already written. */}
        <output className={closed ? THANKS : undefined}>{closed ? 'Thank you for your feedback!' : ''}</output>
      </CollapsibleContent>
    </Collapsible>
  );
}
