import type { ShapeNode } from 'shared/build123d'
import { geometryTypeLabel } from 'shared/geometry'
import type { GeometryRef } from 'shared/geometry'
import type { PartRef } from 'shared/references'
import { partReference } from 'shared/references'

import type { Pick } from '@/components/cad/picks'
import { applyPicks } from '@/components/cad/picks'
import type { SelectedComponent } from '@/types'

import type { DecodedModel } from './decode'
import { build123dReference, worldFacts } from './facts'
import type { VisibilityKind, VisibilityMap } from './tree'
import { initialVisibility, leafIds } from './tree'

export type Build123dViewState = {
  model: DecodedModel | null
  revision: number
  picked: Pick[]
  visibility: VisibilityMap
}

type Action = { model: DecodedModel | null } & (
  | { type: 'pick'; pick: Pick; additive: boolean }
  | { type: 'node'; node: ShapeNode; additive: boolean }
  | { type: 'clear' }
  | { type: 'visibility'; ids: string[]; kind: VisibilityKind; value: boolean }
)

export function build123dViewState(
  model: DecodedModel | null,
  previous?: Build123dViewState,
): Build123dViewState {
  if (previous?.model === model) return previous
  return {
    model,
    revision: previous ? previous.revision + 1 : 0,
    picked: [],
    visibility: model ? initialVisibility(model.tree) : {},
  }
}

function findNode(tree: ShapeNode, id: string): ShapeNode | undefined {
  if (tree.id === id) return tree
  for (const child of tree.parts ?? []) {
    const found = findNode(child, id)
    if (found) return found
  }
}

/** A tree row picks every part under it. */
function nodePicks(model: DecodedModel | null, node: ShapeNode): Pick[] {
  const found = model && findNode(model.tree, node.id)
  return found
    ? leafIds(found).map((partId): Pick => ({ kind: 'part', partId }))
    : []
}

function pickedPart(model: DecodedModel | null, pick: Pick) {
  const part = model?.parts.find((candidate) => candidate.id === pick.partId)
  if (!part || pick.kind === 'part') return part
  if (!Number.isInteger(pick.index) || pick.index < 0) return
  const count =
    pick.kind === 'face'
      ? part.instance.faceTypes.length
      : part.instance.edgeTypes.length
  return pick.index < count ? part : undefined
}

export function updateBuild123dViewState(
  state: Build123dViewState,
  action: Action,
): Build123dViewState {
  if (state.model !== action.model) return state
  if (action.type === 'visibility') {
    const visibility = { ...state.visibility }
    for (const id of action.ids) {
      const current = visibility[id]
      if (current) visibility[id] = { ...current, [action.kind]: action.value }
    }
    return { ...state, visibility }
  }
  if (action.type === 'clear') {
    return state.picked.length ? { ...state, picked: [] } : state
  }
  const picks =
    action.type === 'pick' ? [action.pick] : nodePicks(state.model, action.node)
  if (!picks.length || !picks.every((pick) => pickedPart(state.model, pick))) {
    return state
  }
  return {
    ...state,
    picked: applyPicks(state.picked, picks, action.additive),
  }
}

export function build123dReadout(
  state: Build123dViewState,
): SelectedComponent | null {
  const last = state.picked.at(-1)
  return last ? describePick(state.model, last) : null
}

export function build123dSelectedReferences(
  model: DecodedModel | null,
  picked: readonly Pick[],
): (GeometryRef | PartRef)[] {
  return picked.flatMap((pick) => {
    const reference = describePick(model, pick)?.reference
    return reference ? [reference] : []
  })
}

function describePick(
  model: DecodedModel | null,
  pick: Pick,
): SelectedComponent | null {
  const part = pickedPart(model, pick)
  if (!part) return null
  if (pick.kind === 'part') {
    return {
      kind: 'part',
      subject: part.name,
      reference: partReference(part.name, part.summary, part.provenance?.part),
    }
  }
  const { kind, index } = pick
  const entity = worldFacts(part, kind, index)
  return {
    kind,
    index,
    subject: part.name,
    ...(entity && {
      geometryType: geometryTypeLabel(entity.type),
      facts: entity.facts,
      reference: build123dReference(part, kind, index),
    }),
  }
}
