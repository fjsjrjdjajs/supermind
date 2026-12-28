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
import { CheckIcon } from '@phosphor-icons/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ErrorState } from '@/components/error-state'
import { LanguageSwitcher } from '@/components/language-switcher'
import { LoadingState } from '@/components/loading-state'
import { TerminalCaret } from '@/components/terminal-caret'
import { ThemeSwitch } from '@/components/theme-switch'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Form } from '@/components/ui/form'
import { Skeleton } from '@/components/ui/skeleton'
import { useSystemConfig } from '@/hooks/use-system-config'
import { handleServerError } from '@/lib/handle-server-error'
import { accountPasswordSchema } from '@/lib/password-policy'
import { requireServerSuccess } from '@/lib/server-error-message'
import { validateSetupUsername } from '@/lib/username-policy'
import { cn } from '@/lib/utils'

import { getSetupStatus, submitSetup } from './api'
import { AdminStep } from './components/admin-step'
import { CompleteStep } from './components/complete-step'
import { DatabaseStep } from './components/database-step'
import { StepNavigation } from './components/step-navigation'
import type { SetupFormValues, SetupStatus } from './types'

const STEPS = [
  {
    titleKey: 'Database check',
    descriptionKey: 'Verify your database connection',
  },
  {
    titleKey: 'Administrator account',
    descriptionKey: 'Create credentials for the root user',
  },
  {
    titleKey: 'Review & initialize',
    descriptionKey: 'Confirm settings and finish setup',
  },
]

const DEFAULT_FORM_VALUES: SetupFormValues = {
  setup_token: '',
  username: '',
  password: '',
  confirmPassword: '',
}

interface SetupWizardProps {
  // Prefills the setup token from the link the server prints at startup.
  setupToken?: string
}

