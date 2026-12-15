# Saveit 10.5.8 development workflow audit

December 15, 2026 • Windows • Electron 45.7.0 • Compared with 10.5.7 at 8f58041

This iteration focuses on seven end-to-end tasks. It extends [the runtime and reliability review](VALIDATION-10.5.7.md). All editing and failure injection used disposable profiles. Browser tests drove real UI controls with generated work orders, pictures and media. Native tests used a separate copy of Saveit. Timings are from one Windows machine. There was no independent human usability panel.

## Workflows

| Task | What went wrong | Evidence after the changes |
| --- | --- | --- |
| Prepare a ten-page manufacturing instruction | Adding or reordering a step, pasting, and returning from image editing could leave the active step outside the viewport. Long troubleshooting instructions could be obscured. PowerPoint dropped numbering and markup. | Created a ten-step inspection guide, copied and undid annotations, changed window size, and checked the marker against its button. All five lines fit. Verified ten searchable PDF pages with illustrations, DOCX headings and images, numbered PPTX slides and markup, PNG and JPEG decoding, and editable Saveit re-import. |
| Make and edit a training recording | The video preview clipped at the minimum window size. Typing a range after an earlier selection could silently retain part of the old interval. A legal 0.40–0.50 s selection could be rejected. | The compact preview fits, a replacement range keeps the entered times, and Undo and Redo restore markers. A separate native recording used the region picker, recording bar, annotations, captions and a generated narration track. MP4 and WebM exports measured 7.701 and 7.688 seconds. |
| Annotate and organize 100 screenshots | Escape committed a rename and closed the Library. Folders search could show zero matches. Space lost keyboard focus, paging opened at the previous scroll position, and Ctrl+V bypassed a disabled Paste button. | Captured a changing inspection screen via the browser test bridge and the Capture button. Drew an arrow on every capture and moved all 100 to Line B across three pages. After reload, all 100 retained the picture, arrow, folder and tag. The oldest source pixel survived a rename. Existing tag and date filters excluded hidden items from bulk actions. |
| Edit narration and remove a mistake | A fractional duration rounded in the end field could reject a new start and include the introduction in a deletion. Selection playback could also start too early. | A generated 18.5496875 s narration retained the 7.093–12.507 s selection. Ripple deletion and normalization produced a 13.135708 s WAV with a −1.00045 dBFS peak. Short previews, undo, mute, solo and mixed sample rates were checked. |
| Create a troubleshooting guide from Step Capture | Annotations could go missing when duplicating instructions, and resizing could move them away from the intended control. | Replayed six synthetic steps into the Electron capture bridge with accessibility metadata arriving before or after each screenshot. Verified titles, six click marks, typed job number on only the correct step, an edited fallback instruction, a six-page native PDF, and reopening. Separately exercised the real Windows helper start and stop, opacity control and OCR. |
| Find and update an old document | Search failed from Folders and editing a guide title could leave a stale name. | Started a new Chromium process against the disposable profile, found a guide with a simulated age of 180 days, revised B to C, changed an instruction, and verified autosave, search, reopening and exports. |
| Interrupt an edit | Killing the editor renderer left Saveit in the tray with no usable editor. | Forced an actual renderer crash during a rename. The test chose Reopen in the warning. Saveit restored the last saved name and six annotations and opened the Library. The in-progress rename was lost, as the warning explains. |

## Additional repairs

- Text and callout edits now preserve Undo and the original angle. Selecting an annotation no longer discards Redo. The tests also checked for double-rendered text while typing.
- Delayed Cut, Paste and Crop operations check that their original target is still active. A second Apply, a canceled crop and a change of capture during decoding cannot edit the next capture. A partially cropped rotated picture remains on its own layer. Its angle is rendered into the cropped pixels and Undo restores the original rotation.
- In the 440 × 340 crop comparison, 42.6% of pixels at 45° and 64.4% at 90° differed before the fix. Both cases had zero mismatches at the test's color tolerance after the change. A separate eight-file import at 960 × 580 preserved the saved, copied and reopened PNG byte for byte.
- Guide exports share the same marked figures. Audio completion now has one guarded path shared by the audio end event and the visible playhead. The first callback to observe the deadline finishes playback once. Removed an unused playback meter allocation. No broad rewrite or runtime dependency change was needed.

