import { describe, expect, it } from 'vitest'
import { reconcileShown, revealCount } from './textDrain'

describe('revealCount', () => {
  it('reveals nothing from an empty buffer', () => {
    expect(revealCount('', 16, 0.12)).toBe(0)
  })

  it('reveals at least one character even when the rate is tiny', () => {
    expect(revealCount('abc', 8, 0.0001)).toBe(1)
  })

  it('never reveals more than the buffer holds', () => {
    expect(revealCount('hi', 50, 5)).toBe(2)
  })

  it('scales with frame gap and rate', () => {
    // 0.1 chars/ms * 20ms * 1.05 = 2.1 -> 2
    expect(revealCount('x'.repeat(100), 20, 0.1)).toBe(2)
  })

  it('drains a large backlog proportionally faster', () => {
    const buf = 'x'.repeat(1200)
    expect(revealCount(buf, 16, 0.12)).toBe(100) // ceil(1200 / 12)
  })

  it('breaks after a nearby space so words do not split', () => {
    const buf = 'hello world again'
    // n = round(0.1 * 16 * 1.05) = 2 -> next space at index 5 is 3 away (<= 12): reveal "hello "
    expect(revealCount(buf, 16, 0.1)).toBe(6)
  })
})

describe('reconcileShown', () => {
  it('does not retype a suffix after Markdown emphasis or terminal spacing changes', () => {
    const shown = '한글 문장의 앞부분은 그대로 두고 마지막을 강조합니다.'
    const final = '한글 문장의 앞부분은 그대로 두고 **마지막**을 강조합니다.'
    expect(reconcileShown(shown, final, true)).toBe(final)
    expect(reconcileShown('• [file] (https://example.com)', '[file](https://example.com)', true)).toBe('[file](https://example.com)')
    expect(reconcileShown(shown, final, false).length).toBeGreaterThanOrEqual(shown.length)
  })

  it('preserves the visible text across formatting while leaving unseen paragraphs to stream', () => {
    const first = '**결과**는 `ok`입니다.'
    const visible = reconcileShown('결과는 ok입니다.', first + '\n\n추가 내용', true)
    expect(visible.trimEnd()).toBe(first)
  })

  it('keeps incremental append and avoids splitting an emoji on a rewrite', () => {
    expect(reconcileShown('hello', 'hello world', true)).toBe('hello')
    expect(reconcileShown('ab', 'a😀 ok', false)).toBe('a😀')
  })
})
