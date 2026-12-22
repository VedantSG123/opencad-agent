import type { GeometryRef } from 'shared/geometry'
import type { PartRef } from 'shared/references'

import type { Pick } from '@/components/cad/picks'
import type { ReplicadPreview } from '@/types'

export type ReplicadEntity = { partIndex: number } & (
  | { kind: 'part' }
  | { kind: 'face' | 'edge'; hash: number }
)

export type ReplicadSelectionRequest = {
  buildId: string
  entities: readonly (ReplicadEntity | null)[]
}

export type ReplicadReference = GeometryRef | PartRef

export function pickedReplicadShape(preview: ReplicadPreview, pick: Pick) {
  const partIndex = Number(pick.partId)
  return preview.shapes.find(
    (shape) => shape.format === '3d' && shape.partIndex === partIndex,
  )
}

export function replicadSelectionRequest(
  preview: ReplicadPreview,
  picked: readonly Pick[],
): ReplicadSelectionRequest {
  return {
    buildId: preview.buildId,
    entities: picked.map((pick) => {
      const shape = pickedReplicadShape(preview, pick)
      if (shape?.format !== '3d') return null
      const { partIndex } = shape
      if (pick.kind === 'part') return { kind: 'part', partIndex }
      const hash =
        pick.kind === 'face'
          ? shape.mesh?.faceGroups?.[pick.index]?.faceId
          : shape.edges?.edgeGroups?.[pick.index]?.edgeId
      return hash === undefined ? null : { kind: pick.kind, partIndex, hash }
    }),
  }
}
