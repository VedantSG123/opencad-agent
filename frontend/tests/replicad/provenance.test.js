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

/** `made changed`, with `?` after a line the history did not confirm. */
function sourceText(source) {
  const line = (location) =>
    location ? `${location.line}${location.inferred ? '?' : ''}` : '-'
  return `${line(source?.madeBy)} ${line(source?.changedBy)}`
}

function faceSources(shape, trace) {
  const faces = shape.faces
  try {
    return faces
      .map((face) => {
        const type = face.geomType === 'CYLINDRE' ? 'CYLINDER' : face.geomType
        return `${type} ${sourceText(trace.sourceOf(face.wrapped))}`
      })
      .sort()
  } finally {
    faces.forEach((face) => face.delete())
  }
}

/** How many edges have each source. */
function edgeSources(shape, trace) {
  const edges = shape.edges
  try {
    const counts = {}
    for (const edge of edges) {
      const text = sourceText(trace.sourceOf(edge.wrapped))
      counts[text] = (counts[text] ?? 0) + 1
    }
    return counts
  } finally {
    edges.forEach((edge) => edge.delete())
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
  const line3 = {
    file: 'models/plate.js',
    line: 3,
    function: 'main',
    text: 'const bored = plate.cut(makeCylinder(3, 20, [0, 0, -5]))',
  }
  expect(face.madeBy).toEqual(line3)
  expect(face.changedBy).toBeUndefined()
  expect(part.madeBy).toEqual(line3)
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
    expect(sources.every((entry) => entry.endsWith(' 2 -'))).toBe(true)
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

test('an extrusion makes its side and end faces, and its outline keeps the line that drew it', () => {
  const { shape, trace } = build(
    [
      'function main({ drawRoundedRectangle }) {',
      '  const outline = drawRoundedRectangle(30, 20, 4).sketchOnPlane()',
      '  const block = outline.extrude(5)',
      '  return block',
      '}',
    ].join('\n'),
  )
  expect(faceSources(shape, trace)).toEqual([
    ...Array(4).fill('CYLINDER 3 -'),
    ...Array(6).fill('PLANE 3 -'),
  ])
  expect(edgeSources(shape, trace)).toEqual({ '2 -': 8, '3 -': 16 })
})

test('a revolve makes its faces, though OCCT reports only the curved ones', () => {
  const { shape, trace } = build(
    [
      'function main({ drawRectangle }) {',
      "  const profile = drawRectangle(10, 20).translate(20, 0).sketchOnPlane('XZ')",
      '  const ring = profile.revolve()',
      '  return ring',
      '}',
    ].join('\n'),
  )
  expect(faceSources(shape, trace)).toEqual([
    'CYLINDER 3 -',
    'CYLINDER 3 -',
    'PLANE 3? -',
    'PLANE 3? -',
  ])
  expect(edgeSources(shape, trace)).toEqual({ '2 -': 2, '3 -': 4 })
})

test('a sweep makes its faces from the profile it is given after construction', () => {
  const { shape, trace } = build(
    [
      'function main({ draw, drawCircle }) {',
      "  const path = draw().hLine(20).sagittaArc(10, 10, 3).done().sketchOnPlane('XZ')",
      '  const pipe = path.sweepSketch((plane, origin) => drawCircle(2).sketchOnPlane(plane, origin))',
      '  return pipe',
      '}',
    ].join('\n'),
  )
  expect(faceSources(shape, trace)).toEqual([
    'BSPLINE_SURFACE 3 -',
    'BSPLINE_SURFACE 3 -',
    'CYLINDER 3 -',
    'CYLINDER 3 -',
    'PLANE 3 -',
    'PLANE 3 -',
  ])
  expect(edgeSources(shape, trace)).toEqual({ '3 -': 12 })
})

test('a shell changes the face it opens and makes the inner faces', () => {
  const { shape, trace } = build(
    [
      'function main({ makeBaseBox }) {',
      '  const box = makeBaseBox(30, 20, 10)',
      "  const tray = box.shell(1, (f) => f.inPlane('XY', 10))",
      '  return tray',
      '}',
    ].join('\n'),
  )
  expect(faceSources(shape, trace)).toEqual([
    ...Array(5).fill('PLANE 2 -'),
    'PLANE 2 3',
    ...Array(5).fill('PLANE 3 -'),
  ])
})

test('a chamfer changes the faces it cuts and makes its own, with new edges inferred', () => {
  const { shape, trace } = build(
    [
      'function main({ makeBaseBox }) {',
      '  const box = makeBaseBox(30, 20, 10)',
      "  const bevelled = box.chamfer(2, (e) => e.inDirection('Z'))",
      '  return bevelled',
      '}',
    ].join('\n'),
  )
  expect(faceSources(shape, trace)).toEqual([
    ...Array(6).fill('PLANE 2 3'),
    ...Array(4).fill('PLANE 3 -'),
  ])
  expect(edgeSources(shape, trace)).toEqual({ '2 3': 8, '3? -': 16 })
})

test('mirroring and scaling a shape change no sources', () => {
  const { shape, trace } = build(
    [
      'function main({ makeBaseBox, makeCylinder }) {',
      '  const box = makeBaseBox(30, 20, 10)',
      '  const bored = box.cut(makeCylinder(3, 30, [0, 0, -5]))',
      "  const flipped = bored.mirror('YZ', [50, 0, 0])",
      '  const doubled = flipped.scale(2)',
      '  const turned = doubled.rotate(45, [0, 0, 0], [0, 0, 1])',
      '  return turned',
      '}',
    ].join('\n'),
  )
  expect(faceSources(shape, trace)).toEqual([
    'CYLINDER 3 -',
    'PLANE 2 -',
    'PLANE 2 -',
    'PLANE 2 -',
    'PLANE 2 -',
    'PLANE 2 3',
    'PLANE 2 3',
  ])
  expect(edgeSources(shape, trace)).toEqual({ '2 -': 12, '3 -': 3 })
})

test('each source names its function and quotes its line, trimmed and cut to the limit', () => {
  const longComment = `// ${'x'.repeat(250)}`
  const { shape, trace } = build(
    [
      'const base = cad.makeBaseBox(40, 30, 8)',
      'function boss({ makeCylinder }) {',
      `  const peg = makeCylinder(3, 5, [0, 0, 8])   ${longComment}`,
      '  return peg',
      '}',
      'function main(cad) {',
      '  const joined = base.fuse(boss(cad))',
      '  return joined',
      '}',
    ].join('\n'),
  )
  const faces = shape.faces
  try {
    const sources = faces.map((face) => trace.sourceOf(face.wrapped))
    const wall =
      sources[faces.findIndex((face) => face.geomType === 'CYLINDRE')]
    expect(wall.madeBy.function).toBe('boss')
    expect(wall.madeBy.text).toBe(
      `const peg = makeCylinder(3, 5, [0, 0, 8])   ${longComment}`.slice(
        0,
        200,
      ),
    )
    expect(sources.find((source) => source.changedBy)).toEqual({
      madeBy: {
        file: 'models/plate.js',
        line: 1,
        text: 'const base = cad.makeBaseBox(40, 30, 8)',
      },
      changedBy: {
        file: 'models/plate.js',
        line: 7,
        function: 'main',
        text: 'const joined = base.fuse(boss(cad))',
      },
    })
  } finally {
    faces.forEach((face) => face.delete())
  }
})

const BORED_PLATE = [
  'function main({ makeBaseBox, makeCylinder }) {',
  '  const plate = makeBaseBox(40, 30, 8)',
  '  const bored = plate.cut(makeCylinder(3, 20, [0, 0, -5]))',
  '  return bored',
  '}',
].join('\n')

function everyFaceSource(shape, trace) {
  const faces = shape.faces
  try {
    return faces.map((face) => trace.sourceOf(face.wrapped))
  } finally {
    faces.forEach((face) => face.delete())
  }
}

test('a failure while recording drops every source and the build still succeeds', () => {
  const Cut = oc.BRepAlgoAPI_Cut_3
  const modified = Cut.prototype.Modified
  const error = new Error('history unavailable')
  Cut.prototype.Modified = () => {
    throw error
  }
  let built
  try {
    built = build(BORED_PLATE)
  } finally {
    Cut.prototype.Modified = modified
  }
  const { shape, trace } = built
  expect(trace.failure).toEqual({ error })
  expect(everyFaceSource(shape, trace)).toEqual(Array(7).fill(undefined))
})

test('a file path outside the project stops tracing before the build runs', () => {
  const Cut = oc.BRepAlgoAPI_Cut_3
  const trace = traceReplicadRun(oc, {
    file: '/home/someone/plate.js',
    code: BORED_PLATE,
  })
  traces.push(trace)
  let cutDuringRun
  const shape = trace.run(() => {
    cutDuringRun = oc.BRepAlgoAPI_Cut_3
    return runFunctionWithContext(`${BORED_PLATE}\nreturn main(cad)`, { cad })
  })
  expect(cutDuringRun).toBe(Cut)
  expect(trace.failure.error.message).toBe(
    'Source files must be relative to the project directory. Got: /home/someone/plate.js',
  )
  expect(everyFaceSource(shape, trace)).toEqual(Array(7).fill(undefined))
})

test('every list a history query returns is freed', () => {
  const lists = []
  const patched = ['BRepAlgoAPI_Cut_3', 'BRepFilletAPI_MakeFillet'].flatMap(
    (name) =>
      ['Modified', 'Generated'].map((query) => {
        const prototype = oc[name].prototype
        const original = prototype[query]
        prototype[query] = function (shape) {
          const list = original.call(this, shape)
          lists.push(list)
          return list
        }
        return () => {
          prototype[query] = original
        }
      }),
  )
  try {
    build(
      [
        'function main({ makeBaseBox, makeCylinder }) {',
        '  const plate = makeBaseBox(40, 30, 8)',
        '  const bored = plate.cut(makeCylinder(3, 20, [0, 0, -5]))',
        "  const rounded = bored.fillet(1, (e) => e.inDirection('Z'))",
        '  return rounded',
        '}',
      ].join('\n'),
    )
  } finally {
    patched.forEach((restore) => restore())
  }
  expect(lists.length).toBeGreaterThan(0)
  expect(lists.filter((list) => !list.isDeleted())).toHaveLength(0)
})
