import { afterEach, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

import * as cad from 'replicad'
import openCascade from 'replicad-opencascadejs/src/replicad_with_exceptions.js'

import { traceReplicadRun } from '../../src/kernels/replicad/provenance'
import { replicadSelectionRequest } from '../../src/kernels/replicad/selection'
import { inspectReplicadSelection } from '../../src/kernels/replicad/selectionFacts'
import { getRenderOutput } from '../../src/kernels/replicad/shape-format'
import { runFunctionWithContext } from '../../src/workers/replicad/vm'

let oc
const traces = []

beforeAll(async () => {
  const wasm = new URL(
    import.meta
      .resolve('replicad-opencascadejs/src/replicad_with_exceptions.wasm'),
  )
  oc = await openCascade({ wasmBinary: readFileSync(wasm) })
  cad.setOC(oc)
})

afterEach(() => {
  traces.splice(0).forEach((trace) => trace.dispose())
})

// JavaScriptCore drops the caller's frame on a strict-mode tail call and V8
// does not, so the scripts assign each traced call before returning it.
function build(code) {
  const trace = traceReplicadRun(oc, { file: 'models/plate.js', code })
  traces.push(trace)
  const shape = trace.run(() =>
    runFunctionWithContext(`${code}\nreturn main(cad)`, { cad }),
  )
  return { shape, trace }
}

function faceSources(shape, trace) {
  const faces = shape.faces
  try {
    return faces
      .map((face) => {
        const source = trace.sourceOf(face.wrapped)
        const type = face.geomType === 'CYLINDRE' ? 'CYLINDER' : face.geomType
        return `${type} ${source?.madeBy.line ?? '-'} ${source?.changedBy?.line ?? '-'}`
      })
      .sort()
  } finally {
    faces.forEach((face) => face.delete())
  }
}

test('faces keep the line that made them and the line that last changed them', () => {
  const { shape, trace } = build(
    [
      'function main({ makeBaseBox, makeCylinder }) {',
      '  const plate = makeBaseBox(40, 30, 8)',
      '  const drill = makeCylinder(3, 20, [0, 0, -5])',
      '  const bored = plate.cut(drill)',
      "  const rounded = bored.fillet(2, (e) => e.inDirection('Z'))",
      '  return rounded',
      '}',
    ].join('\n'),
  )
  expect(faceSources(shape, trace)).toEqual([
    'CYLINDER 3 4',
    'CYLINDER 5 -',
    'CYLINDER 5 -',
    'CYLINDER 5 -',
    'CYLINDER 5 -',
    'PLANE 2 5',
    'PLANE 2 5',
    'PLANE 2 5',
    'PLANE 2 5',
    'PLANE 2 5',
    'PLANE 2 5',
  ])
})

test('a fuse changes only the faces it touches, and moving a shape changes none', () => {
  const { shape, trace } = build(
    [
      'function main({ makeBox, makeCylinder }) {',
      '  const block = makeBox([0, 0, 0], [20, 20, 10])',
      '  const peg = makeCylinder(2, 5, [10, 10, 10])',
      '  const joined = block.fuse(peg)',
      '  const moved = joined.translate(100, 0, 0)',
      '  return moved',
      '}',
    ].join('\n'),
  )
  expect(faceSources(shape, trace)).toEqual([
    'CYLINDER 3 -',
    'PLANE 2 -',
    'PLANE 2 -',
    'PLANE 2 -',
    'PLANE 2 -',
    'PLANE 2 -',
    'PLANE 2 4',
    'PLANE 3 -',
  ])
})

test('a selection reference carries the sources of the build that was picked', () => {
  const code = [
    'function main({ makeBaseBox, makeCylinder }) {',
    '  const plate = makeBaseBox(40, 30, 8)',
    '  const bored = plate.cut(makeCylinder(3, 20, [0, 0, -5]))',
    '  return bored',
    '}',
  ].join('\n')
  const { shape, trace } = build(code)
  let retained
  const shapes = getRenderOutput([{ name: 'plate', shape }], (outputs) => {
    retained = outputs
  })
  const faceGroups = shapes[0].mesh.faceGroups
  const wall = shape.faces.findIndex((face) => face.geomType === 'CYLINDRE')
  const request = replicadSelectionRequest({ buildId: 'b', shapes }, [
    { kind: 'face', partId: '0', index: wall },
    { kind: 'part', partId: '0' },
  ])
  expect(faceGroups[wall].faceId).toBe(request.entities[0].hash)
  const [face, part] = inspectReplicadSelection(
    { buildId: 'b', shapes: retained, sources: trace.sourceOf },
    request,
  )
  expect(face.madeBy).toEqual({ file: 'models/plate.js', line: 3 })
  expect(face.changedBy).toBeUndefined()
  expect(part.madeBy).toEqual({ file: 'models/plate.js', line: 3 })
})

test('a builder deeper in replicad than the stack limit still finds its line', () => {
  const limit = Error.stackTraceLimit
  // Replicad's sketch code builds edges five frames below the script.
  Error.stackTraceLimit = 2
  try {
    const { shape, trace } = build(
      [
        'function main({ drawRoundedRectangle }) {',
        '  const block = drawRoundedRectangle(30, 20, 4).sketchOnPlane().extrude(5)',
        '  return block',
        '}',
      ].join('\n'),
    )
    expect(Error.stackTraceLimit).toBe(2)
    const sources = faceSources(shape, trace)
    expect(sources).toHaveLength(10)
    expect(sources.every((entry) => / 2 -$/.test(entry))).toBe(true)
  } finally {
    Error.stackTraceLimit = limit
  }
})

test('shapes made after the run are not traced and the builders are restored', () => {
  const Cut = oc.BRepAlgoAPI_Cut_3
  const { trace } = build(
    'function main({ makeBox }) {\n  const box = makeBox([0, 0, 0], [1, 1, 1])\n  return box\n}',
  )
  expect(oc.BRepAlgoAPI_Cut_3).toBe(Cut)
  const later = cad.makeBox([0, 0, 0], [2, 2, 2])
  const faces = later.faces
  try {
    expect(faces.map((face) => trace.sourceOf(face.wrapped))).toEqual(
      Array(6).fill(undefined),
    )
  } finally {
    faces.forEach((face) => face.delete())
    later.delete()
  }
})
