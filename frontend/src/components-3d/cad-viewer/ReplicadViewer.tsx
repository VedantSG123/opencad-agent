import * as React from 'react'
import { Box3, Vector3 } from 'three'

import type { PartPicks, PickMode } from '@/components/cad/picks'
import { picksByPart } from '@/components/cad/picks'
import { ErrorBoundary } from '@/components/custom/ErrorBoundary'
import { ReplicadSVGViewer } from '@/components/custom/SvgViewer'
import type { ReplicadInteraction } from '@/hooks/useReplicadInteraction'
import type { MeshRenderOutput, SvgRenderOutput } from '@/types'

import type { StageHandle } from '../helpers/Stage'
import { ReplicadCombinedMesh } from '../replicad-mesh/ReplicadCombinedMesh'
import { Canvas } from './Canvas'
import { ErrorMesh } from './ErrorMesh'
import { Scene } from './Scene'
import { SelectionBox } from './SelectionBox'

const isSvgShapesArray = (
  shapes: (MeshRenderOutput | SvgRenderOutput)[],
): shapes is SvgRenderOutput[] => {
  return shapes.length > 0 && shapes[0].format === 'svg'
}

function selectedPartBounds(
  shapes: CadViewerProps['shapes'],
  highlighted: ReadonlyMap<string, PartPicks>,
) {
  const box = new Box3()
  const point = new Vector3()
  for (const shape of shapes) {
    if (
      shape.format !== '3d' ||
      !highlighted.get(String(shape.partIndex))?.whole
    )
      continue

    for (const coordinates of [shape.mesh?.vertices, shape.edges?.lines]) {
      if (!coordinates) continue
      for (let i = 0; i < coordinates.length; i += 3) {
        box.expandByPoint(
          point.set(coordinates[i], coordinates[i + 1], coordinates[i + 2]),
        )
      }
    }
  }
  if (box.isEmpty()) return null
  return {
    center: box.getCenter(point).toArray(),
    size: box.getSize(point).toArray(),
  }
}

export const CadViewer: React.FC<CadViewerProps> = ({
  shapes,
  hasError = false,
  mode = 'faces-and-edges',
  stageRef,
  interaction,
}) => {
  const { picked, pick, clearPicks } = interaction
  const highlighted = React.useMemo(() => picksByPart(picked), [picked])
  const selected = React.useMemo(
    () => selectedPartBounds(shapes, highlighted),
    [shapes, highlighted],
  )

  if (isSvgShapesArray(shapes)) {
    return <ReplicadSVGViewer shapes={shapes} />
  }

  return (
    <ErrorBoundary
      fallback={
        <div className='absolute inset-0 flex items-center justify-center text-sm text-muted-foreground'>
          3D viewer error — try rebuilding
        </div>
      }
    >
      <Canvas
        key='3d'
        orthographic
        onPointerMissed={(event) => {
          if (!event.shiftKey) clearPicks()
        }}
      >
        <Scene stageRef={stageRef} enableDamping>
          {hasError ? (
            <ErrorMesh />
          ) : (
            shapes.map((shape) =>
              shape.format === '3d' ? (
                <ReplicadCombinedMesh
                  mode={mode}
                  picks={highlighted.get(String(shape.partIndex))}
                  onPick={pick}
                  shape={shape}
                  key={shape.partIndex}
                />
              ) : null,
            )
          )}
        </Scene>
        {selected && !hasError && <SelectionBox bounds={selected} />}
      </Canvas>
    </ErrorBoundary>
  )
}

type CadViewerProps = {
  shapes: (MeshRenderOutput | SvgRenderOutput)[]
  hasError?: boolean
  mode?: PickMode
  stageRef?: React.Ref<StageHandle>
  interaction: Pick<ReplicadInteraction, 'picked' | 'pick' | 'clearPicks'>
}
