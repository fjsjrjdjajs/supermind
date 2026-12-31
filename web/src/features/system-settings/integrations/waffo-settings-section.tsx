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
import { PlusIcon } from '@phosphor-icons/react'
import {
  type ChangeEvent,
  useId,
  useRef,
  type SetStateAction,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { StaticDataTable } from '@/components/data-table/static/static-data-table'
import { StaticRowActions } from '@/components/data-table/static/static-row-actions'
import { DraftDialog } from '@/components/draft-dialog'
import { DraftNumberInput } from '@/components/draft-number-input'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DialogClose } from '@/components/ui/dialog'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { getCurrencyDisplay } from '@/lib/currency'

import { SettingsSwitchField } from '../components/settings-form-layout'
import { PaymentUrlInput } from './payment-url-input'

export interface WaffoSettingsValues {
  WaffoEnabled: boolean
  WaffoApiKey: string
  WaffoPrivateKey: string
  WaffoPublicCert: string
  WaffoSandboxPublicCert: string
  WaffoSandboxApiKey: string
  WaffoSandboxPrivateKey: string
  WaffoSandbox: boolean
  WaffoMerchantId: string
  WaffoCurrency: string
  WaffoUnitPrice: number
  WaffoMinTopUp: number
  WaffoNotifyUrl: string
  WaffoReturnUrl: string
  WaffoPayMethods: string
}

export interface PayMethod {
  name: string
  icon: string
  payMethodType: string
  payMethodName: string
}

const emptyMethod: PayMethod = {
  name: '',
  icon: '',
  payMethodType: '',
  payMethodName: '',
}

type WaffoFieldValues = Omit<WaffoSettingsValues, 'WaffoPayMethods'>

interface Props {
  values: WaffoSettingsValues
  minimumError?: string
  onValueChange: <K extends keyof WaffoFieldValues>(
    key: K,
    value: WaffoFieldValues[K]
  ) => void
  payMethods: PayMethod[]
  onPayMethodsChange: (value: SetStateAction<PayMethod[]>) => void
}

