import { useEffect, useState, useRef, useCallback, type MouseEvent as ReactMouseEvent } from 'react'
import type { DirEntry } from '../../../../web/src/api'
import { useSession, pathOf, rootsOfWid, workspaceName } from '../../state/session'
import { lastTwo } from '../../lib/rootLabel'
import { useTree } from '../../state/tree'
import { useAgentEdits } from '../../state/agentEdits'
import { useGitStatus, GIT_BADGE } from '../../state/gitStatus'
import { useSelection } from '../../state/selection'
import { planMove } from '../../lib/movePlan'
import { useExplorerReveal } from '../../state/explorerReveal'
import { contextBus } from '../../bridge/contextBus'
import { closeDocument } from '../../lsp/client'
import { ensureEditor } from '../registry'
import ContextMenu, { type MenuItem } from '../../components/ContextMenu'
import { FilePlus, FolderPlus, RefreshCw, ChevronsDownUp } from 'lucide-react'
import InputModal from '../../components/InputModal'
import { FileIcon } from '../../components/FileIcon'
import { useT } from '../../i18n'
import { useClearDropOnDragEnd, useClearDropWhenDragQuiet, dragLeftElement } from '../../lib/dropHighlight'

const dirname = (p: string): string => p.slice(0, p.lastIndexOf('/')) || '/'
const join = (dir: string, name: string): string => `${dir}/${name}`

/* ---- drop from Finder ------------------------------------------------------ */
// Does this drag carry OS files? Chromium exposes only the KINDS during dragover
// (never the paths), so the decision to accept has to be made from `types`.
function hasOsFiles(e: React.DragEvent): boolean {
  return Array.from(e.dataTransfer.types).includes('Files')
}

/* ---- move within the explorer ---------------------------------------------- */
// A drag that started on a row of THIS tree. It needs its own mime: `text/plain`
// alone would also match a text selection dragged in from anywhere, and 'Files'
// is what Finder sets — the two mean different things here (copy in vs move
// within), so they must be distinguishable during dragover, where only the
// types are readable.
const RIVEN_PATHS = 'application/x-riven-paths'

function hasRivenPaths(e: React.DragEvent): boolean {
  return Array.from(e.dataTransfer.types).includes(RIVEN_PATHS)
}

function readRivenPaths(e: React.DragEvent): string[] {
  try {
    const raw = e.dataTransfer.getData(RIVEN_PATHS)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string') : []
  } catch {
    return []
  }
}

// Copy whatever Finder dropped into `dir`, then refresh that directory so the
// new entries appear. Returns the paths written.
async function importDrop(e: React.DragEvent, dir: string): Promise<string[]> {
  const sources = Array.from(e.dataTransfer.files)
    .map((f) => window.api.pathForFile(f))
    .filter(Boolean)
  if (sources.length === 0) return []
  const { copied, errors } = await window.api.workspace.importPaths(dir, sources)
  useTree.getState().bump(dir)
  if (errors.length) window.alert(errors.join('\n'))
  return copied
}

type Menu = { x: number; y: number; entry: DirEntry | null }
type Edit =
  | { kind: 'new-file' | 'new-folder'; dir: string }
  | { kind: 'rename'; target: DirEntry }
  | null

/* ---- icons ---------------------------------------------------------------- */
function Chevron({ open }: { open: boolean }): JSX.Element {
  return (
    <svg className={`ex-chevron${open ? ' open' : ''}`} width="16" height="16" viewBox="0 0 16 16">
      <path fill="currentColor" d="M5.7 3.3L10.4 8l-4.7 4.7-.7-.7L8.9 8 5 4z" />
    </svg>
  )
}
// Consistent lucide icons (the app's icon set) instead of hand-drawn SVG paths.
function ActionIcon({ type }: { type: 'new-file' | 'new-folder' | 'refresh' | 'collapse' }): JSX.Element {
  const size = 14
  if (type === 'new-file') return <FilePlus size={size} />
  if (type === 'new-folder') return <FolderPlus size={size} />
  if (type === 'refresh') return <RefreshCw size={size} />
  return <ChevronsDownUp size={size} />
}

