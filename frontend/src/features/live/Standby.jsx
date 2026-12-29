export default function Standby() {
  return (
    <div className="broadcast-standby" role="status">
      <div className="standby-signal" aria-hidden="true">
        <i /><i /><i /><i /><i />
      </div>
      <span>未开播</span>
    </div>
  )
}
