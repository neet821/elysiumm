import { MessageCircle } from 'lucide-react'
import { useState } from 'react'
import RoomMembers from '../rooms/RoomMembers.jsx'


export default function VideoRoomCommunity({ roomState, panel }) {
  const {
    buffers,
    currentItem,
    canModerate,
    room,
    kickMember,
    localReady,
    members,
    messages,
    sendMessage,
    transferHost,
    userId,
  } = roomState
  const [chat, setChat] = useState('')
  const [messageTarget, setMessageTarget] = useState('')

  return (
    <div className="grid min-w-0 gap-4 [overflow-wrap:anywhere] lg:grid-cols-2" aria-label="房间交流区">
      <RoomMembers hidden={Boolean(panel && panel !== 'members')}
        room={room} userId={userId} members={members} canModerate={canModerate}
        transferHost={transferHost} kickMember={kickMember}
        statusOf={member => {
          if (currentItem?.source_type !== 'legacy_local') return buffers[member.user_id] ? '缓冲中' : '在线'
          const readiness = localReady[member.user_id]
          return readiness?.ready && readiness.item_id === currentItem.id ? '本地文件已准备' : '等待选择本地文件'
        }} />

      <section hidden={Boolean(panel && panel !== 'chat')} className="video-room-chat flex min-h-72 flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
        <h2 className="mb-3 flex items-center gap-2 font-semibold"><MessageCircle size={18} />聊天</h2>
        <div className="video-chat-messages min-h-40 max-h-72 flex-1 space-y-2 overflow-y-auto" aria-live="polite">
          {messages.map((message) => (
            <p key={message.id} className="rounded-lg bg-slate-100 px-3 py-2 text-sm dark:bg-slate-800">
              <strong>{message.username || message.user || '成员'}：</strong>{message.message || message.text}
            </p>
          ))}
        </div>
        <form
          className="mt-3 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (sendMessage(chat, messageTarget ? Number(messageTarget) : null)) setChat('')
          }}
        >
          <div className="min-w-0 flex-1 space-y-2">
            <select aria-label="消息接收人" value={messageTarget} onChange={(event) => setMessageTarget(event.target.value)} className="w-full rounded-lg border border-slate-300 bg-transparent px-2 py-1 text-xs dark:border-slate-600">
              <option value="">所有成员</option>
              {members.filter((member) => String(member.user_id) !== String(userId)).map((member) => (
                <option key={member.user_id} value={member.user_id}>私信 {member.username}</option>
              ))}
            </select>
            <input aria-label="聊天消息" value={chat} onChange={(event) => setChat(event.target.value)} maxLength={500} className="w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-600" />
          </div>
          <button type="submit" className="rounded-lg bg-sky-600 px-3 py-2 text-sm text-white">发送</button>
        </form>
      </section>
    </div>
  )
}
