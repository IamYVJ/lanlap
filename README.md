# LanLap

Couch racing for up to eight. The race runs on a TV or laptop; every player's phone becomes the wheel. Plain HTML, CSS and JavaScript modules: no build step, no install.

[Play now](https://iamyvj.github.io/lanlap/)

## How to play

1. Open LanLap on the big screen and choose **Open on this screen**.
2. Everyone scans the QR code (or opens the site and types the four-letter code) and enters a name.
3. Pick a circuit and the number of laps, add bots if you like, then start. The first phone to join is the lead and can start the race from their phone too.
4. First across the line after the last lap wins. The race closes when everyone is home, or 20 seconds after the winner. Cars whose phone has gone don't hold it up.

### On the phone

| Control | What it does |
|---|---|
| Left half | Press and slide sideways to steer. Let go to centre. |
| Tilt | Turn the phone like a wheel instead. Pick **Tilt** under *Steer with* on the grid, or tap the **Tilt** chip mid-race. Level is straight ahead, and a thumb on the left half still overrides. Your choice is remembered. On iPhone, allow motion access when asked. |
| Go | Accelerate. |
| Brake | Brake, then reverse when stopped. |

Phones buzz on bumps, laps and the finish (Android). Both the phones and the big screen are kept awake.

### On the screen

| Key | Action |
|---|---|
| Enter | Start the race, or race again |
| Esc | Back to the lobby |
| B | Add a bot |
| [ and ] | Previous and next circuit |
| M | Sound on or off |
| K | Add a keyboard driver (arrows or WASD), handy for trying it alone |

Sound plays on the big screen only. Browsers keep a page silent until someone clicks it or presses a key, so if the button at the top says **Turn on sound**, press it once. Your choice of on or off is remembered.

## Circuits

Baseline, Kerning, Ligature and Ascender, from a gentle oval to a hairpin-heavy lap. Leaving the road slows you right down.

## How it connects

The TV hosts the room over [PeerJS](https://peerjs.com) (WebRTC). Its peer id comes from the room code, so a phone needs only the code to find it. The public PeerJS broker is used only for the handshake; the race traffic then flows directly between the phones and the TV over your network. Phones send their inputs about 30 times a second; the TV runs the whole simulation.

If a phone drops, it reconnects on its own and gets its car back.

For development, add `?net=local` to the address to use same-browser tabs instead of PeerJS (open `?tv&net=local` in one tab and the join link in another).

## Files

| File | Role |
|---|---|
| `index.html` | Shell, fonts, PeerJS and the import map that versions the modules |
| `css/style.css` | All styles |
| `js/main.js` | Landing page and routing (`?tv`, `?join=CODE`) |
| `js/host.js` | TV: room, lobby, race loop and rendering |
| `js/pad.js` | Phone controller |
| `js/game.js` | Car physics, laps, standings and bots |
| `js/sound.js` | Sound for the big screen, made in code |
| `js/tracks.js` | Circuits as closed splines |
| `js/net.js` | PeerJS and local transports |
| `vendor/` | PeerJS 1.5.4, unchanged, with its licence |

When you change anything in `css/` or `js/`, bump every `?v=N` in `index.html` to the same new number so returning visitors get the new files.
