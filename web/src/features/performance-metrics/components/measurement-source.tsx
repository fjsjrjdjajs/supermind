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

import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

export function MeasurementSource(props: {
  value: string
  onChange: (source: string) => void
}) {
  const { t } = useTranslation()
  return (
    <ToggleGroup
      variant='outline'
      size='sm'
      aria-label={t('Measurement source')}
      value={[props.value]}
      onValueChange={([source]) => {
        if (source) props.onChange(source)
      }}
    >
      <ToggleGroupItem value='traffic'>{t('Requests')}</ToggleGroupItem>
      <ToggleGroupItem value='tests'>{t('Tests')}</ToggleGroupItem>
    </ToggleGroup>
  )
}
