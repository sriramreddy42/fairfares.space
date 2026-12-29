// Run with node store/india/apple-header.cjs using the repository's Playwright installation.
const {chromium} = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const logo = "data:image/png;base64,"+fs.readFileSync(path.join(__dirname,"../../mobile/assets/fairfares-logo-mobile.png")).toString("base64");
const city = "data:image/png;base64,"+fs.readFileSync(path.join(__dirname,"hyderabad.png")).toString("base64");
(async()=>{
 const browser=await chromium.launch();
 try {
 const page=await browser.newPage({viewport:{width:1920,height:823},deviceScaleFactor:2});
 for(const lang of ["en","te"]){
 const dir=path.join(__dirname,lang);
 const a=require(dir+"/listing.json");
 const description=fs.readFileSync(dir+"/description.txt","utf8");
 for(const [k,max] of Object.entries({name:30,appleSubtitle:30,playShort:80,applePromo:170,releaseNotes:500})){
   assert(a[k].length<=max,k);
 }
 assert(Buffer.byteLength(a.appleKeywords)<=100);
 assert(description.length<=4000);
 const te=lang==="te";
 await page.setContent(`<!doctype html><html lang="${lang}"><meta charset="utf-8"><style>
 body{margin:0;width:1920px;height:823px;background:#071b33 url("${city}") center / cover no-repeat;color:#fff;font-family:${te?'"Telugu Sangam MN","Telugu MN"':'"Helvetica Neue",Arial,sans-serif'}}
 main{position:absolute;left:120px;top:78px;transform:scale(1.62);transform-origin:top left}
 img{width:340px;height:auto;display:block}
 h1{font-size:${te?48:62}px;line-height:${te?1.43:1.08};margin:30px 0 0;letter-spacing:${te?0:-2.5}px;font-weight:750}
 span{color:#ffcd75}
 p{font-weight:500;margin:24px 0 0;font-size:${te?22:24}px;line-height:1.4;letter-spacing:${te?0:-0.4}px;color:#f6faff}
 </style><main><img alt="FairFares" src="${logo}"><h1>${te?"గది వెతకండి.<br><span>రైడ్ పంచుకోండి.</span>":"Find a room.<br><span>Share a ride.</span>"}</h1>
 <p>${te?"లైవ్ ట్రిప్ లింక్ ఇంటివాళ్లకు పంపండి":"Let family follow your trip live."}</p></main></html>`);
 await page.evaluate(()=>document.fonts.ready);
 const bounds=await page.locator("main").boundingBox();
 assert(bounds.y+bounds.height<800 && bounds.x+bounds.width<980,JSON.stringify(bounds));
 await page.screenshot({path:dir+"/apple-header.png"});
 }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
