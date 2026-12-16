# Saveit 10.5.10

Development build only. The public release stays at 10.5.9.

- Recording one microphone in Audio Studio or with video uses the device's own clock when available. Multiple microphones and computer sound still share a clock to keep the tracks together.
- Audio Studio mutes at Stop and gives the encoder time to finish the last packet. A short silent tail can remain.
- Closing the audio preview or starting a recording releases late microphone requests. A device change during recording no longer reopens the preview.
- Editing a paused recording keeps audio samples at the resume point. A temporary delay that catches up no longer inserts silence before a later gap.
- The physical microphone tests used the Windows default Realtek array. Other interfaces and drivers may behave differently. A generated end-of-take test still showed intermittent loss on the shared audio path.