export function SetupWizard({ setupToken }: SetupWizardProps = {}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { systemName, logo, loading: systemConfigLoading } = useSystemConfig()

  const [currentStep, setCurrentStep] = useState(0)
  const [setupStatus, setSetupStatus] = useState<SetupStatus | undefined>()

  const form = useForm<SetupFormValues>({
    defaultValues: {
      ...DEFAULT_FORM_VALUES,
      setup_token: setupToken?.trim() ?? '',
    },
    mode: 'onChange',
  })

  const watchedValues = form.watch()

  const {
    data: statusResponse,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['setup-status'],
    queryFn: async () => requireServerSuccess(await getSetupStatus()),
    retry: false,
  })

  const submitLockRef = useRef(false)
  const mutation = useMutation({
    mutationKey: ['setup-submit'],
    mutationFn: submitSetup,
    onSuccess: async (response) => {
      if (response.success) {
        toast.success(t('System initialized successfully! Redirecting…'))
        await queryClient.invalidateQueries({ queryKey: ['setup-status'] })
        setTimeout(() => {
          navigate({ to: '/' })
        }, 1200)
      } else {
        handleServerError(
          response,
          t('Initialization failed, please try again.')
        )
      }
    },
    onError: (error) => {
      handleServerError(error, t('Failed to initialize system'))
    },
  })

  useEffect(() => {
    if (!statusResponse) return

    if (!statusResponse.success) {
      handleServerError(statusResponse, t('Failed to load setup status'))
      return
    }

    const status = statusResponse.data
    if (!status) return

    if (status.status) {
      navigate({ to: '/' })
      return
    }

    setSetupStatus(status)
    setCurrentStep(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusResponse, navigate, form])

  useEffect(() => {
    if (!setupStatus) return

    // Reset admin fields when backend reports they are already initialized
    if (setupStatus.root_init) {
      form.setValue('username', '', {
        shouldDirty: false,
        shouldTouch: false,
        shouldValidate: false,
      })
      form.setValue('password', '', {
        shouldDirty: false,
        shouldTouch: false,
        shouldValidate: false,
      })
      form.setValue('confirmPassword', '', {
        shouldDirty: false,
        shouldTouch: false,
        shouldValidate: false,
      })
    }
  }, [setupStatus, form])

  const currentStepComponent = useMemo(() => {
    if (currentStep === 0) {
      return <DatabaseStep status={setupStatus} />
    }
    if (currentStep === 1) {
      return (
        <AdminStep
          form={form}
          rootInitialized={Boolean(setupStatus?.root_init)}
        />
      )
    }
    return <CompleteStep status={setupStatus} values={watchedValues} />
  }, [currentStep, setupStatus, form, watchedValues])

  const validateAdminStep = () => {
    let valid = true
    if (!form.getValues('setup_token').trim()) {
      form.setError('setup_token', {
        type: 'manual',
        message: t('Enter the setup token.'),
      })
      valid = false
    }

    if (setupStatus?.root_init) return valid

    const usernameValidation = validateSetupUsername(form.getValues('username'))
    const password = form.getValues('password')
    const confirmPassword = form.getValues('confirmPassword')

    // Report every invalid field at once, not one per click.
    if (usernameValidation !== true) {
      form.setError('username', {
        type: 'manual',
        message: usernameValidation,
      })
      valid = false
    }

    if (!accountPasswordSchema.safeParse(password).success) {
      form.setError('password', {
        type: 'manual',
        message: t('Password must contain between 8 and 128 characters.'),
      })
      valid = false
    } else if (password !== confirmPassword) {
      form.setError('confirmPassword', {
        type: 'manual',
        message: t('Passwords do not match'),
      })
      valid = false
    }

    return valid
  }

  const handleNextStep = () => {
    if (currentStep === 1 && !validateAdminStep()) return

    setCurrentStep((step) => Math.min(step + 1, STEPS.length - 1))
  }

  const handlePreviousStep = () => {
    setCurrentStep((step) => Math.max(step - 1, 0))
  }

  const handleSubmit = async () => {
    // isPending only updates after a re-render, so a fast double click would
    // otherwise send the setup request twice.
    if (submitLockRef.current || !validateAdminStep()) return
    submitLockRef.current = true

    // An initialized root account must not have its credentials re-sent.
    const { setup_token, ...account } = form.getValues()
    const payload = setupStatus?.root_init
      ? { setup_token: setup_token.trim() }
      : { ...account, setup_token: setup_token.trim() }
    mutation.mutate(payload, {
      onSettled: (response) => {
        // Keep the lock after success: the page redirects shortly.
        if (!response?.success) submitLockRef.current = false
      },
    })
  }

  return (
    <div className='bg-background dot-grid halo relative min-h-svh py-10'>
      <div className='absolute top-4 right-4 flex items-center gap-1 sm:top-6 sm:right-6'>
        <LanguageSwitcher />
        <ThemeSwitch />
      </div>
      <div className='mx-auto flex max-w-3xl flex-col gap-8 px-4 sm:px-6'>
        <div className='flex flex-col items-center gap-3'>
          <div className='bg-card relative size-10 overflow-hidden rounded-md border'>
            {systemConfigLoading ? (
              <Skeleton className='absolute inset-0 rounded-none' />
            ) : (
              <img
                src={logo}
                alt={t('System logo')}
                className='size-full object-cover'
              />
            )}
          </div>
          {systemConfigLoading ? (
            <Skeleton className='h-7 w-40' />
          ) : (
            <h1 className='text-center font-mono text-2xl font-semibold tracking-tight'>
              {t('Initialize')} {systemName}
              <TerminalCaret />
            </h1>
          )}
          <p className='text-muted-foreground text-center text-sm text-pretty'>
            {t(
              'Follow the guided steps to prepare your workspace before the first login.'
            )}
          </p>
        </div>

        <Card className='corners overflow-visible'>
          <CardHeader className='border-b'>
            <CardTitle>{t('System setup wizard')}</CardTitle>
            <CardDescription>
              {t('Complete these steps to finish the initial installation.')}
            </CardDescription>
          </CardHeader>

          <CardContent className='flex flex-col gap-6'>
            <ol className='grid gap-4 sm:grid-cols-3'>
              {STEPS.map((step, index) => {
                const isActive = currentStep === index
                const isCompleted = currentStep > index
                return (
                  <li
                    key={step.titleKey}
                    aria-current={isActive ? 'step' : undefined}
                    className={cn(
                      'flex flex-col gap-1 border-t-2 pt-3',
                      isActive && 'border-brand',
                      !isActive && isCompleted && 'border-border-strong',
                      !isActive && !isCompleted && 'text-muted-foreground'
                    )}
                  >
                    <span
                      className={cn(
                        'text-2xs flex items-center gap-1.5 font-mono font-medium tracking-[0.08em] tabular-nums',
                        isActive ? 'text-signal' : 'text-subtle-foreground'
                      )}
                    >
                      {String(index + 1).padStart(2, '0')}
                      {isCompleted && (
                        <CheckIcon className='size-3' aria-hidden='true' />
                      )}
                    </span>
                    <p className='text-sm font-medium'>{t(step.titleKey)}</p>
                    <p className='text-muted-foreground text-xs text-pretty'>
                      {t(step.descriptionKey)}
                    </p>
                  </li>
                )
              })}
            </ol>

            {isLoading && <LoadingState message={t('Loading setup status…')} />}
            {!isLoading && isError && (
              <ErrorState
                title={t('We could not load the setup status.')}
                onRetry={() => refetch()}
              />
            )}
            {!isLoading && !isError && (
              <Form {...form}>
                <form
                  className='flex flex-col gap-6 [&_input:not([type=checkbox]):not([type=radio])]:h-10'
                  onSubmit={(event) => event.preventDefault()}
                >
                  {currentStepComponent}
                </form>
              </Form>
            )}
          </CardContent>

          {!isLoading && !isError && (
            <CardFooter className='@container/steps w-full justify-end border-t'>
              <StepNavigation
                currentStep={currentStep}
                totalSteps={STEPS.length}
                onBack={handlePreviousStep}
                onNext={handleNextStep}
                onSubmit={handleSubmit}
                isSubmitting={mutation.isPending}
              />
            </CardFooter>
          )}
        </Card>
      </div>
    </div>
  )
}
