import * as React from 'react'
import * as THREE from 'three'

import { CadViewer } from '../components-3d/cad-viewer/ReplicadViewer'
import { ReplicadProvider, useReplicad } from '../hooks/useReplicad'
import { useReplicadInteraction } from '../hooks/useReplicadInteraction'

THREE.Object3D.DEFAULT_UP.set(0, 0, 1)

function CadTestScene() {
  const preview = useReplicad((state) => state.preview)
  const interaction = useReplicadInteraction(preview, false)
  const hasError = !!useReplicad((state) => state.error)
  const build = useReplicad((state) => state.build)
  const initWorker = useReplicad((state) => state.initWorker)
  const workerReady = useReplicad((state) => state.workerReady)

  React.useEffect(() => {
    initWorker()
  }, [initWorker])

  React.useEffect(() => {
    if (workerReady) {
      build()
    }
  }, [build, workerReady])

  if (!workerReady) {
    return (
      <div className='w-full h-full fixed top-0 left-0 -z-10 bg-background flex items-center justify-center text-foreground'>
        Loading...
      </div>
    )
  }

  return (
    <div className='w-full h-screen fixed top-0 left-0 -z-10 bg-background'>
      <CadViewer
        shapes={preview?.shapes ?? []}
        hasError={hasError}
        interaction={interaction}
      />
    </div>
  )
}

export default function CadTest() {
  return (
    <ReplicadProvider>
      <CadTestScene />
    </ReplicadProvider>
  )
}
