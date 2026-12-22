import { beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

import * as cad from 'replicad'
import openCascade from 'replicad-opencascadejs/src/replicad_with_exceptions.js'

import { replicadSelectionRequest } from '../../src/kernels/replicad/selection'
import { inspectReplicadSelection } from '../../src/kernels/replicad/selectionFacts'
import { getRenderOutput } from '../../src/kernels/replicad/shape-format'

beforeAll(async () => {
  const wasm = new URL(
    import.meta
      .resolve('replicad-opencascadejs/src/replicad_with_exceptions.wasm'),
  )
  cad.setOC(await openCascade({ wasmBinary: readFileSync(wasm) }))
})

test('resolves rendered group hashes in pick order and rejects a stale build', () => {
  const compound = cad.makeCompound([
    cad.makeLine([20, 0, 0], [20, 0, 8]),
    cad.makeCylinder(4, 10, [10, 15, 0]),
  ])
  const box = cad.makeBox([0, 0, 0], [2, 3, 4])
  const drawing = cad.drawRectangle(2, 3)
  try {
    const buildId = 'current-build'
    let retained
    const shapes = getRenderOutput(
      [
        drawing,
        { name: 'same name', shape: compound },
        { name: 'same name', shape: box },
      ],
      (outputs) => {
        retained = outputs
      },
    )
    const request = replicadSelectionRequest({ buildId, shapes }, [
      { kind: 'edge', partId: '1', index: 0 },
      { kind: 'face', partId: '1', index: 0 },
      { kind: 'part', partId: '2' },
      { kind: 'edge', partId: '1', index: 999 },
    ])
    const topologicalEdges = compound.edges
    try {
      expect(topologicalEdges[0].geomType).toBe('LINE')
      expect(request.entities[0].hash).not.toBe(topologicalEdges[0].hashCode)
    } finally {
      topologicalEdges.forEach((edge) => edge.delete())
    }
    const snapshot = { buildId, shapes: retained }
    const [edge, face, part, missing] = inspectReplicadSelection(
      snapshot,
      request,
    )
    expect(edge).toMatchObject({
      kind: 'edge',
      type: 'CIRCLE',
      part: 'same name',
    })
    expect(edge.facts).toContainEqual({
      name: 'radius',
      quantity: 'length',
      value: 4,
    })
    expect(edge.facts).toContainEqual({
      name: 'center',
      quantity: 'point',
      value: [10, 15, 10],
    })
    expect(edge.facts.find(({ name }) => name === 'length').value).toBeCloseTo(
      8 * Math.PI,
    )
    expect(edge.adjacentFaces.map(({ type }) => type).sort()).toEqual([
      'CYLINDER',
      'PLANE',
    ])
    expect(face).toMatchObject({
      kind: 'face',
      type: 'CYLINDER',
      part: 'same name',
    })
    expect(face.facts.find(({ name }) => name === 'area').value).toBeCloseTo(
      80 * Math.PI,
    )
    expect(part).toMatchObject({ kind: 'part', part: 'same name' })
    expect(part.facts.find(({ name }) => name === 'volume').value).toBeCloseTo(
      24,
    )
    expect(missing).toBeNull()
    expect(
      inspectReplicadSelection(
        { ...snapshot, buildId: 'replacement' },
        request,
      ),
    ).toEqual([null, null, null, null])
    expect(compound.mesh().faceGroups).toHaveLength(3)
  } finally {
    compound.delete()
    box.delete()
  }
})

test('inspects a standalone edge', () => {
  const line = cad.makeLine([2, 0, 0], [9, 0, 0])
  try {
    const buildId = 'line-build'
    let retained
    const shapes = getRenderOutput(line, (outputs) => {
      retained = outputs
    })
    const request = replicadSelectionRequest({ buildId, shapes }, [
      { kind: 'edge', partId: '0', index: 0 },
    ])
    const [edge] = inspectReplicadSelection(
      { buildId, shapes: retained },
      request,
    )
    expect(edge).toMatchObject({ kind: 'edge', type: 'LINE' })
    expect(edge.facts).toContainEqual({
      name: 'length',
      quantity: 'length',
      value: 7,
    })
  } finally {
    line.delete()
  }
})
