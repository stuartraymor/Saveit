// Saveit — desktop shell
const { app, BrowserWindow, ipcMain, desktopCapturer, screen, globalShortcut, Tray, Menu, dialog, clipboard, nativeImage, session, shell } = require('electron');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const fs = require('fs');
const {exportFile} = require('./export-file');

// SAVEIT_REVIEW_DATA points the regression suites at an isolated test profile; normal runs use the real library.
if (process.env.SAVEIT_REVIEW_DATA) app.setPath('userData', process.env.SAVEIT_REVIEW_DATA);
if (!app.requestSingleInstanceLock()) { app.quit(); }
app.setAppUserModelId('com.saveit.app');
// 10.0.12: right-click menu for text everywhere (Grabbed text box, step titles, names, search): Cut, Copy, Paste, Select all.
// Pages that draw their own right-click menu (canvas, thumbnails, timelines) call preventDefault, so Electron skips this for them.
app.on('web-contents-created', (_e, wc) => {
  wc.on('context-menu', (_ev, p) => {
    if (wc.isDestroyed()) return;
    const items = [];
    if (p.isEditable) items.push({ role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy }, { role: 'paste', enabled: p.editFlags.canPaste }, { type: 'separator' }, { role: 'selectAll' });
    else if (p.selectionText && p.selectionText.trim()) items.push({ role: 'copy' });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: BrowserWindow.fromWebContents(wc) || undefined });
  });
});
// Keep the library from earlier versions (stored under the old app name)
try { const old = path.join(app.getPath('appData'), 'Capture Bench'); if (!process.env.SAVEIT_REVIEW_DATA && fs.existsSync(old)) app.setPath('userData', old); } catch (_) { }

