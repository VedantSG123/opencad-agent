import { Button } from '@heroui/react'
import { ArrowLeft02Icon } from '@hugeicons/core-free-icons'
import { useState } from 'react'

import { FieldSelect } from '@/components/custom/FieldSelect'
import { Icon } from '@/components/icons/HugeIcon'
import type { Provider } from '@/types/provider'

import { ApiKeyConnectForm } from './ApiKeyConnectForm'
import { OAuthConnectFlow } from './OAuthConnectFlow'
import { ProviderLogo } from './ProviderLogo'

interface ConnectProviderViewProps {
  provider: Provider
  onBack: () => void
}

export function ConnectProviderView({
  provider,
  onBack,
}: ConnectProviderViewProps) {
  const [method, setMethod] = useState<'api_key' | 'oauth'>(
    provider.oauth ? 'oauth' : 'api_key',
  )

  return (
    <div className='flex flex-col gap-3'>
      <div className='flex items-center justify-between gap-2'>
        <h3 className='flex items-center gap-2 text-sm font-semibold'>
          <ProviderLogo providerId={provider.id} size={14} />
          Connect {provider.name}
        </h3>
        <Button
          autoFocus
          variant='ghost'
          size='sm'
          className='rounded-md'
          onPress={onBack}
        >
          <Icon icon={ArrowLeft02Icon} size={14} aria-hidden />
          Back to providers
        </Button>
      </div>

      {provider.oauth ? (
        <div className='flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3'>
          <label
            htmlFor='provider-authentication-method'
            className='text-sm font-medium'
          >
            Authentication method
          </label>
          <FieldSelect
            id='provider-authentication-method'
            value={method}
            onChange={(event) => {
              const next = event.target.value
              if (next === 'oauth' || next === 'api_key') setMethod(next)
            }}
          >
            <option value='oauth'>Browser sign-in</option>
            <option value='api_key'>API key</option>
          </FieldSelect>
        </div>
      ) : null}

      {method === 'oauth' && provider.oauth ? (
        <OAuthConnectFlow provider={provider} onDone={onBack} />
      ) : (
        <ApiKeyConnectForm provider={provider} onDone={onBack} />
      )}
    </div>
  )
}
