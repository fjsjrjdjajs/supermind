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
  useLayoutEffect,
  useReducer,
  useRef,
  type ReactNode,
} from 'react'

import {
  ChatRuntimeContext,
  ChatRuntimeDispatch,
  type ChatRuntime,
  type ChatRuntimeAction,
} from './runtime-context'

type State = {
  visiting: boolean
  owner: ReactNode
  runtime: ChatRuntime | null
}
const empty: State = { visiting: false, owner: null, runtime: null }

function reduce(state: State, action: ChatRuntimeAction): State {
  switch (action.type) {
    case 'visit':
      return { ...state, visiting: true, owner: state.owner ?? action.owner }
    case 'update':
      return state.owner ? { ...state, runtime: action.runtime } : state
    case 'leave':
      return { ...state, visiting: false }
    case 'release':
      return !state.visiting && state.runtime === action.runtime ? empty : state
  }
}

export function ChatRuntimeBoundary({ children }: { children: ReactNode }) {
  const [{ visiting, owner, runtime }, dispatch] = useReducer(reduce, empty)
  const leftChat = useRef(false)
  useLayoutEffect(() => {
    if (!visiting) {
      leftChat.current = runtime !== null
    } else if (leftChat.current) {
      leftChat.current = false
      runtime?.conversations.refreshIdleConversation()
    }
  }, [visiting, runtime])
  useEffect(() => {
    if (
      visiting ||
      !runtime ||
      // A confirmed retry may still be reserving its new conversation.
      runtime.isLoadingMessages ||
      runtime.isGenerating ||
      runtime.conversations.issue
    ) {
      return
    }
    let cancelled = false
    void runtime.conversations.finishSaving().then((saved) => {
      if (saved && !cancelled) dispatch({ type: 'release', runtime })
    })
    return () => {
      cancelled = true
    }
  }, [visiting, runtime])
  return (
    <ChatRuntimeDispatch.Provider value={dispatch}>
      {owner}
      <ChatRuntimeContext.Provider value={runtime}>
        {children}
      </ChatRuntimeContext.Provider>
    </ChatRuntimeDispatch.Provider>
  )
}
