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
import { CheckCircleIcon, CircleNotchIcon } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'

interface StepNavigationProps {
  currentStep: number
  totalSteps: number
  onBack: () => void
  onNext: () => void
  onSubmit: () => void
  isSubmitting?: boolean
}

export function StepNavigation({
  currentStep,
  totalSteps,
  onBack,
  onNext,
  onSubmit,
  isSubmitting = false,
}: StepNavigationProps) {
  const { t } = useTranslation()
  const isFirstStep = currentStep === 0
  const isLastStep = currentStep === totalSteps - 1

  return (
    <div
      role='group'
      aria-label={t('Setup steps')}
      className='flex w-full flex-wrap items-center justify-between gap-2 @max-[18rem]/steps:[&>button]:w-full'
    >
      {!isFirstStep && (
        <Button type='button' variant='outline' onClick={onBack}>
          {t('Back')}
        </Button>
      )}
      {!isLastStep && (
        <Button type='button' className='ms-auto' onClick={onNext}>
          {t('Next')}
        </Button>
      )}
      {isLastStep && (
        <Button
          type='button'
          className='ms-auto'
          onClick={onSubmit}
          disabled={isSubmitting}
        >
          {isSubmitting ? (
            <>
              <CircleNotchIcon className='animate-spin' />
              {t('Initializing…')}
            </>
          ) : (
            <>
              <CheckCircleIcon />
              {t('Initialize system')}
            </>
          )}
        </Button>
      )}
    </div>
  )
}
