# Saveit 10.5.10 microphone validation

Windows, December 15, 2026. Development only. Baseline 10.5.9, Electron 45.7.0. The machine exposes 16 logical processors. The user confirmed the default recording device was the Realtek microphone array at 48 kHz mono. Echo cancellation, noise suppression and automatic gain control were on. The USB communications microphone and MOTU inputs were outside this check.

## Method

The opt-in native test uses a disposable installed-runtime copy and a private profile. The app opens the selected microphone through its normal device API. For video the picture is a generated 1280 × 720 canvas. No screen, camera or system sound is captured. The harness intercepts the video just before adding it to the Library and decodes the audio in memory. Audio Studio returns the recorded blob directly. No microphone audio is written to the report, exported or played back. The test removes its own temporary runtime and profile when finished.

Two independent frame readers compare input and recorder delivery. Each reads the sample count, timestamp and signal presence. A frame here represents roughly 10 ms of audio. Counts include device startup and can cover a slightly different time interval than the recorder. The wall interval ends at the Stop request. For the final checks the test also scans the decoded streams for internal runs with all channels below an absolute amplitude of 0.0000001. This excludes initial device startup and muted padding at Stop. These measurements can identify timing gaps and inserted zeros. They do not measure speech intelligibility.

Workers run busy loops for 78 ms at a time with a 15 ms rest. The worker count describes the workload, not measured CPU utilization.

## Observations and changes

- Initial eight-second input check had zero missing microphone frames. On the original routing, 60 seconds with 12 workers produced a maximum reader delay of 161.1 ms in video. Microphone timestamps advanced normally. Audio Studio's WebM was 126 ms shorter than its timer in a separate 60-second run.
- With 14 workers over two minutes, the unmodified mixer produced one 10 ms all-zero block at 7.01 seconds despite continuous input. A 70-second direct-path comparison with 12 workers delivered all 7,011 input frames without the added zeros. The revised two-minute video run with 14 workers delivered all 12,009 frames, without added zeros or a mute event. The 90-second audio run with 12 workers delivered 9,001 of 9,001 frames. These measurements were taken before narrowing the routing decision to devices with both a device ID and a group ID.
- Generated tracks also have a device ID. The final build requires an audio device group for direct routing. Generated sources, computer sound and multi-input recordings retain the shared clock. An independent track clone allows the recording to mute without muting the monitor.
- A delayed preview open could leave two active inputs during recording. The new regression saw one active recording input and no hidden preview after the fix. The interrupted-source tests use synthetic tones and distinguish silence, deliberate pause, cancellation, disconnection and resumption.
- Replaying six earlier generated recording clocks in the editor found three cases in which a timing step backward could overwrite 40–46 ms of previously delivered audio. No samples were overwritten after the fix. The paired recordings remained byte-identical. A separate synthetic callback backlog used to place 11 silent AAC packets too early. The test now verifies all 20 inserted packets at the real gap and preserves the original packets.

## Final hardware checks

The final runs used ten workers and the concurrent browser suite. All measured input frames reached the direct recorder track. No mute or zero-block events followed the first active input frame. Measurements exclude the intentional muted tail at Stop.

| Mode | Wall time | Input and recorder frames | Largest input timestamp gap | Decoded duration | Longest internal near-zero interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| Audio Studio | 90.014 s | 9,003 each | 0.200 ms | WebM 90.060 s | 0.167 ms |
| Video | 120.060 s | 12,006 each | 0.101 ms | WebM 120.060 s, MP4 120.000 s | WebM 2.979 ms, MP4 1.979 ms |

On the video run the reader briefly took 166 ms to process a batch, yet the frame timestamps and sample counts stayed aligned. The last video test completed its capture, decode and assertions. Windows then held a temporary runtime file open during cleanup, so the test process exited with an error. The private profile had already been removed. The remaining runtime was removed after the lock cleared, and a directory check confirmed zero temporary microphone profiles. The harness now removes profiles first and retries locked files asynchronously. A follow-up with a deliberately nonexistent microphone label refused the request and removed its temporary profile and runtime. No microphone was opened in that cleanup check.

## Remaining limitation

An independent generated test feeds a 120 ms tone at the end of the shared-clock path. It counts samples above an amplitude of 0.1, so a complete tone contributes approximately 95 ms above threshold. The initial trial measured as little as 3 ms. Muting the inputs at Stop and finishing the pending packet improved this. Across three repeated sets of six offsets, 17 passed and one measured 58 ms above threshold against a 60 ms minimum. The test is retained with its original threshold. The threshold count does not directly measure the duration of the missing tone. The next diagnostic is to trace the last twelve source writes, the mixer output across mute and the final encoded Opus packets, comparing the onset and end of the 1 kHz signal at each point. A stalled or disconnected physical device can still lose sound.

## Regression checks

The Node suite passed after correcting a missing method in the new test double. The browser run included four concurrent workers and overlapped the hardware stress tests. Twenty-eight of the 32 suites passed together, including the video recording matrix with 12 picture and sound checks. The three-minute annotated MP4 and WebM contained 5,401 frames each. Four suites reported failures. The generated end-tone test recorded 19 ms above the amplitude threshold at one offset. Other failures concerned the timing of an intentional pause, the track remaining active after a second input was lost, playback timing and two effects assertions. The latter two shared a three-second clip that finished before Playwright completed the first edit. The effects tests now use an independent second fixture and wait for active playback on a longer clip.

The individual repeats passed all six end-tone offsets, all five interruption checks, the pitch and playback checks, the embedded 82-check browser regression run and all 35 Audio Studio checks. The effects fixture change is test-only. These repeats do not erase the shared-clock timing failures under load.

## Reproduction

Run the native commands only with explicit permission for the physical microphone. The optional last argument selects a unique microphone label substring. The default selects the Windows default microphone. The automated browser suites use generated inputs.

```powershell
node tests/run-node-tests.js
powershell -NoProfile -ExecutionPolicy Bypass -File tools/test-all.ps1 -Full -BrowserOnly -Parallel 4
node tests/native-mic-load.cjs --real-mic $disposableExe audio 90 10
node tests/native-mic-load.cjs --real-mic $disposableExe video 120 10
```
