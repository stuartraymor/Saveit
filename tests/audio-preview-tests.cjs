// node tests/audio-preview-tests.cjs <harness URL>
// The harness supplies tone generators. Never request a physical device.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.SAVEIT_BROWSER_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream']
  });
  try {
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(process.argv[2]);
    await page.waitForFunction(() => window.__T && window.QA && window.__openMics === 0);
    const result = await page.evaluate(async () => {
      const md = navigator.mediaDevices, fake = md.getUserMedia;
      const mode = id => document.getElementById(id).click();
      const changed = () => {
        document.dispatchEvent(new Event('visibilitychange'));
        md.dispatchEvent(new Event('devicechange'));
      };
      let release, pending, calls = 0;
      const gate = new Promise(r => { release = r; });
      md.getUserMedia = async opts => {
        const preview = ++calls === 1;
        const stream = await fake(opts);
        if (preview) { pending = stream.getAudioTracks()[0]; await gate; }
        return stream;
      };
      mode('mAud');
      await QA.until(() => pending);
      await __T.startAudioRec();
      if (!__T.rec?.audio) throw Error('Recording did not start');
      release();
      await QA.sleep(0);
      const afterLatePreview = { live: __openMics, pending: pending.readyState };
      changed();
      mode('mImg'); mode('mAud');
      await QA.sleep(150);
      const duringRecording = { calls, live: __openMics };
      await __T.rec.stop();
      await QA.until(() => __openMics === 1);
      mode('mImg');
      await QA.until(() => __openMics === 0);
      const afterStop = { calls, live: __openMics };
      // The widget uses the same preview component. Simulate being hidden
      // while the first getUserMedia request is still awaiting a device.
      let show, hiddenTrack;
      const delay = new Promise(r => { show = r; });
      md.getUserMedia = async opts => {
        const stream = await fake(opts);
        hiddenTrack = stream.getAudioTracks()[0];
        await delay;
        return stream;
      };
      mode('mAud');
      await QA.until(() => hiddenTrack);
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      show();
      await QA.sleep(0);
      const hidden = { live: __openMics, pending: hiddenTrack.readyState };
      mode('mImg');
      delete document.visibilityState;
      md.getUserMedia = fake;
      return { afterLatePreview, duringRecording, afterStop, hidden };
    });
    console.log(JSON.stringify(result));
    assert.deepEqual(result.afterLatePreview, { live: 1, pending: 'ended' });
    assert.deepEqual(result.duringRecording, { calls: 2, live: 1 });
    assert.deepEqual(result.afterStop, { calls: 3, live: 0 });
    assert.deepEqual(result.hidden, { live: 0, pending: 'ended' });
    assert.deepEqual(errors, []);
    console.log('PASS delayed microphone previews cannot outlive hiding or overlap recording');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
