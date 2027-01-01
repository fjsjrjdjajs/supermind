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

import { useTranslation } from 'react-i18next'

import { StatusBadge, type StatusVariant } from '@/components/status-badge'
import { formatTimestamp } from '@/lib/format'

import { FILTER_ALL } from '../constants'
import type { ModelAvailability, PricingModel } from '../types'

const availabilityStates = {
  responding: {
    label: 'Responding',
    variant: 'success',
    hint: 'This model responded to a recent test on at least one active channel.',
  },
  listed: {
    label: 'Listed by provider',
    variant: 'info',
    hint: 'The provider lists this model. Checking the list does not test generation.',
  },
  connected: {
    label: 'No recent check',
    variant: 'neutral',
    hint: 'An active channel is configured. There is no recent model test or provider list result.',
  },
  failed: {
    label: 'Test error',
    variant: 'danger',
    hint: 'A recent model test failed. No other active route has confirmed availability.',
  },
  unlisted: {
    label: 'Not in provider list',
    variant: 'warning',
    hint: 'The provider did not list this model in the last catalog check.',
  },
  unavailable: {
    label: 'No active route',
    variant: 'danger',
    hint: 'There is no active channel for this model in the selected groups.',
  },
} as const satisfies Record<
  ModelAvailability['state'],
  { label: string; variant: StatusVariant; hint: string }
>

export function ModelAvailabilityBadge(props: {
  model: PricingModel
  selectedGroup?: string
  explain?: boolean
}) {
  const { t } = useTranslation()
  const { model, selectedGroup } = props
  let availability = model.availability
  if (!availability) return null
  if (selectedGroup && selectedGroup !== FILTER_ALL) {
    // A bookmarked group may have lost access since the link was copied.
    const scoped = model.availability_by_group?.[selectedGroup]
    if (scoped) availability = scoped
    else if (!model.enable_groups.includes(selectedGroup)) {
      availability = { state: 'unavailable' }
    }
  }
  const state = availabilityStates[availability.state]
  if (!state) return null
  const time = availability.checked_at
    ? t('Checked {{time}}', {
        time: formatTimestamp(availability.checked_at),
      })
    : ''
  const description = [t(state.hint), time].filter(Boolean).join(' ')
  const badge = (
    <StatusBadge
      label={t(state.label)}
      variant={state.variant}
      title={description}
      showDot
      copyable={false}
      className='h-auto min-h-5 shrink-0 [&>.truncate]:wrap-anywhere [&>.truncate]:whitespace-normal'
    />
  )
  if (!props.explain) return badge
  return (
    <div className='mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5'>
      {badge}
      <span className='text-muted-foreground text-xs'>{description}</span>
    </div>
  )
}
