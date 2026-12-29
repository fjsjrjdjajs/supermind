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
  DotsThreeVerticalIcon,
  GearSixIcon,
  MoonIcon,
  ShieldCheckIcon,
  SignOutIcon,
  TranslateIcon,
  UserIcon,
  WalletIcon,
} from '@phosphor-icons/react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useRouter } from '@tanstack/react-router'
import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { LanguageMenuItems } from '@/components/language-switcher'
import { SignOutDialog } from '@/components/sign-out-dialog'
import { ThemeMenuItems } from '@/components/theme-switch'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar'
import useDialogState from '@/hooks/use-dialog'
import { useIsMobile } from '@/hooks/use-mobile'
import { selfQueryOptions, useSelfQuery } from '@/hooks/use-self-query'
import { useSidebarModuleVisibility } from '@/hooks/use-sidebar-config'
import { useUserDisplay } from '@/hooks/use-user-display'
import { toIntlLocale } from '@/i18n/languages'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import { formatWalletAmount } from '@/lib/format'
import { getGroupLabel } from '@/lib/group-options'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

const avatarFallbackClassName = 'font-semibold text-white'

type ProfileDropdownProps = {
  /**
   * `avatar` (default) is a round avatar button for a header. `sidebar` is
   * the account row at the foot of the app sidebar: avatar, name, and
   * balance, with language and theme in the menu, since the app header no
   * longer carries those switches.
   */
  variant?: 'avatar' | 'sidebar'
  onNavigate?: () => void
}

