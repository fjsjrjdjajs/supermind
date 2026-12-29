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

import { ErrorPage, ErrorPageActions, type ErrorViewProps } from './error-page'

export function MaintenanceError({ embedded }: ErrorViewProps) {
  const { t } = useTranslation()
  return (
    <ErrorPage
      embedded={embedded}
      status={503}
      title={t('Website is under maintenance!')}
      description={`${t('The site is not available at the moment.')} ${t("We'll be back online shortly.")}`}
    >
      <ErrorPageActions />
    </ErrorPage>
  )
}
