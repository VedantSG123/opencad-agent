import type { BuildReport, OpenSCADBuildRequest } from 'shared'
import type {
  AppSettings,
  ResolvedTheme,
  ThemeSetting,
  UserPreferences,
  UserPreferencesPatch,
} from 'shared'
import type {
  Build123dCancelRequest,
  Build123dProjectRequest,
  Build123dSourceRequest,
  Build123dExportFormat,
  Build123dExportResult,
  Build123dResult,
} from 'shared/build123d'
import type { PythonEnvStatus, PythonInstallProgress } from 'shared/python'

export interface WatchEvent {
  event: 'fs:watch'
  directory: string
  type: 'change' | 'add' | 'unlink' | 'addDir' | 'unlinkDir'
  path: string
}

export interface FSEntryPlain {
  name: string
  isDirectory: boolean
  isFile: boolean
}

export type Result<T> =
  | { success: true; data: T }
  | { success: false; error: { code: string; message: string } }

export interface OpenSCADRequest {
  action: 'compile' | 'export' | 'checkSyntax'
  main: { path: string; code: string }
  overrides?: Record<string, { content: string }>
  projectDirectory?: string
  vars?: Record<string, unknown>
  format?: string
}

export interface OpenSCADIpcResult {
  blob: Uint8Array | null
  format: string | null
  stdout: string[]
  stderr: string[]
  error: boolean
  parameterSet?: unknown
}

export interface PerfMetrics {
  mainMetrics: { cpu: number; mem: number } | null
  rendererMetrics: { cpu: number; mem: number } | null
}

export interface ElectronAPI {
  isElectron: boolean
  backendPort: number
  platform: string
  initialTheme: ThemeSetting
  initialResolvedTheme: ResolvedTheme
  getSettings: () => Promise<Result<AppSettings>>
  setTheme: (theme: ThemeSetting) => Promise<Result<ResolvedTheme>>
  onThemeUpdated: (handler: (theme: ResolvedTheme) => void) => () => void
  getUserPreferences: () => Promise<Result<UserPreferences>>
  updateUserPreferences: (
    patch: UserPreferencesPatch,
  ) => Promise<Result<UserPreferences>>
  pingBackend: () => Promise<Result<string>>
  openFileDialog: (options: {
    mode: 'file' | 'directory'
    extension?: string
  }) => Promise<Result<{ canceled: boolean; filePaths: string[] }>>
  chooseExportDestination: (
    filename: string,
  ) => Promise<Result<{ id: string; filename: string } | null>>
  writeExportFile: (id: string, bytes: Uint8Array) => Promise<Result<void>>
  discardExportDestination: (id: string) => Promise<Result<void>>
  readFile: (filePath: string) => Promise<Result<string>>
  writeFile: (filePath: string, content: string) => Promise<Result<void>>
  mkdir: (dirPath: string) => Promise<Result<void>>
  delete: (filePath: string) => Promise<Result<void>>
  rename: (oldPath: string, newPath: string) => Promise<Result<void>>
  readdir: (dirPath: string) => Promise<Result<string[]>>
  readdirWithTypes: (dirPath: string) => Promise<Result<FSEntryPlain[]>>
  exists: (filePath: string) => Promise<Result<boolean>>
  watchDirectory: (dirPath: string) => Promise<Result<void>>
  onWatch: (handler: (event: WatchEvent) => void) => () => void
  refreshProjectRoots: () => Promise<Result<{ count: number }>>
  addProjectRoot: (directory: string) => Promise<Result<{ count: number }>>
  buildOpenSCAD: (request: OpenSCADBuildRequest) => Promise<Result<BuildReport>>
  compileOpenSCAD: (
    main: { path: string; code: string },
    overrides?: Record<string, { content: string }>,
    projectDirectory?: string,
    vars?: Record<string, unknown>,
  ) => Promise<Result<OpenSCADIpcResult>>
  exportOpenSCAD: (
    main: { path: string; code: string },
    format: string,
    overrides?: Record<string, { content: string }>,
    projectDirectory?: string,
    vars?: Record<string, unknown>,
  ) => Promise<Result<OpenSCADIpcResult>>
  checkSyntaxOpenSCAD: (
    main: { path: string; code: string },
    overrides?: Record<string, { content: string }>,
    projectDirectory?: string,
  ) => Promise<Result<OpenSCADIpcResult>>
  executeOpenSCAD: (
    request: OpenSCADRequest,
  ) => Promise<Result<OpenSCADIpcResult>>
  runBuild123d: (
    request: Build123dProjectRequest,
  ) => Promise<Result<Build123dResult>>
  runBuild123dSource: (
    request: Build123dSourceRequest,
  ) => Promise<Result<Build123dResult>>
  exportBuild123d: (
    request: Build123dProjectRequest & { format: Build123dExportFormat },
  ) => Promise<Result<Build123dExportResult>>
  cancelBuild123dRun: (
    request: Build123dCancelRequest,
  ) => Promise<Result<boolean>>
  getPythonStatus: () => Promise<Result<PythonEnvStatus>>
  installPython: () => Promise<Result<PythonEnvStatus>>
  repairPython: () => Promise<Result<PythonEnvStatus>>
  cancelPythonInstall: () => Promise<Result<boolean>>
  setPythonInterpreter: (
    interpreter: string | null,
  ) => Promise<Result<PythonEnvStatus>>
  onPythonProgress: (
    handler: (progress: PythonInstallProgress) => void,
  ) => () => void
  onMetrics: (handler: (metrics: PerfMetrics) => void) => () => void
  storeCredential: (providerId: string, auth: unknown) => Promise<Result<void>>
  isEncryptionAvailable: () => Promise<Result<boolean>>
  openExternal: (url: string) => Promise<Result<void>>
}

declare global {
  interface Window {
    electron?: ElectronAPI
  }
}
