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
import { useMediaQuery } from './use-media-query'

// A phone turned sideways still needs a drawer and touch-friendly lists.
// Short desktop windows and full-size tablets keep the desktop navigation.
export const PHONE_LAYOUT_QUERY =
  '(max-width: 767px), (pointer: coarse) and (max-width: 959px) and (max-height: 480px)'

export function useIsMobile() {
  return useMediaQuery(PHONE_LAYOUT_QUERY)
}
