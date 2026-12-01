import { useMemo, useState } from 'react'
import { Select } from '@/components/ui/Controls'
import { Clock, Plus, ListChecks } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useT } from '../i18n'
import { togglePanel } from '../dock/registry'
import { useSession, pathOf, workspaceName } from '../state/session'
import { useJobs, nextRunOf, type Job } from '../state/jobs'
import { triggerLabel, untilLabel } from '../lib/schedule'
import ScheduleForm from './ScheduleForm'
import { lastTwo } from '../lib/rootLabel'

// Scheduled work, from the rail. The row shows what is pending and when. The dialog
// is where it is used: it lists every workspace's scheduled work (switch it on or
// off right there), and adds one in a chosen workspace. The scheduler panel stays
// for editing a job in full.

export default function ScheduleMenu(): JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<'list' | 'new' | 'edit'>('list')
  // The job being edited right here, in the dialog, instead of sending the person to the panel.
  const [editing, setEditing] = useState<Job | null>(null)
  const [newWs, setNewWs] = useState<string | null>(null)
  const byWorkspace = useJobs((s) => s.byWorkspace)
  const update = useJobs((s) => s.update)
  const openWorkspaces = useSession((s) => s.openWorkspaces)
  const names = useSession((s) => s.names)
  const activeWorkspace = useSession((s) => s.activeWorkspace)
  const now = Date.now()

  const all = Object.values(byWorkspace).flat()
  const armed = all.filter((j) => j.enabled)
  const next = useMemo(
    () =>
      armed
        .map((job) => ({ job, at: nextRunOf(job, now) }))
        .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))[0] ?? null,
    // Recomputed when the set of jobs changes; the clock is read on each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [byWorkspace]
  )

  // Workspaces that have work, in the order they are open; each gets a group.
  const groups = openWorkspaces
    .map((ws) => ({ ws, jobs: (byWorkspace[ws] ?? []) as Job[] }))
    .filter((g) => g.jobs.length > 0)
  const target = newWs && openWorkspaces.includes(newWs) ? newWs : (activeWorkspace ?? openWorkspaces[0] ?? null)

  const close = (): void => {
    setOpen(false)
    setStep('list')
    setNewWs(null)
    setEditing(null)
  }

  return (
    <>
      <button className={`ws-sched-row${armed.length ? ' armed' : ''}`} onClick={() => setOpen(true)}>
        <Clock size={14} />
        {/* A destination, named like one. What is pending goes on the right, the way a
            nav row carries a count — the label itself staying put is what makes a list
            of these read as a list. */}
        <span className="ws-sched-label">{t('ws.scheduler')}</span>
        {next && <span className="ws-sched-next">{untilLabel(next.at, now)}</span>}
        {armed.length > 1 && <span className="ws-sched-count">{armed.length}</span>}
      </button>

      <Dialog open={open} onOpenChange={(o) => !o && close()}>
        <DialogContent className="addws w-[min(560px,92vw)] p-5" dismissible>
          {step === 'list' ? (
            <>
              <DialogHeader>
                <DialogTitle>{t('ws.scheduler')}</DialogTitle>
                <DialogDescription>{t('sched.dialogHint')}</DialogDescription>
              </DialogHeader>

              <div className="addws-body">
                {groups.length === 0 && (
                  // Nothing scheduled: the dialog is its own invitation, with the one action in it.
                  <div className="dlg-empty">
                    <span className="dlg-empty-icon">
                      <Clock size={18} aria-hidden />
                    </span>
                    <span className="dlg-empty-title">{t('sched.menuEmpty')}</span>
                    <span className="dlg-empty-desc">{t('sched.emptyHint')}</span>
                    <Button variant="primary" disabled={openWorkspaces.length === 0} onClick={() => setStep('new')}>
                      <Plus size={14} />
                      {t('sched.createHere')}
                    </Button>
                  </div>
                )}
                {groups.map(({ ws, jobs }) => (
                  <div key={ws} className="sched-group">
                    <div className="addws-label">{workspaceName(ws, names)}</div>
                    {jobs.map((job) => {
                      const at = job.enabled ? nextRunOf(job, now) : null
                      return (
                        <div key={job.id} className="addws-row sched-job">
                          <button
                            className="sched-job-main"
                            title={t('sched.editHint')}
                            onClick={() => {
                              setEditing(job)
                              setStep('edit')
                            }}
                          >
                            <span className="addws-row-name">{job.name}</span>
                            <span className="addws-row-path">{triggerLabel(job.trigger)}</span>
                          </button>
                          <span className="addws-row-meta">
                            {job.enabled ? untilLabel(at, now) : t('sched.off')}
                          </span>
                          <Switch
                            checked={job.enabled}
                            label={t('sched.enable')}
                            onChange={(v) => update(ws, job.id, { enabled: v })}
                          />
                        </div>
                      )
                    })}
                  </div>
                ))}
              </div>

              {groups.length > 0 && (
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
                  <Button size="sm" variant="primary" disabled={openWorkspaces.length === 0} onClick={() => setStep('new')}>
                    <Plus size={13} />
                    {t('sched.createHere')}
                  </Button>
                </DialogFooter>
              )}
            </>
          ) : step === 'edit' && editing ? (
            <>
              <DialogHeader>
                <DialogTitle>{t('sched.editTitle')}</DialogTitle>
                <DialogDescription>{editing.name}</DialogDescription>
              </DialogHeader>
              <div className="addws-body">
                {/* Saving or cancelling returns to the list; the job stays in this dialog. */}
                <ScheduleForm
                  key={editing.id}
                  workspace={editing.workspace}
                  job={editing}
                  onDone={() => setStep('list')}
                  onCancel={() => setStep('list')}
                />
              </div>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>{t('sched.createHere')}</DialogTitle>
                <DialogDescription>{t('sched.pickWorkspace')}</DialogDescription>
              </DialogHeader>

              <div className="addws-body">
                <label className="addws-field">
                  <span className="addws-label">{t('sched.workspace')}</span>
                  <Select
                    className="w-full"
                    value={target ?? ''}
                    onChange={(e) => setNewWs(e.target.value)}
                  >
                    {openWorkspaces.map((ws) => (
                      <option key={ws} value={ws}>
                        {workspaceName(ws, names)} · {lastTwo(pathOf(ws))}
                      </option>
                    ))}
                  </Select>
                </label>
                {target && (
                  // Saving returns to the list, the same as editing does, so the new job is
                  // seen where it lives.
                  <ScheduleForm workspace={target} onDone={() => setStep('list')} onCancel={() => setStep('list')} />
                )}
              </div>

            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
