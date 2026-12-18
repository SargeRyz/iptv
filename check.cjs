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
  return {name,group:groups[g],epg,cid,logo:logo.replace(/^~/,'https://ngrch.github.io/iptv/logos/'),urls};
 });
 if(new Set(items.map(c=>normal(c.name))).size!==items.length)throw Error('Повтор канала');
 return items;
}
const federal=['Россия 1','НТВ','Домашний','Первый канал','Матч ТВ','Пятый канал','Россия К','Россия 24','Карусель','ОТР','ТВ Центр','РЕН ТВ','Спас','СТС','ТВ-3','Пятница!','Звезда','Мир','ТНТ','МУЗ-ТВ'];
function ordered(rows){
 const rank=c=>federal.includes(c.name)?federal.indexOf(c.name):federal.length+(c.group==='Основные'?0:1);
 return rows.sort((a,b)=>rank(a)-rank(b));
}
const minWidth=1280,minHeight=720;
function meetsMinimum(record){
 return record && Number.isInteger(record.height) && record.height>=minHeight &&
  Number.isInteger(record.width) && record.width>=minWidth &&
  (record.height>=1080 || record.scan==='progressive');
}
function hd(record){
 return meetsMinimum(record) && !!record.video && !!record.audio && !record.error;
}
function choose(items,quality,previous){
 const published=[];
 for(const c of items){
  const confirmed=c.urls.filter(u=>hd(quality.get(u)));
  if(!confirmed.length)continue;
  confirmed.sort((a,b)=>quality.get(b).height-quality.get(a).height ||
   Number(b.startsWith('https:'))-Number(a.startsWith('https:')) || Number(previous.has(b))-Number(previous.has(a)));
  const [primary,...alternatives]=confirmed;
  published.push({...c,primary,alternatives,quality});
 }
 return ordered(published);
}
function playlist(channels,backup=false){
 const lines=['#EXTM3U url-tvg="'+EPG+'" x-tvg-url="'+EPG+'"'];
 channels.forEach((c,i)=>{
  const sources=backup?c.alternatives:[c.primary];
  sources.forEach((url,j)=>{
   const info=c.quality.get(url);
   if(!hd(info))throw Error("Нет подтверждения HD для "+c.name);
   const label=c.name+(backup?' • резерв '+(j+1):'');
   const alt=backup?'':' x-backup="'+c.alternatives.join('|')+'"';
   lines.push('#EXTINF:-1 tvg-chno="'+(i+1)+'" x-resolution="'+info.width+'x'+info.height+'" tvg-id="'+clean(c.epg||('efir-'+normal(c.name)))+'" tvg-name="'+clean(c.name)+'" tvg-logo="'+clean(c.logo)+'" group-title="'+clean(c.group)+'"'+alt+','+clean(label),url);
  });
 });
 return lines.join('\n')+'\n';
}
function writePlaylists(rows){
 const national=rows.filter(c=>federal.includes(c.name));
 const web=playlist(rows),main=web.replace(/ x-backup="[^"]*"/g,'');
 put('web.m3u',web);
 put('playlist.m3u',main);
 put('federal.m3u',main.split('\n').slice(0,1+2*national.length).join('\n')+'\n');
 const nature=[groups[15],groups[16]].flatMap(group=>rows.filter(c=>c.group===group));
 put('nature.m3u',playlist(nature).replace(/ x-backup="[^"]*"/g,''));
 put('backup.m3u',playlist(rows,true));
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
  let [xml]=local?[fs.readFileSync(process.env.EPG_FILE||'../epg.gz')]:await request(EPG,70000000);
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
const combine=process.argv.includes('--combine');
function readMeasurements(files,entries){
 const owners=new Map(entries.flatMap(c=>c.urls.map(u=>[u,c.name])));
 const measurements=new Map();
 for(const file of files){
  for(const line of fs.readFileSync(file,'utf8').split(/\r?\n/).filter(Boolean)){
   const {url,name,...record}=JSON.parse(line);
   if(owners.get(url)!==name)throw Error('Источник отсутствует в каталоге');
   const last=measurements.get(url);
   if(!last||!record.error)measurements.set(url,record);
  }
 }
 if(measurements.size!==owners.size)throw Error('Проверены не все источники');
 return measurements;
}
async function main(){
 const entries=parse(catalogue,groups);
 const old=fs.readFileSync('web.m3u','utf8').trim().split(/\r?\n/);
 const permitted=new Set(entries.flatMap(c=>c.urls));
 const prev=new Set(old.filter(l=>/^https?:\/\//.test(l)));

 const existing=new Map();
 old.forEach((s,i)=>{if(s.startsWith('#EXTINF:'))existing.set(old[i+1],s)});
 const quality=readMeasurements(process.argv.slice(2).filter(s=>!s.startsWith('--')),entries);
 const lastReport=JSON.parse(fs.readFileSync('status.json','utf8'));
 if(combine){
  const age=Date.now()-Date.parse(lastReport.checked);
  if(!local||lastReport.source!=='GitHub Actions'||!(age>=0&&age<3600000))throw Error('Нужны свежие результаты с GitHub');
  const remote=JSON.parse(fs.readFileSync('quality.json','utf8'));
  for(const [url,measured] of quality){
   const other=remote[url];
   if(!other)throw Error('Состав каталога изменился');
   // Prefer the later server measurement when both nodes decoded the URL.
   if(!other.error||measured.error)quality.set(url,other);
  }
 }
 const rows=choose(entries,quality,prev);
 if(rows.length<10||lastReport.minHeight===minHeight&&rows.length<prev.size/2)
  throw Error('Недостаточно подтверждений HD. Проверьте работу узла проверки.');
 const matched=await metadata(entries);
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
 const passed=[...quality.values()].filter(hd).length;
 const withBackups=rows.filter(c=>c.alternatives.length).length;
 const excluded=entries.filter(c=>!rows.some(r=>r.name===c.name));
 const below=c=>c.urls.some(u=>{
  const q=quality.get(u);
  return !!q.video && !meetsMinimum(q);
 });
 const report={
  source:combine?'Mac + GitHub Actions':local?'local':'GitHub Actions',checked:new Date().toISOString(),minWidth,minHeight,
  channels:rows.length,available:rows.length,streams:permitted.size,passed,withBackups,
  backupStreams:passed-rows.length,logos,matchedInCatalogue:matched,
  federal:rows.filter(c=>federal.includes(c.name)).length,
  nature:rows.filter(c=>[groups[15],groups[16]].includes(c.group)).length,
  resolution:{},belowMinimum:excluded.filter(below).map(c=>c.name),
  unconfirmed:excluded.filter(c=>!below(c)).map(c=>c.name)
 };
 for(const row of rows){
  const h=quality.get(row.primary).height;
  report.resolution[h]=(report.resolution[h]||0)+1;
 }
 put('quality.json',JSON.stringify(Object.fromEntries([...permitted].map(u=>[u,{...quality.get(u),eligible:hd(quality.get(u))}])),null,2)+'\n');
 if(fs.existsSync('.guide.xml')){
  const result=require('node:child_process').spawnSync('python3',['guide.py'],{input:JSON.stringify(rows.map(c=>c.epg).filter(Boolean)),encoding:'utf8'});
  if(result.status===0)report.guide=Number(result.stdout);else console.warn('XMLTV:',result.stderr.slice(0,200));
  fs.unlinkSync('.guide.xml');
 }
 writePlaylists(rows);
 put('status.json',JSON.stringify(report,null,2)+'\n');
 console.log('Каналов HD:',rows.length,'включая Full HD и выше:',rows.filter(c=>quality.get(c.primary).height>=1080).length);
 if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
  '## Эфир HD\nПроверено '+permitted.size+' источников. В списке '+rows.length+' каналов от 1280×720 и '+report.backupStreams+' резервных ссылок.\n');
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1});
module.exports={federal,groups,choose,playlist,hd,parse,readMeasurements};
