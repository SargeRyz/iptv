const assert=require('node:assert/strict'),fs=require('node:fs');
const read=f=>fs.readFileSync(f,'utf8');
const status=JSON.parse(read('status.json')),guide=JSON.parse(read('guide.json'));
const catalogue=new Map(read('catalogue.txt').trim().split('\n').map(l=>{const r=l.split('|');return [r[0],r.slice(5)]}));
const {federal,groups,hd,parse,choose}=require('./check.cjs');
const quality=new Map(Object.entries(JSON.parse(read('quality.json'))));
assert.equal(status.minHeight,720);assert.equal(status.minWidth,1280);
assert.equal(quality.size,status.streams);
assert.deepEqual(new Set(quality.keys()),new Set([...catalogue.values()].flat()));
assert.equal([...quality.values()].filter(hd).length,status.passed);
for(const [width,height,eligible] of [[720,576,false],[720,720,false],[1280,719,false],[1280,720,true],[1920,1080,true]]){
 assert.equal(hd({width,height,scan:'progressive',video:'h264',audio:'aac'}),eligible);
}
assert(!hd({width:1920,height:1080,video:'h264',audio:null}));
for(const scan of ['tt','bb','tb','bt','unknown','']){
 assert(!hd({width:1280,height:720,scan,video:'h264',audio:'aac'}));
}
assert(hd({width:1920,height:1080,scan:'tt',video:'h264',audio:'aac'}));
for(const q of quality.values())assert.equal(q.eligible,hd(q));
const expected=choose(parse(read('catalogue.txt'),groups),quality,new Set());
const national=federal.filter(name=>expected.some(c=>c.name===name));
const resolution={};
for(const c of expected){
 const {height}=quality.get(c.primary);
 resolution[height]=(resolution[height]||0)+1;
}
assert.deepEqual(status.resolution,resolution);
assert.equal(status.withBackups,expected.filter(c=>c.alternatives.length).length);
const names=new Set(),urls=new Set(),ids=new Set(),reserve=new Set();
const main=read('playlist.m3u');
assert.equal(main,read('web.m3u').replace(/ x-backup="[^"]*"/g,''));
assert.equal(read('federal.m3u'),main.split('\n').slice(0,1+national.length*2).join('\n')+'\n');
assert.deepEqual([...main.matchAll(/tvg-name="([^"]+)"/g)].slice(0,national.length).map(m=>m[1]),national);
for(const name of ['web.m3u','backup.m3u']){
 const [header,...lines]=read(name).trim().split('\n');
 assert(header.startsWith('#EXTM3U url-tvg="https://iptvx.one/EPG_LITE"'));assert.equal(lines.length%2,0);
 for(let i=0;i<lines.length;i+=2){
  const tag=lines[i],url=lines[i+1];
  const attrs=Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m=>[m[1],m[2]]));
  const title=attrs['tvg-name'];
  assert(tag.startsWith('#EXTINF:-1 '));assert(attrs['tvg-id']&&title&&attrs['group-title']);
  assert(attrs['tvg-logo'].startsWith('https://'));assert(catalogue.get(title)?.includes(url),title);
  const video=quality.get(url);
  assert(hd(video)&&video.height>=720&&video.width>=1280,title+' — нет HD');
  assert.equal(attrs['x-resolution'],video.width+'x'+video.height,title);
  assert(!urls.has(url));urls.add(url);
  if(name==='web.m3u'){
   assert.equal(+attrs['tvg-chno'],1+i/2);
   assert.equal(title,expected[i/2].name);
   assert.equal(video.height,quality.get(expected[i/2].primary).height);
   if(i<national.length*2)assert.equal(attrs['group-title'],'Основные');
   assert(!names.has(title));names.add(title);
   assert(!ids.has(attrs['tvg-id']),title);ids.add(attrs['tvg-id']);
   for(const u of (attrs['x-backup']||'').split('|').filter(Boolean)){assert(catalogue.get(title).includes(u));reserve.add(u)}
  }else assert(reserve.delete(url));
 }
}
assert.equal(reserve.size,0);assert.equal(names.size,expected.length);assert.equal(urls.size,status.passed);assert.equal(urls.size-names.size,status.backupStreams);assert.equal(names.size,status.channels);
const [header,...lines]=main.trim().split('\n');
const nature=[header];
let count=0;
for(const group of ['Природа и наука','Природа и наука • EN']){

 for(let i=0;i<lines.length;i+=2){
  if(lines[i].includes('group-title="'+group+'"'))nature.push(lines[i].replace(/tvg-chno="\d+"/,'tvg-chno="'+(++count)+'"'),lines[i+1]);
 }

}
assert.equal(count,status.nature);assert.equal(national.length,status.federal);
assert.equal(read('nature.m3u'),nature.join('\n')+'\n');
assert(Object.keys(guide).length>10);
new Function(read('lampa.js'));new Function(read('index.html').split('<script>').pop().split('</script>')[0]);
console.log(names.size,'каналов,',urls.size-names.size,'запасных адресов,',Object.keys(guide).length,'программ');