## Measurements

| Task | 10.5.7 | 10.5.8 development |
| --- | ---: | ---: |
| Find the known old station from Folders | 0 results | 1 match |
| Unwanted copies after Ctrl+V in Folders | 8 | 0 |
| Recover saved work after a forced renderer crash | Still unavailable after 9.4 s | 0.97 s with automatic test response |
| Open 100-entry Library, median | 28.05 ms | 29.35 ms |
| Filter to ten items, median | 6.45 ms | 7.10 ms |
| Select the ten results, median | 6.40 ms | 6.60 ms |

The Library timing comparison used two runs per version in alternating order, ten measured cycles each after three warmups. Each measurement included the UI event and synchronous layout with the same 100 metadata entries. These small increases do not demonstrate a speed improvement. The main benefit was avoiding repeat work and unintended edits. In the separate full screenshot run, 100 automated capture, annotation and persistence cycles took 50.0 seconds. Opening the Library after reloading took 142 ms through the first visible card. Automation timings do not predict how quickly a person can do the task.

## Regression and stress evidence

- The original Library video test relied on a timer to produce a three-second source. Under saturation that input lasted 5.1 seconds, causing two duration assertions to fail. The revised test checks the duration of both existing source files first. Both are three seconds. It requires unchanged files to remain identical, both edited outputs to measure 1.2 seconds, and a captioned MP4 to be rendered again at the original duration. All seven checks passed during a concurrent run.
- In the first loaded audio loopback, the captured 440.014 Hz audio was 3.18 s long as expected. The UI completion measurement took 3.932 s. The renderer was 0.426 s late relative to its audio clock, and the audio clock also fell behind wall time. Suppressing only the end event reproduced a stuck Play control. Both that regression and a test with animation frames suspended now pass. The 150 ms real-time tolerance is unchanged.
- A native opacity test sampled an obscured corner. A diagnostic confirmed the fixture itself was red but the sampled display pixel was gray. The test now brings its control window to the front, identifies the matching display and samples the actual window center. The red control disappeared at zero opacity and returned when restored. All eight native guide checks passed.

## Long recording and export

The recording ran in real time on the starting build. A generated window displayed five inspection lessons with an elapsed-time readout and a progress bar. It supplied 640 × 360 video at 15 fps and a 440 Hz reference tone. The recorder paused for 1.312 seconds at the midpoint. Both formats were stored in a disposable Library. The recording page sampled 3–4 MB of JavaScript heap at one-minute intervals. That figure excludes encoded media, audio buffers, GPU memory and other processes. It is not a measurement of total memory use.

Reopening the source in the editor took 1.59 seconds. Seeking to 900 seconds took 330 ms, and seeking to 1,797 seconds took 434 ms. Cut and Undo restored the original 1,800.012-second timeline. Keeping the 1,790–1,798 second range, reopening and exporting produced an eight-second MP4. Neither original changed size.

### Why the last seconds were silent

The WebM master had 29,906 Opus packets across 1,800.042 seconds, with 1,794.36 seconds of encoded audio. Under load the packet timestamps contained gaps. The browser audio decoder assembled the samples consecutively. Selecting the last eight seconds of the picture therefore reached the end of the decoded audio too early. The first export was silent at the seventh second of that selection.

