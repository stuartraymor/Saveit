# Saveit 10.5.7

Development build for evaluation. Public release remains on hold.

- Updated the Windows runtime to Electron 45.7.0. The development installer verifies the download and keeps the previous runtime with the library backup.
- Short recordings wait for video initialization. This prevents an early pause or stop from producing audio with a black picture during encoder startup.
- Rotation and flip stay with the selected capture and layers. Switching captures cancels unfinished transforms without adding an undo step.
- PNG, JPEG and WebP saves now wait for the file write to finish before reporting completion.
- Play selection stops at its scheduled endpoint even when the screen stops repainting.
- Video Save and Export wait for embedded clips to finish opening.
- The updater retries log writes when another program briefly holds the file open.
- Grab Text reuses the local Windows OCR engine for nearby requests. It shuts down after 15 seconds without work.
