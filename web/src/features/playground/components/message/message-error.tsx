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
import {
  CaretDownIcon,
  WarningCircleIcon,
  WarningIcon,
  GearSixIcon,
  ArrowRightIcon,
  WalletIcon,
} from '@phosphor-icons/react'
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { useSidebarModuleVisibility } from '@/hooks/use-sidebar-config'
import { formatTimestampToDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  FALLBACK_ERROR_CONTENT,
  getMessageErrorState,
  isAdminRole,
  MODEL_PRICING_SETTINGS_PATH,
} from '../../lib'
import type { Message } from '../../types'

interface MessageErrorProps {
  message: Message
  className?: string
  actions?: ReactNode
}

/**
 * Display error messages using Alert component
 * Following ai-elements pattern for error handling
 */
export function MessageError({
  message,
  className = '',
  actions,
}: MessageErrorProps) {
  const { t } = useTranslation()
  const user = useAuthStore((s) => s.auth.user)
  const errorState = getMessageErrorState(message, isAdminRole(user?.role))

  if (!errorState) {
    return null
  }

  if (message.errorCode === 'rate_limit_exceeded') {
    return (
      <Alert tone='warning' className={className}>
        <WarningIcon />
        <AlertTitle>{t('Too many requests')}</AlertTitle>
        <AlertDescription className='flex flex-col items-start gap-1'>
          <span>
            {message.retryAt && message.retryAt > Date.now()
              ? t('Try again after {{time}}.', {
                  time: formatTimestampToDate(message.retryAt, 'milliseconds'),
                })
              : t('Try the request again in a moment.')}
          </span>
          <RequestDetails details={errorState.content} />
          {actions}
        </AlertDescription>
      </Alert>
    )
  }

  if (errorState.retryTitle) {
    return (
      <Alert tone='warning' className={className}>
        <WarningIcon />
        <AlertTitle>{t(errorState.retryTitle)}</AlertTitle>
        <AlertDescription className='flex flex-col items-start gap-1'>
          <span>
            {message.errorCode === 'network_error'
              ? t('Check your connection and try again.')
              : t('Try the request again in a moment.')}
          </span>
          {isAdminRole(user?.role) && (
            <RequestDetails details={errorState.content} />
          )}
          {actions}
        </AlertDescription>
      </Alert>
    )
  }

  if (errorState.kind === 'insufficient-balance') {
    return (
      <InsufficientBalanceError
        className={className}
        details={errorState.content}
        actions={actions}
      />
    )
  }

  if (errorState.kind === 'model-unavailable') {
    return (
      <Alert tone='warning' className={className}>
        <WarningIcon />
        <AlertTitle className='flex flex-wrap items-baseline gap-x-2 gap-y-1'>
          {t('Model unavailable')}
          {message.requestedModel && (
            <span className='font-mono wrap-anywhere'>
              {message.requestedModel}
            </span>
          )}
        </AlertTitle>
        <AlertDescription className='flex flex-col items-start gap-1'>
          <span>{t('Choose another model or try again later.')}</span>
          <RequestDetails
            details={errorState.content}
            channelModel={
              isAdminRole(user?.role) ? message.requestedModel : undefined
            }
          />
          {actions}
        </AlertDescription>
      </Alert>
    )
  }

  if (errorState.kind === 'model-price') {
    const content =
      errorState.content === FALLBACK_ERROR_CONTENT
        ? t(FALLBACK_ERROR_CONTENT)
        : errorState.content

    return (
      <Alert tone='warning' className={className}>
        <WarningIcon />
        <AlertTitle>{t('Model Price Not Configured')}</AlertTitle>
        <AlertDescription className='flex flex-col items-start gap-2'>
          <p>{content}</p>
          {errorState.showSettingsLink && (
            <Button
              variant='outline'
              size='sm'
              onClick={() => window.open(MODEL_PRICING_SETTINGS_PATH, '_blank')}
            >
              <GearSixIcon />
              {t('Go to Settings')}
            </Button>
          )}
          {actions}
        </AlertDescription>
      </Alert>
    )
  }

  return (
    <Alert tone='danger' className={className}>
      <WarningCircleIcon />
      <AlertTitle>{t('Error')}</AlertTitle>
      <AlertDescription className='flex flex-col items-start gap-2'>
        <p>
          {errorState.content === FALLBACK_ERROR_CONTENT
            ? t(FALLBACK_ERROR_CONTENT)
            : errorState.content}
        </p>
        {actions}
      </AlertDescription>
    </Alert>
  )
}

interface InsufficientBalanceErrorProps {
  className: string
  details: string
  actions?: ReactNode
}

/**
 * The relay sends insufficient_user_quota when the balance or the plan
 * allowance cannot cover the request (a plan-only account may still have
 * money in the wallet): say so in the client's words, link to the wallet,
 * which holds both the top-up and the plans, unless the sidebar hides it, and
 * keep the server's text (with its request id) under Details for support.
 */
function InsufficientBalanceError(props: InsufficientBalanceErrorProps) {
  const { t } = useTranslation()
  const isVisible = useSidebarModuleVisibility()
  const canOpenWallet = isVisible('/wallet')

  return (
    <Alert tone='warning' className={props.className}>
      <WalletIcon />
      <AlertTitle>
        {t('Your balance or plan does not cover this request')}
      </AlertTitle>
      <AlertDescription>
        {canOpenWallet
          ? t('Add funds or choose a plan in the wallet, then retry.')
          : t('Ask an administrator to add funds or a plan, then retry.')}
      </AlertDescription>
      {/* Outside the description, which underlines every link it holds. */}
      <div className='flex flex-col items-start gap-1 pt-2 group-has-[>svg]/alert:col-start-2'>
        {canOpenWallet && (
          <Link
            to='/wallet'
            className={cn(buttonVariants({ size: 'sm', variant: 'outline' }))}
          >
            {t('Wallet')}
            <ArrowRightIcon aria-hidden='true' data-icon='inline-end' />
          </Link>
        )}
        <RequestDetails details={props.details} />
        {props.actions}
      </div>
    </Alert>
  )
}

function RequestDetails({
  details,
  channelModel,
}: {
  details: string
  channelModel?: string
}) {
  const { t } = useTranslation()
  const isVisible = useSidebarModuleVisibility()
  return (
    <Collapsible className='w-full'>
      <CollapsibleTrigger
        render={<Button variant='ghost' size='xs' className='-ml-2' />}
      >
        <CaretDownIcon
          aria-hidden='true'
          className='transition-transform group-aria-expanded/button:rotate-180'
        />
        {t('Details')}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className='text-muted-foreground pt-1 font-mono text-xs wrap-anywhere'>
          {details}
        </div>
        {channelModel && isVisible('/channels') && (
          <Link
            to='/channels'
            search={{ model: channelModel }}
            className={buttonVariants({
              variant: 'link',
              size: 'sm',
              className: 'mt-2 h-auto px-0',
            })}
          >
            {t('Open Channels')}
            <ArrowRightIcon aria-hidden='true' data-icon='inline-end' />
          </Link>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}
