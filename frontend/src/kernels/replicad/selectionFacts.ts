import type { AnyShape, Edge, Face } from 'replicad'
import { getOC, localGC, measureShapeSurfaceProperties } from 'replicad'
import type { TopoDS_Shape } from 'replicad-opencascadejs/src/replicad_with_exceptions.js'
import type { EntitySource, ReferenceFact } from 'shared/geometry'
import { partReference, referenceSchema } from 'shared/references'

import { summarizePart } from './geometrySummary'
import type {
  ReplicadEntity,
  ReplicadReference,
  ReplicadSelectionRequest,
} from './selection'
import type { CleanedShape } from './shape-format'
import { isMeshShape } from './shape-format'

export type ReplicadBuildSnapshot = {
  buildId: string
  shapes: CleanedShape[]
  sources?: (shape: TopoDS_Shape) => EntitySource | undefined
}

function xyz(value: {
  X(): number
  Y(): number
  Z(): number
}): [number, number, number] {
  return [value.X(), value.Y(), value.Z()]
}

function describeFace(face: Face) {
  const [keep, release] = localGC()
  try {
    const properties = keep(measureShapeSurfaceProperties(face))
    const surfaceType = face.geomType
    const type = surfaceType === 'CYLINDRE' ? 'CYLINDER' : surfaceType
    const facts: ReferenceFact[] = [
      { name: 'area', quantity: 'area', value: properties.area },
      { name: 'centroid', quantity: 'point', value: properties.centerOfMass },
    ]
    if (surfaceType === 'PLANE') {
      const normal = keep(face.normalAt())
      facts.push({
        name: 'normal',
        quantity: 'direction',
        value: keep(normal.normalize()).toTuple(),
      })
    } else if (surfaceType === 'CYLINDRE') {
      const surface = keep(
        new (getOC().BRepAdaptor_Surface_2)(face.wrapped, true),
      )
      const cylinder = keep(surface.Cylinder())
      const axis = keep(cylinder.Axis())
      facts.push(
        { name: 'radius', quantity: 'length', value: cylinder.Radius() },
        {
          name: 'axis',
          quantity: 'direction',
          value: xyz(keep(axis.Direction())),
        },
      )
    } else if (surfaceType === 'SPHERE') {
      const surface = keep(
        new (getOC().BRepAdaptor_Surface_2)(face.wrapped, true),
      )
      const sphere = keep(surface.Sphere())
      facts.push(
        {
          name: 'center',
          quantity: 'point',
          value: xyz(keep(sphere.Location())),
        },
        { name: 'radius', quantity: 'length', value: sphere.Radius() },
      )
    }
    return { type, facts }
  } finally {
    release()
  }
}

function describeEdge(edge: Edge) {
  const [keep, release] = localGC()
  try {
    const oc = getOC()
    const curve = keep(new oc.BRepAdaptor_Curve_2(edge.wrapped))
    const type = edge.geomType
    const first = curve.FirstParameter()
    const last = curve.LastParameter()
    const facts: ReferenceFact[] = [
      { name: 'length', quantity: 'length', value: edge.length },
      {
        name: 'start',
        quantity: 'point',
        value: xyz(keep(curve.Value(first))),
      },
      { name: 'end', quantity: 'point', value: xyz(keep(curve.Value(last))) },
    ]
    if (type === 'LINE') {
      const direction = keep(edge.tangentAt())
      facts.push({
        name: 'direction',
        quantity: 'direction',
        value: keep(direction.normalize()).toTuple(),
      })
    } else if (type === 'CIRCLE') {
      const circle = keep(curve.Circle())
      const axis = keep(circle.Axis())
      const sweep = Math.abs(last - first)
      facts.push(
        {
          name: 'center',
          quantity: 'point',
          value: xyz(keep(circle.Location())),
        },
        { name: 'radius', quantity: 'length', value: circle.Radius() },
        {
          name: 'axis',
          quantity: 'direction',
          value: xyz(keep(axis.Direction())),
        },
        {
          name: 'sweep',
          quantity: 'angle',
          value: Math.min((sweep * 180) / Math.PI, 360),
        },
      )
    } else if (type === 'ELLIPSE') {
      const ellipse = keep(curve.Ellipse())
      const axis = keep(ellipse.Axis())
      facts.push(
        {
          name: 'center',
          quantity: 'point',
          value: xyz(keep(ellipse.Location())),
        },
        {
          name: 'axis',
          quantity: 'direction',
          value: xyz(keep(axis.Direction())),
        },
        {
          name: 'majorRadius',
          quantity: 'length',
          value: ellipse.MajorRadius(),
        },
        {
          name: 'minorRadius',
          quantity: 'length',
          value: ellipse.MinorRadius(),
        },
      )
    }
    return { type, facts }
  } finally {
    release()
  }
}

function adjacentFaceFacts(shape: AnyShape, edge: Edge) {
  const faces = shape.faces
  try {
    return faces.flatMap((face) => {
      const edges = face.edges
      try {
        return edges.some((candidate) => candidate.isSame(edge))
          ? [describeFace(face)]
          : []
      } finally {
        edges.forEach((edge) => edge.delete())
      }
    })
  } finally {
    faces.forEach((face) => face.delete())
  }
}

function inspectShape(
  output: CleanedShape | undefined,
  entity: ReplicadEntity,
  sources: ReplicadBuildSnapshot['sources'],
): ReplicadReference | null {
  const shape = output?.shape
  if (!output || !isMeshShape(shape)) return null
  const { name: part } = output
  if (entity.kind === 'part') {
    const summary = summarizePart(output)
    return partReference(
      part,
      summary.kind === 'brep' ? summary : undefined,
      sources?.(shape.wrapped)?.madeBy,
    )
  }
  if (entity.kind === 'face') {
    const faces = shape.faces
    try {
      const face = faces.find((face) => face.hashCode === entity.hash)
      return face
        ? {
            kind: 'face',
            part,
            ...describeFace(face),
            ...sources?.(face.wrapped),
          }
        : null
    } finally {
      faces.forEach((face) => face.delete())
    }
  }
  const edges = shape.edges
  try {
    const edge = edges.find((edge) => edge.hashCode === entity.hash)
    if (!edge) return null
    const adjacentFaces = adjacentFaceFacts(shape, edge)
    return {
      kind: 'edge',
      part,
      ...describeEdge(edge),
      ...(adjacentFaces.length > 0 && { adjacentFaces }),
      ...sources?.(edge.wrapped),
    }
  } finally {
    edges.forEach((edge) => edge.delete())
  }
}

export function inspectReplicadSelection(
  snapshot: ReplicadBuildSnapshot | null,
  request: ReplicadSelectionRequest,
): (ReplicadReference | null)[] {
  return request.entities.map((entity) => {
    if (!entity || snapshot?.buildId !== request.buildId) return null
    try {
      const reference = inspectShape(
        snapshot.shapes[entity.partIndex],
        entity,
        snapshot.sources,
      )
      const parsed = referenceSchema.safeParse(reference)
      if (parsed.success && parsed.data.kind !== 'file') return parsed.data
    } catch {
      return null
    }
    return null
  })
}
