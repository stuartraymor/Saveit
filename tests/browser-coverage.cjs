// node tests/browser-coverage.cjs <served harness URL> <output directory>
// Counts V8 function ranges, including anonymous callbacks. Execution is not an assertion.
const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path');
(async()=>{
  const [url,dest]=process.argv.slice(2);
  fs.mkdirSync(dest,{recursive:true});
  const browser=await chromium.launch({headless:true,executablePath:process.env.SAVEIT_BROWSER_PATH,
    args:['--autoplay-policy=no-user-gesture-required']});
  try{
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.coverage.startJSCoverage({resetOnNavigation:false});
    await page.goto(url);
    await page.waitForFunction(()=>window.QA && document.body.dataset.catalogCount);
    const result=await page.evaluate(()=>QA.runAll());
    const scripts=await page.coverage.stopJSCoverage();
    const functions=[];
    for(const script of scripts){
      if(!script.url.startsWith(new URL(url).origin+'/'))continue;
      const name=new URL(script.url).pathname.slice(1)||'index.html';
      if(/^(ui-tests|harness-helpers|pptxgen.bundle)\.js$|^third-party\//.test(name))continue;
      for(const fn of script.functions){
        const {startOffset,endOffset,count}=fn.ranges[0];
        functions.push({file:name,script:script.scriptId,startOffset,endOffset,
          name:fn.functionName||'(anonymous)',calls:count});
      }
    }
    const totals={ranges:functions.length,executed:functions.filter(f=>f.calls).length,passed:result.passed,failed:result.failed,errors};
    fs.writeFileSync(path.join(dest,'browser-functions.json'),JSON.stringify({totals,result,functions},null,2));
    console.log(totals);
    if(!functions.length||errors.length||result.failed)process.exitCode=1;
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
