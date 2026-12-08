import { describe, expect, it, vi } from 'vitest'
import { useConfirmDialog } from './confirmDialog'

describe('confirmDialog store', () => {
  it('resolves the chosen option and removes the request', () => {
    const resolve = vi.fn()
    useConfirmDialog.getState().ask({ title: 't', body: 'SQL', options: ['실행', '취소'], resolve })
    const id = useConfirmDialog.getState().pending.at(-1)!.id
    useConfirmDialog.getState().answer(id, '실행')
    expect(resolve).toHaveBeenCalledWith('실행')
    expect(useConfirmDialog.getState().pending.some((p) => p.id === id)).toBe(false)
  })

  it('answering an unknown id does nothing', () => {
    const before = useConfirmDialog.getState().pending.length
    useConfirmDialog.getState().answer('nope', '실행')
    expect(useConfirmDialog.getState().pending.length).toBe(before)
  })

  it('takes down the dialog of a call that is gone, unanswered', () => {
    const resolve = vi.fn()
    const id = useConfirmDialog.getState().ask({ title: 't', body: 'b', options: ['허용', '거부'], resolve })
    useConfirmDialog.getState().drop(id)
    expect(useConfirmDialog.getState().pending.some((p) => p.id === id)).toBe(false)
    expect(resolve).not.toHaveBeenCalled()
  })
})
