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
const telegramUsername = /^@[A-Za-z][A-Za-z0-9_]{4,31}$/
const supportEmail =
  /^[A-Za-z0-9_%+'-]+(?:\.[A-Za-z0-9_%+'-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/

export function getSupportContactHref(value: string | undefined) {
  if (!value || value.length > 254 || value !== value.trim()) return
  if (telegramUsername.test(value)) return `https://t.me/${value.slice(1)}`
  if (supportEmail.test(value)) {
    const [mailbox, domain] = value.split('@')
    return `mailto:${encodeURIComponent(mailbox)}@${domain}`
  }
}
