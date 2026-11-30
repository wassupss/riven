import { useState } from 'react'
import { Clock, Plus, ListChecks, ChevronLeft } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useT } from '../i18n'
import { togglePanel } from '../dock/registry'
import { useSession } from '../state/session'
import { useJobs, nextRunOf, type Job } from '../state/jobs'
import { triggerLabel, untilLabel } from '../lib/schedule'
import ScheduleForm from './ScheduleForm'

// Scheduled work, from the rail. The row shows what is pending and when; a click opens
// the same kind of dialog as adding a workspace: the list of scheduled work, and a step
// that adds one. The scheduler panel is where existing work is managed.

function nextUp(jobs: Job[], now: number): Array<{ job: Job; at: number | null }> {
  return jobs
    .map((job) => ({ job, at: nextRunOf(job, now) }))
    .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))
}

export default function ScheduleMenu(): JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<'list' | 'new'>('list')
  const byWorkspace = useJobs((s) => s.byWorkspace)
  const activeWorkspace = useSession((s) => s.activeWorkspace)
  const all = Object.values(byWorkspace).flat()
  const armed = all.filter((j) => j.enabled)
  const now = Date.now()
  const next = nextUp(armed, now)[0] ?? null
  const close = (): void => {
    setOpen(false)
    setStep('list')
  }

  return (
    <>
      <button
        className={`ws-sched-row${armed.length ? ' armed' : ''}`}
        onClick={() => setOpen(true)}
      >
        <Clock size={14} />
        {/* A destination, named like one. What is pending goes on the right, the way a
            nav row carries a count — the label itself staying put is what makes a list
            of these read as a list. */}
        <span className="ws-sched-label">{t('ws.scheduler')}</span>
        {next && <span className="ws-sched-next">{untilLabel(next.at, now)}</span>}
        {armed.length > 1 && <span className="ws-sched-count">{armed.length}</span>}
      </button>

      <Dialog open={open} onOpenChange={(o) => !o && close()}>
        <DialogContent className="addws w-[min(520px,92vw)] p-5" dismissible>
          {step === 'list' ? (
            <>
              <DialogHeader>
                <DialogTitle>{t('ws.scheduler')}</DialogTitle>
                <DialogDescription>{t('sched.dialogHint')}</DialogDescription>
              </DialogHeader>
              <div className="addws-body">
                <div className="addws-label">{t('sched.countLabel', { n: armed.length })}</div>
                {armed.length === 0 && <div className="addws-empty">{t('sched.menuEmpty')}</div>}
                {nextUp(armed, now)
                  .slice(0, 8)
                  .map(({ job, at }) => (
                    <button
                      key={job.id}
                      className="addws-row addws-row-button"
                      onClick={() => {
                        close()
                        togglePanel('scheduler', job.workspace)
                      }}
                    >
                      <span className="addws-row-main">
                        <span className="addws-row-name">{job.name}</span>
                        <span className="addws-row-path">{triggerLabel(job.trigger)}</span>
                      </span>
                      <span className="addws-row-meta">{untilLabel(at, now)}</span>
                    </button>
                  ))}
              </div>
              <DialogFooter>
                {all.length > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      close()
                      togglePanel('scheduler')
                    }}
                  >
                    <ListChecks size={13} />
                    {t('sched.manage')}
                  </Button>
                )}
                <Button size="sm" variant="primary" disabled={!activeWorkspace} onClick={() => setStep('new')}>
                  <Plus size={13} />
                  {t('sched.createHere')}
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>{t('sched.createHere')}</DialogTitle>
                <DialogDescription>
                  {t('sched.newIn', { ws: activeWorkspace?.split('/').pop() ?? '' })}
                </DialogDescription>
              </DialogHeader>
              {activeWorkspace && (
                <ScheduleForm workspace={activeWorkspace} onDone={close} onCancel={() => setStep('list')} />
              )}
              <DialogFooter>
                <Button size="sm" variant="ghost" onClick={() => setStep('list')}>
                  <ChevronLeft size={13} />
                  {t('addws.back')}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
