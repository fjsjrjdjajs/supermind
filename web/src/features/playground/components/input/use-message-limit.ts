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
import {
  useEffect,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type RefObject,
} from 'react'

import {
  countMessageCharacters,
  isInsertionTooLong,
  isUserMessageTooLong,
} from '../../lib/input/message-length'

const MAX_NATIVE_INSERT_LINES = 21

export function useMessageLimit(
  text: string,
  textarea?: RefObject<HTMLTextAreaElement | null>
) {
  const [rejected, setRejected] = useState(false)
  const tooLong = isUserMessageTooLong(text)

  useEffect(() => {
    const field = textarea?.current
    if (!field) return

    const beforeInput = (event: InputEvent) => {
      const { data } = event
      if (
        event.inputType !== 'insertText' ||
        !event.cancelable ||
        event.isComposing ||
        !data ||
        data.length < 2
      ) {
        return
      }
      if (isInsertionTooLong(data, field)) {
        event.preventDefault()
        setRejected(true)
        return
      }
      // Keep native undo for ordinary edits. Chromium can emit thousands of
      // input events for one insertText when it contains many line breaks.
      const replacement = data.replaceAll(/\r\n?/g, '\n')
      if (
        replacement.split('\n', MAX_NATIVE_INSERT_LINES + 1).length <=
        MAX_NATIVE_INSERT_LINES
      ) {
        return
      }
      event.preventDefault()
      field.setRangeText(
        replacement,
        field.selectionStart,
        field.selectionEnd,
        'end'
      )
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }

    field.addEventListener('beforeinput', beforeInput)
    return () => field.removeEventListener('beforeinput', beforeInput)
  }, [textarea])

  // A legacy message may already exceed the limit. Allow shortening it in
  // stages without letting it through Save or Submit until it fits.
  const acceptChange = (next: string): boolean => {
    const allowed =
      !isUserMessageTooLong(next) ||
      (tooLong && countMessageCharacters(next) < countMessageCharacters(text))
    setRejected(!allowed)
    return allowed
  }

  // Capture before the browser inserts the text or CodeMirror parses it.
  // Leave file handling to PromptInputTextarea and PromptInput.
  const checkTransfer = (
    event: ClipboardEvent<HTMLElement> | DragEvent<HTMLElement>
  ) => {
    const paste = 'clipboardData' in event
    const data = paste ? event.clipboardData : event.dataTransfer
    const field =
      event.currentTarget instanceof HTMLTextAreaElement
        ? event.currentTarget
        : undefined
    if (
      field &&
      (!paste || !data.types?.includes('text/plain')) &&
      (data.files?.length ||
        [...(data.items ?? [])].some((item) => item.kind === 'file'))
    ) {
      return
    }

    const inserted = data.getData('text/plain') || data.getData('text/uri-list')
    if (!isInsertionTooLong(inserted, paste ? field : undefined)) return

    event.preventDefault()
    event.stopPropagation()
    setRejected(true)
  }

  return {
    acceptChange,
    rejected,
    tooLong,
    resetRejection: () => setRejected(false),
    onPasteCapture: checkTransfer,
    onDropCapture: checkTransfer,
  }
}
