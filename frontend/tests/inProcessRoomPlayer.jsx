// jsdom cannot run the standalone iframe. Use an HTML audio adapter for
// controller tests that exercise playback events, queue actions and reconnects.
import Player from '../src/features/music/MusicRoomPlayer.jsx'
import { roomQueueTrackToPlayerTrack } from '../src/features/player/roomPlayerIntegration.js'

export default function InProcessRoomPlayer(props) {
  return <Player {...props} playerTrack={roomQueueTrackToPlayerTrack(props.track)} />
}
