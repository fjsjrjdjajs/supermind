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
import type { GroupOption } from '../../types'
import { isUserMessageTooLong } from './message-length'

type InputControlStateOptions = {
  disabled?: boolean
  /** Defaults to `disabled`; set apart when the model selector stays the way out. */
  selectorDisabled?: boolean
  groups: GroupOption[]
  hasModel: boolean
  hasStopHandler: boolean
  isGenerating?: boolean
  isModelLoading?: boolean
  text: string
}

type InputControlState = {
  canSubmit: boolean
  isSelectorDisabled: boolean
  shouldShowStop: boolean
}

type SubmittableInputMessage = {
  text?: string | null
}

export function getSubmittableInputText(
  message: SubmittableInputMessage,
  disabled: boolean | undefined,
  hasModel: boolean
): string | null {
  if (
    disabled ||
    !hasModel ||
    !message.text ||
    isUserMessageTooLong(message.text) ||
    !message.text.trim()
  ) {
    return null
  }

  return message.text
}

export function getInputControlState({
  disabled,
  groups,
  hasModel,
  hasStopHandler,
  isGenerating,
  isModelLoading,
  selectorDisabled = disabled,
  text,
}: InputControlStateOptions): InputControlState {
  return {
    canSubmit: getSubmittableInputText({ text }, disabled, hasModel) !== null,
    isSelectorDisabled:
      selectorDisabled || isModelLoading || groups.length === 0,
    shouldShowStop: Boolean(isGenerating && hasStopHandler),
  }
}
