import { describe, expect, it } from 'vitest'
import {
  browserUrl,
  pageCall,
  pageCapture,
  pageClick,
  pageFill,
  pageLogs,
  pageOutline,
  pageScroll,
  panelKind
} from './browserPage'

describe('browserUrl', () => {
  it('gives a bare host http://', () => {
    expect(browserUrl('localhost:3000/x')).toBe('http://localhost:3000/x')
    expect(browserUrl(' example.com ')).toBe('http://example.com')
    expect(browserUrl('127.0.0.1:5173')).toBe('http://127.0.0.1:5173')
  })
  it('leaves an address that names a scheme', () => {
    for (const u of ['https://a.b/c', 'HTTP://a.b', 'about:blank', 'file:///tmp/a.html'])
      expect(browserUrl(u)).toBe(u)
  })
})

describe('panelKind', () => {
  it('is the kind riven_open_panel takes', () => {
    expect(panelKind('chat-8f5c2807-5a60-4392-8ed0-13d4115b42c3')).toBe('chat')
    expect(panelKind('clichat-1')).toBe('chat')
    expect(panelKind('term-25')).toBe('terminal')
    expect(panelKind('git-28')).toBe('git')
    expect(panelKind('preview')).toBe('preview')
  })
})

// The page-side functions travel as source. Run that source against a stand-in
// page: it has to work with nothing but what the page itself provides.
describe('page functions as source', () => {
  const run = (code: string, el: unknown): unknown =>
    new Function('document', 'window', `return ${code}`)({ querySelector: () => el }, {})

  it('reports a selector that matches nothing', () => {
    expect(run(pageCall(pageClick, '#nope'), null)).toBe('(no match)')
    expect(run(pageCall(pageFill, '#nope', 'v', false), null)).toBe('(no match)')
  })
  it('says when a ref is from an outline that is gone', () => {
    expect(run(pageCall(pageClick, '@e3'), null)).toBe('(stale ref: read the outline again)')
    expect(run(pageCall(pageFill, '@e3', 'v', false), null)).toBe('(stale ref: read the outline again)')
    expect(run(pageCall(pageScroll, '@e3', null), null)).toBe('(stale ref: read the outline again)')
  })
  it('reads no logs before the recorder is installed', () => {
    expect(run(pageCall(pageLogs, 'console', '', false), null)).toBe('(off)')
  })
  it('stands alone as source', () => {
    for (const code of [pageCall(pageOutline, '', 400), pageCall(pageCapture), pageCall(pageLogs, 'network', 'x', true)])
      expect(() => new Function(`return ${code}`)).not.toThrow()
  })
  it('quotes its arguments', () => {
    const code = pageCall(pageFill, 'a[title="x\'y"]', 'line1\nline2 `${z}`', true)
    expect(() => new Function(`return ${code}`)).not.toThrow()
    expect(code).toContain('"line1\\nline2 `${z}`"')
  })
})
