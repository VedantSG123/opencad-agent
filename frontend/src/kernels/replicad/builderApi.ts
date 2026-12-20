import type { Remote } from 'comlink'
import { wrap } from 'comlink'
import type { BuildOptions } from 'shared'

import type { ExportConfiguration, ExportFileTypes } from '@/types'
import type { CadWorkerService } from '@/workers/replicad/worker'
import CadWorker from '@/workers/replicad/worker?worker'

import type { ReplicadSelectionRequest } from './selection'

class BuilderApi {
  private worker: Worker
  private workerApi: Remote<CadWorkerService>

  constructor() {
    this.worker = new CadWorker()
    this.workerApi = wrap<CadWorkerService>(this.worker)
  }

  /**
   * Initialize the worker
   */
  async init() {
    return await this.workerApi.init()
  }

  /**
   * Build CAD shapes from code
   */
  async buildFromCode(
    code: string,
    params?: Record<string, unknown>,
    options?: BuildOptions,
    file?: string,
  ) {
    return await this.workerApi.buildFromCode(code, params, options, file)
  }

  /**
   * Export shapes to file
   */
  async exportToFile(
    fileType: ExportFileTypes = 'stl',
    memoKey: string = 'default_shapes',
    config?: ExportConfiguration,
  ) {
    return await this.workerApi.exportToFile(fileType, memoKey, config)
  }

  inspectSelection(request: ReplicadSelectionRequest) {
    return this.workerApi.inspectSelection(request)
  }

  /**
   * Terminate the worker
   */
  terminate() {
    this.worker.terminate()
  }
}

// Create a singleton instance
let builderApiInstance: BuilderApi | null = null

/**
 * Get the singleton instance of the BuilderApi
 */
export type WorkerBuildResult = Awaited<
  ReturnType<CadWorkerService['buildFromCode']>
>

export function getBuilderApi(): BuilderApi {
  if (!builderApiInstance) {
    builderApiInstance = new BuilderApi()
  }
  return builderApiInstance
}

/**
 * Terminate the current worker instance and reset the singleton
 */
export function terminateBuilderApi() {
  if (builderApiInstance) {
    builderApiInstance.terminate()
    builderApiInstance = null
  }
}

export default BuilderApi
