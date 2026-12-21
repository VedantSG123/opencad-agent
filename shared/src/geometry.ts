import { z } from 'zod'

const finiteSchema = z.number().finite()
const pointSchema = z.tuple([finiteSchema, finiteSchema, finiteSchema])

const measureSchema = z.object({
  name: z.string(),
  quantity: z.enum(['length', 'area', 'volume', 'angle']),
  value: finiteSchema,
})
const vectorSchema = z.object({
  name: z.string(),
  quantity: z.enum(['point', 'direction']),
  value: pointSchema,
})
const labelSchema = z.object({
  name: z.string(),
  quantity: z.literal('label'),
  value: z.string(),
})
const facesSchema = z.object({
  name: z.string(),
  quantity: z.literal('faces'),
  value: z.array(z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)),
})
const boundsSchema = z.object({
  name: z.string(),
  quantity: z.literal('bounds'),
  value: z.object({ min: pointSchema, max: pointSchema }),
})

/**
 * One named measurement of a face or an edge. The kernel decides which facts
 * an entity carries; `quantity` only says how a value is read - a point moves
 * with its part, a direction only turns with it, a length does neither.
 */
export const entityFactSchema = z.discriminatedUnion('quantity', [
  measureSchema,
  vectorSchema,
  labelSchema,
  facesSchema,
])
export type EntityFact = z.infer<typeof entityFactSchema>

/** A fact that still means something once the build it came from is gone. */
export const referenceFactSchema = z.discriminatedUnion('quantity', [
  measureSchema,
  vectorSchema,
  labelSchema,
  boundsSchema,
])
export type ReferenceFact = z.infer<typeof referenceFactSchema>

const referencedFaceSchema = z.object({
  type: z.string(),
  facts: z.array(referenceFactSchema),
})

export const SOURCE_TEXT_LIMIT = 200

const sourceTextSchema = z
  .string()
  .min(1)
  .max(SOURCE_TEXT_LIMIT)
  .refine((text) => !/[\r\n]/.test(text), {
    message: 'Source text must be a single line.',
  })

export const sourceLocationSchema = z.object({
  file: z
    .string()
    .refine(
      (file) =>
        ![':', '\\', '\r', '\n', '\0'].some((character) =>
          file.includes(character),
        ) &&
        file
          .split('/')
          .every((segment) => segment && segment !== '.' && segment !== '..'),
      { message: 'Source files must be relative to the project directory.' },
    ),
  line: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  function: sourceTextSchema.optional(),
  /** The code on that line when the build ran, which may have moved since. */
  text: sourceTextSchema.optional(),
  inferred: z.literal(true).optional(),
})
export type SourceLocation = z.infer<typeof sourceLocationSchema>

export const entitySourceSchema = z.object({
  madeBy: sourceLocationSchema,
  changedBy: sourceLocationSchema.optional(),
})
export type EntitySource = z.infer<typeof entitySourceSchema>

function locationText(source: SourceLocation): string {
  return [
    `${source.file}:${source.line}`,
    ...(source.inferred ? ['(inferred)'] : []),
    ...(source.function ? [`in ${source.function}`] : []),
    ...(source.text ? [`\`${source.text}\``] : []),
  ].join(' ')
}

export function sourceLines({
  madeBy,
  changedBy,
}: Partial<EntitySource>): string[] {
  return [
    ...(madeBy ? [`- Made by: ${locationText(madeBy)}`] : []),
    ...(changedBy ? [`- Last changed by: ${locationText(changedBy)}`] : []),
  ]
}

/**
 * A face or edge the user pointed at, frozen when they pointed at it.
 *
 * The project rebuilds continuously, so nothing here points back into a build:
 * face and edge indices are the kernel's traversal order and have no
 * counterpart in the source the agent edits. The facts are what it matches
 * its code against, in world coordinates.
 */
export const geometryRefSchema = z.object({
  /** The placed part's name, as the part tree shows it. */
  part: z.string(),
  kind: z.enum(['face', 'edge']),
  /** The kernel's surface or curve type, e.g. 'PLANE' or 'CIRCLE'. */
  type: z.string(),
  facts: z.array(referenceFactSchema),
  adjacentFaces: z.array(referencedFaceSchema).optional(),
  madeBy: sourceLocationSchema.optional(),
  changedBy: sourceLocationSchema.optional(),
})
export type GeometryRef = z.infer<typeof geometryRefSchema>

export function isReferenceFact(
  fact: EntityFact,
): fact is Exclude<EntityFact, { quantity: 'faces' }> {
  return fact.quantity !== 'faces'
}

/** build123d's `GeomType` names are upper case: 'PLANE' reads as 'Plane'. */
export function geometryTypeLabel(type: string): string {
  return type.charAt(0) + type.slice(1).toLowerCase()
}

/** 'halfAngle' reads as 'Half angle'. */
export function factLabel(name: string): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function number(value: number): string {
  const rounded = Math.round(value * 1000) / 1000
  return String(Object.is(rounded, -0) ? 0 : rounded)
}

function coordinates(point: [number, number, number]): string {
  return `(${point.map(number).join(', ')})`
}

export function factValue(fact: EntityFact | ReferenceFact): string {
  switch (fact.quantity) {
    case 'length':
      return `${number(fact.value)} mm`
    case 'area':
      return `${number(fact.value)} mm²`
    case 'volume':
      return `${number(fact.value)} mm³`
    case 'bounds':
      return `${coordinates(fact.value.min)} to ${coordinates(fact.value.max)} mm`
    case 'angle':
      return `${number(fact.value)}°`
    case 'point':
    case 'direction':
      return coordinates(fact.value)
    case 'faces':
      return fact.value.join(', ')
    case 'label':
      return fact.value
  }
}

/**
 * An adjacent face is folded onto one line, so an edge reads as what it is
 * before the detail of what it sits between.
 */
export function geometryRefText(ref: GeometryRef): string {
  const lines = [
    `${factLabel(ref.kind)} of part "${ref.part}": ${geometryTypeLabel(ref.type)} (world coordinates)`,
    ...sourceLines(ref),
    ...ref.facts.map((fact) => `- ${factLabel(fact.name)}: ${factValue(fact)}`),
  ]
  if (ref.adjacentFaces?.length) {
    lines.push('- Between faces:')
    for (const face of ref.adjacentFaces) {
      const facts = face.facts.map(
        (fact) => `${factLabel(fact.name).toLowerCase()} ${factValue(fact)}`,
      )
      lines.push(`  - ${geometryTypeLabel(face.type)}: ${facts.join(', ')}`)
    }
  }
  return lines.join('\n')
}
