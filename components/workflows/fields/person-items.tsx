import { SelectItem } from "@/components/ui/select"
import { UserAvatar } from "@/components/user-avatar"
import type { WorkspaceRefs } from "@/lib/workflows/names"

/** The people of a select, by name. */
export function PersonItems({ members }: { members: WorkspaceRefs["members"] }) {
  return [...members]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((member) => (
      <SelectItem key={member._id} value={member._id}>
        <UserAvatar size="xs" name={member.name} imageUrl={member.imageUrl} isAgent={member.isAgent} />
        {member.name}
      </SelectItem>
    ))
}
