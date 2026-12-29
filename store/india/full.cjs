const fs=require('fs'),{chromium}=require('playwright'),assert=require('assert')
process.chdir(__dirname)
const img=f=>'data:image/png;base64,'+fs.readFileSync(f).toString('base64')
const titles=[
['Find a room.|Share a ride.','గది వెతకండి.|రైడ్ పంచుకోండి.','कमरा खोजें।|साथ सफ़र करें।'],
['Find a room|near you','మీ దగ్గర్లో|గది వెతకండి','आस-पास|कमरा खोजें'],
['Meet your next|flatmate','మీకు సరిపోయే|రూమ్‌మేట్‌ను కనుగొనండి','अपने लिए|फ़्लैटमेट खोजें'],
['Find or offer|a ride','రైడ్ వెతకండి లేదా|సీటు ఇవ్వండి','राइड खोजें या|सीट ऑफ़र करें'],
['Track your driver|before pickup','డ్రైవర్ ఎక్కడున్నారో|చూడండి','पिकअप से पहले|ड्राइवर की लोकेशन देखें'],
['Share your trip|with family','మీ ప్రయాణాన్ని|ఇంటివాళ్లతో పంచుకోండి','परिवार को भेजें|लाइव ट्रिप लिंक'],
['Check ratings.|Call 112 in India.','రేటింగ్‌లు చూడండి.|112కి కాల్ చేయండి.','रेटिंग देखें।|112 पर कॉल करें।'],
['Join your local|community','స్థానిక గ్రూపుల్లో|చేరండి','अपने इलाके के|ग्रुप से जुड़ें']]
const files=['','webneed_place','webroommate','webride_need','track','share','safety','webcommunity']
const logo=img('../../mobile/assets/fairfares-logo-mobile.png'),city=img('hyderabad.png')
;(async()=>{const b=await chromium.launch()
try{for(const [j,l] of ['en','te','hi'].entries()){
const dir=l+'/final';fs.mkdirSync(dir,{recursive:true})
const page=await b.newPage({viewport:{width:1080,height:1920}}),all=[]
const font=['Helvetica Neue','Telugu Sangam MN','Devanagari Sangam MN'][j]
for(let i=0;i<8;i++){
const [a,z]=titles[i][j].split('|'), pic=i?img('captures/'+files[i]+'.png'):city
const [x,y,w,h]=[[0,0,0,0],[0,690,1200,1450],[48,48,870,1650],[0,650,1200,1660],[0,948,1080,950],[0,780,1080,920],[60,980,960,512],[0,1260,1200,980]][i]
const crop=(url,x,y,w,h,width)=>`<div class="box" style="width:${width}px;height:${width*h/w}px"><img style="position:absolute;left:${-x*width/w}px;top:${-y*width/w}px;width:${(url===pic&&!files[i].startsWith('web')?1080:1200)*width/w}px" src="${url}"></div>`
let body=i?crop(pic,x,y,w,h,[0,948,680,918,964,965,912,966][i]):''
if(i===6)body=crop(img('captures/webroommate.png'),52,850,850,305,914)+body
const cap=[['Flatmates and carpools in one app.','గదులు, రూమ్‌మేట్లు, రైడ్లు ఒకే యాప్‌లో.','कमरे, फ़्लैटमेट और कारपूल एक ही ऐप में।'],null,null,null,['See how close your driver is on the map.','మ్యాప్‌లో డ్రైవర్ స్థానాన్ని చూడండి.','मैप पर देखें कि ड्राइवर कितनी दूर हैं।'],['After boarding, send a live link to someone you trust.','ఎక్కాక లైవ్ ట్రిప్ లింక్ పంపండి.','बैठने के बाद अपने परिवार को लिंक भेजें।'],['Emergency call opens your dialler.','అత్యవసర కాల్ డయలర్‌ను తెరుస్తుంది.','आपके फ़ोन का डायलर खुलेगा।'],['Find people nearby who share your plans.','మీ ప్రాంతంలోని వారితో కనెక్ట్ అవ్వండి.','अपने आस-पास के लोगों से जुड़ें।']][i]
await page.setContent(`<meta charset=utf-8><style>body{margin:0;font-family:"${font}",sans-serif;background:linear-gradient(155deg,#061a31 40%,#093c46);color:white;text-align:center;height:1920px;overflow:hidden}
h1{font-size:${j?100:119}px;letter-spacing:${j?0:-5}px;line-height:${j?1.35:1.04};margin:0 auto;white-space:nowrap;width:max-content}span{color:#56e5ba}
header{height:190px;display:flex;justify-content:center;align-items:center;gap:18px}i{width:18px;height:18px;background:#386075;border-radius:15px}i.on{background:#56e5ba;width:72px}
p{font-size:51px;width:910px;margin:42px auto;line-height:1.35}
.box{position:relative;overflow:hidden;margin:48px auto 0;box-shadow:0 0 0 4px #ffffff55,0 25px 54px #0005;border-radius:54px;background:black}
main{position:absolute;top:${[0,527,496,480,731,728,670,752][i]}px;width:100%}
footer{position:absolute;bottom:0;height:1100px;width:100%;background:linear-gradient(#061a31,transparent 25%),url(${city}) 97% center / auto 100%}
</style>${i?'':'<footer></footer>'}<header>${i?files.map((_,n)=>'<i class="'+(n===i?'on':'')+'"></i>').join(''):'<img width="395" src="'+logo+'">'}</header><h1>${a}<br><span>${z}</span></h1>${cap?'<p>'+cap[j]+'</p>':''}<main>${body}</main>`)
await page.evaluate(async()=>{await document.fonts.ready;let el=document.querySelector('h1');while(el.offsetWidth>975||el.offsetHeight>285)el.style.fontSize=parseInt(getComputedStyle(el).fontSize)-2+'px'})
const path=dir+'/FF-'+l+'-0'+(i+1)+'.png',buf=await page.screenshot({path});assert(buf.length<8388608&&buf.readUInt32BE(16)===1080&&buf.readUInt32BE(20)===1920);all.push(img(path))
}
await page.setViewportSize({width:1312,height:288});await page.setContent('<body style="margin:0;display:flex;gap:2px">'+all.map(src=>'<img width=162 height=288 src="'+src+'">').join(''));await page.screenshot({path:l+'/review.png'})
if(l==='hi'){await page.setViewportSize({width:1024,height:500});await page.setContent(`<style>body{margin:0;background:url(${city}) center/cover;color:white;font: bold 54px "Devanagari Sangam MN";padding:48px 60px;box-sizing:border-box}img{display:block;margin-bottom:26px}span{color:#ffcd75}p{font-size:24px}</style><img width=340 src="${logo}">कमरा खोजें।<br><span>साथ सफ़र करें।</span><p>परिवार को लाइव ट्रिप लिंक भेजें।</p>`);await page.screenshot({path:'hi/feature-hi.png'})}
await page.close()
}}finally{await b.close()}})()
