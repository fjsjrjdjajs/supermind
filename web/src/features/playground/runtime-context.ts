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
import { createContext, type Dispatch, type ReactNode } from 'react'

import type { useChatHandler, usePlaygroundState } from './hooks'
import type { Message } from './types'

export type ChatRuntime = ReturnType<typeof usePlaygroundState> &
  ReturnType<typeof useChatHandler> & {
    forkAndRegenerate: (messages: Message[]) => Promise<boolean>
  }

export type ChatRuntimeAction =
  | { type: 'visit'; owner: ReactNode }
  | { type: 'update'; runtime: ChatRuntime }
  | { type: 'leave' }
  | { type: 'release'; runtime: ChatRuntime }

export const ChatRuntimeContext = createContext<ChatRuntime | null>(null)
export const ChatRuntimeDispatch = createContext<Dispatch<ChatRuntimeAction>>(
  () => {
    throw new Error('Chat requires an account runtime boundary')
  }
)
