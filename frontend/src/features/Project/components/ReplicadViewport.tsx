import { Button } from '@heroui/react'
import { SlidersHorizontalIcon } from '@hugeicons/core-free-icons'
import * as React from 'react'

import { CadViewer } from '@/components-3d/cad-viewer/ReplicadViewer'
import type { StageHandle } from '@/components-3d/helpers/Stage'
import { BusyIndicator } from '@/components/cad/BusyIndicator'
import { ExportButton } from '@/components/cad/export/ExportButton'
import { PickModeMenu } from '@/components/cad/PickModeMenu'
import type { PickMode } from '@/components/cad/picks'
import { ResetViewButton } from '@/components/cad/ResetViewButton'
import { SelectionReadout } from '@/components/cad/SelectionReadout'
import { ViewportStatusBar } from '@/components/cad/ViewportStatusBar'
import { Icon } from '@/components/icons/HugeIcon'
import { useReplicad } from '@/hooks/useReplicad'
import { useReplicadInteraction } from '@/hooks/useReplicadInteraction'
import { cn } from '@/lib/utils'

import { useMentionInChat } from '../context/ChatMentionContext'
import { useEditor } from './editor/context'
import { ReplicadParametersPanel } from './editor/ReplicadParametersPanel'
import { ReplicadCompiler } from './ReplicadCompiler'
import { ReplicadExportDialog } from './ReplicadExportDialog'

export function ReplicadViewport() {
  const { project } = useEditor()
  const preview = useReplicad((state) => state.preview)
  const hasError = !!useReplicad((state) => state.error)
  const workerReady = useReplicad((state) => state.workerReady)
  const isCompiling = useReplicad((state) => state.isCompiling)
  const defaultParams = useReplicad((state) => state.defaultParams)
  const build = useReplicad((state) => state.build)
  const stageRef = React.useRef<StageHandle>(null)
  const interaction = useReplicadInteraction(preview)
  const mentionInChat = useMentionInChat()
  const [mode, setMode] = React.useState<PickMode>('faces-and-edges')
  const [showParams, setShowParams] = React.useState(true)
  const [isExportOpen, setIsExportOpen] = React.useState(false)

  const hasParams = React.useMemo(() => {
    return defaultParams ? Object.keys(defaultParams).length > 0 : false
  }, [defaultParams])

  const vars = React.useMemo(() => {
    const v: Record<string, unknown> = {}
    for (const [key, config] of Object.entries(defaultParams || {})) {
      v[key] = (config as Record<string, unknown>)?.value
    }
    return v
  }, [defaultParams])

  return (
    <div className='relative h-full w-full'>
      <ReplicadCompiler />
      {!workerReady && (
        <div className='absolute inset-0 flex items-center justify-center text-sm text-foreground/60'>
          Initializing Replicad...
        </div>
      )}
      {workerReady && (
        <CadViewer
          shapes={preview?.shapes ?? []}
          hasError={hasError}
          mode={mode}
          stageRef={stageRef}
          interaction={interaction}
        />
      )}

      <ViewportStatusBar>
        <ResetViewButton stageRef={stageRef} />
        <SelectionReadout
          selection={interaction.selection}
          count={interaction.count}
          references={interaction.references}
          onMention={mentionInChat}
        />
        <BusyIndicator active={isCompiling} label='Compiling...' />
      </ViewportStatusBar>
      {/* Viewport Ribbon Bar */}
      {workerReady && (
        <div className='absolute top-2 left-2 right-2 z-20 flex justify-end gap-2 pointer-events-none'>
          {hasParams && (
            <Button
              onPress={() => setShowParams((prev) => !prev)}
              isIconOnly
              size='sm'
              className={cn(
                'pointer-events-auto bg-background/80 backdrop-blur-sm rounded-md border shadow-sm flex items-center justify-center transition-colors hover:text-foreground min-w-0 h-8 w-8',
                showParams
                  ? 'text-foreground border-2 border-accent bg-accent/10'
                  : 'text-foreground/60',
              )}
              aria-label='Toggle parameters panel'
            >
              <Icon icon={SlidersHorizontalIcon} size={14} />
            </Button>
          )}

          <PickModeMenu value={mode} onChange={setMode} />
          <ExportButton onPress={() => setIsExportOpen(true)} />
        </div>
      )}
      {/* Floating Parameters Panel */}
      {workerReady && hasParams && defaultParams && showParams && (
        <div className='absolute z-10 top-10 right-0'>
          <ReplicadParametersPanel
            defaultParams={defaultParams}
            vars={vars}
            onApply={build}
          />
        </div>
      )}

      {/* Export Dialog */}
      {isExportOpen && (
        <ReplicadExportDialog
          isOpen={isExportOpen}
          onClose={() => setIsExportOpen(false)}
          project={project}
          shapes={preview?.shapes}
        />
      )}
    </div>
  )
}
