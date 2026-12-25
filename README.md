# LanLap

Couch racing for up to eight. The race runs on a TV or laptop; every player's phone becomes the wheel. Plain HTML, CSS and JavaScript modules: no build step, no install.

[Play now](https://iamyvj.github.io/lanlap/)

## How to play

1. Open LanLap on the big screen and choose **Open on this screen**.
2. Everyone scans the QR code (or opens the site and types the four-letter code) and enters a name.
3. Pick a circuit, the number of laps and the view, add bots if you like, then start. The first phone to join is the lead and can start the race from their phone too.
4. First across the line after the last lap wins. The race closes when everyone is home, or 20 seconds after the winner. Cars whose phone has gone don't hold it up.

### The two views

**From above** shows the whole circuit to everyone. **First person** cuts the screen into a rectangle for every player and shows each the race from their own driver's seat. Choose under the circuit in the lobby, or press V at any time, even mid-race. The choice is remembered.

In first person:

- Bots get no rectangle, but they race and can be seen. A race with nobody but bots is shown from above.
- On a wide screen, 3, 5, 7 or 8 players leave a rectangle to spare, and the view from above goes there.
- Arrows at the top warn of the next corner: one to three of them, yellow when you need to slow down.
- Someone who joins mid-race gets a rectangle at once. A phone that drops keeps its rectangle for 15 seconds, and gets it back if it returns.
- It needs 3D graphics, and asks more of them than the view from above. A screen that can't keep up draws fewer pixels, and in the end goes back to the view from above.

### On the phone

| Control | What it does |
|---|---|
| Left half | Press and slide sideways to steer. Let go to centre. |
| Tilt | Turn the phone like a wheel instead. Pick **Tilt** under *Steer with* on the grid, or tap the **Tilt** chip mid-race. Level is straight ahead, and a thumb on the left half still overrides. Your choice is remembered. On iPhone, allow motion access when asked. |
| Go | Accelerate. |
| Brake | Brake, then reverse when stopped. |

The controls always lie sideways, whichever way the phone is turned and whatever its rotation setting. In the lobby they follow the way you hold the phone; from the countdown to your finish nothing turns them round. On an iPhone the browser may still play its own short turning animation; Rotation Lock stops that.

**Full screen.** Android goes full screen when you join, and the button in the corner leaves it or goes back. iPhone browsers can't do that for a web page, so there the button shows how to add LanLap to the Home Screen. Opened from its icon, LanLap has no browser bars: type the room code from the big screen and drive.

Phones buzz on bumps, laps and the finish (Android). Both the phones and the big screen are kept awake.

### On the screen

| Key | Action |
|---|---|
| Enter | Start the race, or race again |
| Esc | Back to the lobby |
| B | Add a bot |
| [ and ] | Previous and next circuit |
| V | From above, or first person |
| M | Sound on or off |
| K | Add a keyboard driver (arrows or WASD), handy for trying it alone |

Sound plays on the big screen only. Browsers keep a page silent until someone clicks it or presses a key, so if the button at the top says **Turn on sound**, press it once. Your choice of on or off is remembered.

## Circuits

| Circuit | Setting |
|---|---|
| Baseline | A lakeside park and a gentle oval |
| Kerning | A red desert with two tight chicanes |
| Ligature | A city at dusk, folded back on itself |
| Ascender | A winter forest |

Leaving the road slows you right down.

## How it is drawn

The race is a small 3D world made entirely in code: no image or model files. The camera stays still, so `js/view.js` draws the landscape once, over a second or so, averaging many passes lit from different points of the sun and sky. That gives soft shadows cheaply. After that, each frame is one picture, the cars, and some dust. If frames come slowly it draws fewer pixels.

In first person every camera moves, so `js/seats.js` draws the landscape afresh for each driver. The soft light on the ground is worked out once, seen from above, and squares of the landscape that a driver can't see are skipped. `trackside()` in `js/scenery.js` adds what only a driver sees: grass, corner boards, flags, the backs of buildings.

A browser with no usable 3D graphics gets the same race in a plain view from above (`js/flat.js`). Add `&gfx=flat` or `&gfx=3d` to the address to insist on one of them.

## How it connects

The TV hosts the room over [PeerJS](https://peerjs.com) (WebRTC). Its peer id comes from the room code, so a phone needs only the code to find it. The public PeerJS broker is used only for the handshake; the race traffic then flows directly between the phones and the TV over your network. Phones send their inputs about 30 times a second; the TV runs the whole simulation.

If a phone drops, it reconnects on its own and gets its car back.

### When a phone can't join

The phone says which step failed and keeps trying:

| The phone says | What it means |
|---|---|
| Can't get online | It can't reach the PeerJS broker. Phone and screen both need the internet to meet, though not to race. |
| Can't find ABCD | No open screen has that code. |
| The screen isn't answering | The broker knows the screen, but LanLap there is asleep or has just lost its connection. |
| Can't reach the screen | They found each other, but the network won't let them talk directly. |

The last one is up to the network: both must be on the same one, and guest Wi-Fi, some office and hotel Wi-Fi, and VPNs keep devices apart. There is no relay to fall back on, because PeerJS closed its free ones. Browsers also hide a phone's address on the Wi-Fi behind a made-up name that some routers don't pass on. **Allow and try again** gets round that: a page that may use the microphone may give the address itself. LanLap switches the microphone off at once. A phone's hotspot, with the screen on it, is another way out.

The TV renews its line to the broker once a minute, and at once when it wakes or comes back online, because a dead line can go unnoticed. It keeps its code when refreshed. In a full race, a newcomer takes over the car of a bot, or of a phone that has been gone for 15 seconds.

For development, add `?net=local` to the address to use same-browser tabs instead of PeerJS (open `?tv&net=local` in one tab and the join link in another).

## Files

| File | Role |
|---|---|
| `index.html` | Shell, fonts, PeerJS and the import map that versions the modules |
| `css/style.css` | All styles |
| `js/main.js` | Landing page and routing (`?tv`, `?join=CODE`) |
| `js/hero.js` | The race behind the landing page |
| `js/host.js` | TV: room, lobby, race loop, names and results |
| `js/view.js` | Draws the circuit and cars in 3D (WebGL2) |
| `js/seats.js` | Draws the race from inside the cars |
| `js/tiles.js` | Cuts up the screen for first person, and what is written on each rectangle |
| `js/flat.js` | The plain view, for browsers without 3D |
| `js/scenery.js` | Builds each circuit's landscape |
| `js/models.js` | Shapes: the car, trees, stands, buildings |
| `js/gl.js` | Small WebGL and maths helpers |
| `js/pad.js` | Phone controller |
| `js/turn.js` | Keeps the controls sideways, however the phone turns |
| `js/full.js` | Full screen on the phone, and the Home Screen steps for iPhone |
| `manifest.webmanifest`, `icons/` | What a phone needs to open LanLap from its Home Screen |
| `js/game.js` | Car physics, laps, standings and bots |
| `js/sound.js` | Sound for the big screen, made in code |
| `js/tracks.js` | Circuits as closed splines |
| `js/net.js` | PeerJS and local transports |
| `vendor/` | PeerJS 1.5.4, unchanged, with its licence |

When you change anything in `css/` or `js/`, bump every `?v=N` in `index.html` to the same new number so returning visitors get the new files.