export function ProfileDropdown(props: ProfileDropdownProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useDialogState()
  const user = useAuthStore((state) => state.auth.user)
  const { displayName, roleLabel } = useUserDisplay(user)
  const isSuperAdmin = user?.role === ROLE.SUPER_ADMIN
  const isVisible = useSidebarModuleVisibility()
  const isMobile = useIsMobile()
  const avatarName = user?.username || displayName
  const avatarFallback = getUserAvatarFallback(avatarName)
  const avatarFallbackStyle = useMemo(
    () => getUserAvatarStyle(avatarName),
    [avatarName]
  )

  return (
    <>
      <DropdownMenu modal={false}>
        {props.variant === 'sidebar' ? (
          <SidebarAccountTrigger
            displayName={displayName}
            avatarFallback={avatarFallback}
            avatarStyle={avatarFallbackStyle}
          />
        ) : (
          <DropdownMenuTrigger
            render={
              <Button
                variant='ghost'
                className='relative size-8 rounded-full p-0'
              />
            }
          >
            <Avatar className='size-7'>
              <AvatarFallback
                className={`${avatarFallbackClassName} text-2xs`}
                style={avatarFallbackStyle}
              >
                {avatarFallback}
              </AvatarFallback>
            </Avatar>
          </DropdownMenuTrigger>
        )}
        <DropdownMenuContent
          side={props.variant === 'sidebar' && !isMobile ? 'right' : 'bottom'}
          align='end'
          sideOffset={8}
          className='w-60'
        >
          <div className='flex items-center gap-2 px-1.5 py-1.5'>
            <Avatar className='size-8'>
              <AvatarFallback
                className={`${avatarFallbackClassName} text-xs`}
                style={avatarFallbackStyle}
              >
                {avatarFallback}
              </AvatarFallback>
            </Avatar>
            <div className='flex flex-1 flex-col gap-0.5 overflow-hidden'>
              <p className='text-foreground truncate text-sm font-medium'>
                {displayName}
              </p>
              <div className='flex items-center gap-1.5'>
                <span className='text-muted-foreground text-xs'>
                  {roleLabel}
                </span>
                {user?.group && (
                  <>
                    <span className='text-muted-foreground text-xs'>·</span>
                    <span className='text-muted-foreground truncate text-xs'>
                      {getGroupLabel(String(user.group), t)}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <DropdownMenuSeparator />

          {isVisible('/profile') && (
            <DropdownMenuItem
              render={<Link to='/profile' onClick={props.onNavigate} />}
            >
              <UserIcon className='size-4' />
              {t('Profile')}
            </DropdownMenuItem>
          )}

          {isVisible('/security') && (
            <DropdownMenuItem
              render={<Link to='/security' onClick={props.onNavigate} />}
            >
              <ShieldCheckIcon className='size-4' />
              {t('Security')}
            </DropdownMenuItem>
          )}

          {isVisible('/wallet') && (
            <DropdownMenuItem
              render={<Link to='/wallet' onClick={props.onNavigate} />}
            >
              <WalletIcon className='size-4' />
              {t('Wallet')}
            </DropdownMenuItem>
          )}

          {isSuperAdmin && isVisible('/system-settings/site') && (
            <DropdownMenuItem
              render={
                <Link
                  to='/system-settings/site/$section'
                  params={{ section: 'system-info' }}
                  onClick={props.onNavigate}
                />
              }
            >
              <GearSixIcon className='size-4' />
              {t('System Settings')}
            </DropdownMenuItem>
          )}

          {props.variant === 'sidebar' && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <TranslateIcon className='size-4' />
                  {t('Language')}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <LanguageMenuItems />
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <MoonIcon className='size-4' />
                  {t('Theme')}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <ThemeMenuItems />
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </>
          )}

          <DropdownMenuSeparator />

          <DropdownMenuItem variant='destructive' onClick={() => setOpen(true)}>
            <SignOutIcon className='size-4' />
            {t('Sign out')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <SignOutDialog open={!!open} onOpenChange={setOpen} />
    </>
  )
}

/**
 * The account row at the foot of the sidebar. The balance comes from the
 * shared self query and refreshes, when stale, after each navigation, so a
 * top-up or a spend shows up without a reload.
 */
function SidebarAccountTrigger(props: {
  displayName: string
  avatarFallback: string
  avatarStyle: React.CSSProperties
}) {
  const { t, i18n } = useTranslation()
  const router = useRouter()
  const queryClient = useQueryClient()
  const user = useAuthStore((state) => state.auth.user)
  const selfQuery = useSelfQuery({ staleTime: 30 * 1000 })
  const quota = selfQuery.data?.quota ?? user?.quota
  const balance =
    quota != null
      ? formatWalletAmount(
          Number(quota),
          toIntlLocale(i18n.resolvedLanguage || i18n.language),
          6
        )
      : null

  useEffect(
    () =>
      router.subscribe('onResolved', () => {
        void queryClient.refetchQueries({
          queryKey: selfQueryOptions.queryKey,
          stale: true,
          type: 'active',
        })
      }),
    [router, queryClient]
  )

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenuTrigger
          render={
            <SidebarMenuButton
              size='lg'
              tooltip={props.displayName}
              className='data-popup-open:bg-muted data-popup-open:text-foreground h-11 gap-2.5 px-2'
            />
          }
        >
          <Avatar className='size-7'>
            <AvatarFallback
              className={`${avatarFallbackClassName} text-2xs`}
              style={props.avatarStyle}
            >
              {props.avatarFallback}
            </AvatarFallback>
          </Avatar>
          <span className='grid min-w-0 flex-1 gap-0.5 leading-tight'>
            <span className='text-foreground truncate font-medium'>
              {props.displayName}
            </span>
            {balance != null && (
              <span
                className='text-subtle-foreground flex h-[1lh] min-w-0 flex-wrap content-end gap-x-1 overflow-hidden text-xs'
                title={`${t('Balance')} ${balance}`}
              >
                {/* If the label and amount need separate lines, keep the amount visible. */}
                <span>{t('Balance')}</span>{' '}
                <span className='text-foreground max-w-full truncate font-mono font-medium tabular-nums'>
                  {balance}
                </span>
              </span>
            )}
          </span>
          <DotsThreeVerticalIcon className='ms-auto' />
        </DropdownMenuTrigger>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
