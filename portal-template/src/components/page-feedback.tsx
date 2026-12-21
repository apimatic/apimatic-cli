import { useState } from 'react';
import { usePathname } from 'fumadocs-core/framework';
import { Collapsible, CollapsibleContent } from 'fumadocs-ui/components/ui/collapsible';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { portal } from '@/lib/portal';
import { analytics } from '@/lib/portal-analytics';

// Adapted from Fumadocs' feedback component (see NOTICE): its layout and its rate buttons, as plain classes.
const RATE =
  'inline-flex items-center gap-2 px-3 py-2 rounded-full font-medium border text-sm [&_svg]:size-4 disabled:cursor-not-allowed';
const CHOSEN = 'bg-fd-accent text-fd-accent-foreground [&_svg]:fill-current';
const NOT_CHOSEN = 'text-fd-muted-foreground';

const ANSWERS = [
  { rating: 'yes', label: 'Yes', Icon: ThumbsUp },
  { rating: 'no', label: 'No', Icon: ThumbsDown }
] as const;

type Rating = (typeof ANSWERS)[number]['rating'];

/** The question a page ends with, on a portal that has somewhere to send the answer. */
export function PageFeedback() {
  const pathname = usePathname();
  if (portal.feedback === null) return null;
  // Keyed, so a new page starts at the question, not at the last page's thanks.
  return <Question key={pathname} text={portal.feedback.question} />;
}

function Question({ text }: Readonly<{ text: string }>) {
  const [rating, setRating] = useState<Rating | null>(null);

  const vote = (given: Rating) => {
    setRating(given);
    analytics.report('docs_page_feedback', { rating: given, submitted_at: new Date().toISOString() });
  };

  return (
    <Collapsible open={rating !== null} className="border-y py-3">
      <div className="flex flex-row flex-wrap items-center gap-2">
        <p className="text-sm font-medium pe-2">{text}</p>
        {ANSWERS.map(({ rating: answer, label, Icon }) => (
          <button
            key={answer}
            type="button"
            // One vote a page: a second click would be counted as a second reader.
            disabled={rating !== null}
            aria-pressed={rating === answer}
            className={`${RATE} ${rating === answer ? CHOSEN : NOT_CHOSEN}`}
            onClick={() => vote(answer)}
          >
            <Icon />
            {label}
          </button>
        ))}
      </div>
      <CollapsibleContent className="mt-3">
        <p role="status" className="px-3 py-6 bg-fd-card text-fd-muted-foreground text-sm text-center rounded-xl">
          Thank you for your feedback!
        </p>
      </CollapsibleContent>
    </Collapsible>
  );
}