let win = null, tray = null, recording = false, trayTipShown = false;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const asset = f => path.join(__dirname, f);
// Local-only workflow settings, explicitly chosen folders and reviewed output.
const workflowPath=path.join(app.getPath('userData'),'workflows.json');let workflowConfig={presets:[],folders:[],lastRegion:null},lastRegion=null,workflowKeys=[];
try{workflowConfig={...workflowConfig,...JSON.parse(fs.readFileSync(workflowPath,'utf8'))};lastRegion=workflowConfig.lastRegion}catch(_){}
let configWrite=Promise.resolve();function saveWorkflowConfig(){workflowConfig.lastRegion=lastRegion;const data=JSON.stringify(workflowConfig,null,2);configWrite=configWrite.catch(()=>{}).then(async()=>{await fs.promises.mkdir(path.dirname(workflowPath),{recursive:true});const tmp=workflowPath+'.tmp';await fs.promises.writeFile(tmp,data);await fs.promises.rename(tmp,workflowPath)});return configWrite}
function mainSender33(e){if(!win||e.sender!==win.webContents)throw Error('Unsupported request source')}
function restoreWorkflowKeys(){for(const key of workflowKeys)globalShortcut.unregister(key);workflowKeys=[];return workflowConfig.presets.filter(p=>p.hotkey).map(p=>{let ok=false;try{ok=globalShortcut.register(p.hotkey,()=>{if(win&&!win.isDestroyed())win.webContents.send('hotkey','preset:'+p.id)})}catch(_){}if(ok)workflowKeys.push(p.hotkey);return{id:p.id,hotkey:p.hotkey,ok}})}
ipcMain.handle('workflow-config',e=>{mainSender33(e);return{presets:workflowConfig.presets,lastRegion}});
ipcMain.handle('workflow-save',async(e,list)=>{mainSender33(e);if(!Array.isArray(list)||list.length>100||!list.every(p=>typeof p.id==='string'&&typeof p.name==='string'&&p.name.length<=150&&['region','window','screen'].includes(p.area)&&(!p.hotkey||typeof p.hotkey==='string'&&p.hotkey.length<=100)&&(!p.folder||workflowConfig.folders.includes(p.folder))))throw Error('Invalid preset settings');workflowConfig.presets=list;await saveWorkflowConfig();return restoreWorkflowKeys()});
ipcMain.handle('workflow-folder',async e=>{mainSender33(e);const r=await dialog.showOpenDialog(win,{title:'Choose automatic capture save folder',properties:['openDirectory','createDirectory']});if(r.canceled||!r.filePaths[0])return null;const folder=path.resolve(r.filePaths[0]);if(!workflowConfig.folders.includes(folder))workflowConfig.folders.push(folder);await saveWorkflowConfig();return folder});
ipcMain.handle('workflow-file',async(e,folder,name,data)=>{mainSender33(e);if(!workflowConfig.folders.includes(folder))throw Error('Choose this save folder in Workflows first.');const safe=path.basename(String(name)).replace(/[<>:"/\\|?*\x00-\x1f]/g,'-');if(!safe||!safe.endsWith('.png'))throw Error('Expected a PNG filename');return exportFile(path.join(folder,safe),data,{unique:true})});
// 10.1.2: Grab Text output. Words far apart in one row are separated by a tab (a table cell, a label next to its value).
// 10.3.12: cols = column edges found by ocrColumns; a smaller gap in front of a word that starts at a column edge is a cell break too.
function ocrJoinRow35(w, cols = []) { const hs = w.map(a => a.rect.h).sort((a, b) => a - b), med = hs[Math.floor(hs.length / 2)], limit = Math.max(14, 1.5 * med); let t = ''; w.forEach((a, i) => { if (i) { const gap = a.rect.x - (w[i - 1].rect.x + w[i - 1].rect.w); t += gap > limit || (gap > .5 * med && cols.some(x => Math.abs(x - a.rect.x) <= Math.max(3, med * .4))) ? '\t' : ' '; } t += a.text; }); return t; }
// 10.3.12: table columns. A wide gap (wider than a space) in front of words that start at the same x in at least three rows marks a column edge, so
// every cell of a table is separated by a tab and the text pastes into a spreadsheet as columns.
function ocrColumns(rows) {
  const starts = []; for (const row of rows) { const w = [...row.words].sort((a, b) => a.rect.x - b.rect.x); for (let i = 1; i < w.length; i++) { const gap = w[i].rect.x - (w[i - 1].rect.x + w[i - 1].rect.w); if (gap > .7 * row.h) starts.push({ x: w[i].rect.x, row, tol: Math.max(3, row.h * .4) }); } }
  return starts.filter(s => new Set(starts.filter(t => Math.abs(t.x - s.x) <= s.tol).map(t => t.row)).size >= 3).map(s => s.x); }
// 10.3.12: Windows OCR puts spaces around code punctuation ("items. reduce( (a, b)", "fetch ( \"https://...\" ) ;"). Only on lines that clearly are code
// (a ; or { or => and several brackets or =) those spaces are removed; a space after if/for/while/switch/catch/return stays, as code is written.
function ocrFixCode(line){
  if(!/[;{}]|=>/.test(line)||(line.match(/[(){};=]/g)||[]).length<3)return line;
  // a symbol Windows could not read (often =>) leaves a wide gap, which would come out as a tab inside the code
  return line.replace(/\t+/g,' ').replace(/([A-Za-z_$][\w$]*)\. (?=[a-z_$])/g,'$1.').replace(/([A-Za-z_$][\w$]*) \(/g,(m,w)=>/^(if|for|while|switch|catch|return|function|await|of|in|and|or)$/.test(w)?m:w+'(')
    .replace(/\( +(?=\S)/g,'(').replace(/(\S) +\)/g,'$1)').replace(/(\S) +;/g,'$1;').replace(/\( +\(/g,'((').replace(/\((["'`]) +/g,'($1').replace(/ +(["'`])\)/g,'$1)')}
// 10.1.12: Grab Text fixes look-alike characters only where the meaning is clear: money after a misread $ sign, and tokens that are plainly numbers.
// 10.4.1: misreads found by reading 500 generated pictures (tests/ocr-stress.cjs); each rule only fires on a pattern that is
// not normal text, so ordinary sentences are left alone.
function ocrFixMore(line){
  // a minus sign before an amount read as S: "-S966.85" -> "-$966.85"; a pound sign read as E: "E70,441.53" -> "£70,441.53"
  line=line.replace(/(^|\s|\()-S(?=\d{1,3}(?:,\d{3})*\.\d{2}\b|\d+\.\d{2}\b)/g,'$1-$$');
  line=line.replace(/(^|\s|\()E[l1I]?(?=,?\d{0,3}(?:,\d{3})+\.\d{2}\b)/g,(m,pre)=>pre+'£'+(m.length-pre.length>1?'1':''));
  // a decimal point read as a dash in money and in times: "$999-39" -> "$999.39", "3:18-3" -> "3:18.3"
  line=line.replace(/([$€£]\d+)-(\d{2})\b/g,'$1.$2').replace(/\b(\d{1,2}:\d{2})-(\d)\b/g,'$1.$2');
  // stray spaces inside times and before commas: "6:41 .9" -> "6:41.9", "9: 35.5" -> "9:35.5", "Sep 3 , 2019" -> "Sep 3, 2019"
  line=line.replace(/\b(\d{1,2}:\d{2}) \.(?=\d\b)/g,'$1.').replace(/\b(\d{1,2}): (\d{2})(?=[.:]\d|\s?[AaPp][Mm]\b)/g,'$1:$2').replace(/(\w) ,(?=\s)/g,'$1,');
  // degrees: "86.2 oc" -> "86.2 °C"
  line=line.replace(/(\d)( ?)[oO°º]([CcFf])\b/g,(m,d,sp,u)=>d+sp+'°'+u.toUpperCase());
  // a percent sign read as "0/0": "500/0 off" -> "50% off"
  line=line.replace(/\b(\d+)0\/0(?=$|[\s!.,;:)])/g,'$1%');
  // a zero read as ø between digits: "2ø27" -> "2027"
  line=line.replace(/(?<=\d)[øØ]|[øØ](?=\d)/g,'0');
  // an S between digits in a number or ID: "INV-9S904" -> "INV-95904"
  line=line.replace(/(?<=\d)S(?=\d)/g,'5');
  // a double hyphen read as a dash before an option: "npm install —save-dev" -> "--save-dev"; a tilde read as a dash at the start
  // of a home path or prompt: "—/Downloads" -> "~/Downloads", "—$ sudo" -> "~$ sudo"
  line=line.replace(/(^|\s)—(?=[a-z][\w-]*\b)/g,'$1--').replace(/(^|\s)[—–](?=\/\w|\$ )/g,'$1~');
  // e-mail addresses: an underscore read as a dash ("a.b—c@") and ".corn" for ".com"
  line=line.replace(/[\w.+—–-]+@[\w-]+(?:\.[\w-]+)+/g,m=>m.replace(/[—–]/g,'_'));
  line=line.replace(/\b([\w-]+)\.corn\b/g,'$1.com');
  // hex after 0x: l or I is 1 ("0xlCA62704" -> "0x1CA62704")
  line=line.replace(/\b[O0]x[0-9A-FlIO]{4,}\b/g,m=>/\d/.test(m.slice(2))?'0x'+m.slice(2).replace(/[lI]/g,'1').replace(/O/g,'0'):m);
  return line;
}
function ocrFixLine(line){
  // hex codes: "Ox80070005" -> "0x80070005"; a money decimal point read as a dash: "$1,234-56" -> "$1,234.56"
  line=line.replace(/\bOx(?=[0-9A-Fa-f]{2,}\b)/g,'0x').replace(/\$(\d{1,3}(?:,\d{3})+)-(\d{2})\b/g,'$$$1.$2');
  // a space wrongly read inside a thousands group: "1 ,234.56" -> "1,234.56"
  line=line.replace(/(\d|[lI|]) ,(?=\d{3}\b)/g,'$1,');
  // money: "S1,234.56", "Sl,234.56", "S 1,234.56", "S1,234.S6" -> "$1,234.56"
  // 10.3.12: also "s 1,284.50" and "Sl,2S4.50"; only when the result is a real amount (1,284.50), so words like "Sales" are never touched
  line=line.replace(/(^|[\s(:])[Ss]\s?([lI|1]?[\dOoSlI|,]*[.,][\dOoSlI]{2})(?=$|[\s).,;:])/g,(m,pre,num)=>{const v=num.replace(/[lI|]/g,'1').replace(/[Oo]/g,'0').replace(/S/g,'5');return /^\d{1,3}(,\d{3})*\.\d{2}$|^\d+\.\d{2}$/.test(v)?pre+'$'+v:m});
  // 10.3.12: web addresses come back with spaces around their punctuation ("https : / / api . example . com/v2"); those spaces are removed
  line=line.replace(/\bhttps? ?: ?\/ ?\/ ?[\w\-%~+]+(?: ?[.\/?=&#:] ?[\w\-%~+]+)*\/?/g,m=>m.replace(/ /g,''));
  // 10.3.12: a space read after the dash of an order or ticket number: "A- 1009" -> "A-1009", "INV- 2041" -> "INV-2041"
  line=line.replace(/\b([A-Z]{1,5})- (?=\d{2,}\b)/g,'$1-');
  // 10.3.12: an ID or hex code in dash-separated groups ("7F3A-91C2-OB8E"): a stray space inside a group is removed when every group then has the
  // same length of four or more ("7F3A-91 C2-0B8E" -> "7F3A-91C2-0B8E"), and a letter O is a zero when that makes every group hex digits
  line=line.replace(/\b[0-9A-FO]{2,}(?:[- ][0-9A-FO]{1,})*-[0-9A-FO]{1,}(?: [0-9A-FO]{1,})*\b/g,m=>{if(!m.includes(' ')||!/\d/.test(m))return m;const j=m.replace(/ /g,''),g=j.split('-');return g.length>=3&&g[0].length>=4&&g.every(x=>x.length===g[0].length)?j:m});
  line=line.replace(/\b[0-9A-FO]{4,}(?:-[0-9A-FO]{4,})+\b/g,m=>/O/.test(m)&&/\d/.test(m)?m.replace(/O/g,'0'):m);
  line=line.replace(/\b0x[0-9A-FO]{2,}\b/g,m=>m.slice(0,2)+m.slice(2).replace(/O/g,'0'));
  line=ocrFixMore(line);
  line=ocrFixCode(line);
  // number tokens: letters that look like digits become digits ("2O24" -> "2024", "1O,OO8" -> "10,008")
  // only when the token has a real digit and becomes a plain number once O/o -> 0 and I/l/| -> 1 (so "Q0O8", "8B0O-1Il7", "IO" or "MP3" are left alone)
  return line.replace(/[^\s]+/g,tok=>{const core=tok.replace(/^[(\[{"'#$+]+|[)\]}"',.;:!?]+$/g,'');if(core.length<2||!/\d/.test(core)||!/[OoIl|]/.test(core))return tok;
    const fixed=core.replace(/[Oo]/g,'0').replace(/[Il|]/g,'1');return /^[\d.,:\-\/()+%]+$/.test(fixed)?tok.replace(core,fixed):tok})}
ipcMain.handle('ocr-layout',async(e,url)=>{mainSender33(e);return recognize35(url)});
ipcMain.handle('print-image',async(e,url)=>{mainSender33(e);if(typeof url!=='string'||!url.startsWith('data:image/png;base64,'))throw Error('Expected a PNG image');const w=new BrowserWindow({show:false,webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true}});try{await w.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent('<html><head><style>@page{margin:12mm}body{margin:0}img{max-width:100%;height:auto}</style></head><body><img src="'+url+'"></body></html>'));await w.webContents.executeJavaScript('Promise.all([...document.images].map(i=>i.decode()))');return await new Promise(resolve=>w.webContents.print({silent:false,printBackground:true},(ok,reason)=>resolve({ok,reason})))}finally{w.destroy()}});
function transposeFrame(f){const data=Buffer.alloc(f.w*f.h*4);for(let y=0;y<f.h;y++)for(let x=0;x<f.w;x++){const a=(y*f.w+x)*4,b=(x*f.h+y)*4;data[b]=f.data[a];data[b+1]=f.data[a+1];data[b+2]=f.data[a+2];data[b+3]=f.data[a+3]}return{data,w:f.h,h:f.w}}
// Closing the window flushes pending library saves first, then hides to the tray (or quits when Quit was chosen).
let quitPending=null;
function requestQuit(){
  // 10.5.3: Quit during a recording or Step Capture closed Saveit and lost the take; it now asks you to stop first
  if((recording||steps)&&win&&!win.isDestroyed()){const what=recording?'A recording is running. Stop it first, then quit Saveit.':'Step Capture is running. Stop it first, then quit Saveit.';try{if(tray&&process.platform==='win32')tray.displayBalloon({iconType:'warning',title:'Saveit is still capturing',content:what});else dialog.showMessageBox({type:'warning',message:'Saveit is still capturing',detail:what,buttons:['OK']})}catch(_){}return}
  if(!win||win.isDestroyed()||quitPending){app.isQuitting=true;app.quit();return}quitWanted=Date.now();quitPending=setTimeout(()=>{quitPending=null;showWindow()},5000);win.webContents.send('review-before-close')}
let quitWanted=0;
ipcMain.on('review-close-ready',e=>{if(!win||e.sender!==win.webContents)return;if(quitPending||(quitWanted&&Date.now()-quitWanted<60000)){clearTimeout(quitPending);quitPending=null;quitWanted=0;app.isQuitting=true;app.quit();return}
  win.hide();
  if (!trayTipShown && tray && process.platform === 'win32') {
    tray.displayBalloon({ iconType: 'info', title: 'Saveit is still running', content: 'Press Print Screen to capture. Right-click the tray icon to quit.' });
    trayTipShown = true;
  }
});
ipcMain.handle('quick-markup',async(e,url)=>{mainSender33(e);if(typeof url!=='string'||!url.startsWith('data:image/png;base64,'))throw Error('Expected a PNG capture');const q=new BrowserWindow({width:940,height:640,minWidth:640,minHeight:440,title:'Saveit Quick Markup',backgroundColor:'#1e2124',autoHideMenuBar:true,webPreferences:{preload:asset('quick-preload.js'),contextIsolation:true,nodeIntegration:false}});q.setMenu(null);await q.loadFile(asset('quick.html'));q.webContents.send('quick-image',url);return await new Promise(resolve=>{const done=(event,result)=>{if(event.sender!==q.webContents)return;if(result&&(!['copy','edit'].includes(result.action)||typeof result.url!=='string'||!result.url.startsWith('data:image/png;base64,')))return;ipcMain.removeListener('quick-result',done);if(result?.action==='edit')showWindow();resolve(result);q.destroy()};ipcMain.on('quick-result',done);q.on('closed',()=>{ipcMain.removeListener('quick-result',done);resolve(null)})})});
// 10.3.10: scrolling capture follows the person's own scrolling. Saveit captures the visible area, keeps watching it
// while they scroll down, adds only content below what it already has (scrolling back up or down again adds nothing),
// and finishes only when they click Capture on the small bar. See live-stitch.js for how frames are placed.
let liveScrollSession = null;
// Fast exact reads of the selected area for scrolling capture. A full screenshot through desktopCapturer takes
// 0.5-0.8 s, long enough for the page to move more than a screen between looks. saveit-region-grab.exe (GDI)
// reads just the area in a few tens of ms, with the true pixels and without the mouse pointer. Returns null when
// the helper is not available (then the slower screenshot path is used). Frames are BGRA like nativeImage.
function openRegionReader104(display, rect) {
  if (process.platform !== 'win32') return null;
  const exe = asset('saveit-region-grab.exe');
  if (!fs.existsSync(exe)) return null;
  let phys;
  try { phys = screen.dipToScreenRect(null, { x: display.bounds.x + rect.x, y: display.bounds.y + rect.y, width: rect.w, height: rect.h }); } catch (_) { return null; }
  if (!phys || phys.width < 1 || phys.height < 1) return null;
  let child;
  try { child = require('child_process').spawn(exe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }); } catch (_) { return null; }
  const need = phys.width * phys.height * 4; let parts = [], got = 0, waiting = null, dead = false;
  const fail = e => { dead = true; if (waiting) { const w = waiting; waiting = null; w.reject(e); } };
  child.on('error', () => fail(new Error('The scrolling capture helper could not start.')));
  child.on('exit', () => fail(new Error('The scrolling capture helper stopped.')));
  child.stdin.on('error', () => {});
  child.stdout.on('data', d => {
    parts.push(d); got += d.length;
    if (got >= need && waiting) { const all = Buffer.concat(parts), w = waiting; waiting = null; parts = [all.subarray(need)]; got -= need; w.resolve({ data: Buffer.from(all.subarray(0, need)), w: phys.width, h: phys.height }); }
  });
  return {
    k: phys.width / rect.w,
    grab() {
      if (dead) return Promise.reject(new Error('The scrolling capture helper stopped.'));
      return new Promise((resolve, reject) => { const late = setTimeout(() => fail(new Error('The screen could not be read in time.')), 4000);
        waiting = { resolve: v => { clearTimeout(late); resolve(v); }, reject: e => { clearTimeout(late); reject(e); } }; child.stdin.write(`${phys.x} ${phys.y} ${phys.width} ${phys.height}\n`); });
    },
    close() { dead = true; try { child.stdin.end('q\n'); } catch (_) {} setTimeout(() => { try { child.kill(); } catch (_) {} }, 1500); }
  };
}
async function liveScroll104(display, rect, horizontal) {
  if (liveScrollSession) liveScrollSession.cancel();
  const { LiveStitcher } = require('./live-stitch.js');
  const st = new LiveStitcher(), tapId = Date.now();
  const BW = 560, BH = 62, wa = display.workArea, rx = display.bounds.x + rect.x, ry = display.bounds.y + rect.y;
  const bx = Math.round(Math.max(wa.x + 8, Math.min(rx + rect.w - BW, wa.x + wa.width - BW - 8)));
  let by = Math.round(ry + rect.h + 10);
  if (by + BH > wa.y + wa.height - 4) { by = Math.round(ry - BH - 10); if (by < wa.y + 4) by = wa.y + wa.height - BH - 8; }
  const bar = new BrowserWindow({ x: bx, y: by, width: BW, height: BH, frame: false, resizable: false, minimizable: false, maximizable: false, skipTaskbar: true, alwaysOnTop: true, show: false, transparent: false, hasShadow: false, thickFrame: false, roundedCorners: false /* 10.5.3: its shadow fell on the bottom rows of the area and was captured */, backgroundColor: '#16181a', title: 'Saveit Scrolling Capture', webPreferences: { preload: asset('manual-preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  bar.setAlwaysOnTop(true, 'screen-saver');
  try { bar.setContentProtection(true); } catch (_) {}
  const overlaps = !(bx >= rx + rect.w || bx + BW <= rx || by >= ry + rect.h || by + BH <= ry);
  // 10.5.3: the selected area keeps a dashed outline for the whole capture (the selection screen's outline used to vanish as
  // soon as it closed, leaving nothing to show what was being captured). It is one click-through window just outside the
  // area, left out of screen reads, so it is never in the picture and never in the way of scrolling.
  const GAP = 4, frame = new BrowserWindow({ x: Math.round(rx - GAP), y: Math.round(ry - GAP), width: Math.round(rect.w + GAP * 2), height: Math.round(rect.h + GAP * 2), frame: false, transparent: true, backgroundColor: '#00000000', alwaysOnTop: true, skipTaskbar: true, focusable: false, resizable: false, movable: false, hasShadow: false, show: false, thickFrame: false, title: 'Saveit Scrolling Area', webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  frame.setIgnoreMouseEvents(true);
  try { frame.setContentProtection(true); } catch (_) {}
  frame.setAlwaysOnTop(true, 'screen-saver');
  frame.loadURL('data:text/html,' + encodeURIComponent('<style>html,body{margin:0;height:100%;background:transparent;overflow:hidden}div{position:fixed;inset:0;box-sizing:border-box;border:2px solid rgba(0,0,0,.5)}div+div{border:2px dashed #2db3a0}</style><div></div><div></div>'));
  const frameBounds = { x: Math.round(rx - GAP), y: Math.round(ry - GAP), width: Math.round(rect.w + GAP * 2), height: Math.round(rect.h + GAP * 2) };
  // no open animation (Windows would show it small and half see-through for a moment, and that got into the first look
  // at the page), and the first look waits until the outline is really up
  const noAnim = w => { try { const r = fastScreenReader(), h = w.getNativeWindowHandle(); if (r && r.noTransition) r.noTransition(h.length >= 8 ? h.readBigUInt64LE(0).toString() : h.readUInt32LE(0).toString()); } catch (_) {} };
  noAnim(frame); noAnim(bar);
  const frameUp = new Promise(res => { frame.once('ready-to-show', () => { if (!frame.isDestroyed()) { frame.setBounds(frameBounds); frame.showInactive(); } setTimeout(res, 220); }); setTimeout(res, 1500); });
  // other windows that are always on top (and Windows itself, when the page under it takes the keyboard) can push the
  // outline behind; it is put back on top while the capture runs
  const frameTop = setInterval(() => { try { if (frame.isDestroyed()) return; if (!frame.isVisible()) frame.showInactive(); frame.setAlwaysOnTop(true, 'screen-saver'); frame.moveTop(); if (!bar.isDestroyed()) bar.moveTop(); } catch (_) {} }, 700);
  await bar.loadFile(asset('manual.html'));
  let reader = openRegionReader104(display, rect);
  bar.showInactive();
  await frameUp;
  return new Promise(resolve => {
    let done = false, busy = false, timer = null, session;
    const status = s => { if (!bar.isDestroyed()) bar.webContents.send('manual-status', s); };
    // Screen capture always shows the mouse pointer. Rows it covers are given to the stitcher so they can be
    // replaced from a later look in which the pointer is elsewhere (see live-stitch.js).
    const pointer = k => {
      const p = screen.getCursorScreenPoint(), lx = p.x - rx, ly = p.y - ry;
      if (lx < -40 || lx > rect.w + 4 || ly < -40 || ly > rect.h + 4) return null;
      const v = horizontal ? lx : ly; return [Math.floor((v - 4) * k), Math.ceil((v + 40) * k)];
    };
    const union = (a, b) => !a ? b : !b ? a : [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
    const look = async () => {
      if (overlaps && !bar.isDestroyed()) { bar.setOpacity(0); await sleep(40); }
      try {
        if (reader) try { return { f: await reader.grab(), k: reader.k, av: null }; } catch (_) { reader.close(); reader = null; } // GDI never draws the pointer
        const img = await grabDisplay(display), k = img.getSize().width / display.bounds.width, a = pointer(k);
        const c = img.crop({ x: Math.round(rect.x * k), y: Math.round(rect.y * k), width: Math.max(1, Math.round(rect.w * k)), height: Math.max(1, Math.round(rect.h * k)) }), size = c.getSize();
        return { f: { data: c.toBitmap(), w: size.width, h: size.height }, k, av: a };
      } finally { if (overlaps && !bar.isDestroyed()) bar.setOpacity(1); }
    };
    const grab = async () => {
      if (done || busy) return; busy = true;
      try {
        const { f, av } = await look();
        if (done) return;
        const r = st.add(horizontal ? transposeFrame(f) : f, { avoid: av });
        // test profiles only: keep the first frames for the native scrolling regression's diagnostics
        if (process.env.SAVEIT_TAP_DIR && process.env.SAVEIT_REVIEW_DATA && st.frames <= 150) try { fs.mkdirSync(path.join(process.env.SAVEIT_TAP_DIR, String(tapId)), { recursive: true }), fs.writeFileSync(path.join(process.env.SAVEIT_TAP_DIR, String(tapId), 'f' + String(st.frames).padStart(3, '0') + '-' + r.state + '.bin'), Buffer.concat([Buffer.from(JSON.stringify({ w: f.w, h: f.h }).padEnd(64)), f.data])); } catch (_) {}
        status(r);
      } catch (e) { status({ state: 'error', message: e.message }); }
      finally { busy = false; if (!done && !finishing) timer = setTimeout(grab, reader ? (overlaps ? 20 : 40) : 110); }
    };
    let finishing = false;
    const finish = img => {
      if (done) return; done = true; clearTimeout(timer); ipcMain.removeListener('manual-command', command);
      if (reader) reader.close();
      clearInterval(frameTop); if (!frame.isDestroyed()) frame.destroy();
      if (!bar.isDestroyed()) bar.destroy();
      if (liveScrollSession === session) liveScrollSession = null;
      lastScrollNote = !img ? '' : st.state === 'full' ? 'Scrolling capture reached the maximum length. The part captured so far is shown.'
        : !st.N ? 'The page did not scroll, so only the visible part was captured. Scroll inside the outlined area (up or down) before clicking Capture.' : '';
      resolve(img);
    };
    const command = (e, cmd) => {
      if (e.sender !== bar.webContents || done) return;
      if (cmd === 'cancel') { finish(null); return; }
      if (cmd !== 'finish') return;
      if (finishing) return; finishing = true;
      status({ state: 'finalizing' });
      const go = async () => {
        if (busy) { setTimeout(go, 25); return; }
        clearTimeout(timer);
        // one last look now that the pointer is on the Capture button: it replaces rows the pointer covered earlier
        if (st.dirtyRows) try { await sleep(30); const { f, av } = await look(); if (!done) st.add(horizontal ? transposeFrame(f) : f, { avoid: av }); } catch (_) {}
        if (done) return;
        try {
          const o = st.result(); if (!o) { finish(null); return; }
          const out = horizontal ? transposeFrame(o) : o;
          finish(nativeImage.createFromBitmap(out.data, { width: out.w, height: out.h }));
        } catch (err) { finishing = false; status({ state: 'error', message: 'The long screenshot could not be assembled: ' + err.message }); }
      };
      go();
    };
    ipcMain.on('manual-command', command);
    bar.on('closed', () => finish(null));
    session = { cancel: () => finish(null) };
    liveScrollSession = session;
    grab();
  });
}


// 10.2.0: Check for Updates. Nothing here runs by itself; it starts only when the person clicks the link in the editor.
const updater = require('./updater');
updater.register({ app, ipcMain, mainSender: mainSender33, getWin: () => win, requestQuit: () => requestQuit(),
  busyReason: () => recording ? 'A recording is running. Stop it first, then install the update.' : (steps ? 'Step Capture is running. Stop it first, then install the update.' : '') });
// Captures and the autosave queue belong to the editor renderer. Once it
// disappears no close acknowledgement or recording completion can arrive.
let editorGeneration = 0;
async function recoverEditor(event, details) {
  if (app.isQuitting || win.isDestroyed() || details.reason === 'clean-exit') return;
  const generation = ++editorGeneration;
  clearTimeout(quitPending); quitPending = null; quitWanted = 0;
  const interrupted = recording || steps;
  stopSteps(false);
  pendingSource = null;
  closeRecWins();
  recording = false;
  buildTrayMenu();
  closeWidget();
  const answer = await dialog.showMessageBox({
    type: 'warning', title: 'Saveit', message: 'The Saveit editor stopped unexpectedly.',
    detail: (interrupted ? 'Capture stopped. ' : '') +
      'Reopen the editor to load your last saved work from the Library. Unsaved changes may be lost.',
    buttons: ['Reopen editor', 'Quit Saveit'], defaultId: 0, cancelId: 0
  });
  if (app.isQuitting || win.isDestroyed() || generation !== editorGeneration) return;
  if (answer.response === 1) { app.isQuitting = true; app.quit(); return; }
  win.webContents.reload();
  showWindow();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 960, minHeight: 620,
    backgroundColor: '#1e2124', title: 'Saveit', icon: asset('icon.png'),
    show: false, autoHideMenuBar: true,
    webPreferences: { preload: asset('preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  win.setMenu(null);
  win.webContents.on('render-process-gone', recoverEditor);
  win.loadFile(asset('index.html'));
  win.once('ready-to-show', () => { if (!process.argv.includes('--hidden')) win.show(); });
  win.on('close', e => { if(app.isQuitting)return;e.preventDefault();win.webContents.send('review-before-close'); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  // 10.2.0: when the updater has just started this version, tell it the window is up (it rolls back if it never hears this)
  win.webContents.once('did-finish-load', () => setTimeout(() => updater.markHealthy(app.getVersion()), 1500));
}

// ---------- floating capture widget (editor hidden) ----------
let widgetWin = null, widgetOpts = null, reopenWidget = false, widgetUp = false;
const CAPTURE_HIDE_MS = 50; // 10.4.2: Saveit's windows go transparent first, so two or three frames are enough (was 200)
// 10.4.0: the widget window is kept (hidden) when it goes away, instead of being destroyed and built again each time it
// comes back (after every capture and every switch from the editor). Showing it again is immediate.
function closeWidget() { widgetUp = false; if (widgetWin && !widgetWin.isDestroyed()) widgetWin.hide(); }
const widgetOpen = () => !!(widgetUp && widgetWin && !widgetWin.isDestroyed());
// The widget and the editor share one anchor: the Saveit logo. Opening the widget puts its logo where the editor's was,
// size changes keep the left edge still, and returning to the editor lines its logo up with the widget's.
let widgetAnchor = null, editorLogo = null, widgetLogo = { x: 11, y: 11 };
function widgetPlace() {
  const saved = workflowConfig.widgetPos, sx = saved ? (saved.x ?? saved.cx - 620) : 0;
  const onScreen = !widgetAnchor && saved && screen.getAllDisplays().some(s => sx + 40 >= s.bounds.x && sx < s.bounds.x + s.bounds.width - 40 && saved.y >= s.bounds.y && saved.y < s.bounds.y + s.bounds.height - 40);
  const d = widgetAnchor ? screen.getDisplayNearestPoint({ x: Math.round(widgetAnchor.x), y: Math.round(widgetAnchor.y) }) : onScreen ? screen.getDisplayNearestPoint({ x: Math.round(sx), y: Math.round(saved.y) }) : activeDisplay(), W = Math.min(1240, d.bounds.width - 40), H = 84;
  const x = widgetAnchor ? widgetAnchor.x - widgetLogo.x : onScreen ? sx : d.bounds.x + (d.bounds.width - W) / 2, y = widgetAnchor ? widgetAnchor.y - widgetLogo.y : onScreen ? saved.y : d.bounds.y + 14;
  return { x: Math.round(x), y: Math.round(y), W, H };
}
function makeWidget() {
  const p = widgetPlace();
  widgetWin = new BrowserWindow({ x: p.x, y: p.y, width: p.W, height: p.H, frame: false, resizable: false, maximizable: false, minimizable: false, skipTaskbar: false, alwaysOnTop: true, backgroundColor: '#16181a', hasShadow: true, show: false,
    webPreferences: { preload: asset('widget-preload.js'), contextIsolation: true } });
  widgetWin.setContentProtection(true);
  widgetWin.setAlwaysOnTop(true, 'floating');
  widgetWin.loadFile(asset('widget.html'));
  // Shown once it has sized itself (so it never appears in the wrong place first), with a fallback. A widget prepared in
  // advance stays hidden until it is opened.
  widgetWin.webContents.once('did-finish-load', () => { if (!widgetWin || widgetWin.isDestroyed()) return; widgetWin.webContents.send('init', widgetOpts); setTimeout(() => { if (widgetOpen() && !widgetWin.isVisible()) widgetWin.show(); }, 800); });
  widgetWin.on('moved', () => { if (!widgetOpen()) return; const b = widgetWin.getBounds(); workflowConfig.widgetPos = { x: b.x, y: b.y }; saveWorkflowConfig().catch(() => {}); });
  widgetWin.on('closed', () => { widgetWin = null; widgetUp = false; });
}
function openWidget(opts) {
  if (opts) widgetOpts = opts;
  widgetUp = true;
  if (widgetWin && !widgetWin.isDestroyed() && !widgetWin.webContents.isLoading()) {
    // the kept widget: put it in place, refresh its settings and show it now; the size it reports back adjusts the width
    const p = widgetPlace(), b = widgetWin.getBounds();
    widgetWin.setBounds({ x: p.x, y: p.y, width: b.width, height: b.height }); widgetAnchor = null;
    widgetWin.webContents.send('init', widgetOpts);
    widgetWin.show();
  } else if (!widgetWin || widgetWin.isDestroyed()) makeWidget();
  if (win) win.hide();
}
// 10.4.0: the widget is prepared in the background a few seconds after start, so even the first switch to it is immediate
app.whenReady().then(() => setTimeout(() => { if (!widgetWin || widgetWin.isDestroyed()) { try { makeWidget(); } catch (_) {} } }, 2500));
// Called at the start of a capture or recording: the widget steps aside, and comes back if the user cancels.
function beginCaptureUI() { if (widgetOpen()) { reopenWidget = true; closeWidget(); } }
function restoreUI(wasVisible) { if (reopenWidget) { reopenWidget = false; openWidget(); } else if (wasVisible) showWindow(); }
function showWindow() { reopenWidget = false; closeWidget(); if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
ipcMain.on('widget-open', (e, opts, logo) => {
  if (logo && Number.isFinite(logo.x) && Number.isFinite(logo.y)) editorLogo = { x: logo.x, y: logo.y };
  widgetAnchor = null;
  if (win && win.isVisible() && editorLogo) { const c = win.getContentBounds(); widgetAnchor = { x: c.x + editorLogo.x, y: c.y + editorLogo.y }; }
  openWidget(opts);
});
// a widget prepared in advance (hidden, not opened yet) must not change the editor's settings
ipcMain.on('widget-opts', (e, o) => { if (!widgetOpen()) return; widgetOpts = o; if (win) win.webContents.send('widget-opts', o); });
ipcMain.on('widget-go', (e, o) => { widgetOpts = o; reopenWidget = true; closeWidget(); if (win) win.webContents.send('widget-go', o); });
// The red button on the widget: put the bar away without opening the editor. Saveit keeps running (tray icon, Print Screen).
ipcMain.on('widget-hide', e => { if (!widgetWin || widgetWin.isDestroyed() || e.sender !== widgetWin.webContents) return; reopenWidget = false; closeWidget(); });
ipcMain.on('widget-editor', () => {
  // Bring the editor back with its logo where the widget's logo is (a maximized editor stays put).
  if (win && editorLogo && widgetWin && !widgetWin.isDestroyed() && !win.isMaximized() && !win.isFullScreen()) {
    const wb = widgetWin.getContentBounds(), cb = win.getContentBounds(), d = screen.getDisplayNearestPoint({ x: wb.x, y: wb.y }).workArea;
    const x = Math.round(wb.x + widgetLogo.x - editorLogo.x), y = Math.round(wb.y + widgetLogo.y - editorLogo.y);
    win.setContentBounds({ x: Math.max(d.x - cb.width + 120, Math.min(d.x + d.width - 120, x)), y: Math.max(d.y, Math.min(d.y + d.height - 80, y)), width: cb.width, height: cb.height });
  }
  showWindow();
});
// Webcam settings: one window for both the editor and the widget, kept above the widget.
let camWin = null;
ipcMain.on('cam-settings', () => {
  if (camWin && !camWin.isDestroyed()) { camWin.show(); camWin.focus(); return; }
  const d = activeDisplay(), W = Math.min(940, d.bounds.width - 40), H = Math.min(600, d.bounds.height - 40);
  camWin = new BrowserWindow({ x: Math.round(d.bounds.x + (d.bounds.width - W) / 2), y: Math.round(d.bounds.y + (d.bounds.height - H) / 2), width: W, height: H, minWidth: 760, minHeight: 520,
    title: 'Webcam settings', backgroundColor: '#16181a', autoHideMenuBar: true, minimizable: false, maximizable: false, icon: asset('icon.png'), webPreferences: { contextIsolation: true, nodeIntegration: false } });
  camWin.setMenu(null); camWin.setAlwaysOnTop(true, 'pop-up-menu'); camWin.loadFile(asset('camsettings.html'));
  camWin.on('closed', () => { camWin = null; });
});
// 10.4.2: the Grab Text window (app/textwin.js)
const textWin = require('./textwin')({ ipcMain, BrowserWindow, Menu, clipboard, dialog, screen, asset, editor: () => win, showEditor: () => showWindow() });
ipcMain.on('widget-size', (e, w, h, lx, ly) => {
  if (!widgetWin || widgetWin.isDestroyed() || !(h > 30 && w > 200)) return;
  if (Number.isFinite(lx) && Number.isFinite(ly)) widgetLogo = { x: lx, y: ly };
  // First placement lines the logo up with the editor's; after that the left edge stays where it is.
  const b = widgetWin.getBounds(), x = widgetAnchor ? Math.round(widgetAnchor.x - widgetLogo.x) : b.x, y = widgetAnchor ? Math.round(widgetAnchor.y - widgetLogo.y) : b.y;
  const d = screen.getDisplayNearestPoint({ x, y }), W = Math.min(Math.round(w) + 2, d.bounds.width - 20), H = Math.min(520, Math.round(h));
  widgetWin.setBounds({ x, y, width: W, height: H }); widgetAnchor = null;
  if (widgetUp && !widgetWin.isVisible()) widgetWin.show();
});

function activeDisplay() { return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()); }

// 10.4.0: screenshots read the screen through saveit-region-grab.exe (the GDI helper scrolling capture uses), which is kept
// running after the first use. A full screen takes tens of ms instead of 0.5 s through desktopCapturer, which captures every
// screen each time. Measured identical pixels, including transparent windows. Any problem falls back to desktopCapturer.
let screenReader = null;
function fastScreenReader() {
  if (screenReader && !screenReader.dead) return screenReader;
  if (process.platform !== 'win32') return null;
  const exe = asset('saveit-region-grab.exe'); if (!fs.existsSync(exe)) return null;
  let child; try { child = spawn(exe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }); } catch (_) { return null; }
  const r = { dead: false, queue: [], parts: [], got: 0 };
  const fail = () => { r.dead = true; for (const q of r.queue.splice(0)) q.reject(new Error('The screen reader stopped.')); };
  child.on('error', fail); child.on('exit', fail); child.stdin.on('error', () => {});
  child.stdout.on('data', b => { r.parts.push(b); r.got += b.length;
    while (r.queue.length && r.got >= r.queue[0].need) { const all = Buffer.concat(r.parts), q = r.queue.shift(); r.parts = [all.subarray(q.need)]; r.got -= q.need; q.resolve(Buffer.from(all.subarray(0, q.need))); } });
  r.read = (x, y, w, h) => new Promise((resolve, reject) => { if (r.dead) { reject(new Error('The screen reader stopped.')); return; } r.queue.push({ need: w * h * 4, resolve, reject }); child.stdin.write(`${x} ${y} ${w} ${h}\n`); });
  // 10.5.2: turn off Windows' open animation for one of Saveit's windows (no answer comes back)
  r.noTransition = hwnd => { if (!r.dead && hwnd) try { child.stdin.write(`nt ${hwnd}
`); } catch (_) {} };
  r.stop = () => { r.dead = true; try { child.stdin.end('q\n'); } catch (_) {} setTimeout(() => { try { child.kill(); } catch (_) {} }, 1000); };
  screenReader = r; return r;
}
app.on('will-quit', () => { if (screenReader) screenReader.stop(); });
async function grabDisplayFast(d, size) {
  const reader = fastScreenReader(); if (!reader) return null;
  const phys = screen.dipToScreenRect(null, d.bounds);
  if (!phys || Math.abs(phys.width - size.width) > 2 || Math.abs(phys.height - size.height) > 2) return null;
  let timer; const buf = await Promise.race([reader.read(phys.x, phys.y, phys.width, phys.height), new Promise((_, rej) => { timer = setTimeout(() => { reader.stop(); rej(new Error('timeout')); }, 3000); })]).finally(() => clearTimeout(timer));
  if (buf[3] !== 255) return null; // the helper answers with all zeros when Windows refused the read
  // 10.5.2: the raw pixels are kept with the picture so the region selector gets them without another 33 MB copy at 4K
  const img = nativeImage.createFromBitmap(buf, { width: phys.width, height: phys.height }); img._raw = buf; return img;
}
async function grabDisplay(d) {
  const sf = d.scaleFactor || 1;
  const size = { width: Math.round(d.size.width * sf), height: Math.round(d.size.height * sf) };
  try { const fast = await grabDisplayFast(d, size); if (fast && !fast.isEmpty()) return fast; } catch (_) {}
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
  const src = sources.find(s => String(s.display_id) === String(d.id)) || sources[0];
  if (!src) throw new Error('No screen available');
  return src.thumbnail;
}

// Full-screen overlay on one display (region selector or window picker). Resolves with whatever the page sends back.
function newOverlay(d, file) {
  // 10.5.2: the region selector's window is see-through until its page has drawn the frozen screen, so the first frame
  // Windows shows is the real screen (which looks the same) instead of a black or white full-screen window
  const clear = file === 'overlay.html';
  const ov = new BrowserWindow({
    x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
    frame: false, resizable: false, movable: false, minimizable: false, maximizable: false,
    skipTaskbar: true, alwaysOnTop: true, show: false, backgroundColor: clear ? '#00000000' : '#000000', transparent: clear, enableLargerThanScreen: true, hasShadow: false,
    webPreferences: { preload: asset('overlay-preload.js'), contextIsolation: true, backgroundThrottling: false }
  });
  ov.setAlwaysOnTop(true, 'screen-saver');
  ov.setBounds(d.bounds);
  // 10.5.2: no zoom-in animation when it appears (Windows would otherwise also show it white for a moment on a 4K screen)
  try { const r = fastScreenReader(), h = ov.getNativeWindowHandle(); if (r && r.noTransition) r.noTransition(h.length >= 8 ? h.readBigUInt64LE(0).toString() : h.readUInt32LE(0).toString()); } catch (_) {}
  ov.clear = clear;
  ov.loaded = new Promise(res => ov.webContents.once('did-finish-load', res));
  ov.loadFile(asset(file));
  return ov;
}
// 10.4.0: one region selector is kept loaded (hidden) for the screen it was made for, so Capture shows it at once instead of
// creating a window and loading the page first. Each one is used once; a fresh one is prepared shortly after.
let spareOverlay = null;
// 10.5.2: Windows takes a few hundred ms to put up a new 4K window. The spare region selector is put up while the editor
// hides and the screen is grabbed, with nothing drawn and click-through (so it is invisible and in neither the screenshot
// nor the way); it starts dimming and takes the mouse once it has the picture.
function earlyOverlay(d) {
  const o = spareOverlay; if (!o || o.win.isDestroyed() || o.key !== overlayKey(d)) return null;
  try { o.win.setContentProtection(true); o.win.setIgnoreMouseEvents(true); o.win.showInactive(); } catch (_) { return null; }
  return o.win;
}
// the selector is left out of screenshots (content protection), so it can start dimming as soon as the editor is gone,
// while the screen is still being grabbed underneath it; it takes the mouse and keyboard from then on
function dimEarlyOverlay(w) { try { if (!w || w.isDestroyed()) return; w.setIgnoreMouseEvents(false); w.focus(); w.webContents.send('visible'); w.dimmed = true; } catch (_) {} }
function dropEarlyOverlay(w) { try { if (w && !w.isDestroyed() && spareOverlay && spareOverlay.win === w) w.hide(); } catch (_) {} }
const overlayKey = d => [d.id, d.bounds.x, d.bounds.y, d.bounds.width, d.bounds.height, d.scaleFactor].join(',');
function prepareOverlay(d) {
  if (!d) return;
  if (spareOverlay && !spareOverlay.win.isDestroyed() && spareOverlay.key === overlayKey(d)) return;
  if (spareOverlay && !spareOverlay.win.isDestroyed()) spareOverlay.win.destroy();
  spareOverlay = { key: overlayKey(d), win: newOverlay(d, 'overlay.html') };
  spareOverlay.win.on('closed', () => { if (spareOverlay && spareOverlay.win.isDestroyed()) spareOverlay = null; });
}
app.whenReady().then(() => { const drop = () => { if (spareOverlay && !spareOverlay.win.isDestroyed()) spareOverlay.win.destroy(); spareOverlay = null; };
  screen.on('display-metrics-changed', drop); screen.on('display-added', drop); screen.on('display-removed', drop);
  setTimeout(() => { try { prepareOverlay(activeDisplay()); } catch (_) {} try { fastScreenReader(); } catch (_) {} }, 1500); });
function overlayWindow(d, file, payload) {
  return new Promise(resolve => {
    let settled = false, ov; const full = payload && payload._full; if (full) delete payload._full;
    if (file === 'overlay.html' && spareOverlay && !spareOverlay.win.isDestroyed() && spareOverlay.key === overlayKey(d)) { ov = spareOverlay.win; spareOverlay = null; }
    else ov = newOverlay(d, file);
    const finish = r => { if (settled) return; settled = true; ipcMain.removeListener('overlay-done', onDone); if (!ov.isDestroyed()) ov.destroy(); resolve(r);
      if (file === 'overlay.html') setTimeout(() => { try { prepareOverlay(activeDisplay()); } catch (_) {} }, 1500); };
    // 10.5.3: only this window's own answer ends it (any selection window's answer used to end every open one)
    const onDone = (e, r) => { if (!ov.isDestroyed() && e.sender === ov.webContents) finish(r); };
    ipcMain.on('overlay-done', onDone);
    ov.on('closed', () => finish(null));
    ov.webContents.on('render-process-gone', () => finish(null));
    // 10.4.2: the region selector says when the frozen screen is drawn, and only then appears (no blank frame, and it takes
    // the mouse at once); other overlays, or a selector that does not answer within 600 ms, appear straight away.
    ov.loaded.then(() => { if (settled || ov.isDestroyed()) return;
      let up = false; const show = () => { if (up || settled || ov.isDestroyed()) return; up = true; ipcMain.removeListener('overlay-shown', onShown);
        // 10.5.2: the window has its open animation turned off (newOverlay); the page fades its dimming in once it is up
        try { ov.setIgnoreMouseEvents(false); } catch (_) {}
        ov.show(); ov.focus();
        if (file === 'overlay.html') ov.webContents.send('visible');
        if (full) setTimeout(() => { try { if (!settled && !ov.isDestroyed()) ov.webContents.send('full', full()); } catch (_) {} }, 250); };
      const onShown = e => { if (!ov.isDestroyed() && e.sender === ov.webContents) show(); };
      // 10.5.2: the see-through selector is put up and starts dimming straight away (the real screen behind it looks the same
      // as the screenshot); the picture follows once the dimming has faded in, so the large transfer doesn't stall the fade
      if (file === 'overlay.html' && ov.clear) { const dimmed = ov.dimmed; show(); setTimeout(() => { if (!settled && !ov.isDestroyed()) ov.webContents.send('data', payload); }, dimmed ? 0 : 90); }
      else if (file === 'overlay.html') { ipcMain.on('overlay-shown', onShown); setTimeout(show, 600); ov.webContents.send('data', payload); } else { ov.webContents.send('data', payload); show(); } });
  });
}
// 10.4.0: the frozen screen goes to the region selector as raw pixels (BGRA), not as a PNG data URL
const selectRegion = (d, img, opts, init) => { const s = img.getSize();
  return overlayWindow(d, 'overlay.html', { opts: opts || {}, init: init || '', fullW: s.width, fullH: s.height, raw: img._raw || img.toBitmap(), w: s.width, h: s.height }); };
const displayById = id => screen.getAllDisplays().find(x => x.id === id) || activeDisplay();

async function listWindowSources(size) {
  const own = new Set(BrowserWindow.getAllWindows().map(w => { try { return w.getMediaSourceId(); } catch (_) { return ''; } }));
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: size, fetchWindowIcons: true });
  // Electron can return an empty preview even when the window is capturable.
  return sources.filter(s => !own.has(s.id) && s.name && !/^Saveit/.test(s.name));
}
// On Windows, request a still image at the physical DWM frame size. Video
// capture rounds odd dimensions down to even numbers before the canvas sees them.
async function grabWindow(id) {
  if (process.platform === 'win32') return require('./window-capture.js').captureWindow((data, size) => nativeImage.createFromBitmap(data, size), id);
  const capture = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  try {
    await capture.loadFile(asset('window-frame.html'));
    const frame = capture.webContents.executeJavaScript(`window.captureFrame(${JSON.stringify(id)})`);
    let timer;
    try { return nativeImage.createFromDataURL(await Promise.race([frame, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Window capture timed out. Please try again.')), 15000); })])); }
    finally { clearTimeout(timer); }
  } finally { if (!capture.isDestroyed()) capture.destroy(); }
}
async function pickWindow(d) {
  const sources = await listWindowSources({ width: 720, height: 450 });
  if (!sources.length) throw new Error('No open windows were found to capture');
  const bg = await grabDisplay(d);
  const preview = image => image && !image.isEmpty() ? image.toDataURL() : '';
  const list = sources.map(s => ({ id: s.id, name: s.name, thumb: preview(s.thumbnail), icon: preview(s.appIcon) }));
  return overlayWindow(d, 'picker.html', { bg: bg.resize({ width: Math.round(d.bounds.width / 2) }).toDataURL(), list });
}

// ---------- scrolling capture ----------
const { Stitcher } = require('./stitch.js');
function wheelDriver(horizontal=false) {
  if (process.platform !== 'win32') throw new Error('Scrolling capture works on Windows.');
  const { spawn } = require('child_process');
  const ps = spawn('powershell.exe', ['-NoProfile', '-NoLogo', '-NonInteractive', '-Command', '-'], { windowsHide: true });
  ps.stdin.write(`Add-Type -Namespace W -Name M -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y); [DllImport("user32.dll")] public static extern void mouse_event(uint f,int x,int y,int d,int e);'\n`);
  return {
    move: (x, y) => ps.stdin.write(`[W.M]::SetCursorPos(${Math.round(x)},${Math.round(y)})\n`),
    wheel: n => ps.stdin.write(`[W.M]::mouse_event(${horizontal?0x1000:0x0800},0,0,${(horizontal?120:-120) * n},0)\n`),
    close: () => { try { ps.stdin.end(); ps.kill(); } catch (_) {} }
  };
}
async function scrollCapture(d, r, horizontal=false) {
  const k0 = d.scaleFactor || 1, drv = wheelDriver(horizontal), st = new Stitcher();
  try {
    const cx = d.bounds.x + r.x + r.w / 2, cy = d.bounds.y + r.y + r.h / 2;
    drv.move(cx, cy); await sleep(500);
    // 9.8: a frame that has not moved yet (smooth scrolling still running) or does not line up is re-checked
    // before giving up, and a capture that stops early says so instead of quietly returning the first screen.
    let notches = 3, ppn = 0, still = 0, lost = 0, frames = 0, why = '';
    for (let i = 0; i < 120; i++) {
      const img = await grabDisplay(d), kk = img.getSize().width / d.bounds.width;
      const rect = { x: Math.round(r.x * kk), y: Math.round(r.y * kk), width: Math.max(1, Math.round(r.w * kk)), height: Math.max(1, Math.round(r.h * kk)) };
      const c = img.crop(rect), sz = c.getSize();
      const res = st.add({ ...(horizontal?transposeFrame({data:c.toBitmap(),w:sz.width,h:sz.height}):{data:c.toBitmap(),w:sz.width,h:sz.height}) });
      if (res.done && res.lost) { if (++lost <= 3) { await sleep(350); continue; } why = 'lost'; break; }
      if (res.done) { if (++still <= 2) { if (still === 2) drv.wheel(notches); await sleep(still === 1 ? 500 : 650); continue; } break; }
      still = 0; lost = 0; frames++;
      if (!res.first && res.added > 0) { ppn = res.added / notches; notches = Math.max(1, Math.min(30, Math.floor(sz.height * 0.6 / Math.max(1, ppn)))); }
      if (st.total > 32000) { why = 'long'; break; }
      drv.wheel(notches); await sleep(450);
    }
    if (!why && frames <= 1) why = 'noscroll';
    st.why = why;
  } finally { drv.close(); }
  const result = st.result(), o=horizontal?transposeFrame(result):result, { nativeImage } = require('electron');
  const img = nativeImage.createFromBitmap(o.data, { width: o.w, height: o.h });
  lastScrollNote = st.why === 'lost' ? 'Scrolling capture stopped early: the page changed in a way that could not be lined up (moving content or a video). The part captured so far is shown. Try again, or turn on Manual scroll.'
    : st.why === 'long' ? 'Scrolling capture stopped at the maximum length. The part captured so far is shown.'
    : st.why === 'noscroll' ? 'The page did not scroll, so only the visible part was captured. Click inside the page first, or use Manual scroll.' : '';
  return img;
}
let lastScrollNote = '';

async function doCapture(mode, delay = 0, opts = {}, pre = null) {
  const wasVisible = win && win.isVisible() && !win.isMinimized(), widgetWasUp = widgetOpen();
  // 10.4.2: the editor and the widget are made fully transparent before they are hidden, so they leave the screen on the next
  // frame instead of after the Windows hide animation (the wait was 200 ms for the editor, 80 ms for the widget).
  const vanished = [];
  for (const w of [wasVisible ? win : null, widgetWasUp ? widgetWin : null]) if (w && !w.isDestroyed()) { try { w.setOpacity(0); vanished.push(w); } catch (_) {} }
  beginCaptureUI();
  if (win) win.hide();
  const regionish = mode === 'region' || mode === 'text' || mode === 'scroll' || (mode === 'screen' && opts.confirm);
  const d0 = activeDisplay(), early = !pre && !delay && regionish ? earlyOverlay(d0) : null;
  await sleep((vanished.length ? CAPTURE_HIDE_MS : wasVisible ? 200 : widgetWasUp ? 80 : 20) + delay * 1000);
  dimEarlyOverlay(early);
  for (const w of vanished) { try { if (!w.isDestroyed()) w.setOpacity(1); } catch (_) {} }
  try {
    const d = pre ? displayById(pre.did) : early ? d0 : activeDisplay();
    const cur = screen.getCursorScreenPoint();
    const img = await grabDisplay(d);
    const kk = img.getSize().width / d.bounds.width;
    let cursor = { x: Math.round((cur.x - d.bounds.x) * kk), y: Math.round((cur.y - d.bounds.y) * kk), k: kk };
    let out = img, settings = opts, init = '';
    if (mode === 'screen' && opts.confirm && !pre) { mode = 'region'; init = 'full'; }
    for (let guard = 0; guard < 4; guard++) {
      if (mode === 'window') {
        cursor = null; dropEarlyOverlay(early);
        const id = await pickWindow(d);
        if (!id) { restoreUI(wasVisible); return null; }
        await sleep(150);
        out = await grabWindow(id);
      } else if (mode === 'region' || mode === 'text' || mode === 'scroll') {
        const r = pre || await selectRegion(d, img, { ...opts, mode: 'image', area: mode === 'text' ? 'text' : mode === 'scroll' ? 'scroll' : (init ? 'screen' : 'region') }, init);
        if (!r) { restoreUI(wasVisible); return null; }
        if (r.redirect === 'window') { mode = 'window'; settings = r.opts; continue; }
        if (r.redirect === 'steps') return { redirect: 'steps', settings: r.opts };
        if (r.opts) settings = {...opts,...r.opts};
        if (!pre && settings.mode === 'video') return { redirect: 'video', rect: { x: r.x, y: r.y, w: r.w, h: r.h, did: d.id }, settings };
        if (settings.area === 'text') mode = 'text';
        if (settings.area === 'scroll' && !pre) mode = 'scroll'; else if (mode === 'scroll' && !opts.manualScroll) mode = 'region';
        const k = img.getSize().width / d.bounds.width;
        lastRegion={did:d.id,x:r.x,y:r.y,w:r.w,h:r.h};saveWorkflowConfig();
        const rect = { x: Math.round(r.x * k), y: Math.round(r.y * k), width: Math.max(1, Math.round(r.w * k)), height: Math.max(1, Math.round(r.h * k)) };
        if (mode === 'scroll') {
          if (win) win.hide(); await sleep(250);
          out = settings.autoScroll?await scrollCapture(d,r,settings.scrollDirection==='horizontal'):await liveScroll104(d,r,settings.scrollDirection==='horizontal');if(!out){restoreUI(wasVisible);return null;} cursor = { x: -1, y: -1, k: kk };
        } else {
          out = img.crop(rect);
          cursor = { x: cursor.x - rect.x, y: cursor.y - rect.y, k: kk };
        }
      }
      break;
    }
    // 10.5.3: Grab Text ends in the Page window. The editor used to be brought to the front here with the screenshot, which
    // looked like an ordinary capture; now the editor comes back (when it or the widget was in use) without taking the front.
    if (mode === 'text') { const had = reopenWidget || wasVisible; reopenWidget = false; closeWidget(); if (had && win && !win.isDestroyed()) win.showInactive(); }
    else if(!opts.quiet)showWindow(); else restoreUI(false);
    const note = mode === 'scroll' ? lastScrollNote : ''; lastScrollNote = '';
    return { region:lastRegion, url: out.toDataURL(), cursor, settings, area: mode, note };
  } catch (err) {
    dropEarlyOverlay(early);
    showWindow();
    throw err;
  }
}

// 10.4.2: the Grab Text window stays out of screenshots like the editor, and comes back afterwards
// 10.5.3: one capture at a time. A second request while the selection screen or the window picker is open (the hotkey
// pressed twice, a double click on Capture) used to open a second selection screen on top of the first and both ended
// with the same answer; it is now ignored, also while a recording area is being chosen, during a scrolling capture and
// during Step Capture (the capture hotkeys used to open a selection screen whose clicks became steps).
let capturing = false;
ipcMain.handle('capture', async (e, mode, delay, opts, pre) => { if (capturing || steps) return null; capturing = true; const teUp = textWin.hideForCapture(); try { if (teUp) await sleep(30); return await doCapture(mode, delay, opts || {}, pre || null); } finally { capturing = false; if (teUp) textWin.restore(); } });

// ---------- recording ----------
let pendingSource = null, recWins = [];
ipcMain.handle('prepare-record', async (e, area, delay, opts, pre) => { if (capturing || steps) return null; capturing = true; try { return await prepareRecord(area, delay, opts, pre); } finally { capturing = false; } });
async function prepareRecord(area, delay = 0, opts = {}, pre = null) {
  opts = opts || {};
  const wasVisible = win && win.isVisible() && !win.isMinimized();
  beginCaptureUI();
  if (win) win.hide();
  await sleep(350);
  const d = pre ? displayById(pre.did) : activeDisplay();
  let rect = null, settings = opts;
  try {
    const screens = await desktopCapturer.getSources({ types: ['screen'] });
    const scr = screens.find(s => String(s.display_id) === String(d.id)) || screens[0];
    let img = null;
    for (let guard = 0; guard < 3; guard++) {
      if (area === 'window') {
        const id = await pickWindow(d);
        if (!id) { pendingSource = null; restoreUI(wasVisible); return null; }
        pendingSource = { type: 'window', id, audio: settings.sysAudio !== false };
        rect = null;
      } else {
        if (!img) img = await grabDisplay(d);
        let r = pre;
        if (!r) r = await selectRegion(d, img, { ...opts, mode: 'video', area: area === 'screen' ? 'screen' : 'region' }, area === 'screen' ? 'full' : '');
        if (!r) { pendingSource = null; restoreUI(wasVisible); return null; }
        if (r.redirect === 'window') { area = 'window'; settings = { ...opts, ...(r.opts || {}), sysAudio: r.opts ? r.opts.sys : opts.sysAudio }; continue; }
        if (r.redirect === 'steps') return { redirect: 'steps', settings: r.opts };
        if (r.opts) settings = { ...opts, ...r.opts, sysAudio: r.opts.sys };
        if (!pre && r.opts && r.opts.mode === 'image') return { redirect: 'image', rect: { x: r.x, y: r.y, w: r.w, h: r.h, did: d.id }, settings };
        rect = { x: r.x, y: r.y, w: r.w, h: r.h };
        if (rect.w >= d.bounds.width - 1 && rect.h >= d.bounds.height - 1) rect = null;
        pendingSource = { type: 'screen', id: scr.id, audio: settings.sysAudio !== false };
      }
      break;
    }
  } catch (err) { pendingSource = null; showWindow(); throw err; }
  if (delay > 0) await countdownWindow(d, rect, delay);
  return { rect, display: { x: d.bounds.x, y: d.bounds.y, w: d.bounds.width, h: d.bounds.height }, settings };
}

function countdownWindow(d, rect, secs) {
  return new Promise(resolve => {
    const b = rect ? { x: d.bounds.x + rect.x, y: d.bounds.y + rect.y, width: Math.max(160, rect.w), height: Math.max(160, rect.h) } : d.bounds;
    const cw = new BrowserWindow({ ...b, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, focusable: false, resizable: false, hasShadow: false, show: false });
    cw.setIgnoreMouseEvents(true);
    cw.loadURL('data:text/html,' + encodeURIComponent(`<body style="margin:0;height:100vh;display:grid;place-items:center;font:800 140px 'Segoe UI',sans-serif;color:#2db3a0;text-shadow:0 4px 24px #000;background:transparent"><div id=n>${secs}</div><script>let k=${secs};setInterval(()=>{k--;if(k>0)n.textContent=k},1000)</script></body>`));
    cw.once('ready-to-show', () => cw.showInactive());
    setTimeout(() => { if (!cw.isDestroyed()) cw.destroy(); setTimeout(resolve, 120); }, secs * 1000);
  });
}

function closeRecWins() { for (const w of recWins) if (!w.isDestroyed()) w.destroy(); recWins = []; }

ipcMain.on('rec-ui', (e, on, info, extra) => {
  closeRecWins();
  if (!on) { showWindow(); return; }
  const at = info && info.w ? info : info && info.display && info.display.w ? info.display : null;
  const d = at ? screen.getDisplayMatching({ x: Math.round(at.x), y: Math.round(at.y), width: Math.max(1, Math.round(at.w)), height: Math.max(1, Math.round(at.h || 1)) }) : activeDisplay();
  // 9.9: audio recording: only the small recording bar (timer, a live bar per track, Pause, Stop), centred at the top.
  if (extra && extra.audio) {
    if (win) win.hide();
    const names = Array.isArray(extra.tracks) ? extra.tracks.slice(0, 3).map(s => String(s).slice(0, 60)) : [];
    const W = 300 + names.length * 64, H = 48, x = Math.round(d.bounds.x + d.bounds.width / 2 - W / 2), y = d.bounds.y + 12;
    const rb = new BrowserWindow({ x, y, width: W, height: H, frame: false, backgroundColor: '#16181a', alwaysOnTop: true, skipTaskbar: true, resizable: false, hasShadow: false, show: false,
      webPreferences: { preload: asset('recbar-preload.js'), contextIsolation: true } });
    rb.setAlwaysOnTop(true, 'screen-saver');
    rb.loadFile(asset('recbar.html'), { query: { audio: '1', tracks: JSON.stringify(names), countdown: String(Math.max(0, Math.min(10, +extra.countdown || 0))) } });
    rb.once('ready-to-show', () => rb.showInactive());
    recWins.push(rb);
    return;
  }
  const region = info && info.w ? info : null;
  // Full-screen recordings say which display they record; use it rather than the display the pointer is on.
  const area = region || (info && info.display && info.display.w ? info.display : { x: d.bounds.x, y: d.bounds.y, w: d.bounds.width, h: d.bounds.height });
  // One thin (1px) red outline: a single transparent, click-through window just outside the recorded area.
  // It is excluded from screen capture, so it never shows in the video.
  if (region) {
    const gap = 4, X = Math.round(region.x - gap), Y = Math.round(region.y - gap), W2 = Math.round(region.w + gap * 2), H2 = Math.round(region.h + gap * 2);
    const bw = new BrowserWindow({ x: X, y: Y, width: W2, height: H2, frame: false, transparent: true, backgroundColor: '#00000000', alwaysOnTop: true, skipTaskbar: true, focusable: false, resizable: false, movable: false, hasShadow: false, show: false, thickFrame: false });
    bw.setIgnoreMouseEvents(true);
    bw.setContentProtection(true);
    bw.setAlwaysOnTop(true, 'screen-saver');
    bw.loadURL('data:text/html,' + encodeURIComponent('<style>html,body{margin:0;height:100%;background:transparent;overflow:hidden}div{position:fixed;inset:1px;border:1px solid #e5483b;box-sizing:border-box}</style><div></div>'));
    bw.once('ready-to-show', () => { bw.setBounds({ x: X, y: Y, width: W2, height: H2 }); bw.showInactive(); });
    recWins.push(bw);
  }
  // Live webcam preview ("see yourself") exactly where, and as big as, the webcam sits in the video.
  // Same maths as CAMDRAW.rect / CAMDRAW.draw in camdraw.js, in screen points instead of video pixels.
  const cam = extra && extra.cam;
  if (cam && cam.o) {
    const o = cam.o, m = Math.round(area.w * 0.025), sw = Math.max(16, Math.round(area.w * o.size / 100)), h = o.shape === 'rect' ? Math.round(sw * 9 / 16) : sw;
    const radius = o.shape === 'circle' ? 'circle' : o.corners === 'rounded' ? (Math.min(sw, h) * .14).toFixed(1) : '0', bw = o.border ? Math.max(1, (+o.borderWidth || 3) * area.w / 1280).toFixed(1) : '0';
    const x = o.pos[1] === 'l' ? area.x + m : area.x + area.w - m - sw, y = o.pos[0] === 't' ? area.y + m : area.y + area.h - m - h;
    const cw = new BrowserWindow({ x: Math.round(x), y: Math.round(y), width: sw, height: h, frame: false, transparent: true, backgroundColor: '#00000000', alwaysOnTop: true, skipTaskbar: true, focusable: false, resizable: false, movable: false, hasShadow: false, show: false, thickFrame: false });
    cw.setIgnoreMouseEvents(true);
    cw.setContentProtection(true);
    cw.setAlwaysOnTop(true, 'screen-saver');
    cw.loadFile(asset('campreview.html'), { query: { radius, bw, bc: o.borderColor || '#ffffff', mirror: o.mirror !== false ? '1' : '0', dev: o.deviceId || '' } });
    cw.once('ready-to-show', () => cw.showInactive());
    recWins.push(cw);
  }
  // Floating recording controls
  const W = 460, H = 48;
  let x, y;
  if (region) { x = Math.round(region.x + region.w / 2 - W / 2); y = Math.round(region.y + region.h + 12); if (y + H > d.bounds.y + d.bounds.height) y = Math.max(d.bounds.y + 8, Math.round(region.y - H - 12)); if (y < d.bounds.y) y = d.bounds.y + 8; }
  else { const db = (info && info.display) || { x: d.bounds.x, y: d.bounds.y, w: d.bounds.width }; x = Math.round(db.x + db.w / 2 - W / 2); y = db.y + 12; }
  x = Math.min(Math.max(x, d.bounds.x + 4), d.bounds.x + d.bounds.width - W - 4);
  const rb = new BrowserWindow({ x, y, width: W, height: H, frame: false, backgroundColor: '#16181a', alwaysOnTop: true, skipTaskbar: true, resizable: false, hasShadow: false, show: false,
    webPreferences: { preload: asset('recbar-preload.js'), contextIsolation: true } });
  rb.setContentProtection(true);
  rb.setAlwaysOnTop(true, 'screen-saver');
  rb.loadFile(asset('recbar.html'), { query: { size: (extra && typeof extra.size === 'string' && extra.size.slice(0, 60)) || (region ? `Region · ${Math.round(region.w * (d.scaleFactor || 1))} × ${Math.round(region.h * (d.scaleFactor || 1))} px` : 'Full screen'), cursor: extra && extra.cursor ? '1' : '0', cam: cam ? '1' : '0', mic: extra && extra.mic ? '1' : '0', sys: extra && extra.sys ? '1' : '0' } });
  rb.setMovable(true);
  rb.once('ready-to-show', () => rb.showInactive());
  recWins.push(rb);
});
ipcMain.on('rec-cmd', (e, c) => {
  if (win) win.webContents.send('rec-cmd', c);
  // Safety net: if the editor doesn't close the recording UI, close it ourselves
  if (c === 'stop') setTimeout(() => { if (recWins.length) { closeRecWins(); showWindow(); } }, 4000);
});
ipcMain.on('rec-state', (e, st) => { for (const w of recWins) if (!w.isDestroyed()) w.webContents.send('state', st); });
ipcMain.on('rec-level', (e, lv) => { if (!Array.isArray(lv)) return; const v = lv.slice(0, 3).map(x => Math.max(0, Math.min(1, +x || 0))); for (const w of recWins) if (!w.isDestroyed()) w.webContents.send('level', v); });

// ---------- step capture: a screenshot on every click ----------
let steps = null; // { bar, helper, count, paused, busy, display }
const CLICK_WATCHER = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class CBMouse { [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey); [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i); [StructLayout(LayoutKind.Sequential)] public struct P { public int X; public int Y; } [DllImport("user32.dll")] public static extern bool GetCursorPos(out P p); }'
$uia = $true
try { Add-Type -AssemblyName UIAutomationClient; Add-Type -AssemblyName UIAutomationTypes; Add-Type -AssemblyName WindowsBase } catch { $uia = $false }
$down = $false; $n = 0
$btn = 1; if ([CBMouse]::GetSystemMetrics(23) -ne 0) { $btn = 2 }
[Console]::Out.WriteLine('READY'); [Console]::Out.Flush()
while ($true) {
  $s = ([CBMouse]::GetAsyncKeyState($btn) -band 0x8000) -ne 0
  if ($s -and -not $down) {
    $n++
    [Console]::Out.WriteLine("CLICK $n"); [Console]::Out.Flush()
    if ($uia) {
      try {
        $p = New-Object CBMouse+P; [void][CBMouse]::GetCursorPos([ref]$p)
        $el = [System.Windows.Automation.AutomationElement]::FromPoint((New-Object System.Windows.Point($p.X, $p.Y)))
        $name = $el.Current.Name; $type = $el.Current.ControlType.ProgrammaticName; $help = $el.Current.HelpText
        $w = [System.Windows.Automation.TreeWalker]::ControlViewWalker; $e = $el; $win = ''; $i = 0; $pname = ''
        while ($e -ne $null -and $i -lt 30) {
          if (-not $name -and $i -gt 0 -and $i -lt 4 -and $e.Current.Name) { $pname = $e.Current.Name; if (-not $name) { $name = $pname } }
          if ($e.Current.ControlType -eq [System.Windows.Automation.ControlType]::Window -and $e.Current.Name) { $win = $e.Current.Name }
          $par = $w.GetParent($e); if ($par -eq $null -or $par -eq [System.Windows.Automation.AutomationElement]::RootElement) { break }
          $e = $par; $i++
        }
        $o = @{ n = $n; name = "$name"; type = "$type"; help = "$help"; window = "$win" } | ConvertTo-Json -Compress
        [Console]::Out.WriteLine("INFO $o"); [Console]::Out.Flush()
      } catch { }
    }
  }
  $down = $s
  Start-Sleep -Milliseconds 10
}`;

function stepsBarState() { if (steps && steps.bar && !steps.bar.isDestroyed()) steps.bar.webContents.send('state', { count: steps.count, paused: steps.paused, auto: steps.auto }); }

async function takeStep(seq) {
  if (!steps || steps.paused || steps.busy) return;
  const pt = screen.getCursorScreenPoint();
  const b = steps.bar && !steps.bar.isDestroyed() ? steps.bar.getBounds() : null;
  if (b && pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + b.height) return; // clicks on the toolbar itself
  steps.busy = true;
  try {
    const d = screen.getDisplayNearestPoint(pt);
    await sleep(140); // let the click land so the screenshot shows its result (menus, highlights)
    // 10.0.9: the step bar must never appear in a step image. Content protection alone is not honoured by desktopCapturer thumbnails.
    const stepBar = steps.bar && !steps.bar.isDestroyed() ? steps.bar : null;
    if (stepBar) { stepBar.setOpacity(0); await sleep(40); }
    let img;
    try { img = await grabDisplay(d); }
    finally { if (stepBar && !stepBar.isDestroyed()) stepBar.setOpacity(1); }
    const k = img.getSize().width / d.bounds.width;
    steps.count++;
    win.webContents.send('step-shot', { seq: seq || null, url: img.toDataURL(), click: { x: Math.round((pt.x - d.bounds.x) * k), y: Math.round((pt.y - d.bounds.y) * k) }, k });
    stepsBarState();
  } catch (_) { }
  if (steps) steps.busy = false; // Stop can arrive while the screenshot is being taken
}

function stopSteps(notify = true) {
  if (!steps) return;
  try { if (steps.helper) steps.helper.kill(); } catch (_) { }
  try { if (steps.f9) globalShortcut.unregister('F9'); } catch (_) { }
  if (steps.bar && !steps.bar.isDestroyed()) steps.bar.destroy();
  steps = null;
  if (!notify) return;
  showWindow();
  win.webContents.send('steps-done');
}

ipcMain.handle('steps-start', async (e, delay = 0) => {
  if (steps) return true;
  if (capturing) return false;
  beginCaptureUI();
  win.hide();
  const generation = editorGeneration;
  await sleep(300 + delay * 1000);
  if (generation !== editorGeneration) return false;
  const d = activeDisplay();
  steps = { count: 0, paused: false, busy: false, auto: false, helper: null, bar: null };
  const bar = new BrowserWindow({ x: d.workArea.x + 16, y: d.workArea.y + d.workArea.height - 72, width: 430, height: 56, frame: false, alwaysOnTop: true, skipTaskbar: true, resizable: false, hasShadow: true, show: false, backgroundColor: '#16181a',
    webPreferences: { preload: asset('steps-preload.js'), contextIsolation: true } });
  bar.setContentProtection(true);
  bar.setAlwaysOnTop(true, 'screen-saver');
  bar.loadFile(asset('steps.html'));
  bar.once('ready-to-show', () => { bar.showInactive(); stepsBarState(); });
  steps.bar = bar;
  // 10.5.3: F9 is taken for the steps only when nothing else of Saveit's has it (a preset's F9 hotkey was removed afterwards)
  try { if (!globalShortcut.isRegistered('F9')) steps.f9 = globalShortcut.register('F9', () => takeStep()); } catch (_) { }
  if (process.platform === 'win32') {
    try {
      // 10.0.10: native hook + UI Automation helper (saveit-steps.exe in the app folder); the old PowerShell watcher if it is missing
      const helperExe = path.join(__dirname, 'saveit-steps.exe');
      const h = fs.existsSync(helperExe)
        ? spawn(helperExe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
        : spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', CLICK_WATCHER], { windowsHide: true });
      steps.helper = h;
      let buf = '';
      h.stdout.on('data', ch => {
        buf += ch.toString(); let i;
        while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (line === 'READY' && steps) { steps.auto = true; stepsBarState(); }
          if (line.startsWith('CLICK')) takeStep(+line.split(' ')[1] || null);
          if (line.startsWith('INFO ')) { try { win.webContents.send('step-info', JSON.parse(line.slice(5))); } catch (_) { } }
          // 10.0.10: typed text, one line per field (the helper never sends what is typed into password fields)
          if (line.startsWith('TYPE ')) { try { const m = /^TYPE \d+ (.*)$/.exec(line); const t = m && JSON.parse(m[1]); if (t && !t.isPassword && typeof t.text === 'string' && t.text) win.webContents.send('step-type', { field: String(t.field || '').slice(0, 80), text: t.text.slice(0, 200) }); } catch (_) { } } }
      });
      h.on('exit', () => { if (steps && steps.helper === h) { steps.auto = false; steps.helper = null; stepsBarState(); } });
    } catch (_) { }
  }
  return true;
});
ipcMain.on('steps-cmd', (e, c) => {
  if (!steps) return;
  if (c === 'stop') stopSteps();
  else if (c === 'pause') { steps.paused = !steps.paused; stepsBarState(); }
  else if (c === 'shot') takeStep();
});

// ---------- PDF export ----------
ipcMain.handle('print-pdf', async (e, html, name, asBuffer) => {
  mainSender33(e);
  const tmp = path.join(os.tmpdir(), 'saveit-' + require('node:crypto').randomUUID() + '.html');
  const pw = new BrowserWindow({ show: false, webPreferences: { offscreen: false } });
  try {
    await fs.promises.writeFile(tmp, html, {flag:'wx'});
    await pw.loadFile(tmp);
    await sleep(300);
    const pdf = await pw.webContents.printToPDF({ pageSize: 'Letter', printBackground: true, preferCSSPageSize: true });
    if (asBuffer) return pdf; // 10.0.9: Library Save builds the file itself
    const fp = await pickExport(name, ['pdf']);
    if (!fp) return null;
    await exportFile(fp, pdf);
    return fp;
  } finally { pw.destroy(); try { fs.unlinkSync(tmp); } catch (_) { } }
});

const FILTERS = { pptx:'PowerPoint presentation',saveitbackup:'Saveit library backup',png: 'PNG image', jpg: 'JPEG image', webm: 'WebM video', mp4: 'MP4 video', docx: 'Word document', pdf: 'PDF document', saveit: 'Saveit file', webp: 'WebP image', bmp: 'BMP image', ico: 'Icon', svg: 'SVG picture', html: 'Web page', gif: 'Animated GIF', wav: 'WAV audio', mp3: 'MP3 audio', m4a: 'M4A audio' };
// Export destinations are explicit and remembered separately for each format.
async function exportPath(name, ext) {
  if (path.isAbsolute(name)) return name;
  let dir = workflowConfig.exportFolders && workflowConfig.exportFolders[ext];
  if (!dir || !fs.existsSync(dir)) dir = path.join(app.getPath('documents'), 'Saveit Exports');
  await fs.promises.mkdir(dir, { recursive: true });
  return path.join(dir, path.basename(name));
}
async function rememberExport(fp, ext) {
  workflowConfig.exportFolders = { ...workflowConfig.exportFolders, [ext]: path.dirname(fp) };
  await saveWorkflowConfig();
}
async function pickExport(name, exts) {
  const ext = exts[0], r = await dialog.showSaveDialog(win, {
    defaultPath: await exportPath(name, ext),
    filters: exts.map(x => ({ name: FILTERS[x] || x.toUpperCase(), extensions: [x] }))
  });
  if (r.canceled || !r.filePath) return null;
  let fp = r.filePath, got = path.extname(fp).slice(1).toLowerCase();
  if (!exts.includes(got)) {
    fp = (got ? fp.slice(0, -path.extname(fp).length) : fp) + '.' + ext;
    // The native dialog confirmed the original name, so confirm any corrected target separately.
    if (fs.existsSync(fp)) {
      const answer = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Cancel', 'Replace'], defaultId: 0, cancelId: 0,
        message: 'Replace the existing file?', detail: fp + '\nThe extension was corrected to match the exported file type.' });
      if (answer.response !== 1) return null;
    }
  }
  await rememberExport(fp, path.extname(fp).slice(1).toLowerCase());
  return fp;
}
ipcMain.handle('save-pick', async (e, name, exts) => {
  exts = exts && exts.length ? exts : ['png'];
  return pickExport(name + '.' + exts[0], exts);
});
ipcMain.handle('save', async (e, name, buf, target) => {
  mainSender33(e);
  const ext = (name.split('.').pop() || 'png').toLowerCase();
  const fp = target || await pickExport(name, [ext]);
  if (!fp) return null;
  await exportFile(fp, buf);
  await rememberExport(fp, ext);
  return fp;
});

// 10.0.9: "Open folder" button on the Saved to message
ipcMain.handle('reveal-file', (e, p) => { mainSender33(e); if (typeof p === 'string' && path.isAbsolute(p) && fs.existsSync(p)) shell.showItemInFolder(p); });

ipcMain.handle('save-many', async (e, files) => {
  mainSender33(e);
  const imagesOnly = files.length && files.every(f => /\.(png|jpe?g|webp|bmp)$/i.test(f.name));
  const folder = workflowConfig.exportFolders?.batch;
  const defaultPath = folder && fs.existsSync(folder) ? folder : app.getPath(imagesOnly ? 'pictures' : 'documents');
  const r = await dialog.showOpenDialog(win, { title: 'Choose an export folder', defaultPath, properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  for (const f of files) await exportFile(path.join(r.filePaths[0], path.basename(f.name)), f.data, {unique:true});
  await rememberExport(path.join(r.filePaths[0], 'capture'), 'batch');
  return r.filePaths[0];
});

// ---------- Grab Text (Windows built-in OCR) ----------
const OCR_SCRIPT = `
param([string]$Path)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($op, [Type]$type) { $t = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
[void][Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Path)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($engine -eq $null) { [Console]::Error.WriteLine('NO_ENGINE'); exit 2 }
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
foreach ($line in $result.Lines) { [Console]::Out.WriteLine($line.Text) }
`;
ipcMain.handle('ocr',async(e,url)=>{mainSender33(e);const result=await recognize35(url);return result.lines.map(l => l.text).join('\n')});

// Put a saved recording on the clipboard as a file, ready to paste into email, Teams or a folder
ipcMain.handle('copy-file', async (e, name, buf) => {
  const dir = path.join(os.tmpdir(), 'saveit', 'clipboard'); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name.replace(/[\\/:*?"<>|]+/g, '-'));
  fs.writeFileSync(file, Buffer.from(buf));
  if (process.platform !== 'win32') return false;
  return new Promise(resolve => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Set-Clipboard -LiteralPath $args[0]', file], { windowsHide: true });
    p.on('exit', code => resolve(code === 0)); p.on('error', () => resolve(false));
  });
});

ipcMain.handle('app-version', () => app.getVersion());
// App-only updates can still be running on Electron 33. Keep the legacy
// synchronous API until those installs have been upgraded through Setup.
const { ClipboardItem } = require('electron');
async function writePicture(image, text) {
  if (image.isEmpty()) throw new Error('Empty image');
  if (typeof ClipboardItem === 'function') {
    const data = { 'image/png': new Blob([image.toPNG()], { type: 'image/png' }) };
    if (text !== undefined) data['text/plain'] = new Blob([text], { type: 'text/plain' });
    await clipboard.write([new ClipboardItem(data)]);
  } else if (text === undefined) clipboard.writeImage(image);
  else clipboard.write({ image, text });
  return true;
}
ipcMain.handle('clipboard-read', async e => {
  if (!win || e.sender !== win.webContents) throw new Error('Invalid clipboard sender');
  if (typeof ClipboardItem === 'function') {
    const result = { image: null, text: '' };
    for (const item of await clipboard.read()) {
      if (!result.image && item.types.includes('image/png')) {
        const png = await item.getType('image/png');
        result.image = 'data:image/png;base64,' + Buffer.from(await png.arrayBuffer()).toString('base64');
      }
      if (!result.text && item.types.includes('text/plain')) {
        result.text = (await (await item.getType('text/plain')).text()).slice(0, 16000000);
      }
    }
    return result;
  }
  const image = clipboard.readImage();
  return { image: image.isEmpty() ? null : image.toDataURL(), text: clipboard.readText().slice(0, 16000000) };
});
ipcMain.handle('clipboard-editable', (e, url, text) => {
  if (!win || e.sender !== win.webContents || typeof text !== 'string' || text.length > 16000000 || !/^data:image\/png;base64,/.test(url)) throw new Error('Invalid clipboard data');
  const image = nativeImage.createFromDataURL(url);
  return writePicture(image, text);
});
ipcMain.handle('copy-image', (e, dataUrl) => writePicture(nativeImage.createFromDataURL(dataUrl)));
ipcMain.on('recording', (e, on) => { recording = !!on; buildTrayMenu(); });

function send(mode) {
  if (!win) return;
  if (steps || capturing) return; // 10.5.3: not while a selection screen, a scrolling capture or Step Capture is running
  if ((mode === 'window' || mode === 'video') && !recording) showWindow();
  win.webContents.send('hotkey', mode);
}

function registerShortcuts() {
  const keys = [
    ['PrintScreen', 'region'], ['CommandOrControl+Shift+X', 'region'],
    ['Shift+PrintScreen', 'window'], ['CommandOrControl+PrintScreen', 'screen'],
    ['CommandOrControl+Shift+R', 'video'], ['CommandOrControl+Alt+S', 'steps']
  ];
  const failed = [];
  for (const [k, m] of keys) { try { if (!globalShortcut.register(k, () => send(m))) failed.push(k); } catch (_) { failed.push(k); } }
  return failed;
}

function startAtLogin() { try { return app.getLoginItemSettings({ name: 'Saveit' }).openAtLogin; } catch (_) { return false; } }

function buildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Capture region\tPrint Screen', click: () => send('region') },
    { label: 'Capture window\tShift+Print Screen', click: () => send('window') },
    { label: 'Capture full screen\tCtrl+Print Screen', click: () => send('screen') },
    { label: 'Step capture (click to capture)\tCtrl+Alt+S', click: () => send('steps') },
    { label: recording ? 'Stop recording\tCtrl+Shift+R' : 'Record screen\tCtrl+Shift+R', click: () => send('video') },
    { type: 'separator' },
    { label: 'Open Saveit', click: showWindow },
    { label: 'Start with Windows', type: 'checkbox', checked: startAtLogin(), click: i => app.setLoginItemSettings({ openAtLogin: i.checked, name: 'Saveit', args: ['--hidden'] }) },
    { type: 'separator' },
    { label: 'Quit', click: requestQuit }
  ]));
}

app.on('second-instance', showWindow);

app.whenReady().then(() => {
  // 9.8: always build the accessibility tree, so Narrator, UI Automation and other assistive tools see named controls
  try { app.setAccessibilitySupportEnabled(true); } catch (_) {}
  // Screen recording: hand the display under the cursor to getDisplayMedia (with system audio on Windows)
  session.defaultSession.setDisplayMediaRequestHandler(async (req, cb) => {
    try {
      const want = pendingSource; pendingSource = null;
      const sources = await desktopCapturer.getSources({ types: want && want.type === 'window' ? ['window'] : ['screen'] });
      const d = activeDisplay();
      const src = (want && sources.find(s => s.id === want.id)) || sources.find(s => String(s.display_id) === String(d.id)) || sources[0];
      const audio = process.platform === 'win32' && req.audioRequested && (!want || want.audio !== false);
      cb(audio ? { video: src, audio: 'loopback' } : { video: src });
    } catch (_) { cb({}); }
  });
  createWindow();
  setTimeout(syncShortcutIdentity, 3000);
  tray = new Tray(nativeImage.createFromPath(asset('tray.png')));
  tray.setToolTip('Saveit');
  tray.on('click', showWindow);
  buildTrayMenu();
  // Test profiles skip the built-in hotkeys so a running installed copy keeps them.
  const failed = process.env.SAVEIT_REVIEW_DATA ? [] : registerShortcuts();
  restoreWorkflowKeys(); // preset hotkeys after the built-ins, so conflicts are reported on the preset
  if (failed.length) win.webContents.once('did-finish-load', () => win.webContents.send('shortcut-failed', failed));
});

// 10.3.10: taskbar grouping. The window runs as AppUserModelID com.saveit.app, but shortcuts made by older installers
// (and pins made from them) carried no ID, so Windows treated the pinned icon and the running window as two different apps.
// Stamp the ID on every Saveit shortcut that points at this exe: Start menu, desktop and taskbar pins. Installed copies only.
const SAVEIT_AUMID = 'com.saveit.app';
function syncShortcutIdentity() {
  if (process.platform !== 'win32' || process.env.SAVEIT_REVIEW_DATA || !/\\saveit\.exe$/i.test(process.execPath)) return;
  const roaming = process.env.APPDATA || '';
  const dirs = [path.join(roaming, 'Microsoft', 'Windows', 'Start Menu', 'Programs'), app.getPath('desktop'),
    path.join(roaming, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar'),
    path.join(roaming, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'StartMenu')];
  const exe = path.normalize(process.execPath).toLowerCase();
  for (const dir of dirs) {
    let names = [];
    try { names = fs.readdirSync(dir).filter(n => /\.lnk$/i.test(n)); } catch (_) { continue; }
    for (const n of names) {
      const file = path.join(dir, n);
      try {
        const l = shell.readShortcutLink(file);
        if (!l.target || path.normalize(l.target).toLowerCase() !== exe || l.appUserModelId === SAVEIT_AUMID) continue;
        shell.writeShortcutLink(file, 'update', { appUserModelId: SAVEIT_AUMID });
      } catch (_) {}
    }
  }
}
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', e => { /* keep running in the tray */ });
// The text and positioned-text paths use the same local Windows OCR service.
// 10.3.12: rows. Full-size words join a row when their centres line up (as before). Small marks (quotes, dots, commas, a "0." beside a "%") join the
// row they overlap most, instead of becoming a line of their own. Tallest words are placed first so a row is defined by its real text.
// 10.4.2: words that Windows read as one line stay in one row, even when it reports them sloping (it sometimes does on noisy or stretched text).
function ocrRows(words){
  const rows=[];
  for(const word of [...words].sort((a,b)=>b.rect.h-a.rect.h||a.rect.y-b.rect.y)){const r=word.rect,c=r.y+r.h/2;let best=null,score=0;
    for(const row of rows){const ov=Math.min(r.y+r.h,row.top+row.h)-Math.max(r.y,row.top);
      const s=word.line!=null&&row.words.some(w=>w.line===word.line)?1e6:r.h>=row.h*.6?(Math.abs(row.y-c)<Math.min(row.h,r.h)*.45?1+ov:0):(ov>=r.h*.5?ov/r.h:0);if(s>score){score=s;best=row}}
    if(!best){best={y:c,top:r.y,h:r.h,words:[]};rows.push(best)}best.words.push(word)}
  return rows.sort((a,b)=>a.y-b.y)}
// 10.3.12: side-by-side columns (a sidebar beside a page) whose lines do not line up are read one column after the other instead of interleaved line by
// line. A table keeps its rows, because its cells line up across the gap. Only a clear vertical gap that no word crosses counts as a column edge.
function ocrBlocks(words){
  if(words.length<4)return[words];
  const hs=words.map(w=>w.rect.h).sort((a,b)=>a-b),med=hs[hs.length>>1],sorted=[...words].sort((a,b)=>a.rect.x-b.rect.x),groups=[[sorted[0]]];let right=sorted[0].rect.x+sorted[0].rect.w;
  for(const w of sorted.slice(1)){if(w.rect.x-right>2.5*med)groups.push([]);groups[groups.length-1].push(w);right=Math.max(right,w.rect.x+w.rect.w)}
  if(groups.length<2)return[words];
  const out=[groups[0]];
  for(const g of groups.slice(1)){const a=out[out.length-1],inA=new Set(a),rows=ocrRows([...a,...g]),both=rows.filter(r=>r.words.some(w=>inA.has(w))&&r.words.some(w=>!inA.has(w))).length,
      fewer=Math.min(ocrRows(a).length,ocrRows(g).length);
    if(fewer>=2&&both<fewer*.5)out.push(g);else a.push(...g)}
  return out}
const ocrWorker = require('./ocr-worker').createOcrWorker(asset('ocr.ps1'));
app.on('will-quit', ocrWorker.close);
async function recognize35(url){
 if(process.platform!=='win32')throw Error('Grab Text requires Windows OCR.');
 if(typeof url!=='string'||!/^data:image\/png;base64,/.test(url)||url.length>180000000)throw Error('Choose a PNG image up to 64 million pixels.');
 const img=nativeImage.createFromDataURL(url),size=img.getSize();if(img.isEmpty()||size.width*size.height>64000000)throw Error('Choose an image up to 64 million pixels.');
 const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'saveit-ocr35-')),png=path.join(dir,'image.png');
 try{await fs.promises.writeFile(png,Buffer.from(url.split(',')[1],'base64'));const data=await ocrWorker.recognize(png);
 // Merge repeated words in tile overlaps, preserving two identical lines at different positions.
 const words=[];const overlap=(a,b)=>{const w=Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)),h=Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));return w*h/Math.max(1,Math.min(a.w*a.h,b.w*b.h))};
 for(const [li,line] of (data.lines||[]).entries())for(const word of line.words||[]){word.line=li;const dups=words.filter(w=>overlap(w.rect,word.rect)>.65);if(!dups.length)words.push(word);
   // 10.3.12: a word read again with its neighbours ("2026-11-07") replaces all the pieces it covers ("2026-", "-07") when it holds more text than they do
   else if(word.text.length>dups.reduce((n,w)=>n+w.text.length,0)){for(const d of dups.slice(1))words.splice(words.indexOf(d),1);Object.assign(dups[0],word)}}
 const rows=ocrBlocks(words).flatMap(ocrRows);const cols=ocrColumns(rows);
 // 10.1.2: a gap much wider than a space (more than about one and a half text heights) is a column break, so a table row or a sidebar label stays apart from its neighbours.
 const lines=rows.map(row=>{const w=row.words.sort((a,b)=>a.rect.x-b.rect.x),x=Math.min(...w.map(a=>a.rect.x)),y=Math.min(...w.map(a=>a.rect.y)),right=Math.max(...w.map(a=>a.rect.x+a.rect.w)),bottom=Math.max(...w.map(a=>a.rect.y+a.rect.h));w.forEach(a=>{a.text=ocrFixLine(a.text)});return{text:ocrFixLine(ocrJoinRow35(w,cols)),words:w,rect:{x,y,w:right-x,h:bottom-y}}});
 return{lines,width:size.width,height:size.height};
 }finally{await fs.promises.rm(dir,{recursive:true,force:true}).catch(()=>{})}
}
