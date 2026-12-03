import type { EntityFacts } from 'shared/build123d'
import type { EntityFact, GeometryRef } from 'shared/geometry'
import { isReferenceFact } from 'shared/geometry'

import type { ComponentKind } from '@/types'

import type { DecodedPart } from './decode'
import { rotateByQuaternion } from './decode'

function placeFact(fact: EntityFact, part: DecodedPart): EntityFact {
  const [position, rotation] = part.location
  if (fact.quantity === 'direction') {
    return { ...fact, value: rotateByQuaternion(fact.value, rotation) }
  }
  if (fact.quantity === 'point') {
    const [x, y, z] = rotateByQuaternion(fact.value, rotation)
    return {
      ...fact,
      value: [x + position[0], y + position[1], z + position[2]],
    }
  }
  return fact
}

export function worldFacts(
  part: DecodedPart,
  kind: ComponentKind,
  index: number,
): EntityFacts | undefined {
  const local = part.instance.localFacts
  const entity = kind === 'face' ? local?.faces[index] : local?.edges[index]
  if (!entity) return undefined
  return {
    ...entity,
    facts: entity.facts.map((fact) => placeFact(fact, part)),
  }
}

/**
 * The selection as the agent will read it, with face indices swapped for the
 * faces they name - an index means nothing once this build is replaced.
 */
export function build123dReference(
  part: DecodedPart,
  kind: ComponentKind,
  index: number,
): GeometryRef | undefined {
  const entity = worldFacts(part, kind, index)
  if (!entity) return undefined
  const adjacent = entity.facts.flatMap((fact) =>
    fact.quantity === 'faces' ? fact.value : [],
  )
  const adjacentFaces = adjacent.flatMap((face) => {
    const found = worldFacts(part, 'face', face)
    return found
      ? [{ type: found.type, facts: found.facts.filter(isReferenceFact) }]
      : []
  })
  const sources =
    kind === 'face' ? part.provenance?.faces : part.provenance?.edges
  const madeBy = sources?.[index]
  return {
    part: part.name,
    kind,
    type: entity.type,
    facts: entity.facts.filter(isReferenceFact),
    ...(adjacentFaces.length > 0 && { adjacentFaces }),
    ...(madeBy && { madeBy }),
  }
}