The exporter now reads the timestamps and [Opus packet frame sizes](https://www.rfc-editor.org/rfc/rfc6716.html#section-3.1), checks the decoded length and positions decoded runs on the original timeline. It does not synthesize speech for missing samples. The waveform uses the same mapping. A constructed three-second file retained a 490 ms silent interval around the deliberate 500 ms gap, and its last 400 ms retained sound. An imported file with genuinely truncated audio still ended in silence. The corrected eight-second lesson measured 442, 440 and 442 Hz at 1, 4 and 7 seconds, with matching picture progress.

The internal auxiliary MP4 from the starting build had only 1,794.326 seconds of AAC for 1,799.990 seconds of picture. The strict raw-file diagnostic still flags that internal copy. It remains unmodified. Saveit uses the WebM master for a paired recording's MP4 export. Separate tests exercised direct Save, Library export and clipboard rendering. The app cannot reconstruct words that the source device never delivered.

### Why a long MP4 restarted

The first full export reached 93% before falling back to real-time playback. Reproducing the file layout with 43,152 video frames and 84,282 audio packets triggered a JavaScript stack overflow while building the MP4 sample-size table. The writer now fills arrays of sizes, durations, offsets and keyframe indexes directly. The Node regression constructs 100,000 samples of each kind and checks their table contents and byte offsets.

The export also spent more than 273 seconds displaying 0% during its audio mix. Processing a 45-second reference clip with reverb and echo muted took 6.263 and 6.256 seconds in the comparison build. Omitting those unused paths in the final implementation took 1.225 and 1.305 seconds. All four 2,160,000-sample left channels had the same SHA-256 hash. Separate tests still measured echo and reverb tails when enabled. Preview retains both paths so settings can change while playing.

### Final lesson

After cutting two seconds across the pause, the MP4 reached 2% at 31 seconds, 4% at 62 seconds and 11% at 92 seconds. It finished in 387.698 seconds including the test's file transfer, using frame rendering throughout. FFprobe found 43,152 H.264 frames at 24 fps and 84,282 AAC packets at 48 kHz in the 78,502,303-byte file. The video ended at 1,798.000 seconds and audio at 1,798.016 seconds. The three decoded pictures at 1, 899 and 1,797 seconds had 0, 290 and 580 progress pixels as expected. The corresponding audio samples measured 440, 442 and 442 Hz.

An independent FFmpeg scan decoded the entire output to mono PCM. All 17 detected quiet intervals of at least 60 ms matched gaps in the WebM packet timestamps within 50 ms after accounting for the cut. All eight source gaps of at least 100 ms were represented. The longest detected silence was 270 ms. A whole-second count of positive crossings was within four of 440 for 1,711 of 1,798 seconds. This measure includes silence. The recording lost audio under contention and a speaker could lose a word. A successful render does not resolve that capture risk.

## Repeatable coverage

The following map covers the audited workflows. The desktop tests require a separate Electron copy and an isolated profile. Browser video tests use Chrome, Playwright, FFmpeg and FFprobe. These tools are test dependencies only.

| Area | Expected behavior and edge case | Regression evidence |
| --- | --- | --- |
| Screenshots and layers | Keep the same pixels and editable objects through rotation, delayed edits, switching items, cancellation, copy and Undo | `image-workflow-tests`, `rotate-tests`, `layer-media-tests`, `flatten-tools-tests` |
| Library | Search across folders, preserve focus and scope bulk actions to visible matches across pages | `library-workflow-tests`, including the separate `--full` run with 100 pointer-drawn arrows, and `library-recovery-tests` |
| Guides and Step Capture | Keep text, order and marker locations through resize, delayed event data, revision and format conversion | `guide-workflow-tests`, `stepguide-tests`, `native-stepguide`, `native-troubleshooting` |
| Crash recovery | Reopen the last durable revision after renderer loss and identify unsaved work at risk | `native-recovery` on the Windows desktop |
| Audio | Preserve boundaries, pitch and levels during fractional selections, long drags, effect changes, recording and export | `audio94-tests`, `audio113-tests` through `audio116-tests`, `audio-export-tests`, `audio-pitch-tests` and `voice-effects-tests` |
| Video | Keep the preview visible, replace an existing range, retain source media, avoid export drift, preserve real gaps and support large sample tables | `video-timeline-controls`, `video-editor-tests`, `library-video-save-tests`, `video-audio-gaps`, `video-recording-matrix`, `mp4-tables-unit` and the long runs below |
| App and update path | Parse scripts, match runtime and version pins, exercise update controls, validate the installed development copy | `run-node-tests.js`, `update-ui-tests` and the local update script. No public update was attempted. |

For the long run, serve the generated browser test harness on the same local origin for both recording and editing. Supply a new evidence directory each time. The commands below use PowerShell variables for that URL and directory. The first verifier checks the raw files too and flagged the auxiliary MP4 in this run. The second checks the full edited export.

```powershell
node tests/training-recording.cjs $url $evidence 1800
node tests/training-edit.cjs $url $evidence 1800
node tests/training-verify.cjs $evidence 1800
node tests/training-edit.cjs $url $evidence 1800 --lesson
node tests/training-verify.cjs $evidence 1800 --lesson
```

## Load tests

An earlier four-worker pass completed 27 of 27 suites before the final long-export work. During overlapping runs, a five-minute audio clip drag exceeded the 2.5 s limit once, the loopback missed its wall-clock limit, a generated WebM had no usable starting frame and a caption test mistook a variable background for a missing caption. The drag passed separately and again under load. The caption test now compares the same decoded frame with and without the caption box and checks both the center and edges. The WebM test waits for a live canvas frame and the encoder's start event before timing its input. It still requires the duration to be present and the file to play and seek.

The four-worker run concurrent with the long lesson finished 26 of 27 suites. The WebM input failure occurred before the start-event change. That suite then passed all 11 checks, followed by all four quick suites in a new harness. The concurrent loopback measured 3.342 s for a 3.30 s selection at 440.014 Hz. Native Electron measured 3.357 s at 440.015 Hz. The real-time limit remains 150 ms in either direction.

## Final development checks

- `node tests/run-node-tests.js` passed. A fresh `tools/test-all.ps1 -Full -BrowserOnly -Parallel 4` run passed **27 of 27 suites in 7.5 minutes** with no known or new failures. The embedded browser regression run passed 82 of 82 checks. The final loopback measured 3.339 s at 440.014 Hz. The 30-minute diagnostic is separate from this suite.
- The final 2, 30 and 180 second recordings and all six annotated exports passed picture and audio checks. Each format rendered 60, 900 and 5,401 frames respectively. The 180 s exports took 55.94 s for MP4 and 59.69 s for WebM. Independently decoding to 8 kHz mono gave 440.09 and 440.02 Hz. The longest internal quiet intervals at a threshold of 200 on signed 16-bit PCM were 0.25 and 5.50 ms. This short run did not reproduce the gaps seen in the 30-minute stress case.
- The local installer backed up and verified 392 profile files and kept the previous application. A second hash comparison after installation found zero mismatches across 74 app files. The Windows version entry and responding window both showed 10.5.8. The installed runtime remained Electron 45.7.0. No automated test edited the live Library.

## Usability assessment and next work

For instructions built around screenshots, the strongest workflow is to capture, annotate, assemble a guide, and keep the editable Saveit original for later revisions. Reopening the document and exporting a revised guide worked without redoing the markup. I would use this build for that work with a backup. I would make a second recording of any irreplaceable narration until the capture gaps are understood.

1. **Protect recordings first.** Measure the incoming audio stream, WebM and auxiliary MP4 simultaneously under controlled load with a real microphone and system audio. Compare one encoder with two before changing the recording design. Report discontinuities when a take stops so the speaker can review the affected time range immediately. An additional scan of 10 ms windows found quiet samples in 85 of the 87 one-second intervals outside the pitch-count tolerance. Brief interruptions below the 60 ms matching threshold remain unclassified.
2. **Make compact editing easier to navigate.** At 960 × 580, the Library header, wrapped action buttons and filters leave room for one full row of cards and part of a second. Test a compact action menu with first-time users and measure time to find and move ten items. At 1024 × 768 the video preview fits, but the zoom controls wrap and there is little room to evaluate fine detail. Try moving the whole zoom group together and offering one obvious way to enlarge the preview.
3. **Show what has been saved.** Test whether people can distinguish an editable Library item from a flattened export and tell which changes survived a crash. A small saved or saving indicator and a direct route back to the saved revision would address both questions.
4. **Check independent use and recovery.** Have unfamiliar operators complete the seven tasks without coaching. Count wrong turns, undos, time to completion and requests for help. Repeat the recording and recovery checks after sleep and resume and on another Windows machine. Track full-process memory and CPU during a long recording and repeated export cycles.

Word and PowerPoint checks inspected file structures, text and embedded media. Their native applications were not used to judge pagination or typography. The physical webcam, independent microphones, system mix and a real user following all six troubleshooting steps were outside this run. An interrupted recording, power loss and a renderer crash during a library write are different from the tested crash during a rename. This report describes the audited workflows and their regression suites. It does not certify every tool, device, external format or function.

**Decision — development only.** The long recording still shows missing input audio under load, and the raw auxiliary AAC check failed. Keep the source recordings and repeat the pressure tests before considering distribution. No release, public update, release tag or change to the main branch is part of this work.
