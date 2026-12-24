import { create } from 'zustand'

export type PaletteMode = 'files' | 'commands' | null
export type SettingsTab =
  | 'general'
  | 'editor'
  | 'terminal'
  | 'ai'
  | 'perm'
  | 'notify'
  | 'remote'
  | 'keys'
  | 'account'
  | 'about'

interface UIState {
  assistantOpen: boolean
  floatCollapsed: boolean
  floatTab: 'chat' | 'schedule' | 'terminal' | 'browser' | 'notes'
  floatShortcut: boolean
  toggleAssistant: () => void
  keybindingsOpen: boolean
  setKeybindingsOpen: (v: boolean) => void
  settingsOpen: boolean
  setSettingsOpen: (v: boolean) => void
  settingsTab: SettingsTab
  openSettings: (tab?: SettingsTab) => void
  // The entire left sidebar (workspaces + explorer + usage). ⌘B toggles this.
  showSidebar: boolean
  toggleSidebar: () => void
  // True only while ⌘ (Meta) is held — used to peek the workspace ⌘N hints.
  metaHeld: boolean
  setMetaHeld: (v: boolean) => void
  palette: PaletteMode
  setPalette: (v: PaletteMode) => void
  // Quick-panel dialog (new terminal / panels / view actions), keyboard-driven.
  quickPanel: boolean
  // When set, the picker opens as a SPLIT: the chosen panel is placed beside the
  // active one in this direction (⌘D / ⌘⇧D). null = normal open.
  quickSplitDir: 'right' | 'below' | null
  setQuickPanel: (v: boolean, splitDir?: 'right' | 'below' | null) => void
  // Workspace awaiting an agent to be launched (send-to-LLM with none running).
  // The "tie panes into a team" dialog: for which workspace, the pane it was
  // opened from (it leads), or the team more panes are being put on.
  teamBind: { ws: string; lead?: string; group?: string } | null
  setTeamBind: (v: { ws: string; lead?: string; group?: string } | null) => void
  agentPicker: string | null
  setAgentPicker: (v: string | null) => void
}

export const useUI = create<UIState>((set) => ({
  assistantOpen: false,
  floatCollapsed: false,
  floatTab: 'chat',
  floatShortcut: false,
  toggleAssistant: () => set((s) => ({ assistantOpen: !s.assistantOpen, floatCollapsed: s.assistantOpen, quickPanel: false, palette: null, agentPicker: null })),
  keybindingsOpen: false,
  setKeybindingsOpen: (v) => set({ keybindingsOpen: v }),
  settingsOpen: false,
  setSettingsOpen: (v) => set({ settingsOpen: v }),
  settingsTab: 'general',
  openSettings: (tab = 'general') => set({ settingsOpen: true, settingsTab: tab }),
  showSidebar: true,
  toggleSidebar: () => set((s) => ({ showSidebar: !s.showSidebar })),
  metaHeld: false,
  setMetaHeld: (v) => set((s) => (s.metaHeld === v ? s : { metaHeld: v })),
  // The three keyboard-driven overlays (palette / quick-panel / agent-picker) are
  // mutually exclusive: opening one closes the others so two can't render stacked
  // and fight over focus/keys.
  palette: null,
  setPalette: (v) => set(v ? { palette: v, quickPanel: false, agentPicker: null } : { palette: null }),
  quickPanel: false,
  quickSplitDir: null,
  setQuickPanel: (v, splitDir = null) =>
    set(
      v
        ? { quickPanel: true, quickSplitDir: splitDir, palette: null, agentPicker: null }
        : { quickPanel: false, quickSplitDir: null }
    ),
  teamBind: null,
  setTeamBind: (v) => set(v ? { teamBind: v, palette: null, quickPanel: false, agentPicker: null } : { teamBind: null }),
  agentPicker: null,
  setAgentPicker: (v) => set(v ? { agentPicker: v, palette: null, quickPanel: false } : { agentPicker: null })
}))
