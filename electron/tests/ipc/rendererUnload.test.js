import { describe, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'

import { onRendererUnload } from '../../src/utils/ipc-utils'

describe('onRendererUnload', () => {
  test('ignores in-place and subframe navigations', () => {
    const owner = new EventEmitter()
    let calls = 0
    onRendererUnload(owner, () => {
      calls++
    })

    owner.emit(
      'did-start-navigation',
      {},
      'http://localhost/project/p1?chat=s1',
      true,
      true,
    )
    owner.emit(
      'did-start-navigation',
      {},
      'http://localhost/subframe',
      false,
      false,
    )

    expect(calls).toBe(0)
  })

  test('fires on cross-document main-frame navigation, crash, and destruction', () => {
    const owner = new EventEmitter()
    let calls = 0
    onRendererUnload(owner, () => {
      calls++
    })

    owner.emit(
      'did-start-navigation',
      {},
      'http://localhost/project/p1',
      false,
      true,
    )
    owner.emit('render-process-gone', {}, { reason: 'crashed' })
    owner.emit('destroyed')
    owner.emit('destroyed')

    expect(calls).toBe(3)
  })
})
