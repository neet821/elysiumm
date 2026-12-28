export function formatVideoRoomError(error, fallback) {
  const detail = error?.response?.data?.detail
  if (typeof detail === 'string') return detail
  if (detail?.message) return detail.message
  return error?.message || fallback
}

export function sameVideoRoomUserId(left, right) {
  return left != null && right != null && String(left) === String(right)
}

export function videoSourceLabel(item) {
  if (item.source_type === 'legacy_local') return '本地同步'
  if (item.source_type === 'upload') return '上传视频'
  return item.from_search ? '网络搜索' : '网络地址'
}
