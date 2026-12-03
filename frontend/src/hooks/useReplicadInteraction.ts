import * as React from 'react'
import { geometryTypeLabel } from 'shared/geometry'

import type { Pick } from '@/components/cad/picks'
import { applyPicks } from '@/components/cad/picks'
import { getBuilderApi } from '@/kernels/replicad/builderApi'
import type { ReplicadReference } from '@/kernels/replicad/selection'
import {
  pickedReplicadShape,
  replicadSelectionRequest,
} from '@/kernels/replicad/selection'
import type { ReplicadPreview, SelectedComponent } from '@/types'

const NO_PICKS: Pick[] = []
const NO_REFERENCES: (ReplicadReference | null)[] = []

export function useReplicadInteraction(
  preview: ReplicadPreview | null,
  inspect = true,
) {
  const buildId = preview?.buildId ?? null
  const [held, setHeld] = React.useState({ buildId, picked: NO_PICKS })
  const picked = held.buildId === buildId ? held.picked : NO_PICKS
  const [resolved, setResolved] = React.useState<{
    buildId: string
    picked: Pick[]
    references: (ReplicadReference | null)[]
  } | null>(null)

  React.useEffect(() => {
    if (!inspect || !preview || picked.length === 0) return
    const request = replicadSelectionRequest(preview, picked)
    let active = true
    void getBuilderApi()
      .inspectSelection(request)
      .then((references) => {
        if (active)
          setResolved({ buildId: request.buildId, picked, references })
      })
      .catch(() => {
        if (active) {
          setResolved({
            buildId: request.buildId,
            picked,
            references: NO_REFERENCES,
          })
        }
      })
    return () => {
      active = false
    }
  }, [inspect, preview, picked])

  const references =
    resolved?.buildId === buildId && resolved.picked === picked
      ? resolved.references
      : NO_REFERENCES
  const last = picked.at(-1)
  const shape = preview && last && pickedReplicadShape(preview, last)
  const reference = references.at(-1)
  let selection: SelectedComponent | null = null
  if (last && shape) {
    const subject = shape.name
    if (last.kind === 'part') {
      selection = {
        kind: 'part',
        subject,
        ...(reference?.kind === 'part' && { reference }),
      }
    } else {
      selection = {
        kind: last.kind,
        index: last.index,
        subject,
        ...(reference &&
          reference.kind !== 'part' && {
            geometryType: geometryTypeLabel(reference.type),
            reference,
          }),
      }
    }
  }

  return {
    picked,
    pick: (next: Pick, additive: boolean) =>
      setHeld((previous) => ({
        buildId,
        picked: applyPicks(
          previous.buildId === buildId ? previous.picked : NO_PICKS,
          [next],
          additive,
        ),
      })),
    clearPicks: () => setHeld({ buildId, picked: NO_PICKS }),
    selection,
    count: picked.length,
    references: references.filter((reference) => reference !== null),
  }
}

export type ReplicadInteraction = ReturnType<typeof useReplicadInteraction>
