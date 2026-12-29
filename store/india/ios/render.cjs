const {chromium}=require('playwright'),fs=require('fs'),assert=require('assert')
process.chdir(__dirname)
const img=p=>'data:image/png;base64,'+fs.readFileSync(p).toString('base64')
const lines=[
['Find a room.|Share a ride.','గది వెతకండి.|రైడ్ పంచుకోండి.'],
['Find a room|near you','మీ దగ్గర్లో|గది వెతకండి','Check rent and availability before you message the owner.','అద్దె, గది ఖాళీగా ఉన్న తేదీ చూసి మెసేజ్ చేయండి.'],
['Meet your next|flatmate','మీకు సరిపోయే|రూమ్‌మేట్‌ను వెతకండి','Talk about rent and move-in dates in a private chat.','అద్దె, ఎప్పుడు చేరాలో ప్రైవేట్ చాట్‌లో మాట్లాడుకోండి.'],
['Find a ride|or offer a seat','రైడ్ వెతకండి లేదా|సీటు ఇవ్వండి','Search by route and date or share the ride you already plan to take.','ఎక్కడికి, ఎప్పుడు వెళ్తారో ఎంచుకోండి. మీ వాహనంలో ఖాళీ సీటు ఉంటే రైడ్ ఇవ్వండి.'],
['Track your driver|before pickup','డ్రైవర్ ఎక్కడున్నారో|మ్యాప్‌లో చూడండి','See the latest shared location and estimated pickup time.','డ్రైవర్ చివరిగా షేర్ చేసిన లొకేషన్, పికప్‌కి ఎంత సమయం పడుతుందో చూడండి.'],
['Share your trip|with family','మీ ప్రయాణాన్ని|ఇంటివాళ్లతో పంచుకోండి','Once you’re on board, family can follow your trip with a link.','మీరు ఎక్కాక ఇంటివాళ్లు లింక్‌తో మీ ప్రయాణాన్ని మ్యాప్‌లో చూడొచ్చు.'],
['Emergency calls|during a ride','అత్యవసర సమయంలో|కాల్ చేయండి','Choose your country to open the number in your phone’s dialler.','మీరు ఉన్న దేశాన్ని ఎంచుకుంటే ఫోన్ డయలర్‌లో నంబర్ కనిపిస్తుంది.'],
['Join your local|community','మీ ప్రాంతంలోని|గ్రూపుల్లో చేరండి','Ask neighbours about rooms and rides in your area.','గదులు, రైడ్ల గురించి మీ దగ్గర్లో ఉన్నవారిని అడగండి.']]
;(async()=>{const b=await chromium.launch()
try{for(const [j,l] of ['en','te'].entries()){
const p=await b.newPage({viewport:{width:1206,height:2622}});fs.mkdirSync(l,{recursive:true});let all=[]
for(const [i,r] of lines.entries()){
const [a,z]=r[j].split('|'),shot=img('captures/'+l+(i+1)+'.png')
const h=[910,1600,1600,1200,990,1360,1240,1010][i],w=[1090,1050,1050,1090,1130,1120,1120,1130][i],y=[904,704,704,805,946,763,800,914][i]
await p.setContent(`<meta charset=utf-8><style>
*{box-sizing:border-box}body{margin:0;text-align:center;background:radial-gradient(ellipse at 65% 65%,#0c494a,transparent 64%),#06192e;color:white;font-family:"${j?'Telugu Sangam MN':'Helvetica Neue'}",sans-serif;height:2622px;overflow:hidden}
header{height:260px;display:flex;justify-content:center;align-items:center;gap:20px}i{width:20px;height:20px;border-radius:15px;background:#355570}i.on{background:#52e6bb;width:78px}
h1{font-size:${j?122:145}px;letter-spacing:${j?0:-6}px;line-height:${j?1.33:1.04};font-weight:750;margin:0 auto;width:max-content;white-space:nowrap}span{color:#56e5ba}
main{position:absolute;top:${y}px;left:50%;transform:translateX(-50%);height:${h}px;width:${w}px;background:#070908 url(${shot}) center/100% auto no-repeat;border-radius:68px;box-shadow:0 0 0 4px #ffffff45,0 38px 80px #0007}
p{position:absolute;width:1040px;top:${i===1||i===2?2370:y+h+115}px;left:83px;margin:0;font-size:${j?51:55}px;font-weight:500;line-height:1.36;color:#e3f0f4}
footer{position:absolute;bottom:0;width:100%;height:1100px;background:linear-gradient(#082633,transparent 40%),url(${img('../hyderabad.png')}) 97% center/auto 100%}
</style>${i?'':'<footer></footer>'}<header>${i?lines.map((_,n)=>'<i class="'+(i===n?'on':'')+'"></i>').join(''):'<img width=460 src="'+img('../../../mobile/assets/fairfares-logo-mobile.png')+'">'}</header><h1>${a}<br><span>${z}</span></h1><main></main>${i?'<p>'+r[j+2]+'</p>':''}`)
await p.evaluate(async()=>{await document.fonts.ready;let e=document.querySelector('h1');while(e.offsetWidth>1100||e.offsetHeight>373)e.style.fontSize=parseInt(getComputedStyle(e).fontSize)-2+'px';let t=document.querySelector('p');while(t&&t.getBoundingClientRect().bottom>2560)t.style.fontSize=parseInt(getComputedStyle(t).fontSize)-1+'px'})
const path=l+'/0'+(i+1)+'-'+l+'.png',buf=await p.screenshot({path});assert(buf.length<1e7&&buf[25]===2&&buf.readUInt32BE(16)===1206&&buf.readUInt32BE(20)===2622);all.push(img(path))
}
await p.setViewportSize({width:1360,height:370});await p.setContent('<body style="display:flex;margin:0">'+all.map(src=>'<img width=170 height=370 src="'+src+'">').join(''));await p.screenshot({path:l+'-review.png'});await p.close()
}}finally{await b.close()}})()
