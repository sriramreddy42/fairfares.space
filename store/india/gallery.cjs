const { chromium } = require('playwright')
const fs = require('node:fs')
const assert = require('node:assert/strict')
process.chdir(__dirname)
const img = f => 'data:image/png;base64,'+fs.readFileSync(f).toString('base64')
const asset = f => img('../../mobile/assets/'+f+'.png')
const panels = [
 ['1-track','Track your driver|before pickup','డ్రైవర్ ఎక్కడున్నారో|చూడండి','See how close your driver is on the live map.','మ్యాప్‌లో డ్రైవర్ స్థానాన్ని, పికప్ సమయాన్ని చూడండి.'],
 ['2-share','Share your trip|with family','మీ ప్రయాణాన్ని|ఇంటివాళ్లతో పంచుకోండి','After boarding, share a link so family can follow your trip live.','ఎక్కాక లైవ్ ట్రిప్ లింక్ పంపండి.'],
 ['3-destination','See your route|as you ride','మీ గమ్యం వరకు|రైడ్‌ను గమనించండి','See where you are and open the route for a closer look.','దారి వివరాల కోసం మ్యాప్ తెరవండి.'],
 ['4-safety','Quick access to|emergency calls','అత్యవసర సమయంలో|112కి కాల్ చేయండి','In India, tap 112 to open your phone’s dialler.','డయలర్ తెరవడానికి భారతదేశం · 112 నొక్కండి.'],
 ['5-cancel','Plans changed?|Let them know','ప్లాన్ మారిందా?|ముందే చెప్పండి','If you can, cancel at least an hour before pickup.','వీలైతే పికప్‌కు గంట ముందే రద్దు చేయండి.']
]
const city=img('hyderabad.png'), logo=asset('fairfares-logo-mobile')
;(async()=>{
 const browser=await chromium.launch()
 try{
 const page=await browser.newPage({viewport:{width:1080,height:1920}})
 for(const lang of ['en','te']){
 const te=lang==='te', dir=lang+'/storefront'
 fs.mkdirSync(dir,{recursive:true})
 const files=[]
 for(const [name,en,t,caption,local] of panels){
 const [first,last]=(te?t:en).split('|')
 const file=name.slice(2)
 const map=['track','destination'].includes(file)
 const firstCard=file==='track'
 const art={share:'icons8-roommates',destination:'carpool-reference/step-map-pin-transparent',safety:'',cancel:''}[file]
 const icon=art?'<img src="'+asset(art)+'">':file==='safety'?'<svg viewBox="0 0 100 100"><path fill="#08735b" d="M21 7 Q27 4 31 10 L41 31 Q43 36 38 41 L31 48 Q36 61 53 69 L60 62 Q64 58 70 60 L90 69 Q96 72 93 80 Q89 96 72 94 Q22 83 7 31 Q3 13 21 7"/></svg>':'<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="43" stroke="#08735b" stroke-width="7" fill="white"/><path d="M50 22V50L70 61" fill="none" stroke="#08735b" stroke-width="8" stroke-linecap="round"/></svg>'
 await page.setContent(`<!doctype html><html lang="${lang}"><meta charset=utf-8><style>
 body{margin:0;color:#fff;background:#061c33;text-align:center;font-family:${te?'"Telugu Sangam MN"':'"Helvetica Neue"'},Arial,sans-serif}
 header{height:252px;display:grid;place-items:center}
 .brand{width:365px}
 .badge{width:152px;height:152px;background:#ecfff8;border-radius:50%;display:grid;place-items:center}
 .badge img,.badge svg{width:106px;height:106px;object-fit:contain}
 h1{font-size:${te?92:120}px;letter-spacing:${te?0:-5}px;line-height:${te?1.28:1.02};margin:0 auto;width:max-content;font-weight:700;white-space:nowrap}
 span{color:#53e4b6}
 p{position:absolute;top:555px;left:90px;width:900px;font-size:49px;line-height:1.24;margin:0;color:#e4f0fa}
 footer{position:absolute;inset:1300px 0 0;background:${firstCard?'linear-gradient(#061c33,transparent 50%),url('+city+') 84% center / 155% auto':'#0d4650'};border-radius:${firstCard?'0':'50% 50% 0 0'}}
 article{position:absolute;top:785px;left:55px;width:936px;height:1450px;background:black;border:17px solid #111820;border-radius:103px;overflow:hidden;box-shadow:0 0 0 5px #b7cbd1,0 22px 70px #00132788}
 article img{width:100%;transform:translateY(-592px)}
 ${firstCard?'article{height:860px;top:730px;border-radius:64px;border-width:8px;left:64px}article img{transform:translateY(-799px)}footer{top:1420px}':''}
 </style><footer></footer><header>${firstCard?'<img class="brand" src="'+logo+'">':'<div class="badge">'+icon+'</div>'}</header>
 <h1>${first}<br><span>${last}</span></h1><p>${te?local:caption}</p>
 <article><img src="${img('captures/'+file+'.png')}"></article></html>`)
 await page.evaluate(async()=>{await document.fonts.ready;for(const el of document.querySelectorAll('h1,p'))while((el.offsetWidth>960||el.offsetHeight>(el.tagName==='P'?145:270))&&parseInt(getComputedStyle(el).fontSize)>38)el.style.fontSize=parseInt(getComputedStyle(el).fontSize)-2+'px'})
 const path=dir+'/'+name+'.png'
 const buf=await page.screenshot({path})
 assert(buf.length<8*1024*1024&&buf.readUInt32BE(16)===1080&&buf.readUInt32BE(20)===1920)
 files.push(img(path))
 }
 const sheet=await browser.newPage({viewport:{width:1144,height:416}})
 await sheet.setContent('<body style="margin:16px;background:#eee;display:flex;gap:8px">'+files.map(src=>'<img style="border-radius:12px;width:216px;height:384px" src="'+src+'">').join(''))
 await sheet.screenshot({path:lang+'/storefront-preview.png'})
 await sheet.close()
 }
 }finally{await browser.close()}
})()
