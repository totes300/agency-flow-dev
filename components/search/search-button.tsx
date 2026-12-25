"use client"

import { SearchNavIcon } from "@/components/icons/nav-icons"
import { useSearch } from "@/components/search/search-provider"
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar"

export function SearchButton() {
  const { open } = useSearch()
  const { isMobile, setOpenMobile } = useSidebar()
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton
          tooltip="Search"
          onClick={() => {
            if (isMobile) setOpenMobile(false)
            open()
          }}
        >
          <SearchNavIcon />
          <span>Search</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
