# MineRadio 2.1.0

This room player is adapted from the Elysium integration at 29c9b97,
including the responsive changes through fa724c4. The static files came
from mineradio/public before 3ec201b. See LICENSE and NOTICE.md.

The desktop entry concatenates the original scripts in load order.
The mobile entry retains the touch controls and tablet layout. The
Elysium parent frame supplies search, lyrics, the shared queue and playback
state through ClassicRoom.jsx and roomCatalog.js. The original server and
standalone account features are not required.
