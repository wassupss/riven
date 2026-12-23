import { Check } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import type { QuestionReply } from '../../../lib/cliChat'

// Shared by the editable previous steps and the read-only conversation.
export function AnswerRow({ question, answers }: QuestionReply): JSX.Element {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-1 whitespace-pre-wrap leading-normal [overflow-wrap:anywhere]">
      <span className="text-[length:var(--text-xs)] text-[var(--fg-dim)]">{question}</span>
      <span className="flex flex-wrap gap-x-4 gap-y-1">
        {answers.map((answer, i) => (
          <span key={i} className="flex min-w-0 items-start gap-1.5 text-[length:var(--text-sm)] font-medium text-[var(--fg)]">
            <Check size={13} strokeWidth={2.5} className="mt-[0.24em] shrink-0 text-[var(--success)]" aria-hidden />
            <span className="min-w-0">{answer}</span>
          </span>
        ))}
      </span>
    </span>
  )
}

export function Answers({ replies }: { replies: QuestionReply[] }): JSX.Element {
  return (
    <Card className="my-1 w-fit max-w-[min(100%,72ch)] shrink-0">
      <CardContent className="py-0">
        {replies.map((row, i) => (
          <div key={i} className="border-b border-[var(--hairline)] py-2.5 last:border-b-0">
            <AnswerRow {...row} />
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
