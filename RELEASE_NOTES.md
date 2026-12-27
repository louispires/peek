## What's new in v0.7.2-louis.12

A fork prerelease built on Peek v0.7.1, plus a few fork-only extras.

**Removed the grey border around live views and event pop-ups**
- A clipped shadow left a grey strip around the window, most visible on light backgrounds. Both views now have clean edges and keep their rounded corners, size and position.

### Earlier in this fork

**Home Assistant buttons moved away from the close button**
- On pop-ups and the single-camera live view, the buttons sat just under the close button, so a click meant to close the pop-up could open the gate. They now sit at the bottom right, with the detection on the left.
- Live view grid tiles already had them at the bottom right, so every view now matches.
- A long detection or zone list wraps before it reaches the buttons.

**Home Assistant buttons on pop-ups**
- Put buttons on a camera's pop-up and on its live view tile that run a Home Assistant action, such as opening the gate the camera looks at.
- Each button shows the state of what it controls, such as Open, Closed, On or Locked, from the entity itself or from a sensor you pick. After a press it says Opening… or Closing… until the sensor changes.
- Add your Home Assistant URL and a long-lived token under Home Assistant in Settings, then add the buttons per camera in config.json. The README has an example.
- Clicks in the first 0.7 seconds of a pop-up are ignored, so a click meant for the window below can't open the gate, and a button rests 3 seconds after each press. Add "confirm": true to a button to need a second click.
- On Windows the token is stored encrypted with your Windows login.

**Now based on Peek v0.7.1**
- Upstream released the fork's monitor, right-click menu, virtual desktop, Frigate retry and overlay rebuild fixes as Peek v0.7.1. The fork now sits on that release, and they work as before.

**Pop-ups and live view open in front on every virtual desktop**
- With several Windows virtual desktops, the pop-up or live view could open hidden behind other windows on some desktops. The shortcut and pop-ups seemed to do nothing until Peek was restarted. They now always open in front, without taking focus.
- This was the real cause of the problem v0.6.1-louis.8 put down to sleep, so the sleep-specific changes from that release are removed.

**Right-click menu**
- Right-click a pop-up or the live view to open the same menu as the tray icon, without going to the taskbar.
- A pop-up stays up while the menu is open and starts its countdown again once you close it.

**Keeps working after a restart**
- If Frigate isn't reachable yet when Peek starts at login, it keeps trying instead of giving up.
- If another app holds the live view shortcut when Peek starts, Peek keeps trying to claim it for 5 minutes.
- If the pop-up window's display process crashes, Peek rebuilds the window instead of showing nothing until a restart.
- Peek writes a log, peek.log, in its config folder (tray menu, Open config folder). Attach it when reporting a problem.

**Overlay stays on its monitor after a restart**
- With two or more monitors, an overlay moved to a non-main monitor came back on the main monitor after restarting the PC. It now stays where you put it.
- Positions you already set are kept. Start this version once before your next restart so it can remember which monitor yours is on.

**Windows updates install again**
- "Install" and "Silent install" in the update window failed on Windows with an EACCES error. They now ask for admin rights and run the installer.
- Both still show the Windows admin prompt, since Peek installs for all users.
- Updating to v0.6.1-louis.6 still used the old code, so it had to be installed by hand once. Later updates work from the update window.

**Live view stays open**
- Detections no longer close the live view. It stays on screen until you close it with the shortcut or its close button.
- Detections that happen while the live view is open don't pop up afterwards.

**Objects per zone**
- Each picked zone can allow only some objects, such as cars in the driveway but people on the front porch.
- Pick them under "Objects in Driveway" (your zone's name) in the "Only pop up in zones" tray menu, or under "Objects in each zone" in Settings.
- A zone with no objects picked still pops up for any object, so existing settings work as before.

**Zoom and resize**
- Scroll over a pop-up or a live view tile to zoom in or out towards the mouse pointer. In a grid, each tile zooms on its own.
- Drag to move around while zoomed in. Double-click to zoom back out.
- Ctrl + scroll makes the window bigger or smaller. In live view, every tile grows or shrinks together.
- Pop-up and live view sizes are saved separately and kept after a restart. "Reset overlay size" in the tray menu puts both back.

**Live view**
- A global shortcut (default Ctrl+Alt+Z, change it in Settings) opens a live view of one camera, or a grid of several, and closes it again.
- Pick the cameras in the tray menu or Settings.

**Zone filter**
- Pick zones and an object pops up only once it enters one of them. Zones come from the Frigate config and from events.
- Audio detections are muted while a zone filter is set, since they carry no zone.

**Pause pop-ups**
- "Pause pop-ups" at the top of the tray menu stops pop-ups for 30 minutes, 1, 3 or 6 hours, or the rest of the day. "Resume pop-ups" ends it early.
- The pause survives a restart. The live view shortcut still works while paused.

**Fixes**
- macOS: Peek is now a universal app that runs on Intel and Apple Silicon Macs. The Mac download was Apple Silicon only, so Intel Macs said "not supported on this Mac".
- Windows: Peek now installs for all users into Program Files. The per-user install crashed on launch on some machines.
- Camera, zone and live view lists no longer jump to the top when you toggle an item.
