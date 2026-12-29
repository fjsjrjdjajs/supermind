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
import { Textarea } from '@/components/ui/textarea'

// A long callback address needs to wrap on a phone. Keep single-line input
// semantics for pasted values, including CRLF copied from a configuration.
export function PaymentUrlInput(props: {
  id: string
  placeholder: string
  value: string
  onValueChange: (value: string) => void
}) {
  return (
    <Textarea
      id={props.id}
      rows={1}
      dir='ltr'
      inputMode='url'
      autoCapitalize='none'
      spellCheck={false}
      className='max-h-32 min-h-8 resize-none py-1 leading-[1.375rem] wrap-anywhere max-sm:min-h-14 md:leading-[1.375rem]'
      value={props.value}
      placeholder={props.placeholder}
      onChange={(event) =>
        props.onValueChange(event.target.value.replaceAll(/[\r\n]/g, ''))
      }
    />
  )
}
