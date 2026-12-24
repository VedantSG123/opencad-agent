import { Button } from '@heroui/react'
import { useState } from 'react'
import { toast } from 'sonner'

import { extractErrorMessage } from '@/hooks/useProjects'
import {
  useAuthorizeOAuth,
  useCompleteOAuth,
  useInvalidateProviders,
} from '@/hooks/useProviders'
import type { OAuthAuthorization, Provider } from '@/types/provider'

interface OAuthConnectFlowProps {
  provider: Provider
  onDone: () => void
}

type FlowState = 'idle' | 'authorizing' | 'waiting' | 'error'

function openExternalUrl(url: string) {
  if (window.electron) {
    void window.electron.openExternal(url)
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}

export function OAuthConnectFlow({ provider, onDone }: OAuthConnectFlowProps) {
  const [state, setState] = useState<FlowState>('idle')
  const [authorization, setAuthorization] = useState<OAuthAuthorization | null>(
    null,
  )
  const [errorMessage, setErrorMessage] = useState('')

  const { mutateAsync: authorize } = useAuthorizeOAuth()
  const { mutateAsync: completeOAuth } = useCompleteOAuth()
  const { invalidateProviders } = useInvalidateProviders()

  async function runCompletion() {
    setState('waiting')
    try {
      await completeOAuth(provider.id)
      await invalidateProviders()
      toast.success(`${provider.name} connected`)
      onDone()
    } catch (error) {
      setErrorMessage(extractErrorMessage(error, 'Authorization failed'))
      setState('error')
    }
  }

  async function handleSignIn() {
    setState('authorizing')
    try {
      const auth = await authorize(provider.id)
      setAuthorization(auth)
      openExternalUrl(auth.url)
      if (auth.method === 'auto') {
        await runCompletion()
      } else {
        setState('waiting')
      }
    } catch (error) {
      setErrorMessage(extractErrorMessage(error, 'Failed to start sign-in'))
      setState('error')
    }
  }

  return (
    <div className='flex flex-col gap-3 border-t border-border pt-3'>
      <p className='text-sm text-muted'>{provider.oauth?.description}</p>

      {state === 'idle' && (
        <Button
          className='self-start rounded-md'
          size='sm'
          variant='primary'
          onPress={() => void handleSignIn()}
        >
          Sign in…
        </Button>
      )}

      {state === 'authorizing' && (
        <p className='text-sm text-muted-foreground'>Opening browser…</p>
      )}

      {state === 'waiting' && (
        <div className='flex flex-col gap-3'>
          {authorization && (
            <p className='text-sm text-muted-foreground'>
              {authorization.instructions}
            </p>
          )}
          <p className='text-sm text-muted-foreground'>
            Waiting for you to complete sign-in…
          </p>
          {authorization?.method === 'manual' && (
            <Button
              variant='outline'
              size='sm'
              className='self-start'
              onPress={() => void runCompletion()}
            >
              I&apos;ve completed sign-in
            </Button>
          )}
        </div>
      )}

      {state === 'error' && (
        <div className='flex flex-col gap-3'>
          <div role='alert' className='border-l-2 border-danger pl-2 text-sm'>
            <p>{errorMessage}</p>
          </div>
          <Button
            variant='outline'
            size='sm'
            className='self-start'
            onPress={() => void handleSignIn()}
          >
            Retry
          </Button>
        </div>
      )}
    </div>
  )
}
