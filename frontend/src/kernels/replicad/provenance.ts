import type {
  OpenCascadeInstance,
  TopoDS_Shape,
  TopTools_ListOfShape,
} from 'replicad-opencascadejs/src/replicad_with_exceptions.js'
import type { EntitySource, SourceLocation } from 'shared/geometry'
import { SOURCE_TEXT_LIMIT, sourceLocationSchema } from 'shared/geometry'

import { sandboxFunction, sandboxLocation } from '@/workers/replicad/vm'

const HASH_CODE_MAX = 2147483647

/**
 * V8 keeps 10 frames by default. Replicad builds sketch edges five frames
 * below the script, and its deeper paths are unmeasured.
 */
const STACK_TRACE_LIMIT = 100

const RESULT_ACCESSORS = [
  'Shape',
  'ModifiedShape',
  'Edge',
  'Wire',
  'Face',
  'Vertex',
  'Shell',
  'Solid',
] as const

/**
 * Builders replicad hands its inputs to after constructing them. Fillet and
 * chamfer are left out: they take the solid when constructed, and replicad
 * deletes the edges it adds before reading the result. So is `MakeWire`, which
 * copies the edges it is given without recording any history. A loft needs
 * no entry: everything it makes is made by its own line.
 */
const INPUT_METHODS: Partial<Record<string, readonly string[]>> = {
  BRepOffsetAPI_MakePipeShell: ['Add_1'],
  BRepOffsetAPI_MakeThickSolid: ['MakeThickSolidByJoin'],
}

// The bindings type each enum member as `{}` and the explorer's argument as the whole enum.
type ShapeKind = ConstructorParameters<
  OpenCascadeInstance['TopExp_Explorer_2']
>[1]

// V8 and JavaScriptCore both read this; the DOM library does not declare it.
const StackError = Error as ErrorConstructor & { stackTraceLimit: number }

// The bindings type HashCode with Graphic3d_ZLayerId, which they never declare.
type HashableShape = { HashCode(upperBound: number): number }

function hashOf(shape: TopoDS_Shape): number {
  return (shape as unknown as HashableShape).HashCode(HASH_CODE_MAX)
}

type Builder = {
  Shape(): TopoDS_Shape
  Modified(shape: TopoDS_Shape): TopTools_ListOfShape
  Generated(shape: TopoDS_Shape): TopTools_ListOfShape
  /** The faces a sweep starts and ends on. */
  FirstShape?(): TopoDS_Shape
  LastShape?(): TopoDS_Shape
}

type BuilderClass = {
  new (...args: unknown[]): Builder
  prototype: Builder
}

type Method = (...args: unknown[]) => unknown

class ShapeMap<T> {
  readonly #buckets = new Map<number, { shape: TopoDS_Shape; value: T }[]>()

  get(shape: TopoDS_Shape): T | undefined {
    const bucket = this.#buckets.get(hashOf(shape))
    return bucket?.find((entry) => entry.shape.IsSame(shape))?.value
  }

  /** Returns false when the shape was already a key, so the caller still owns it. */
  set(shape: TopoDS_Shape, value: T): boolean {
    const hash = hashOf(shape)
    const bucket = this.#buckets.get(hash) ?? []
    const entry = bucket.find((candidate) => candidate.shape.IsSame(shape))
    if (entry) {
      entry.value = value
      return false
    }
    bucket.push({ shape, value })
    this.#buckets.set(hash, bucket)
    return true
  }

  deleteShapes(): void {
    for (const bucket of this.#buckets.values()) {
      bucket.forEach(({ shape }) => shape.delete())
    }
    this.#buckets.clear()
  }
}

function changed(made: SourceLocation, by: SourceLocation): EntitySource {
  return made.file === by.file && made.line === by.line
    ? { madeBy: made }
    : { madeBy: made, changedBy: by }
}

export type ReplicadTrace = {
  run<T>(build: () => T): T
  sourceOf: (shape: TopoDS_Shape) => EntitySource | undefined
  /** What stopped tracing, after which the build has no sources. */
  readonly failure: { error: unknown } | null
  dispose(): void
}

