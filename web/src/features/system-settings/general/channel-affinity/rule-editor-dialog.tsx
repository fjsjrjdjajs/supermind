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
import { CaretRightIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { DraftDialog } from '@/components/draft-dialog'
import { JsonCodeEditor } from '@/components/json-code-editor'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { DialogClose } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'

import { SettingsSwitchField } from '../../components/settings-form-layout'
import { policyLabel } from '../../request-policies/policy-label'
import { RULE_TEMPLATES } from './constants'
import type { AffinityRule, KeySource, SessionMode } from './types'

type KeySourceRow = KeySource & {
  rowId: string
}

const KEY_SOURCE_TYPES = [
  'context_int',
  'context_string',
  'request_header',
  'gjson',
] as const

const CONTEXT_KEY_PRESETS = [
  'id',
  'token_id',
  'token_key',
  'token_group',
  'group',
  'username',
  'user_group',
  'user_email',
  'specific_channel_id',
]

const RULE_FORM_ID = 'channel-affinity-rule-form'

interface RuleFormValues {
  session_mode?: AffinityRule['session_mode']
  name: string
  model_regex_text: string
  path_regex_text: string
  user_agent_include_text: string
  value_regex: string
  ttl_seconds: number
  skip_retry_on_failure: boolean
  include_using_group: boolean
  include_model_name: boolean
  include_rule_name: boolean
  param_override_template_json: string
}

function normalizeStringList(text: string): string[] {
  return text
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

function normalizeKeySource(src: Partial<KeySource>): KeySource {
  const type = (src?.type || 'gjson') as KeySource['type']
  if (type === 'gjson') return { ...src, type, key: '', path: src?.path || '' }
  return { ...src, type, key: src?.key || '', path: '' }
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  rule: AffinityRule | null
  onSave: (rule: AffinityRule) => void
  templateKey?: string | null
  globalSessionMode?: SessionMode | ''
}

export function RuleEditorDialog(props: Props) {
  const { t } = useTranslation()
  const sessionModes = (['inherit', 'off', 'prefer', 'strict'] as const).map(
    (value) => ({
      value,
      label:
        value === 'inherit'
          ? t('Inherit global default')
          : policyLabel(t, value),
    })
  )
  const isEdit = !!props.rule?.name
  const nextKeySourceRowId = useRef(0)
  const createKeySourceRow = (source?: Partial<KeySource>): KeySourceRow => ({
    ...normalizeKeySource(source ?? { type: 'gjson', path: '' }),
    rowId: String(nextKeySourceRowId.current++),
  })
  const [keySources, setKeySources] = useState<KeySourceRow[]>(() => [
    createKeySourceRow(),
  ])
  const [initialKeySources, setInitialKeySources] = useState(keySources)
  const [advancedOpen, setAdvancedOpen] = useState(false)

  const form = useForm<RuleFormValues>({
    defaultValues: {
      session_mode: 'inherit',
      name: '',
      model_regex_text: '',
      path_regex_text: '',
      user_agent_include_text: '',
      value_regex: '',
      ttl_seconds: 0,
      skip_retry_on_failure: false,
      include_using_group: true,
      include_model_name: false,
      include_rule_name: true,
      param_override_template_json: '',
    },
  })
  const paramOverrideTemplateField = form.register(
    'param_override_template_json'
  )

  const resetFromRule = (r: Partial<AffinityRule>) => {
    form.reset({
      session_mode:
        r.session_mode || (r.skip_retry_on_failure ? 'strict' : 'prefer'),
      name: r.name || '',
      model_regex_text: (r.model_regex || []).join('\n'),
      path_regex_text: (r.path_regex || []).join('\n'),
      user_agent_include_text: (r.user_agent_include || []).join('\n'),
      value_regex: r.value_regex || '',
      ttl_seconds: r.ttl_seconds || 0,
      skip_retry_on_failure: !!r.skip_retry_on_failure,
      include_using_group: r.include_using_group ?? true,
      include_model_name: !!r.include_model_name,
      include_rule_name: r.include_rule_name ?? true,
      param_override_template_json: r.param_override_template
        ? JSON.stringify(r.param_override_template, null, 2)
        : '',
    })
    const sources = (r.key_sources || []).map(normalizeKeySource)
    const rows =
      sources.length > 0
        ? sources.map(createKeySourceRow)
        : [createKeySourceRow()]
    setInitialKeySources(rows)
    setKeySources(rows)
    if (r.param_override_template) setAdvancedOpen(true)
  }

  useEffect(() => {
    if (!props.open) return

    if (props.rule) {
      resetFromRule(props.rule)
    } else if (props.templateKey && RULE_TEMPLATES[props.templateKey]) {
      resetFromRule(RULE_TEMPLATES[props.templateKey])
    } else {
      form.reset({
        session_mode: 'inherit',
        name: '',
        model_regex_text: '',
        path_regex_text: '',
        user_agent_include_text: '',
        value_regex: '',
        ttl_seconds: 0,
        skip_retry_on_failure: false,
        include_using_group: true,
        include_model_name: false,
        include_rule_name: true,
        param_override_template_json: '',
      })
      const rows = [createKeySourceRow()]
      setInitialKeySources(rows)
      setKeySources(rows)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open, props.rule, props.templateKey])

  const handleSave = (values: RuleFormValues) => {
    const modelRegex = normalizeStringList(values.model_regex_text)
    if (modelRegex.length === 0) {
      toast.error(t('At least one model regex pattern is required'))
      return
    }

    const validKeySources = keySources
      .map(({ rowId: _, ...source }) => normalizeKeySource(source))
      .filter((s) => s.type && (s.type === 'gjson' ? s.path : s.key))
    if (validKeySources.length === 0) {
      toast.error(t('At least one valid key source is required'))
      return
    }

    let paramTemplate: Record<string, unknown> | null = null
    if (values.param_override_template_json.trim()) {
      try {
        const parsed = JSON.parse(values.param_override_template_json)
        if (
          typeof parsed !== 'object' ||
          Array.isArray(parsed) ||
          parsed === null
        ) {
          toast.error(t('Parameter override template must be a JSON object'))
          return
        }
        paramTemplate = parsed
      } catch {
        toast.error(t('Invalid JSON in parameter override template'))
        return
      }
    }

    const rule: AffinityRule = {
      ...props.rule,
      session_mode: values.session_mode || 'inherit',
      id: props.rule?.id,
      // A saved rule's exact name identifies its cached session bindings.
      name: values.name === props.rule?.name ? values.name : values.name.trim(),
      model_regex: modelRegex,
      path_regex: normalizeStringList(values.path_regex_text),
      user_agent_include: normalizeStringList(values.user_agent_include_text),
      key_sources: validKeySources,
      value_regex: values.value_regex.trim(),
      ttl_seconds: Number(values.ttl_seconds || 0),
      skip_retry_on_failure: values.skip_retry_on_failure,
      include_using_group: values.include_using_group,
      include_model_name: values.include_model_name,
      include_rule_name: values.include_rule_name,
      param_override_template: paramTemplate,
    }

    props.onSave(rule)
    props.onOpenChange(false)
  }

  const sourcesChanged =
    keySources.length !== initialKeySources.length ||
    keySources.some((source, i) => {
      const initial = initialKeySources[i]
      return (
        source.type !== initial.type ||
        source.key !== initial.key ||
        source.path !== initial.path
      )
    })

  return (
    <DraftDialog
      dirty={form.formState.isDirty || sourcesChanged}
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={isEdit ? t('Edit Rule') : t('Add Rule')}
      contentClassName='sm:max-w-5xl'
      contentHeight='auto'
      footer={
        <>
          <DialogClose render={<Button type='button' variant='outline' />}>
            {t('Cancel')}
          </DialogClose>
          <Button type='submit' form={RULE_FORM_ID}>
            {t('Apply')}
          </Button>
        </>
      }
    >
      <form
        id={RULE_FORM_ID}
        onSubmit={form.handleSubmit(handleSave)}
        className='min-w-0 space-y-4'
      >
        <div className='grid gap-1.5'>
          <Label required htmlFor='affinity-rule-name'>
            {t('Name')}
          </Label>
          <Input
            id='affinity-rule-name'
            placeholder='prefer-by-conversation-id'
            {...form.register('name', { required: true })}
          />
        </div>

        <div className='grid gap-3 sm:grid-cols-2'>
          <div className='grid gap-1.5'>
            <Label htmlFor='affinity-rule-model' required>
              {t('Model Regex (one per line)')}
            </Label>
            <Textarea
              id='affinity-rule-model'
              rows={4}
              placeholder={'^gpt-4o.*$\n^claude-3.*$'}
              {...form.register('model_regex_text', { required: true })}
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor='affinity-rule-path'>
              {t('Path Regex (one per line)')}
            </Label>
            <Textarea
              id='affinity-rule-path'
              rows={4}
              placeholder='/v1/chat/completions'
              {...form.register('path_regex_text')}
            />
          </div>
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='rule-session-mode'>{t('Session behavior')}</Label>
          <Controller
            control={form.control}
            name='session_mode'
            render={({ field }) => (
              <Select
                items={sessionModes}
                name={field.name}
                value={field.value ?? 'inherit'}
                onValueChange={field.onChange}
              >
                <SelectTrigger
                  id='rule-session-mode'
                  ref={field.ref}
                  onBlur={field.onBlur}
                  aria-describedby='rule-session-mode-description'
                  className='min-h-8 w-full py-1 leading-snug whitespace-normal data-[size=default]:h-auto'
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {sessionModes.map(({ value, label }) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}
          />
          <p
            id='rule-session-mode-description'
            className='text-muted-foreground text-xs'
          >
            {t('Global default: {{mode}}', {
              mode: policyLabel(t, props.globalSessionMode || 'prefer'),
            })}
          </p>
        </div>

        <Separator />

        {/* Key Sources */}
        <div>
          <div className='mb-2 flex items-center justify-between'>
            <Label>{t('Key Sources')}</Label>
            <Button
              type='button'
              id='affinity-source-add'
              variant='outline'
              size='sm'
              onClick={() =>
                setKeySources((prev) => [...prev, createKeySourceRow()])
              }
            >
              <PlusIcon className='mr-1 size-3' />
              {t('Add')}
            </Button>
          </div>
          <p className='text-muted-foreground mb-2 text-xs'>
            {t('Common Keys')}: {CONTEXT_KEY_PRESETS.join(', ')}
          </p>
          <div className='divide-y'>
            {keySources.map((src, idx) => (
              <div
                key={src.rowId}
                className='grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[11rem_minmax(0,1fr)_auto] sm:py-2'
              >
                <Select
                  items={KEY_SOURCE_TYPES.map((t) => ({ value: t, label: t }))}
                  value={src.type}
                  onValueChange={(v) => {
                    if (v === null) return
                    const next = [...keySources]
                    next[idx] = {
                      ...normalizeKeySource({
                        ...src,
                        type: v as KeySource['type'],
                      }),
                      rowId: src.rowId,
                    }
                    setKeySources(next)
                  }}
                >
                  <SelectTrigger
                    id={`affinity-source-${src.rowId}`}
                    className='w-full max-sm:data-[size=default]:h-9'
                    aria-label={t('Key source {{index}} type', {
                      index: idx + 1,
                    })}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {KEY_SOURCE_TYPES.map((t) => (
                        <SelectItem key={t} value={t}>
                          {t}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Input
                  className='max-sm:col-start-1 max-sm:h-9'
                  aria-label={
                    src.type === 'gjson'
                      ? t('Key source {{index}} path', { index: idx + 1 })
                      : t('Key source {{index}} key', { index: idx + 1 })
                  }
                  placeholder={
                    src.type === 'gjson'
                      ? 'metadata.conversation_id'
                      : 'user_id'
                  }
                  value={src.type === 'gjson' ? src.path || '' : src.key || ''}
                  onChange={(e) => {
                    const next = [...keySources]
                    if (src.type === 'gjson') {
                      next[idx] = { ...src, path: e.target.value }
                    } else {
                      next[idx] = { ...src, key: e.target.value }
                    }
                    setKeySources(next)
                  }}
                />
                <Button
                  type='button'
                  variant='ghost'
                  size='icon'
                  className='max-sm:col-start-2 max-sm:row-span-2 max-sm:row-start-1 max-sm:size-9'
                  aria-label={t('Remove key source {{index}}', {
                    index: idx + 1,
                  })}
                  onClick={() => {
                    const neighbour = keySources[idx + 1] ?? keySources[idx - 1]
                    const target = neighbour
                      ? `affinity-source-${neighbour.rowId}`
                      : 'affinity-source-add'
                    document.querySelector<HTMLElement>(`#${target}`)?.focus()
                    setKeySources((prev) =>
                      prev.filter((row) => row.rowId !== src.rowId)
                    )
                  }}
                >
                  <TrashIcon className='size-4' />
                </Button>
              </div>
            ))}
          </div>
        </div>

        <Separator />

        {/* Advanced */}
        <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
          <CollapsibleTrigger
            render={
              <Button
                type='button'
                variant='ghost'
                className='w-full justify-start'
              />
            }
          >
            <CaretRightIcon
              aria-hidden='true'
              className='size-4 in-aria-expanded:rotate-90 motion-safe:transition-transform'
            />
            {t('Advanced Settings')}
          </CollapsibleTrigger>
          <CollapsibleContent className='space-y-3 pt-2'>
            <div className='grid gap-1.5'>
              <Label htmlFor='affinity-rule-agent'>
                {t('User-Agent include (one per line)')}
              </Label>
              <Textarea
                id='affinity-rule-agent'
                rows={3}
                placeholder='curl&#10;PostmanRuntime'
                {...form.register('user_agent_include_text')}
              />
            </div>

            <div className='grid gap-3 sm:grid-cols-2'>
              <div className='grid gap-1.5'>
                <Label htmlFor='affinity-rule-value'>{t('Value Regex')}</Label>
                <Input
                  id='affinity-rule-value'
                  placeholder='^[-0-9A-Za-z._:]{1,128}$'
                  {...form.register('value_regex')}
                />
              </div>
              <div className='grid gap-1.5'>
                <Label htmlFor='affinity-rule-ttl'>
                  {t('TTL (seconds, 0 = default)')}
                </Label>
                <Input
                  id='affinity-rule-ttl'
                  type='number'
                  min={0}
                  {...form.register('ttl_seconds')}
                />
              </div>
            </div>

            <div className='grid gap-1.5'>
              <Label htmlFor='channel-affinity-param-override-template'>
                {t('Parameter Override Template (JSON)')}
              </Label>
              <JsonCodeEditor
                id='channel-affinity-param-override-template'
                value={form.watch('param_override_template_json') || ''}
                onChange={(value) =>
                  form.setValue('param_override_template_json', value, {
                    shouldDirty: true,
                  })
                }
                name={paramOverrideTemplateField.name}
                onBlur={() => {
                  void paramOverrideTemplateField.onBlur({
                    target: {
                      name: paramOverrideTemplateField.name,
                      value: form.getValues('param_override_template_json'),
                    },
                    type: 'blur',
                  })
                }}
                textareaRef={paramOverrideTemplateField.ref}
                placeholder='{"operations": [...]}'
                heightClassName='h-40 min-h-40 max-h-40'
              />
            </div>

            <div className='grid gap-3 sm:grid-cols-3'>
              <SettingsSwitchField
                checked={form.watch('include_using_group')}
                onCheckedChange={(v) =>
                  form.setValue('include_using_group', v, { shouldDirty: true })
                }
                label={t('Include Group')}
                className='py-0'
              />
              <SettingsSwitchField
                checked={form.watch('include_model_name')}
                onCheckedChange={(v) =>
                  form.setValue('include_model_name', v, { shouldDirty: true })
                }
                label={t('Include Model')}
                className='py-0'
              />
              <SettingsSwitchField
                checked={form.watch('include_rule_name')}
                onCheckedChange={(v) =>
                  form.setValue('include_rule_name', v, { shouldDirty: true })
                }
                label={t('Include Rule Name')}
                className='py-0'
              />
            </div>
          </CollapsibleContent>
        </Collapsible>
      </form>
    </DraftDialog>
  )
}
