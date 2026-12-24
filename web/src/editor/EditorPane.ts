import type { ComponentType } from 'react'

// The editor is intentionally hidden behind this interface. Today it's Monaco;
// swapping in a full LSP-backed editor (or anything else) later means providing
// a new component with this same contract — App never changes.
export interface OpenFile {
  path: string
  content: string
  // Bumped by the host when the on-disk content must overwrite the live buffer
  // (e.g. an agent edited the file). Switching tabs keeps the same revision so
  // in-editor edits are preserved.
  revision?: number
}

export interface AgentEditView {
  before: string
  after: string
}

export interface EditorPaneProps {
  file: OpenFile | null
  onSave: (path: string, content: string) => void
  onDirtyChange?: (dirty: boolean) => void
  // Agent edit under review (before/after): drives per-hunk highlight + revert.
  agentEdit?: AgentEditView | null
  // Called with the new full content when the user reverts one hunk.
  onAgentRevert?: (newAfter: string) => void
  // Dismiss the whole agent-edit review (accept everything as-is).
  onDismiss?: () => void
}

export type EditorPaneComponent = ComponentType<EditorPaneProps>

export { languageForPath } from './languages'