/**
 * Records, for one run of a replicad script, which line made each face and
 * edge and which line last changed it.
 *
 * Replicad creates an OCCT builder for every operation and keeps only its
 * result, so the run replaces the builder classes on `oc` to hold on to each
 * builder and read its history when replicad first reads its result.
 */
export function traceReplicadRun(
  oc: OpenCascadeInstance,
  { file, code }: { file: string; code: string },
): ReplicadTrace {
  const sources = new ShapeMap<EntitySource>()
  const lines = code.split('\n')
  const fileCheck = sourceLocationSchema.shape.file.safeParse(file)
  const kinds = [
    oc.TopAbs_ShapeEnum.TopAbs_FACE as ShapeKind,
    oc.TopAbs_ShapeEnum.TopAbs_EDGE as ShapeKind,
  ]
  const vertexKind = oc.TopAbs_ShapeEnum.TopAbs_VERTEX as ShapeKind
  const anything = oc.TopAbs_ShapeEnum.TopAbs_SHAPE as ShapeKind
  let failure: { error: unknown } | null = fileCheck.success
    ? null
    : { error: new Error(`${fileCheck.error.issues[0].message} Got: ${file}`) }

  function subShapes(shape: TopoDS_Shape, kind: ShapeKind): TopoDS_Shape[] {
    const seen = new ShapeMap<true>()
    const found: TopoDS_Shape[] = []
    const explorer = new oc.TopExp_Explorer_2(shape, kind, anything)
    try {
      for (; explorer.More(); explorer.Next()) {
        const current = explorer.Current()
        if (seen.set(current, true)) found.push(current)
        else current.delete()
      }
    } finally {
      explorer.delete()
    }
    return found
  }

  /** Empties and frees `list`: the bindings return a new copy from each history query. */
  function listed(list: TopTools_ListOfShape): TopoDS_Shape[] {
    const shapes: TopoDS_Shape[] = []
    try {
      while (list.Size() > 0) {
        shapes.push(list.First_1())
        list.RemoveFirst()
      }
    } finally {
      list.delete()
    }
    return shapes
  }

  function callSite(): SourceLocation | null {
    const stack = new Error().stack
    const location = sandboxLocation(stack)
    if (!location || location.line > lines.length) return null
    const name = sandboxFunction(stack)
    const text = lines[location.line - 1].trim().slice(0, SOURCE_TEXT_LIMIT)
    return {
      file,
      line: location.line,
      ...(name && { function: name }),
      ...(text && { text }),
    }
  }

  function record(
    builder: Builder,
    readResult: () => TopoDS_Shape,
    site: SourceLocation,
    inputs: TopoDS_Shape[],
    isTransform: boolean,
  ): void {
    const scratch: TopoDS_Shape[] = []
    const origins = new ShapeMap<EntitySource | null>()
    const generated = new ShapeMap<true>()
    const untouched = new ShapeMap<true>()
    const caps = new ShapeMap<true>()
    const markGenerated = (entity: TopoDS_Shape) => {
      for (const output of listed(builder.Generated(entity))) {
        scratch.push(output)
        generated.set(output, true)
      }
    }
    try {
      for (const input of inputs) {
        for (const kind of kinds) {
          for (const entity of subShapes(input, kind)) {
            scratch.push(entity)
            untouched.set(entity, true)
            const known = sources.get(entity) ?? null
            for (const output of listed(builder.Modified(entity))) {
              scratch.push(output)
              if (!origins.get(output)) origins.set(output, known)
            }
            markGenerated(entity)
          }
        }
        for (const vertex of subShapes(input, vertexKind)) {
          scratch.push(vertex)
          markGenerated(vertex)
        }
      }

      for (const cap of [builder.FirstShape?.(), builder.LastShape?.()]) {
        if (!cap) continue
        scratch.push(cap)
        if (cap.IsNull()) continue
        for (const kind of kinds) {
          for (const entity of subShapes(cap, kind)) {
            scratch.push(entity)
            caps.set(entity, true)
          }
        }
      }

      const result = readResult()
      const root = inputs.length > 0 ? sources.get(inputs[0]) : undefined
      const rootSource = isTransform && root ? root : { madeBy: site }
      if (!sources.set(result, rootSource)) result.delete()

      for (const kind of kinds) {
        for (const entity of subShapes(result, kind)) {
          const source = entitySource(entity)
          if (!source || !sources.set(entity, source)) entity.delete()
        }
      }
    } finally {
      scratch.forEach((shape) => shape.delete())
    }

    function entitySource(entity: TopoDS_Shape): EntitySource | null {
      const origin = origins.get(entity)
      if (origin !== undefined) {
        if (isTransform) return origin
        return changed(origin?.madeBy ?? site, site)
      }
      if (generated.get(entity)) return { madeBy: site }
      if (untouched.get(entity)) return null
      if (sources.get(entity)) return null
      if (caps.get(entity)) return { madeBy: site }
      return inputs.length > 0
        ? { madeBy: { ...site, inferred: true } }
        : { madeBy: site }
    }
  }

  function shapesIn(args: unknown[]): TopoDS_Shape[] {
    return args.filter(
      (arg): arg is TopoDS_Shape => arg instanceof oc.TopoDS_Shape,
    )
  }

  function track(name: string, Original: BuilderClass): BuilderClass {
    const isTransform = /^BRepBuilderAPI_G?Transform/.test(name)
    const inputMethods = INPUT_METHODS[name] ?? []
    const Tracked = function (...args: unknown[]) {
      const builder = new Original(...args)
      const site = failure ? null : callSite()
      if (!site) return builder
      const inputs = shapesIn(args)
      let recorded = false
      for (const method of inputMethods) {
        const call = (builder as unknown as Record<string, Method>)[method]
        Object.defineProperty(builder, method, {
          configurable: true,
          value(...methodArgs: unknown[]) {
            if (!recorded) inputs.push(...shapesIn(methodArgs))
            return call.apply(builder, methodArgs)
          },
        })
      }
      for (const accessor of RESULT_ACCESSORS) {
        const read = (Original.prototype as Record<string, unknown>)[accessor]
        if (typeof read !== 'function') continue
        Object.defineProperty(builder, accessor, {
          configurable: true,
          value(...accessorArgs: unknown[]) {
            const output: unknown = read.apply(builder, accessorArgs)
            if (!recorded && !failure) {
              recorded = true
              try {
                record(
                  builder,
                  () => Original.prototype.Shape.call(builder),
                  site,
                  inputs,
                  isTransform,
                )
              } catch (error) {
                failure = { error }
                sources.deleteShapes()
              }
            }
            return output
          },
        })
      }
      return builder
    } as unknown as BuilderClass
    Tracked.prototype = Original.prototype
    return Tracked
  }

  function builderClasses(): [string, BuilderClass][] {
    const module = oc as unknown as Record<string, unknown>
    return Object.keys(module).flatMap((name) => {
      if (!/^BRep\w*API_/.test(name)) return []
      const candidate = module[name]
      if (typeof candidate !== 'function') return []
      const prototype = (candidate as { prototype?: Partial<Builder> })
        .prototype
      const isBuilder =
        typeof prototype?.Shape === 'function' &&
        typeof prototype.Modified === 'function' &&
        typeof prototype.Generated === 'function'
      return isBuilder ? [[name, candidate as BuilderClass]] : []
    })
  }

  return {
    run<T>(build: () => T): T {
      if (failure) return build()
      const module = oc as unknown as Record<string, unknown>
      const originals = builderClasses()
      const limit = StackError.stackTraceLimit
      StackError.stackTraceLimit = Math.max(limit, STACK_TRACE_LIMIT)
      for (const [name, Original] of originals) {
        module[name] = track(name, Original)
      }
      try {
        return build()
      } finally {
        for (const [name, Original] of originals) module[name] = Original
        StackError.stackTraceLimit = limit
      }
    },
    sourceOf: (shape) => (failure ? undefined : sources.get(shape)),
    get failure() {
      return failure
    },
    dispose() {
      sources.deleteShapes()
    },
  }
}
