import * as React from 'react'
import type { BuildOptions, BuildReport, BuildRequest } from 'shared'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'

import { AgentBuilderProvider } from '@/hooks/useAgentBuilds'
import { getBuilderApi } from '@/kernels/replicad/builderApi'
import type { WorkerBuildResult } from '@/kernels/replicad/builderApi'
import { toBuildReport } from '@/kernels/replicad/buildReport'
import { inSeries } from '@/kernels/replicad/inSeries'
import type { LogEntry, ReplicadPreview } from '@/types'

type ReplicadState = {
  code: string
  /** The project file `code` came from, relative to the project directory. */
  file: string | null
  preview: ReplicadPreview | null
  error: Error | null
  workerReady: boolean
  isCompiling: boolean
  logs: LogEntry[]
  defaultParams: Record<string, unknown> | null
}

type ReplicadActions = {
  setCode: (code: string, file: string | null) => void
  build: (params?: Record<string, unknown>) => Promise<void>
  /**
   * Builds `request.source` straight away and answers with the result. Not
   * coalesced like `build`, which returns before a build it folded into
   * another has run, so the agent would never learn how its build went.
   */
  buildForAgent: (request: BuildRequest) => Promise<BuildReport>
  initWorker: () => Promise<void>
  clearLogs: () => void
}

const DEFAULT_SCRIPT = `
const { draw } = replicad;

const defaultParams = {
  baseWidth: { value: 20, min: 5, max: 40, step: 1 },
  height: { value: 100, min: 20, max: 150, step: 5 },
  thickness: { value: 5, min: 1, max: 10, step: 0.5 },
  filletRadius: { value: 1.7, min: 0.5, max: 5, step: 0.1 }
};

const main = (replicad, params) => {
  const baseWidth = params.baseWidth;
  const height = params.height;

  const profile = draw()
    .hLine(baseWidth)
    .smoothSplineTo([baseWidth * 1.5, height * 0.2], {
      endTangent: [0, 1],
    })
    .smoothSplineTo([baseWidth * 0.7, height * 0.7], {
      endTangent: [0, 1],
      startFactor: 3,
    })
    .smoothSplineTo([baseWidth , height], {
      endTangent: [0, 1],
      startFactor: 3,
    })
    .lineTo([0, height])
    .close();

  return profile
    .sketchOnPlane("XZ")
    .revolve()
    .shell(params.thickness, (f) => f.containsPoint([0, 0, height]))
    .fillet(params.filletRadius, (e) => e.inPlane("XY", height));
};
`

/**
 * The OCC worker behind `getBuilderApi()` is a singleton that outlives any
 * single store, so a store created for a newly opened project usually inherits
 * an already-initialized worker. Seeding `workerReady` from this avoids
 * flashing "Initializing Replicad..." on every project switch.
 */
let workerInitialized = false

export type ReplicadStore = ReturnType<typeof createReplicadStore>

export function createReplicadStore() {
  const builderApi = getBuilderApi()

  return createStore<ReplicadState & ReplicadActions>((set, get) => {
    const initWorker = async () => {
      try {
        const workerReady = await builderApi.init()
        workerInitialized = workerReady
        set({ workerReady })
      } catch (e) {
        console.error('Error initializing replicad worker:', e)
      }
    }

    const run = async (
      code: string,
      params?: Record<string, unknown>,
      options?: BuildOptions,
      file?: string | null,
    ): Promise<WorkerBuildResult> => {
      set({ isCompiling: true })
      try {
        const result = await builderApi.buildFromCode(
          code,
          params,
          options,
          file ?? undefined,
        )

        if (!result.error) {
          set({
            preview: { buildId: result.buildId, shapes: result.shapes },
            error: null,
            logs: result.logs,
            defaultParams: result.defaultParams || null,
          })
        } else {
          const errorLog: LogEntry = {
            type: 'error',
            text: `${result.message}${result.stack ? `\n${result.stack}` : ''}`,
            timestamp: Date.now(),
          }
          set({
            preview: null,
            error: new Error(result.message),
            logs: [...result.logs, errorLog] as LogEntry[],
            defaultParams: null,
          })
        }
        return result
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e))
        const errorLog: LogEntry = {
          type: 'error',
          text: err.message + (err.stack ? `\n${err.stack}` : ''),
          timestamp: Date.now(),
        }
        set({
          preview: null,
          error: err,
          logs: [errorLog],
          defaultParams: null,
        })
        return {
          error: true,
          message: err.message,
          stack: err.stack,
          location: null,
          logs: [],
        }
      } finally {
        set({ isCompiling: false })
      }
    }

    const build = async (params?: Record<string, unknown>) => {
      const { code, file } = get()
      if (!code) {
        set({ preview: null, error: null, logs: [], defaultParams: null })
        return
      }
      await run(code, params, undefined, file)
    }

    const buildForAgent = async ({
      source,
      file,
      geometrySummary,
    }: BuildRequest) => {
      set({ code: source, file })
      const started = performance.now()
      const result = await run(source, undefined, { geometrySummary }, file)
      return toBuildReport(result, performance.now() - started)
    }

    const runBuild = inSeries(build)

    return {
      code: DEFAULT_SCRIPT.trim(),
      file: null,
      workerReady: workerInitialized,
      isCompiling: false,
      preview: null,
      error: null,
      logs: [],
      defaultParams: null,
      setCode: (code: string, file: string | null) => set({ code, file }),
      build: runBuild,
      buildForAgent,
      initWorker,
      clearLogs: () => set({ logs: [] }),
    }
  })
}

const ReplicadContext = React.createContext<ReplicadStore | null>(null)

export function ReplicadProvider({ children }: { children: React.ReactNode }) {
  const [store] = React.useState(createReplicadStore)

  return (
    <ReplicadContext.Provider value={store}>
      <AgentBuilderProvider value={store.getState().buildForAgent}>
        {children}
      </AgentBuilderProvider>
    </ReplicadContext.Provider>
  )
}

export function useReplicad<T>(
  selector: (state: ReplicadState & ReplicadActions) => T,
): T {
  const store = React.useContext(ReplicadContext)

  if (!store) {
    throw new Error('useReplicad must be used within ReplicadProvider')
  }

  return useStore(store, selector)
}
