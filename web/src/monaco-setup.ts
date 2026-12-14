// Wire Monaco's web workers through Vite so intellisense runs locally (no CDN).
import * as monaco from 'monaco-editor'
import { loader } from '@monaco-editor/react'
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker'
import cssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker'
import htmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker'
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker'

self.MonacoEnvironment = {
  getWorker(_workerId: string, label: string): Worker {
    switch (label) {
      case 'json':
        return new jsonWorker()
      case 'css':
      case 'scss':
      case 'less':
        return new cssWorker()
      case 'html':
      case 'handlebars':
      case 'razor':
        return new htmlWorker()
      case 'typescript':
      case 'javascript':
        return new tsWorker()
      default:
        return new editorWorker()
    }
  }
}

// The macOS Edit menu gets these shortcuts before WebKit sends a keydown.
monaco.editor.onDidCreateEditor((editor) => {
  const host = editor.getContainerDomNode()
  const handle = (event: Event): void => {
    if (!editor.hasTextFocus()) return
    const command = (event as CustomEvent<string>).detail
    if (!['undo', 'redo', 'selectAll'].includes(command)) return
    event.preventDefault()
    editor.trigger('menu', command === 'selectAll' ? 'editor.action.selectAll' : command, null)
  }
  host.addEventListener('riven-edit-command', handle)
  editor.onDidDispose(() => host.removeEventListener('riven-edit-command', handle))
})

// Use the bundled monaco instead of fetching from a CDN.
loader.config({ monaco })
