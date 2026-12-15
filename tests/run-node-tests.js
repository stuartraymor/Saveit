// Tests that need no browser:  node tests/run-node-tests.js
// 1. every app script (and every inline <script> in the app's HTML pages) parses
// 2. scrolling-capture stitcher unit tests
const fs=require('fs'),path=require('path'),vm=require('vm'),cp=require('child_process');
const APP=path.join(__dirname,'..','app');let fail=0;const ok=(m)=>console.log('PASS',m),bad=(m)=>{fail++;console.log('FAIL',m)};
for(const f of fs.readdirSync(APP).filter(f=>f.endsWith('.js'))){try{new vm.Script(fs.readFileSync(path.join(APP,f),'utf8'),{filename:f});ok('parses: '+f)}catch(e){bad(f+': '+e.message)}}
for(const f of fs.readdirSync(APP).filter(f=>f.endsWith('.html'))){const h=fs.readFileSync(path.join(APP,f),'utf8'),re=/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;let m,n=0;
  while((m=re.exec(h))){n++;try{new vm.Script(m[1],{filename:f+'#'+n})}catch(e){bad(f+' inline script '+n+': '+e.message)}}if(n)ok(`parses: ${f} (${n} inline script${n>1?'s':''})`)}
// every file index.html loads must exist
{const h=fs.readFileSync(path.join(APP,'index.html'),'utf8');for(const m of h.matchAll(/<script src="([^"]+)"/g)){fs.existsSync(path.join(APP,m[1]))?ok('exists: '+m[1]):bad('missing script '+m[1])}}
// line endings stay as they were (these files are CRLF in the repository)
for(const f of ['main.js','preload.js']){const s=fs.readFileSync(path.join(APP,f),'latin1'),lf=(s.match(/[^\r]\n/g)||[]).length;lf?bad(f+' has '+lf+' LF-only lines (should be CRLF)'):ok('CRLF kept: '+f)}
// Keep the app, installer, and disposable native test runs on the same runtime.
{
  const pin=require('../app/package.json').electronVersion, script=fs.readFileSync(path.join(APP,'../install.ps1'),'utf8');
  const archive='electron-v'+pin+'-win32-x64.zip';
  if(/^\d+\.\d+\.\d+$/.test(pin) && script.includes('https://github.com/electron/electron/releases/download/v'+pin+'/'+archive+"'")
      && /\$runtimeHash\s*=\s*'[0-9A-F]{64}'/.test(script)) ok('Electron runtime pin '+pin);
  else bad('Installer and app must pin the same Electron archive and specify a SHA-256 digest');
}
// version numbers follow VERSIONING.md and every file agrees
{const V=require('../tools/version.js');try{const c=V.check();c.bad.length?c.bad.forEach(b=>bad('version '+c.cur+' but '+b.f+' says '+b.v)):ok('version '+c.cur+' in every file');
  const want={'10.0.0':'10.0.1','10.0.11':'10.0.12','10.0.12':'10.1.0','10.12.12':'11.0.0'},wrong=Object.keys(want).filter(k=>V.next(k)!==want[k]);wrong.length?bad('version rule wrong for '+wrong):ok('version rule')}catch(e){bad('version: '+e.message)}}
try{console.log(cp.execFileSync(process.execPath,[path.join(__dirname,'stitch.test.js')]).toString().trim());ok('stitch tests')}catch(e){bad('stitch tests\n'+(e.stdout||'')+(e.stderr||''))}
try{console.log(cp.execFileSync(process.execPath,[path.join(__dirname,'ocr-fixline-tests.js')]).toString().trim());ok('Grab Text clean-up tests')}catch(e){bad('Grab Text clean-up tests\n'+(e.stdout||'')+(e.stderr||''))}
try{console.log(cp.execFileSync(process.execPath,[path.join(__dirname,'live-stitch.test.js')]).toString().trim());ok('live scrolling stitch tests')}catch(e){bad('live scrolling stitch tests\n'+(e.stdout||'')+(e.stderr||''))}
for(const f of ['window-capture.js','saveit-window-bounds.exe'])fs.existsSync(path.join(APP,f))?ok('window capture asset: '+f):bad('missing window capture asset: '+f);
// 10.3.10: scrolling capture reads the screen through the GDI helper; it and its source must ship together
for(const f of ['live-stitch.js','saveit-region-grab.exe','manual.html'])fs.existsSync(path.join(APP,f))?ok('scrolling capture asset: '+f):bad('missing scrolling capture asset: '+f);fs.existsSync(path.join(__dirname,'../native/saveit-region-grab.cs'))?ok('scrolling capture helper source'):bad('missing native/saveit-region-grab.cs');
try{console.log(cp.execFileSync(process.execPath,[path.join(__dirname,'window-capture-unit.cjs')]).toString().trim());ok('window capture regressions')}catch(e){bad('window capture regressions\n'+(e.stdout||'')+(e.stderr||''))}
for(const file of ['capture-clock-unit.cjs','mp4-tables-unit.cjs','export-file-unit.cjs','export-audit-unit.cjs','updater-unit.cjs']){
  try{cp.execFileSync(process.execPath,[path.join(__dirname,file)],{stdio:'inherit'});ok(file)}
  catch(e){bad(file+': '+e.message)}
}
console.log(fail?`\n${fail} FAILED`:'\nALL NODE TESTS PASSED');process.exit(fail?1:0);
