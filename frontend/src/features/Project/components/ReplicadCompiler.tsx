import * as React from 'react'
import { toast } from 'sonner'

import { FSNotReadyError } from '@/hooks/useFileSyncWS'
import { type KernelFilesState, useKernelFiles } from '@/hooks/useKernelFiles'
import { useReplicad } from '@/hooks/useReplicad'
import { toFsPath } from '@/lib/utils'

import { useEditor } from './editor/context'

export function ReplicadCompiler() {
  const { project, readFile } = useEditor()
  const [fsContent, setFsContent] = React.useState<string | undefined>()

  const mainFilePath = React.useMemo(() => {
    if (!project?.file || !project.directory) return null
    return toFsPath(project.directory, project.file)
  }, [project])
  const mainFile = mainFilePath?.replace(/^\//, '') ?? null

  const selectMainFileContent = React.useCallback(
    (state: KernelFilesState) =>
      mainFilePath ? state.files[mainFilePath]?.content : undefined,
    [mainFilePath],
  )
  const editorContent = useKernelFiles(selectMainFileContent)

  React.useEffect(() => {
    let cancelled = false
    if (!mainFile || editorContent !== undefined) {
      Promise.resolve().then(() => {
        if (!cancelled) {
          setFsContent(undefined)
        }
      })
      return
    }

    readFile(mainFile)
      .then((content) => {
        if (!cancelled) setFsContent(content)
      })
      .catch((error) => {
        if (cancelled) return
        if (error instanceof FSNotReadyError) return
        toast.error('Failed to read file from remote FS')
      })

    return () => {
      cancelled = true
    }
  }, [mainFile, editorContent, readFile])

  const mainFileContent = editorContent ?? fsContent

  const setCode = useReplicad((state) => state.setCode)
  const build = useReplicad((state) => state.build)
  const initWorker = useReplicad((state) => state.initWorker)
  const workerReady = useReplicad((state) => state.workerReady)

  React.useEffect(() => {
    initWorker()
  }, [initWorker])

  React.useEffect(() => {
    if (!workerReady || mainFileContent === undefined) return

    const timer = setTimeout(() => {
      setCode(mainFileContent, mainFile)
      build()
    }, 500)

    return () => clearTimeout(timer)
  }, [mainFileContent, workerReady, setCode, build, mainFile])

  return null
}
