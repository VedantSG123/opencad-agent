import { expect, test } from 'bun:test'

import { sandboxFunction } from '../../src/workers/replicad/vm'

// Frames as V8 wrote them for code run through `runFunctionWithContext`.
const stack = (...frames) =>
  ['Error', ...frames.map((frame) => `    at ${frame}`)].join('\n')
const replicadFrame = 'BRepAlgoAPI_Cut_3 (replicad.js:4410:21)'

test('names the function the innermost sandbox frame is in', () => {
  expect(
    sandboxFunction(
      stack(
        replicadFrame,
        'holeRow (opencad-model.js:19:45)',
        'main (opencad-model.js:7:3)',
      ),
    ),
  ).toBe('holeRow')
})

test('keeps a class name and drops what V8 adds around a name', () => {
  const nameIn = (frame) => sandboxFunction(stack(replicadFrame, frame))
  expect(nameIn('Bracket.build (opencad-model.js:14:36)')).toBe('Bracket.build')
  expect(nameIn('Object.part (opencad-model.js:12:37)')).toBe('part')
  expect(nameIn('new Bracket (opencad-model.js:14:20)')).toBe('Bracket')
  expect(nameIn('async main (opencad-model.js:7:3)')).toBe('main')
})

test('gives no name for top-level code or an anonymous function', () => {
  const nameIn = (frame) => sandboxFunction(stack(replicadFrame, frame))
  expect(nameIn('eval (opencad-model.js:5:1)')).toBeUndefined()
  expect(nameIn('anonymous (opencad-model.js:5:5)')).toBeUndefined()
  expect(nameIn('Object.<anonymous> (opencad-model.js:5:5)')).toBeUndefined()
  expect(nameIn('opencad-model.js:5:5')).toBeUndefined()
  expect(sandboxFunction(stack(replicadFrame))).toBeUndefined()
})
