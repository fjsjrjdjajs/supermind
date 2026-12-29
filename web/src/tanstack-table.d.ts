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
import '@tanstack/react-table'

declare module '@tanstack/react-table' {
  interface TableMeta<_TData> {
    isPlaceholderData?: boolean
  }

  interface ColumnMeta<_TData, _TValue> {
    label?: string
    description?: string
    className?: string
    pinned?: 'left' | 'right'
    // Reference time shared by age, limit and expiry displays.
    asOfMs?: number
    detailsBelow?: number
    // The toolbar preserves sorting when the header moves to row details.
    hasToolbarSort?: boolean
    // Mobile card list layout hints (used by MobileCardList)
    mobileTitle?: boolean // card title area (left, larger text)
    mobileBadge?: boolean // status badge alongside title (right)
    mobileHidden?: boolean // hide this column on mobile entirely
    mobileDetail?: boolean // available behind the card's Details action
    mobileFullWidth?: boolean // give a field both columns in compact cards
    mobileOrder?: number // lower values appear first in card field area
  }
}