/* ---- tree node ----------------------------------------------------------- */
function TreeNode({
  entry,
  depth,
  onMenu,
  onMove,
  onNew
}: {
  entry: DirEntry
  depth: number
  onMenu: (e: ReactMouseEvent, entry: DirEntry) => void
  // Move rows dropped onto this one. Owned by the panel (it holds the session +
  // tree stores); the row only knows where the drop landed.
  onMove: (sources: string[], destDir: string) => Promise<boolean>
  onNew: (kind: 'new-file' | 'new-folder', dir: string) => void
}): JSX.Element {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const [children, setChildren] = useState<DirEntry[] | null>(null)
  const [dropTarget, setDropTarget] = useState(false)
  const clearDropTarget = useCallback(() => setDropTarget(false), [])
  useClearDropOnDragEnd(clearDropTarget)
  const dropStillOver = useClearDropWhenDragQuiet(clearDropTarget)
  const rowRef = useRef<HTMLDivElement>(null)
  const revealTarget = useExplorerReveal((s) => s.target)
  const activePath = useSession((s) =>
    s.activeWorkspace ? (s.sessions[s.activeWorkspace]?.activePath ?? null) : null
  )
  const openFile = useSession((s) => s.openFile)
  const version = useTree((s) => s.versions[entry.path] ?? 0)
  const collapseToken = useTree((s) => s.collapseToken)
  const edited = useAgentEdits((s) => entry.path in s.edits)
  const gitCat = useGitStatus((s) => (entry.isDirectory ? s.dirs[entry.path] : s.files[entry.path]))
  const isSelected = useSelection((s) => s.selected.includes(entry.path))
  const single = useSelection((s) => s.single)
  const toggleSel = useSelection((s) => s.toggle)
  const setRange = useSelection((s) => s.setRange)

  const load = useCallback(async () => {
    setChildren(await window.api.workspace.readDir(entry.path))
  }, [entry.path])
  // The refresh button re-reads every folder that has been opened, not just the
  // top level: it used to reload the root alone, so whatever changed inside an
  // expanded folder stayed as it was however many times it was pressed.
  const refreshToken = useTree((s) => s.refreshToken)
  const seenToken = useRef(refreshToken)
  useEffect(() => {
    if (seenToken.current === refreshToken) return
    seenToken.current = refreshToken
    if (children !== null) void load()
  }, [refreshToken, children, load])

  const toggle = useCallback(
    async (e: ReactMouseEvent) => {
      // ⇧+click selects the visible range between the anchor and this row. Read
      // the rendered rows in document order (only visible/expanded ones, like
      // NSOutlineView) so the range spans exactly what the user sees.
      const anchor = useSelection.getState().anchor
      if (e.shiftKey && anchor) {
        const scroll = rowRef.current?.closest('.tree-scroll')
        const paths = scroll
          ? Array.from(scroll.querySelectorAll<HTMLElement>('.ex-row[data-path]')).map(
              (el) => el.dataset.path as string
            )
          : []
        const a = paths.indexOf(anchor)
        const b = paths.indexOf(entry.path)
        if (a !== -1 && b !== -1) {
          const [lo, hi] = a < b ? [a, b] : [b, a]
          setRange(paths.slice(lo, hi + 1))
          return
        }
      }
      // ⌘/Ctrl+click a file toggles it in the multi-selection.
      if (!entry.isDirectory && (e.metaKey || e.ctrlKey)) {
        toggleSel(entry.path)
        return
      }
      if (entry.isDirectory) {
        if (!expanded && children === null) await load()
        setExpanded((x) => !x)
      } else {
        openFile(entry.path)
        ensureEditor()
        single(entry.path)
      }
    },
    [entry, expanded, children, load, openFile, single, toggleSel, setRange]
  )

  useEffect(() => {
    if (entry.isDirectory && expanded) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version])

  useEffect(() => {
    if (collapseToken > 0) setExpanded(false)
  }, [collapseToken])

  // Reveal: auto-expand folders on the path to the target file; scroll it in view.
  useEffect(() => {
    if (!revealTarget) return
    if (entry.isDirectory) {
      if (revealTarget.startsWith(entry.path + '/') && !expanded) {
        void (async () => {
          if (children === null) await load()
          setExpanded(true)
        })()
      }
    } else if (revealTarget === entry.path) {
      rowRef.current?.scrollIntoView({ block: 'nearest' })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealTarget, entry.path, entry.isDirectory])

  return (
    <div>
      <div
        ref={rowRef}
        data-path={entry.path}
        className={`ex-row${activePath === entry.path ? ' active' : ''}${isSelected ? ' selected' : ''}${edited ? ' edited' : ''}${dropTarget ? ' drop-target' : ''}${gitCat ? ' git-' + gitCat : ''}`}
        onClick={toggle}
        onContextMenu={(e) => onMenu(e, entry)}
        draggable
        onDragStart={(e) => {
          // Dragging a row that is part of the multi-selection takes the whole
          // selection (Finder's rule, and the one delete already follows).
          const sel = useSelection.getState().selected
          const paths = sel.includes(entry.path) && sel.length > 1 ? sel : [entry.path]
          e.dataTransfer.setData(RIVEN_PATHS, JSON.stringify(paths))
          // text/plain stays for dropping onto the chat to attach the path.
          e.dataTransfer.setData('text/plain', paths.join('\n'))
          e.dataTransfer.effectAllowed = 'copyMove'
        }}
        // A row accepts two different drags: files from Finder are COPIED in,
        // rows from this tree are MOVED. Either way the destination is the
        // folder itself, or the parent of a file.
        onDragOver={(e) => {
          const internal = hasRivenPaths(e)
          if (!internal && !hasOsFiles(e)) return
          e.preventDefault()
          e.stopPropagation()
          e.dataTransfer.dropEffect = internal ? 'move' : 'copy'
          if (!dropTarget) setDropTarget(true)
          dropStillOver()
        }}
        onDragLeave={() => setDropTarget(false)}
        onDrop={(e) => {
          const internal = hasRivenPaths(e)
          if (!internal && !hasOsFiles(e)) return
          e.preventDefault()
          e.stopPropagation()
          setDropTarget(false)
          const dir = entry.isDirectory ? entry.path : dirname(entry.path)
          if (internal) {
            void onMove(readRivenPaths(e), dir).then((moved) => {
              if (moved && entry.isDirectory && !expanded) setExpanded(true)
            })
            return
          }
          void importDrop(e, dir).then((copied) => {
            // Expand the folder we just filled, so the result is visible.
            if (copied.length && entry.isDirectory && !expanded) setExpanded(true)
          })
        }}
      >
        {Array.from({ length: depth }).map((_, i) => (
          <span key={i} className="ex-guide" />
        ))}
        <span className="ex-twist">{entry.isDirectory ? <Chevron open={expanded} /> : null}</span>
        <span
          className="ex-icon"
          style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
        >
          <FileIcon name={entry.name} dir={entry.isDirectory} open={expanded} />
        </span>
        <span className="ex-label">{entry.name}</span>
        {edited && <span className="ex-edit-dot" title={t('explorer.agentEdited')}>●</span>}
        {gitCat && !entry.isDirectory && <span className="ex-git-badge">{GIT_BADGE[gitCat]}</span>}
        {entry.isDirectory && (
          <span className="ex-row-actions">
            <button
              title={t('explorer.newFile')}
              onClick={(e) => {
                e.stopPropagation()
                onNew('new-file', entry.path)
              }}
            >
              <ActionIcon type="new-file" />
            </button>
            <button
              title={t('explorer.newFolder')}
              onClick={(e) => {
                e.stopPropagation()
                onNew('new-folder', entry.path)
              }}
            >
              <ActionIcon type="new-folder" />
            </button>
          </span>
        )}
      </div>
      {expanded &&
        children?.map((child) => (
          <TreeNode
            key={child.path}
            entry={child}
            depth={depth + 1}
            onMenu={onMenu}
            onMove={onMove}
            onNew={onNew}
          />
        ))}
    </div>
  )
}

/* ---- panel --------------------------------------------------------------- */
export default function ExplorerPanel({
  workspace,
  params
}: {
  workspace: string
  params?: { root?: string }
}): JSX.Element {
  const t = useT()
  const [roots, setRoots] = useState<DirEntry[]>([])
  const [menu, setMenu] = useState<Menu | null>(null)
  const [edit, setEdit] = useState<Edit>(null)
  const [rootDrop, setRootDrop] = useState(false)
  const clearRootDrop = useCallback(() => setRootDrop(false), [])
  useClearDropOnDragEnd(clearRootDrop)
  const rootDropStillOver = useClearDropWhenDragQuiet(clearRootDrop)
  const bump = useTree((s) => s.bump)
  const collapseAll = useTree((s) => s.collapseAll)
  // Keyed by the folder's PATH, as every event is: `workspace` is the
  // workspace id, which is the path plus a suffix when a folder is open twice —
  // then nothing that happened on disk ever reached the top level.
  // The folder this panel works in: the root it was opened in, or the workspace's own.
  const root = params?.root ?? pathOf(workspace)
  // Several roots: each is its own top-level folder in this tree, so one explorer
  // browses the whole group, and every root's contents sit under its name.
  const sessions = useSession((s) => s.sessions)
  const wsRoots = params?.root ? [params.root] : rootsOfWid(workspace, sessions)
  const multi = !params?.root && wsRoots.length > 1
  const wsName = useSession((s) => workspaceName(workspace, s.names))
  const rootsKey = wsRoots.join('\n')
  // With many roots the tree can be narrowed to one of them; "all" lists each root folded.
  const [onlyRoot, setOnlyRoot] = useState<string | null>(null)
  const shownRoots = multi && onlyRoot && wsRoots.includes(onlyRoot) ? [onlyRoot] : wsRoots
  const rootVersion = useTree((s) => s.versions[root] ?? 0)
  const refreshToken = useTree((s) => s.refreshToken)
  const refreshAll = useTree((s) => s.refreshAll)
  const openFile = useSession((s) => s.openFile)
  const closeTab = useSession((s) => s.closeTab)
  const activeWorkspace = useSession((s) => s.activeWorkspace)
  const selection = useSelection((s) => s.selected)
  const clearSelection = useSelection((s) => s.clear)
  const activePath = useSession((s) => s.sessions[workspace]?.activePath ?? null)
  const reveal = useExplorerReveal((s) => s.reveal)
  const refreshGit = useGitStatus((s) => s.refresh)
  const gitTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const scheduleGit = useCallback(() => {
    if (workspace !== activeWorkspace) return
    if (gitTimer.current) clearTimeout(gitTimer.current)
    gitTimer.current = setTimeout(() => void refreshGit(pathOf(workspace)), 300)
  }, [workspace, activeWorkspace, refreshGit])

  // Keep the tree in sync with the open file: reveal it (expand ancestors, scroll).
  useEffect(() => {
    if (activePath && workspace === activeWorkspace) reveal(activePath)
  }, [activePath, workspace, activeWorkspace, reveal])

  // Working-tree decorations: refresh on activation, on git HEAD/index changes,
  // and (debounced) whenever files change on disk.
  useEffect(() => {
    if (workspace === activeWorkspace) void refreshGit(pathOf(workspace))
  }, [workspace, activeWorkspace, rootVersion, refreshGit])
  useEffect(() => window.api.git.onChanged(() => scheduleGit()), [scheduleGit])

  useEffect(() => {
    let live = true
    if (multi) {
      // Each root is a top-level folder; its children load when it is opened.
      const tops: DirEntry[] = shownRoots.map((p) => ({ name: lastTwo(p), path: p, isDirectory: true }))
      setRoots(tops)
    } else {
      window.api.workspace.readDir(root).then((list) => live && setRoots(list))
    }
    return () => {
      live = false
    }
  }, [root, rootsKey, multi, shownRoots.join('\n'), rootVersion, refreshToken])

  useEffect(() => {
    return window.api.bridge.onFsChanged(({ type, path }) => {
      if (workspace !== activeWorkspace) return
      if (type === 'add' || type === 'unlink' || type === 'addDir' || type === 'unlinkDir') bump(dirname(path))
      scheduleGit()
    })
  }, [workspace, activeWorkspace, bump, scheduleGit])

  const openMenu = useCallback((e: ReactMouseEvent, entry: DirEntry | null) => {
    e.preventDefault()
    e.stopPropagation()
    setMenu({ x: e.clientX, y: e.clientY, entry })
  }, [])

  const onNew = useCallback((kind: 'new-file' | 'new-folder', dir: string) => setEdit({ kind, dir }), [])

  const targetDir = (entry: DirEntry | null): string =>
    entry ? (entry.isDirectory ? entry.path : dirname(entry.path)) : root

  const rel = (p: string): string => (p.startsWith(root) ? p.slice(root.length + 1) : p)

  const sendMentions = (paths: string[]): void => {
    contextBus.sendText(workspace, '\n' + paths.map((p) => '@' + rel(p)).join(' ') + ' ')
  }
  const sendContents = async (paths: string[]): Promise<void> => {
    const parts: string[] = []
    for (const p of paths) {
      const content = await window.api.workspace.readFile(p).catch(() => null)
      if (content != null) parts.push(`[파일 ${rel(p)}]\n\`\`\`\n${content}\n\`\`\``)
    }
    if (parts.length) contextBus.sendText(workspace, '\n' + parts.join('\n\n') + '\n')
  }

  // Files to send: the multi-selection if the clicked file is part of it, else just this file.
  const sendTargets = (entry: DirEntry | null): string[] => {
    if (!entry || entry.isDirectory) return selection.length ? selection : []
    return selection.includes(entry.path) && selection.length > 1 ? selection : [entry.path]
  }

  const menuItems = (entry: DirEntry | null): MenuItem[] => {
    const dir = targetDir(entry)
    const items: MenuItem[] = [
      { label: t('explorer.newFile'), onClick: () => setEdit({ kind: 'new-file', dir }) },
      { label: t('explorer.newFolder'), onClick: () => setEdit({ kind: 'new-folder', dir }) }
    ]
    const targets = sendTargets(entry)
    if (targets.length) {
      const n = targets.length
      items.push(
        { label: '', onClick: () => {}, separator: true },
        { label: t('explorer.mentionInTerminal', { n }), onClick: () => sendMentions(targets) },
        { label: t('explorer.sendToTerminal', { n }), onClick: () => sendContents(targets) }
      )
    }
    if (entry) {
      items.push(
        { label: '', onClick: () => {}, separator: true },
        { label: t('explorer.rename'), onClick: () => setEdit({ kind: 'rename', target: entry }) },
        { label: t('explorer.copyPath'), onClick: () => void navigator.clipboard.writeText(entry.path) },
        { label: t('explorer.delete'), danger: true, onClick: () => doDelete(entry) },
        { label: '', onClick: () => {}, separator: true },
        { label: t('explorer.revealInFinder'), onClick: () => window.api.workspace.reveal(entry.path) }
      )
    }
    return items
  }

  const deletePaths = async (targets: string[], name?: string): Promise<void> => {
    if (!targets.length) return
    const ok =
      targets.length > 1
        ? window.confirm(t('explorer.deleteConfirmN', { n: targets.length }))
        : window.confirm(
            t('explorer.deleteConfirm', { name: name ?? targets[0].split('/').pop() ?? targets[0] })
          )
    if (!ok) return
    const dirs = new Set<string>()
    for (const p of targets) {
      await window.api.workspace.delete(p)
      closeTab(p) // no-op for a path that isn't an open tab (dirs included)
      closeDocument(p)
      dirs.add(dirname(p))
    }
    for (const d of dirs) bump(d)
    clearSelection()
  }

  // Move dropped rows into `destDir`. Returns whether anything actually moved.
  //
  // The rules live in planMove (pure, tested) because this is where a mistake
  // costs data: fs.rename overwrites silently, and a folder dropped into its own
  // subtree detaches everything under it. Anything refused is reported rather
  // than worked around — renaming the user's file to "x (2).ts" is a guess, and
  // replacing one they forgot about is worse.
  const movePaths = async (sources: string[], destDir: string): Promise<boolean> => {
    if (sources.length === 0) return false
    const existing = await window.api.workspace.readDir(destDir).catch(() => [])
    const plan = planMove(sources, destDir, existing.map((c) => c.name))
    const openTabs = useSession.getState().sessions[workspace]?.openTabs ?? []
    const dirs = new Set<string>([destDir])
    for (const { from, to } of plan.moves) {
      try {
        await window.api.workspace.rename(from, to)
      } catch (err) {
        plan.skipped.push({ path: from, reason: 'name-taken' })
        console.error('[explorer] move failed', from, err)
        continue
      }
      dirs.add(dirname(from))
      // Follow the file in the editor, but only if it was actually open —
      // openFile() on a path nobody had open would pop up a new tab.
      if (openTabs.includes(from)) {
        closeTab(from)
        closeDocument(from)
        openFile(to)
      } else {
        closeDocument(from)
      }
    }
    for (const d of dirs) bump(d)
    if (plan.moves.length) clearSelection()
    const refused = plan.skipped.filter((sk) => sk.reason !== 'already-there')
    if (refused.length) {
      window.alert(
        refused
          .map((sk) =>
            sk.reason === 'into-itself'
              ? t('explorer.moveIntoItself', { name: sk.path.slice(sk.path.lastIndexOf('/') + 1) })
              : t('explorer.moveNameTaken', { name: sk.path.slice(sk.path.lastIndexOf('/') + 1) })
          )
          .join('\n')
      )
    }
    return plan.moves.length > 0
  }

  // Delete the whole selection when the right-clicked row is part of it (Finder
  // rule), otherwise just that one entry.
  const doDelete = (entry: DirEntry): Promise<void> =>
    deletePaths(
      selection.includes(entry.path) && selection.length > 1 ? selection : [entry.path],
      entry.name
    )

  const submitEdit = async (name: string): Promise<void> => {
    if (!edit) return
    if (edit.kind === 'new-file') {
      const p = join(edit.dir, name)
      await window.api.workspace.createFile(p)
      bump(edit.dir)
      openFile(p)
      ensureEditor()
    } else if (edit.kind === 'new-folder') {
      await window.api.workspace.createFolder(join(edit.dir, name))
      bump(edit.dir)
    } else if (edit.kind === 'rename') {
      const dir = dirname(edit.target.path)
      const newPath = join(dir, name)
      await window.api.workspace.rename(edit.target.path, newPath)
      if (!edit.target.isDirectory) {
        closeTab(edit.target.path)
        closeDocument(edit.target.path)
        openFile(newPath)
      }
      bump(dir)
    }
    setEdit(null)
  }

  return (
    <div className="explorer-panel" onContextMenu={(e) => openMenu(e, null)}>
      <div className="ex-header">
        <span className="ex-title">{multi ? wsName : root.split('/').pop()}</span>
        <span className="ex-header-actions">
          <button title={t('explorer.newFile')} onClick={() => onNew('new-file', root)}>
            <ActionIcon type="new-file" />
          </button>
          <button title={t('explorer.newFolder')} onClick={() => onNew('new-folder', root)}>
            <ActionIcon type="new-folder" />
          </button>
          <button title={t('common.refresh')} onClick={() => refreshAll()}>
            <ActionIcon type="refresh" />
          </button>
          <button title={t('explorer.collapseAll')} onClick={collapseAll}>
            <ActionIcon type="collapse" />
          </button>
        </span>
      </div>
      {multi && (
        // Which roots the tree shows: all of them folded, or one. A row of pills under
        // the header, the way the sidebar's root filters read.
        <div className="ex-roots" role="group" aria-label={t('explorer.rootFilter')}>
          <button
            className="ex-root-pill"
            aria-pressed={!onlyRoot || !wsRoots.includes(onlyRoot)}
            onClick={() => setOnlyRoot(null)}
          >
            {t('explorer.allRoots', { n: wsRoots.length })}
          </button>
          {wsRoots.map((r) => (
            <button
              key={r}
              className="ex-root-pill"
              title={r}
              aria-pressed={onlyRoot === r}
              onClick={() => setOnlyRoot(r)}
            >
              {lastTwo(r)}
            </button>
          ))}
        </div>
      )}
      <div
        className={`tree-scroll${rootDrop ? ' drop-target' : ''}`}
        tabIndex={0}
        // Files dropped on empty space below the tree land in the workspace root.
        // Rows stopPropagation, so this only ever sees drops that missed one.
        onDragOver={(e) => {
          const internal = hasRivenPaths(e)
          if (!internal && !hasOsFiles(e)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = internal ? 'move' : 'copy'
          if (!rootDrop) setRootDrop(true)
          rootDropStillOver()
        }}
        onDragLeave={(e) => {
          if (dragLeftElement(e)) setRootDrop(false)
        }}
        onDrop={(e) => {
          const internal = hasRivenPaths(e)
          if (!internal && !hasOsFiles(e)) return
          e.preventDefault()
          setRootDrop(false)
          // Dropping on the empty space below the tree moves back to the root.
          if (internal) void movePaths(readRivenPaths(e), root)
          else void importDrop(e, root)
        }}
        onKeyDown={(e) => {
          // Delete / ⌘⌫ removes the current selection (the tree holds focus after
          // a row click). Confirmed in deletePaths.
          if ((e.key === 'Delete' || e.key === 'Backspace') && selection.length) {
            e.preventDefault()
            void deletePaths(selection)
          }
        }}
      >
        {roots.map((entry) => (
          <TreeNode
            key={entry.path}
            entry={entry}
            depth={0}
            onMenu={openMenu}
            onMove={movePaths}
            onNew={onNew}
          />
        ))}
      </div>

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.entry)} onClose={() => setMenu(null)} />
      )}
      {edit && (
        <InputModal
          title={
            edit.kind === 'new-file'
              ? t('explorer.newFileName')
              : edit.kind === 'new-folder'
                ? t('explorer.newFolderName')
                : t('explorer.rename')
          }
          initial={edit.kind === 'rename' ? edit.target.name : ''}
          placeholder={t('explorer.namePlaceholder')}
          onSubmit={submitEdit}
          onCancel={() => setEdit(null)}
        />
      )}
    </div>
  )
}
