const groups=["Основные","Новости","Кино и сериалы","Детям","Познавательные и шоу","Спорт","Музыка","Города и регионы","Беларусь","Казахстан","Другие страны","Музыка мира","Мир • Спорт","Мир • Познавательные","Мир • Новости","Природа и наука","Природа и наука • EN"];
// Only these public IPTV origins are allowed to use plain HTTP.
const httpOrigins=new Set(['http://178.134.1.158:8081', 'http://185.23.80.23:8080', 'http://23.237.104.106:8080', 'http://23.237.104.27:8080', 'http://85.237.89.70:9590', 'http://edge01.cdn.omxx.net', 'http://vod.tuva.ru']);
function streamURL(value){
 try{
  const u=new URL(value);
  return !u.username && !u.password && (httpOrigins.has(u.origin)||
   (u.protocol==='https:'&&/\.[a-z]{2,}$/i.test(u.hostname)));
 }catch{return false}
}
const catalogue=require('node:fs').readFileSync('catalogue.txt','utf8');
const RAW='https://raw.githubusercontent.com/SargeRyz/iptv/main/';
const EPG='https://iptvx.one/EPG_LITE';
const clean=s=>String(s||'').replace(/["\r\n<>]/g,'').trim();
const normal=s=>clean(s).toLowerCase().replace(/ё/g,'е').replace(/[^а-яa-z0-9+]/g,'');
function parse(data,groups){
 const items=data.trim().split('\n').map((line,i)=>{
  const [name,g,epg,cid,logo,...urls]=line.split('|');
  if(!name||!groups[g]||!urls.length||urls.some(u=>!streamURL(u)||!/^https?:\/\/[a-z0-9.-]+(:\d+)?\/[^"\s?#]+\.m3u8$/i.test(u)))throw Error('Некорректная запись '+(i+1));
  return {name,group:groups[g],epg,cid,logo:logo.replace(/^~/,'https://ngrch.github.io/iptv/logos/'),urls,base:i<72};
 });
 if(new Set(items.map(c=>normal(c.name))).size!==items.length)throw Error('Повтор канала');
 return items;
}
const federal=['Россия 1','НТВ','Домашний','Первый канал','Матч ТВ','Пятый канал','Россия К','Россия 24','Карусель','ОТР','ТВ Центр','РЕН ТВ','Спас','СТС','ТВ-3','Пятница!','Звезда','Мир','ТНТ','МУЗ-ТВ'];
function ordered(rows){
 const rank=c=>federal.includes(c.name)?federal.indexOf(c.name):federal.length+(c.group==='Основные'?0:1);
 return rows.sort((a,b)=>rank(a)-rank(b));
}
function choose(items,ok,previous,existingTags){
 const published=[];
 for(const c of items){
  const confirmed=c.urls.filter(u=>ok.has(u));
  const old=c.urls.find(u=>previous.has(u));
  if(!confirmed.length&&!old&&!c.base)continue;
  const secure=confirmed.find(u=>u.startsWith('https://'));
  const primary=(ok.has(old)&&old.startsWith('https://')&&old)||secure||(ok.has(old)&&old)||confirmed[0]||old||c.urls[0];
  const saved=existingTags.get(old)?.match(/x-backup="([^"]*)"/)?.[1]?.split('|')||[];
  const alternatives=c.urls.filter(u=>u!==primary&&(ok.has(u)||saved.includes(u)||u===old)).sort((a,b)=>Number(ok.has(b))-Number(ok.has(a)));
  published.push({...c,primary,alternatives,verified:ok.has(primary)});
 }
 return ordered(published);
}
function playlist(channels,backup=false){
 const lines=['#EXTM3U url-tvg="'+EPG+'" x-tvg-url="'+EPG+'"'];
 channels.forEach((c,i)=>{
  const sources=backup?c.alternatives:[c.primary];
  sources.forEach((url,j)=>{
   const label=c.name+(backup?' • резерв '+(j+1):'');
   const alt=backup?'':' x-backup="'+c.alternatives.join('|')+'"';
   lines.push('#EXTINF:-1 tvg-chno="'+(i+1)+'" tvg-id="'+clean(c.epg||('efir-'+normal(c.name)))+'" tvg-name="'+clean(c.name)+'" tvg-logo="'+clean(c.logo)+'" group-title="'+clean(c.group)+'"'+alt+','+clean(label),url);
  });
 });
 return lines.join('\n')+'\n';
}
function writePlaylists(rows){
 if(!federal.every((name,i)=>rows[i]?.name===name))throw Error('Неполный список федеральных каналов');
 const web=playlist(rows),main=web.replace(/ x-backup="[^"]*"/g,'');
 put('web.m3u',web);
 put('playlist.m3u',main);
 put('federal.m3u',main.split('\n').slice(0,1+2*federal.length).join('\n')+'\n');
 const nature=[groups[15],groups[16]].flatMap(group=>rows.filter(c=>c.group===group));
 put('nature.m3u',playlist(nature).replace(/ x-backup="[^"]*"/g,''));
 put('backup.m3u',playlist(rows,true));
}
function mediaBytes(bytes){
 for(let i=0;i<188 && i+376<bytes.length;i++)
  if(bytes[i]===71&&bytes[i+188]===71&&bytes[i+376]===71)return true;
 return bytes.length>=512&&['moof','styp','ftyp','sidx','mdat','emsg'].includes(String.fromCharCode(...bytes.slice(4,8)));
}
async function test(url,get,resolve,depth=0){
 if(depth>3)return false;
 const [body,final]=await get(url,1024*1024);
 const lines=body.toString('utf8').trim().split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 if(lines[0]!=='#EXTM3U'||lines.includes('#EXT-X-ENDLIST')||lines.some(x=>x.startsWith('#EXT-X-KEY')&&!x.includes('METHOD=NONE')))return false;
 const variants=[],parts=[];
 for(let i=0;i<lines.length;i++){
  if(lines[i].startsWith('#EXT-X-STREAM-INF:')&&lines[i+1]&&!lines[i+1].startsWith('#'))variants.push(lines[i+1]);
  if(lines[i].startsWith('#EXTINF:')){
   const part=lines.slice(i+1).find(x=>!x.startsWith('#'));if(part)parts.push(part);
  }
 }
 if(variants.length){
  for(const v of variants.slice(0,2)){
   try{if(await test(resolve(v,final),get,resolve,depth+1))return true}catch{}
  }
  return false;
 }
 if(!parts.length)return false;
 const [chunk]=await get(resolve(parts[Math.max(parts.length-2,0)],final),32768,true);
 return mediaBytes(chunk);
}
const fs=require('node:fs'),https=require('node:https'),dns=require('node:dns'),zlib=require('node:zlib');
const put=(p,s)=>fs.writeFileSync(p,s);
const resolve=(s,b)=>new URL(s,b).href;
function lookup(host,options,done){
 dns.lookup(host,{family:4,all:true},(error,list)=>{
  if(error)return done(error);
  const a=list.find(r=>! /^(0|10|127|224|2[3-5]\d|22[5-9]|169\.254|172\.(1[6-9]|2\d|3[01])|192\.(168|0)|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])|198\.(18|19))\./.test(r.address));
  if(!a)return done(Error('нет публичного адреса'));
  if(options.all)done(null,[a]);else done(null,a.address,4);
 });
}
async function request(url,limit,part=false,depth=0){
 const target=new URL(url);
 if(depth>4||!streamURL(url))throw Error('Недопустимый адрес');
 const headers={'User-Agent':'IPTV-Check/1.0 (+https://github.com/SargeRyz/iptv)','Accept-Encoding':'identity'};
 if(part)headers.Range='bytes=0-32767';
 return new Promise((accept,reject)=>{
  const transport=target.protocol==='http:'?require('node:http'):https;
  const req=transport.get(target,{headers,lookup,agent:false,signal:AbortSignal.timeout(limit>2000000?45000:10000)},res=>{
   if([301,302,303,307,308].includes(res.statusCode)&&res.headers.location){
    res.destroy();
    try{accept(request(resolve(res.headers.location,url),limit,part,depth+1))}catch(e){reject(e)}
    return;
   }
   if(![200,206].includes(res.statusCode)){res.destroy();return reject(Error('HTTP '+res.statusCode))}
   const chunks=[];let total=0;
   res.on('data',data=>{
    chunks.push(data);total+=data.length;
    if(total>=limit&&part){accept([Buffer.concat(chunks).subarray(0,limit),url]);res.destroy()}
    else if(total>limit){reject(Error('Размер ответа'));res.destroy()}
   });
   res.on('end',()=>accept([Buffer.concat(chunks),url]));
   res.on('error',reject);res.on('aborted',()=>reject(Error('Поток прерван')));
  });
  req.on('error',reject);
 });
}
async function metadata(items){
 const icons=new Map();
 try{
  const [b]=local?[fs.readFileSync('../logos.json')]:await request('https://iptv-org.github.io/api/logos.json',50000000);
  for(const entry of JSON.parse(b)){
   if(entry.in_use&&!icons.has(entry.channel)&&/^https:\/\/[^"\s<>]+$/.test(entry.url))icons.set(entry.channel,entry.url);
  }
 }catch(e){console.warn('Каталог логотипов',e.message)}
 let guide=[];
 try{
  let [xml]=local?[fs.readFileSync('../epg.gz')]:await request(EPG,70000000);
  if(xml[0]===31&&xml[1]===139)xml=zlib.gunzipSync(xml,{maxOutputLength:360000000});
  const result=require('node:child_process').spawnSync('python3',['-c',
   'import json,sys,xml.etree.ElementTree as ET\nrows=[]\nfor _,el in ET.iterparse(sys.stdin.buffer):\n if el.tag=="programme": break\n if el.tag=="channel":\n  rows.append([el.get("id"),[x.text for x in el.findall("display-name")],next((x.get("src","") for x in el.findall("icon")),"")])\n  el.clear()\nprint(json.dumps(rows))'
  ],{input:xml,maxBuffer:16000000});
  if(result.status!==0)throw Error('Ошибка XMLTV');
  guide=JSON.parse(result.stdout);if(guide.length>100)fs.writeFileSync('.guide.xml',xml);
 }catch(e){console.warn('Телепрограмма',e.message)}
 const names=new Map(),ids=new Map();
 for(const [id,labels,icon] of guide){
  if(!id||!/^[-a-zA-Z0-9._+]+$/.test(id))continue;
  ids.set(id,icon);
  for(const label of labels){
   const key=normal(label);
   if(key)names.set(key,names.has(key)&&names.get(key)!==id?null:id);
  }
 }
 let count=0;
 for(const c of items){
  const ref=c.name==='Пёс'?null:ids.has(c.epg)?c.epg:names.get(normal(c.name));
  if(ref){c.epg=ref;count++}
  const img=ids.get(ref);
  c.logo=c.logo||(/^https:\/\/[^"\s<>]+$/.test(img||'')?img:'')||icons.get(c.cid)||'';
 }
 return count;
}
function fallback(c){
 const key=Buffer.from(c.name).toString('hex');
 const label=clean(c.name).split(/\s+/).slice(0,3).map(w=>w[0]).join('').replace(/&/g,'&amp;');
 const file='badges/'+key+'.svg';
 put(file,'<svg xmlns="http://www.w3.org/2000/svg" width="144" height="96"><rect width="100%" height="100%" fill="#202830"/><text x="72" y="61" fill="#bcf46f" text-anchor="middle" font-family="sans-serif" font-weight="bold" font-size="36">'+label+'</text></svg>\n');
 return 'https://sargeryz.github.io/iptv/'+file;
}
const local=process.argv.includes('--local');
async function main(){
 const entries=parse(catalogue,groups);
 const old=fs.readFileSync('web.m3u','utf8').trim().split(/\r?\n/);
 const permitted=new Set(entries.flatMap(c=>c.urls));
 const prev=new Set(old.filter(l=>/^https?:\/\//.test(l)));
 if(prev.size<72||[...prev].some(u=>!permitted.has(u)))throw Error('Проверьте изменения списка вручную. Исходный файл сохранён.');
 const existing=new Map();
 old.forEach((s,i)=>{if(s.startsWith('#EXTINF:'))existing.set(old[i+1],s)});
 const tasks=[...permitted],ok=new Set(),busy=new Map();
 const meta=metadata(entries);
 async function worker(){
  while(tasks.length){
   const i=tasks.findIndex(v=>(busy.get(new URL(v).hostname)||0)<3);
   if(i<0)break;
   const u=tasks.splice(i,1)[0],host=new URL(u).hostname;
   busy.set(host,(busy.get(host)||0)+1);
   try{if(await test(u,request,resolve))ok.add(u)}catch{}finally{busy.set(host,busy.get(host)-1)}
  }
 }
 if(local){
  for(const name of ['safari','confirmed'])for(const url of fs.readFileSync('../'+name+'.txt','utf8').trim().split('\n'))if(permitted.has(url))ok.add(url);
 }else await Promise.all(Array.from({length:14},worker));
 const matched=await meta;
 const rows=choose(entries,ok,prev,existing);
 if(ok.size<10||rows.length<prev.size)throw Error('Слишком мало подтверждений. Публикация отменена.');
 fs.mkdirSync('badges',{recursive:true});
 let logos=0;
 for(const c of rows){
  const tag=existing.get(c.urls.find(u=>existing.has(u)))||'';
  const last=tag.match(/tvg-logo="(https:\/\/[^"\s]+)"/)?.[1];
  if(!c.logo&&last&&!last.startsWith(RAW+'badges/'))c.logo=last;
  if(c.logo==='https://samaragis.ru/wp-includes/images/logo.png'||c.logo.includes('/iptv/badges/'))c.logo='';
  if(c.logo)logos++;else c.logo=fallback(c);
  if(!c.epg&&tag.includes(' x-backup='))c.epg=tag.match(/tvg-id="([^"]+)"/)?.[1]||'';
 }
 const report={source:local?'local':'GitHub Actions',withBackups:rows.filter(c=>c.alternatives.length).length,checked:new Date().toISOString(),channels:rows.length,available:rows.filter(c=>c.verified).length,streams:permitted.size,passed:ok.size,logos,matchedInCatalogue:matched,
  reserves:rows.filter(c=>c.alternatives.some(u=>ok.has(u))).length,
  unconfirmed:rows.filter(c=>!c.verified).map(c=>c.name),
  rejected:entries.filter(c=>!rows.some(r=>r.name===c.name)).map(c=>c.name)};
 if(fs.existsSync('.guide.xml')){
  const result=require('node:child_process').spawnSync('python3',['guide.py'],{input:JSON.stringify(rows.map(c=>c.epg).filter(Boolean)),encoding:'utf8'});
  if(result.status===0)report.guide=Number(result.stdout);else console.warn('XMLTV:',result.stderr.slice(0,200));
  fs.unlinkSync('.guide.xml');
 }
 writePlaylists(rows);
 put('status.json',JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify(report));
 if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
  '## Эфир\nВ списке '+rows.length+' каналов. С узла проверки доступно '+report.available+'. У '+report.reserves+' каналов ответил дополнительный источник. Логотипов в каталогах '+logos+'.\n');
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
