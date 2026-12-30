import { Users } from 'lucide-react'

const sameId = (a, b) => String(a) === String(b)

export default function RoomMembers({ room, userId, members, canModerate, transferHost, kickMember, statusOf, hidden }) {
  const host = sameId(room?.host_user_id, userId)
  const shared = room?.control_mode === 'all_members'
  return (
    <section hidden={hidden} className="room-member-list rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
      <h2 className="mb-2 flex items-center gap-2 font-semibold"><Users size={17} aria-hidden="true" />在线成员</h2>
      <p className="mb-2 text-xs text-slate-500">
        {shared ? '全员可控制播放。' : '房主控制播放。'}房主可转让房间。
      </p>
      <ul className="grid gap-2 text-sm">
        {members.map(member => {
          const isHost = sameId(member.user_id, room?.host_user_id)
          const others = !sameId(member.user_id, userId)
          const offline = member.is_online === false
          return (
            <li key={member.user_id} className="flex flex-wrap items-center justify-between gap-x-2">
              <span>{member.username}{isHost && <small className="ml-2 text-xs font-semibold">房主</small>}</span>
              <span className="text-xs text-slate-500">{offline ? '离线' : statusOf?.(member) || '在线'}</span>
              {others && !isHost && (canModerate || host) && (
                <span className="flex basis-full justify-end gap-3 text-xs">
                  {host && !offline && <button type="button" className="py-1 text-sky-700 dark:text-sky-300"
                    onClick={() => window.confirm(`将房主转让给 ${member.username}？`) && transferHost(member.user_id)}>转让房主</button>}
                  <button type="button" className="py-1 text-rose-600"
                    onClick={() => window.confirm(`移出 ${member.username}？`) && kickMember(member.user_id)}>移出房间</button>
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
