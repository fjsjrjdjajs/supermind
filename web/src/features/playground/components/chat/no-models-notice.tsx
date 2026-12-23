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
import { WarningCircleIcon } from '@phosphor-icons/react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { buttonVariants } from '@/components/ui/button'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

type NoModelsNoticeProps = {
  /** Another group the account can use has models. */
  hasModelsInOtherGroups: boolean
  temporarilyUnavailable?: boolean
}

/**
 * Why the chat cannot send: the gateway offers no model to the chosen group.
 * An admin can fix it on the Channels page; a client needs an administrator.
 */
export function NoModelsNotice(props: NoModelsNoticeProps) {
  const { t } = useTranslation()
  const role = useAuthStore((state) => state.auth.user?.role)
  const isAdmin = (role ?? ROLE.GUEST) >= ROLE.ADMIN
  let description = t(
    'The chosen group has no models yet. Ask your administrator to add one.'
  )
  if (props.temporarilyUnavailable) {
    description = t(
      'The models in this group are temporarily unavailable. The list will refresh automatically.'
    )
  } else if (isAdmin) {
    description = t(
      'No enabled channel offers a model to the chosen group. Add a channel or enable one to start chatting.'
    )
  }

  return (
    <Alert tone='warning'>
      <WarningCircleIcon />
      <AlertTitle>{t('No models available')}</AlertTitle>
      <AlertDescription>
        <p>
          {description}
          {props.hasModelsInOtherGroups &&
            ` ${t('You can also choose another group in the model selector.')}`}
        </p>
        {isAdmin && (
          <Link
            to='/channels'
            className={cn(
              buttonVariants({
                variant: 'link',
                size: 'sm',
                className: 'h-auto px-0',
              })
            )}
          >
            {t('Open Channels')}
          </Link>
        )}
      </AlertDescription>
    </Alert>
  )
}
