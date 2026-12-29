/*
Copyright (C) 2023-2026 SuperMind

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

*/
import { GlobeIcon, PaperclipIcon } from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import {
  PromptInputButton,
  PromptInputTools,
  usePromptInputAttachments,
} from '@/components/ai-elements/prompt-input'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import type { ParameterEnabled, PlaygroundConfig } from '../../types'
import { PlaygroundParameterPanel } from './playground-parameter-panel'

type PlaygroundInputToolsProps = {
  config: PlaygroundConfig
  disabled?: boolean
  leadingTools?: ReactNode
  onConfigChange: <K extends keyof PlaygroundConfig>(
    key: K,
    value: PlaygroundConfig[K]
  ) => void
  onParameterEnabledChange: (
    key: keyof ParameterEnabled,
    value: boolean
  ) => void
  parameterEnabled: ParameterEnabled
}

export function PlaygroundInputTools({
  config,
  disabled,
  leadingTools,
  onConfigChange,
  onParameterEnabledChange,
  parameterEnabled,
}: PlaygroundInputToolsProps) {
  const { t } = useTranslation()
  const attachments = usePromptInputAttachments()
  return (
    <PromptInputTools>
      {leadingTools && (
        <PromptInputTools className='max-[28rem]:me-auto @4xl/playground:hidden'>
          {leadingTools}
        </PromptInputTools>
      )}
      <Tooltip>
        <TooltipTrigger
          render={
            <PromptInputButton
              aria-label={t('Attach images')}
              className='text-muted-foreground hover:text-foreground font-medium'
              disabled={disabled}
              onClick={attachments.openFileDialog}
              variant='ghost'
            >
              <PaperclipIcon size={16} />
            </PromptInputButton>
          }
        />
        <TooltipContent>
          <p>{t('Attach images')}</p>
        </TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger
          render={
            <PromptInputButton
              aria-label={t('Web search')}
              aria-pressed={config.webSearch}
              className={cn(
                'font-medium',
                config.webSearch
                  ? 'bg-accent text-signal hover:text-signal'
                  : 'text-muted-foreground hover:text-foreground'
              )}
              disabled={disabled}
              onClick={() => onConfigChange('webSearch', !config.webSearch)}
              variant='ghost'
            >
              <GlobeIcon size={16} />
            </PromptInputButton>
          }
        />
        <TooltipContent>
          <p>{config.webSearch ? t('Web search: on') : t('Web search: off')}</p>
        </TooltipContent>
      </Tooltip>

      <PlaygroundParameterPanel
        config={config}
        disabled={disabled}
        onConfigChange={onConfigChange}
        onParameterEnabledChange={onParameterEnabledChange}
        parameterEnabled={parameterEnabled}
      />
    </PromptInputTools>
  )
}