export function WaffoSettingsSection({
  values,
  minimumError,
  onValueChange,
  payMethods,
  onPayMethodsChange,
}: Props) {
  const { t } = useTranslation()
  const id = useId()
  const minimumId = `${id}-minimum`
  const minimumUnit =
    getCurrencyDisplay().meta.kind === 'tokens' ? t('tokens') : 'USD'
  const iconFileInputRef = useRef<HTMLInputElement | null>(null)
  const [methodDialogOpen, setMethodDialogOpen] = useState(false)
  const [editingIdx, setEditingIdx] = useState(-1)
  const [methodForm, setMethodForm] = useState<PayMethod>(emptyMethod)

  const [originalMethod, setOriginalMethod] = useState(emptyMethod)
  const openAdd = () => {
    setEditingIdx(-1)
    setOriginalMethod(emptyMethod)
    setMethodForm(emptyMethod)
    setMethodDialogOpen(true)
  }

  const openEdit = (idx: number) => {
    setEditingIdx(idx)
    setOriginalMethod(payMethods[idx])
    setMethodForm({ ...payMethods[idx] })
    setMethodDialogOpen(true)
  }

  const saveMethod = () => {
    if (!methodForm.name.trim()) {
      return toast.error(t('Payment method name is required'))
    }
    if (editingIdx === -1) {
      onPayMethodsChange((prev) => [...prev, methodForm])
    } else {
      onPayMethodsChange((prev) =>
        prev.map((m, i) => (i === editingIdx ? methodForm : m))
      )
    }
    setMethodDialogOpen(false)
  }

  const handleIconFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]

    if (!file) {
      return
    }

    const maxIconSize = 100 * 1024

    if (file.size > maxIconSize) {
      toast.error(t('Icon file must be 100 KB or smaller'))
      event.target.value = ''
      return
    }

    const reader = new FileReader()
    reader.addEventListener('load', () => {
      setMethodForm((previous) => ({
        ...previous,
        icon: typeof reader.result === 'string' ? reader.result : '',
      }))
    })
    reader.readAsDataURL(file)
    event.target.value = ''
  }

  return (
    <>
      <div className='space-y-4'>
        <div>
          <h2 className='text-title font-medium'>
            {t('Waffo Aggregator Gateway')}
          </h2>
          <p className='text-muted-foreground text-ui'>
            {t(
              'Payment aggregator mode — onboard with your own registered company (offshore entity). Built for Enterprise.'
            )}
          </p>
        </div>
        <Alert>
          <AlertDescription className='text-xs'>
            {t(
              'Obtain the API key, merchant ID, and RSA key pair from the Waffo dashboard, and configure the callback URL.'
            )}
          </AlertDescription>
        </Alert>

        <div className='grid grid-cols-1 gap-4 @2xl/settings:grid-cols-2'>
          <SettingsSwitchField
            checked={values.WaffoEnabled}
            onCheckedChange={(v) => onValueChange('WaffoEnabled', v)}
            label={t('Enable Waffo')}
            className='py-0'
          />
          <SettingsSwitchField
            checked={values.WaffoSandbox}
            onCheckedChange={(v) => onValueChange('WaffoSandbox', v)}
            label={t('Sandbox mode')}
            className='py-0'
          />
        </div>

        <div className='grid grid-cols-1 items-start gap-4 @3xl/settings:grid-cols-2'>
          <div className='grid gap-1.5'>
            <Label htmlFor={`${id}-api`}>{t('API Key (Production)')}</Label>
            <Input
              id={`${id}-api`}
              type='password'
              value={values.WaffoApiKey}
              onChange={(event) =>
                onValueChange('WaffoApiKey', event.target.value)
              }
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor={`${id}-sandbox-api`}>
              {t('API Key (Sandbox)')}
            </Label>
            <Input
              id={`${id}-sandbox-api`}
              type='password'
              value={values.WaffoSandboxApiKey}
              onChange={(event) =>
                onValueChange('WaffoSandboxApiKey', event.target.value)
              }
            />
          </div>
        </div>

        <div className='grid gap-1.5'>
          <Label htmlFor={`${id}-merchant`}>{t('Merchant ID')}</Label>
          <Input
            id={`${id}-merchant`}
            value={values.WaffoMerchantId}
            onChange={(event) =>
              onValueChange('WaffoMerchantId', event.target.value)
            }
          />
        </div>

        <div className='grid grid-cols-1 items-start gap-4 @3xl/settings:grid-cols-2'>
          <div className='grid gap-1.5'>
            <Label htmlFor={`${id}-private`}>
              {t('RSA Private Key (Production)')}
            </Label>
            <Textarea
              id={`${id}-private`}
              rows={3}
              value={values.WaffoPrivateKey}
              onChange={(event) =>
                onValueChange('WaffoPrivateKey', event.target.value)
              }
              className='font-mono text-xs'
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor={`${id}-sandbox-private`}>
              {t('RSA Private Key (Sandbox)')}
            </Label>
            <Textarea
              id={`${id}-sandbox-private`}
              rows={3}
              value={values.WaffoSandboxPrivateKey}
              onChange={(event) =>
                onValueChange('WaffoSandboxPrivateKey', event.target.value)
              }
              className='font-mono text-xs'
            />
          </div>
        </div>

        <div className='grid grid-cols-1 items-start gap-4 @3xl/settings:grid-cols-2'>
          <div className='grid gap-1.5'>
            <Label htmlFor={`${id}-public`}>
              {t('Waffo Public Key (Production)')}
            </Label>
            <Textarea
              id={`${id}-public`}
              rows={3}
              value={values.WaffoPublicCert}
              onChange={(event) =>
                onValueChange('WaffoPublicCert', event.target.value)
              }
              className='font-mono text-xs'
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor={`${id}-sandbox-public`}>
              {t('Waffo Public Key (Sandbox)')}
            </Label>
            <Textarea
              id={`${id}-sandbox-public`}
              rows={3}
              value={values.WaffoSandboxPublicCert}
              onChange={(event) =>
                onValueChange('WaffoSandboxPublicCert', event.target.value)
              }
              className='font-mono text-xs'
            />
          </div>
        </div>

        <div className='grid grid-cols-1 items-start gap-4 @4xl/settings:grid-cols-[1fr_1.5fr_2fr]'>
          <div className='grid gap-1.5'>
            <Label htmlFor={`${id}-currency`}>{t('Currency')}</Label>
            <Input
              id={`${id}-currency`}
              value={values.WaffoCurrency || 'USD'}
              readOnly
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor={`${id}-unit`}>{t('Unit price (USD)')}</Label>
            <DraftNumberInput
              id={`${id}-unit`}
              step={0.1}
              min={0}
              value={values.WaffoUnitPrice}
              onValueChange={(value) => onValueChange('WaffoUnitPrice', value)}
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor={minimumId}>
              {t('Minimum top-up quantity')} ({minimumUnit})
            </Label>
            <DraftNumberInput
              id={minimumId}
              aria-invalid={!!minimumError}
              aria-describedby={minimumError ? `${minimumId}-error` : undefined}
              min={1}
              value={values.WaffoMinTopUp}
              emptyValue={1}
              onValueChange={(value) => onValueChange('WaffoMinTopUp', value)}
            />
            {minimumError && (
              <FieldError id={`${minimumId}-error`}>{minimumError}</FieldError>
            )}
          </div>
        </div>

        <div className='grid grid-cols-1 items-start gap-4 @3xl/settings:grid-cols-2'>
          <div className='grid gap-1.5'>
            <Label htmlFor={`${id}-notify`}>
              {t('Callback notification URL')}
            </Label>
            <PaymentUrlInput
              id={`${id}-notify`}
              placeholder='https://example.com/api/waffo/webhook'
              value={values.WaffoNotifyUrl}
              onValueChange={(value) => onValueChange('WaffoNotifyUrl', value)}
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor={`${id}-return`}>{t('Payment return URL')}</Label>
            <PaymentUrlInput
              id={`${id}-return`}
              placeholder='https://example.com/wallet'
              value={values.WaffoReturnUrl}
              onValueChange={(value) => onValueChange('WaffoReturnUrl', value)}
            />
          </div>
        </div>

        <Separator />

        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h3 className='text-ui font-semibold'>{t('Payment Methods')}</h3>
          <Button type='button' variant='outline' size='sm' onClick={openAdd}>
            <PlusIcon className='mr-1 size-3' />
            {t('Add payment method')}
          </Button>
        </div>

        <StaticDataTable
          data={payMethods}
          emptyClassName='text-muted-foreground py-8'
          emptyContent={t('No payment methods configured')}
          columns={[
            {
              id: 'name',
              header: t('Display name'),
              cell: (m) => m.name,
            },
            {
              id: 'icon',
              header: t('Icon'),
              hasContent: (m) => Boolean(String(m.icon ?? '').trim()),
              cell: (m) =>
                m.icon ? (
                  <img
                    src={m.icon}
                    alt={m.name}
                    className='size-6 rounded object-contain'
                  />
                ) : (
                  <span className='text-muted-foreground'>-</span>
                ),
            },
            {
              id: 'type',
              header: t('Payment method type'),
              hasContent: (m) => Boolean(String(m.payMethodType ?? '').trim()),
              cell: (m) => m.payMethodType || '-',
            },
            {
              id: 'method',
              header: t('Payment method name'),
              hasContent: (m) => Boolean(String(m.payMethodName ?? '').trim()),
              cell: (m) => m.payMethodName || '-',
            },
            {
              id: 'actions',
              header: t('Actions'),
              className: 'text-right',
              cellClassName: 'text-right',
              cell: (_m, idx) => (
                <StaticRowActions
                  editLabel={t('Edit')}
                  deleteLabel={t('Delete')}
                  menuLabel={t('Open menu')}
                  onEdit={() => openEdit(idx)}
                  onDelete={() =>
                    onPayMethodsChange((prev) =>
                      prev.filter((_, i) => i !== idx)
                    )
                  }
                />
              ),
            },
          ]}
        />
      </div>

      <DraftDialog
        dirty={JSON.stringify(methodForm) !== JSON.stringify(originalMethod)}
        open={methodDialogOpen}
        onOpenChange={setMethodDialogOpen}
        title={
          editingIdx === -1 ? t('Add payment method') : t('Edit payment method')
        }
        contentHeight='auto'
        bodyClassName='space-y-4'
        footer={
          <>
            <DialogClose render={<Button type='button' variant='outline' />}>
              {t('Cancel')}
            </DialogClose>
            <Button type='button' onClick={saveMethod}>
              {editingIdx === -1 ? t('Add') : t('Apply')}
            </Button>
          </>
        }
      >
        <div className='space-y-3'>
          <div className='grid gap-1.5'>
            <Label required htmlFor={`${id}-name`}>
              {t('Display name')}
            </Label>
            <Input
              id={`${id}-name`}
              value={methodForm.name}
              onChange={(e) =>
                setMethodForm((p) => ({ ...p, name: e.target.value }))
              }
            />
          </div>
          <div className='grid gap-2'>
            <Label htmlFor={`${id}-icon`}>{t('Icon')}</Label>
            <div className='flex flex-wrap items-center gap-3'>
              {methodForm.icon ? (
                <img
                  src={methodForm.icon}
                  alt={methodForm.name || t('Icon')}
                  className='size-10 rounded border object-contain p-1'
                />
              ) : (
                <div className='bg-muted text-muted-foreground flex size-10 items-center justify-center rounded border text-xs'>
                  {t('Icon')}
                </div>
              )}
              <input
                id={`${id}-icon`}
                ref={iconFileInputRef}
                type='file'
                accept='image/png,image/jpeg,image/svg+xml,image/webp'
                className='hidden'
                onChange={handleIconFileChange}
              />
              <Button
                type='button'
                variant='outline'
                onClick={() => iconFileInputRef.current?.click()}
              >
                {t('Upload')}
              </Button>
              {methodForm.icon ? (
                <Button
                  type='button'
                  variant='outline'
                  onClick={() =>
                    setMethodForm((previous) => ({
                      ...previous,
                      icon: '',
                    }))
                  }
                >
                  {t('Clear')}
                </Button>
              ) : null}
            </div>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Supports PNG, JPG, SVG, or WebP. Recommended size: 128×128 or smaller.'
              )}
            </p>
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor={`${id}-method-type`}>
              {t('Payment method type')}
            </Label>
            <Input
              id={`${id}-method-type`}
              value={methodForm.payMethodType}
              onChange={(e) =>
                setMethodForm((p) => ({
                  ...p,
                  payMethodType: e.target.value,
                }))
              }
              placeholder='CREDITCARD,DEBITCARD'
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor={`${id}-method-name`}>
              {t('Payment method name')}
            </Label>
            <Input
              id={`${id}-method-name`}
              value={methodForm.payMethodName}
              onChange={(e) =>
                setMethodForm((p) => ({
                  ...p,
                  payMethodName: e.target.value,
                }))
              }
            />
          </div>
        </div>
      </DraftDialog>
    </>
  )
}
