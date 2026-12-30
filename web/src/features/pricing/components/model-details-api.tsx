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
import { CodeIcon, ScrollIcon, SigmaIcon } from '@phosphor-icons/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CodeBlock, CodeBlockFrame } from '@/components/ai-elements/code-block'
import { CopyButton } from '@/components/copy-button'
import {
  StaticDataTable,
  staticDataTableClassNames as tableStyles,
} from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useStatus } from '@/hooks/use-status'
import { resolveApiAddress } from '@/lib/api-address'

import { getEndpointTypeLabel } from '../constants'
import { buildApiSample, type SampleLanguage } from '../lib/api-samples'
import { getParameterExamples } from '../lib/mock-stats'
import { replaceModelInPath } from '../lib/model-helpers'
import type { PricingData, PricingModel } from '../types'

const languages = [
  ['curl', 'cURL'],
  ['python', 'Python'],
  ['typescript', 'TypeScript'],
  ['javascript', 'JavaScript'],
] as const

const sampleTabList =
  'max-w-full flex-wrap justify-start gap-0.5 group-data-horizontal/tabs:h-auto'
const sampleTab =
  'h-auto min-h-6 max-w-full flex-auto text-xs wrap-anywhere whitespace-normal'

export function ModelDetailsApi(props: {
  model: PricingModel
  endpointMap: PricingData['supported_endpoint']
}) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const [selected, setSelected] = useState('')
  const [language, setLanguage] = useState<SampleLanguage>('curl')
  const endpoints = [...new Set(props.model.supported_endpoint_types)].flatMap(
    (type) => {
      const info =
        props.model.endpoint_overrides?.[type] ?? props.endpointMap[type]
      if (!info?.path) return []
      return [
        {
          type,
          label: getEndpointTypeLabel(type, t),
          path: info.path,
          method: info.method?.toUpperCase() || 'POST',
        },
      ]
    }
  )
  const endpoint =
    endpoints.find((item) => item.type === selected) ?? endpoints[0]
  if (!endpoint) {
    return (
      <EmptyState
        compact
        icon={CodeIcon}
        title={t('No API endpoints available')}
      />
    )
  }

  const address = resolveApiAddress(
    status?.server_address ??
      status?.serverAddress ??
      status?.data?.server_address ??
      status?.data?.serverAddress
  )
  const path = replaceModelInPath(endpoint.path, props.model.model_name)
  const code = buildApiSample(
    language,
    endpoint,
    address + path,
    props.model.model_name
  )
  const title = (
    <div className='flex items-center gap-2 pl-1.5 text-xs tracking-normal whitespace-normal normal-case'>
      <Badge tone='success' className='font-mono'>
        {endpoint.method}
      </Badge>
      <code className='text-foreground wrap-anywhere'>{path}</code>
    </div>
  )
  return (
    <div className='space-y-5'>
      <section className='space-y-2.5'>
        <h3 className='text-ui flex items-center gap-1.5 font-semibold'>
          <ScrollIcon className='text-subtle-foreground size-3.5' />
          {t('Code samples')}
        </h3>
        <div className='flex flex-wrap items-center gap-2'>
          {endpoints.length === 1 ? (
            <span className='text-ui font-medium wrap-anywhere'>
              {endpoint.label}
            </span>
          ) : (
            <Tabs
              value={endpoint.type}
              onValueChange={setSelected}
              className='min-w-0'
            >
              <TabsList aria-label={t('API format')} className={sampleTabList}>
                {endpoints.map((item) => (
                  <TabsTrigger
                    key={item.type}
                    value={item.type}
                    className={sampleTab}
                  >
                    {item.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )}
          {code && (
            <Tabs
              value={language}
              onValueChange={(value) => setLanguage(value as SampleLanguage)}
              className='min-w-0'
            >
              <TabsList aria-label={t('Language')} className={sampleTabList}>
                {languages.map(([value, label]) => (
                  <TabsTrigger key={value} value={value} className={sampleTab}>
                    {label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )}
        </div>
        {code ? (
          <>
            {address === 'http://localhost:3000' &&
              address !== window.location.origin && (
                <p className='text-muted-foreground text-sm'>
                  {t(
                    'These examples use the default server address, {{address}}. Check the API address for this installation.',
                    { address }
                  )}
                </p>
              )}
            <CodeBlock
              showToolbar
              title={title}
              code={code}
              language={language === 'curl' ? 'bash' : language}
              className='my-0'
              bodyClassName='pl-4'
              enableCollapse={false}
            >
              <CopyButton size='sm' value={code} tooltip={t('Copy code')}>
                <span className='hidden @md/details:inline'>{t('Copy')}</span>
              </CopyButton>
            </CodeBlock>
            <p className='text-muted-foreground text-xs leading-relaxed'>
              {t(
                'Set the API_KEY environment variable to a key from API keys.'
              )}
            </p>
          </>
        ) : (
          <CodeBlockFrame
            showToolbar
            title={title}
            className='my-0'
            bodyClassName='text-muted-foreground p-4 text-ui'
          >
            {t('No code sample is available for this endpoint.')}
          </CodeBlockFrame>
        )}
      </section>
      {code && (
        <ParameterExamples endpoint={endpoint.type} model={props.model} />
      )}
    </div>
  )
}

function ParameterExamples(props: { endpoint: string; model: PricingModel }) {
  const { t } = useTranslation()
  const params = getParameterExamples(props.endpoint, props.model)
  if (params.length === 0) return null

  return (
    <section className='space-y-2'>
      <h3 className='text-ui flex items-center gap-1.5 font-semibold'>
        <SigmaIcon className='text-subtle-foreground size-3.5' />
        {t('Request parameters')}
      </h3>
      <p className='text-muted-foreground text-xs leading-relaxed'>
        {t(
          'These are examples for this API format. Optional parameters, defaults and ranges vary by model.'
        )}
      </p>
      <StaticDataTable
        className={tableStyles.sectionContainer}
        headerRowClassName={tableStyles.mutedHeaderRow}
        data={params}
        getRowKey={(param) => param.name}
        columns={[
          {
            id: 'parameter',
            header: t('Parameter'),
            cell: (p) => (
              <div className='flex flex-wrap items-center justify-center gap-1'>
                <code className='font-mono'>{p.name}</code>
                {p.required && (
                  <Badge appearance='outline'>{t('required')}</Badge>
                )}
              </div>
            ),
          },
          {
            id: 'type',
            mobileHalf: true,
            header: t('Type'),
            cell: (p) => <Badge className='font-mono'>{p.type}</Badge>,
          },
          {
            id: 'default',
            mobileHalf: true,
            header: t('Default'),
            hasContent: (p) => p.defaultValue != null,
            cellClassName: 'font-mono',
            cell: (p) => String(p.defaultValue ?? '—'),
          },
          {
            id: 'range',
            header: t('Range'),
            hasContent: (p) => Boolean(p.enumValues?.length || p.range),
            cellClassName: 'font-mono',
            cell: (p) =>
              p.enumValues?.length ? (
                <div className='flex flex-wrap justify-center gap-1'>
                  {p.enumValues.map((value) => (
                    <code key={value} className='bg-muted rounded px-1'>
                      {value}
                    </code>
                  ))}
                </div>
              ) : (
                (p.range ?? '—')
              ),
          },
          {
            id: 'description',
            header: t('Description'),
            cellClassName: 'text-muted-foreground min-w-44 whitespace-normal',
            cell: (p) => (
              <ParameterDescription descriptionKey={p.descriptionKey} />
            ),
          },
        ]}
      />
    </section>
  )
}

// StaticDataTable truncates primitive strings. Keep the whole description
// visible on touch screens and in the stacked mobile rows.
function ParameterDescription(props: { descriptionKey: string }) {
  const { t } = useTranslation()
  return <span>{t(props.descriptionKey)}</span>
}
