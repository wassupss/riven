import { X, type LucideIcon } from 'lucide-react'
import { lastTwo } from '../lib/rootLabel'
import { useT } from '../i18n'

// The one header every pane wears above its body: the pane's kind as an icon,
// the folder it works in, and a close. Terminal, chat and editor all use it, so
// the three read as one family in the dock.
export function PaneHead({
  icon: Icon,
  path,
  onClose
}: {
  icon: LucideIcon
  path: string
  onClose: () => void
}): JSX.Element {
  const tr = useT()
  return (
    <div className="pane-head">
      <Icon size={12} className="pane-head-icon" aria-hidden />
      <span className="pane-head-path" title={path}>
        {lastTwo(path)}
      </span>
      <span className="pane-head-spacer" />
      <button
        className="pane-head-close"
        title={tr('common.close')}
        aria-label={tr('common.close')}
        onClick={onClose}
      >
        <X size={12} />
      </button>
    </div>
  )
}
