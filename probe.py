"""Measure live HLS video using a recent segment, never the channel label."""
import argparse, concurrent.futures, gzip, io, ipaddress, json, os, re, socket, subprocess, tempfile
from functools import lru_cache
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from collections import defaultdict, deque

@lru_cache(maxsize=1024)
def addresses(host):
    return [r[4][0] for r in socket.getaddrinfo(host,None,socket.AF_INET,socket.SOCK_STREAM)
            if ipaddress.ip_address(r[4][0]).is_global]

def fetch(url, media=False, byte_range=''):
    for _ in range(5):
        p=urlsplit(url)
        if p.scheme not in ('http','https') or not p.hostname or p.username or p.password or '\\' in url or any(ord(c)<32 for c in url):
            raise ValueError('bad URL')
        host=p.hostname
        port=p.port or (443 if p.scheme=='https' else 80)
        if not re.fullmatch(r'[a-z0-9.-]+',host) or host.endswith(('.internal','.local','.lan','.home')):
            raise ValueError('host')
        cmd=['curl','--disable','--globoff','-sS','--proto','=http,https','--connect-timeout','6','--max-time','15','-A','IPTV-Check/2.0 (+https://github.com/SargeRyz/iptv)']
        if os.environ.get('GITHUB_ACTIONS') or not os.environ.get('IPTV_LOCAL_PROXY'):
            public=addresses(host)
            if not public: raise ValueError('nonpublic')
            cmd+=['--resolve',f'{host}:{port}:{public[0]}']
        else:
            try: addr=ipaddress.ip_address(host)
            except ValueError: addr=None
            if addr and not addr.is_global: raise ValueError('nonpublic')
        if media:cmd+=['-r',byte_range or '0-1572863']
        with tempfile.NamedTemporaryFile() as headers:
            with subprocess.Popen(cmd+['-D',headers.name,'--',url],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL) as task:
                data=task.stdout.read(1572864 if media else 1048576)
                if task.poll() is None and len(data)>=(1572864 if media else 1048576):task.terminate()
                task.wait(timeout=4)
            headers.seek(0)
            hd=headers.read(65536).decode('latin1')
        statuses=re.findall(r'^HTTP/\S+ (\d+)',hd,re.M)
        code=int(statuses[-1]) if statuses else 0
        if code in [301,302,303,307,308]:
            location=re.search(r'^location:\s*([^\r\n]+)',hd,re.I|re.M)
            if not location:raise ValueError('redirect')
            url=urljoin(url,location[1].strip())
            continue
        if code not in (200,206):raise ValueError('HTTP '+str(code) if code else 'connection failed')
        if not data:raise ValueError('empty response')
        if not media and data.startswith(b'\x1f\x8b'):
            # Some CDNs send gzipped HLS manifests even without Accept-Encoding.
            with gzip.GzipFile(fileobj=io.BytesIO(data)) as archive:
                data=archive.read(1048577)
            if len(data)>1048576:raise ValueError('large manifest')
        return data,url
    raise ValueError('redirects')

def attr(line,key):
    m=re.search(r'(?:^|[:,])'+key+r'=(?:"([^"]+)"|([^,]+))',line)
    return (m[1] or m[2]) if m else ''

def media(url,lines):
    if '#EXT-X-ENDLIST' in lines or any(l.startswith('#EXT-X-KEY:') and attr(l,'METHOD')!='NONE' for l in lines):
        raise ValueError('closed')
    init=b''; parts=[]; want=False; rng=''
    for l in lines:
        if l.startswith('#EXT-X-MAP:'):
            init=fetch(urljoin(url,attr(l,'URI')),True)[0]
        if l.startswith('#EXTINF:'):want=True
        if l.startswith('#EXT-X-BYTERANGE:'):
            length,_,offset=l.split(':')[1].partition('@')
            if not offset:raise ValueError('offset')
            rng=f'{offset}-{int(offset)+min(int(length),1572864)-1}'
        if want and not l.startswith('#'):
            parts.append((urljoin(url,l),rng));want=False;rng=''
    if not parts:raise ValueError('empty')
    part,span=parts[max(0,len(parts)-2)]
    chunk=fetch(part,True,span)[0]
    return init+chunk

def inspect(data,audio_only=False):
    opts=['-v','error','-protocol_whitelist','pipe','-f','mov' if data[4:8] in [b'ftyp',b'styp',b'moof',b'sidx'] else 'mpegts']
    if data.startswith(b'ID3') or data[:2] in (b'\xff\xf1',b'\xff\xf9'):opts[-1]='aac'
    pr=subprocess.run(['ffprobe',*opts,'-show_entries','stream=codec_type,codec_name,width,height,channels,field_order','-of','json','pipe:0'],input=data,capture_output=True,timeout=8)
    streams=json.loads(pr.stdout or b'{}').get('streams',[])
    audio=next((s['codec_name'] for s in streams if s['codec_type']=='audio' and s.get('channels')),None)
    if audio_only:
        if not audio:raise ValueError('no audio')
        return audio
    v=max((s for s in streams if s['codec_type']=='video' and s.get('height')),key=lambda s:s['height'],default=None)
    if not v:raise ValueError('no video')
    if v['height']>=720:
        ff=subprocess.run(['ffmpeg','-nostdin',*opts,'-threads','2','-i','pipe:0','-an','-frames:v','1','-vf','scale=16:9','-pix_fmt','gray','-f','rawvideo','pipe:1'],input=data,capture_output=True,timeout=10)
        if len(ff.stdout)<144:raise ValueError('decode')
    return dict(height=v['height'],width=v['width'],video=v['codec_name'],audio=audio,scan=v.get('field_order',''))

def measure(url,depth=0,audio_url='',audio_only=False):
    if depth>3:raise ValueError('nested')
    body,base=fetch(url)
    ls=[l.strip() for l in body.decode('utf-8-sig',errors='replace').splitlines() if l.strip()]
    if not ls or ls[0]!='#EXTM3U':raise ValueError('not HLS')
    choices=[]
    for i,l in enumerate(ls[:-1]):
        if not l.startswith('#EXT-X-STREAM-INF:') or ls[i+1].startswith('#'):continue
        h=int((attr(l,'RESOLUTION') or '0x0').lower().split('x')[-1])
        choices.append((h,int(attr(l,'BANDWIDTH') or '0'),urljoin(base,ls[i+1]),attr(l,'AUDIO')))
    if choices:
        errors=[];results=[]
        for h,bw,sub,group in sorted(choices,reverse=True):
            if results and h and h<720:continue
            if len(errors)>=4:break
            track=next((attr(l,'URI') for l in ls if group and l.startswith('#EXT-X-MEDIA:') and attr(l,'TYPE')=='AUDIO' and attr(l,'GROUP-ID')==group and attr(l,'URI')),'')
            try:
                row=measure(sub,depth+1,urljoin(base,track) if track else audio_url,audio_only)
                if audio_only:return row
                results.append(row)
                if row['height']>=720 and row['width']>=1280 and (row['height']>=1080 or row['scan']=='progressive'):return row
            except Exception as e:errors.append(str(e))
        if results:return max(results,key=lambda r:r['height'])
        raise ValueError(errors[0] if errors else 'no variant')
    record=inspect(media(base,ls),audio_only)
    if audio_only:return record
    if record['height']>=720 and not record['audio']:
        if not audio_url:raise ValueError('no audio')
        record['audio']=measure(audio_url,depth+1,audio_only=True)
    return record

def run(item):
    u,name=item
    try:r=measure(u)
    except Exception as e:
        r={'error':str(e)[:45] if type(e) is ValueError and re.fullmatch(r'[a-zA-Z0-9 ]{1,45}',str(e)) else type(e).__name__}
    return dict(url=u,name=name,**r)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('out');parser.add_argument('--catalogue',default='catalogue.txt');parser.add_argument('--retry');parser.add_argument('--workers',type=int,default=14)
    args=parser.parse_args()
    if not 1<=args.workers<=24:parser.error('workers must be between 1 and 24')
    prior={r['url']:r for r in map(json.loads,Path(args.retry).read_text().splitlines())} if args.retry else {}
    tasks=defaultdict(deque)
    for line in Path(args.catalogue).read_text().splitlines():
        name,_,_,_,_,*urls=line.split('|')
        for u in urls:
            if prior and 'error' not in prior.get(u,{}):continue
            tasks[urlsplit(u).hostname].append((u,name))
    busy=defaultdict(int);futures={};count=0
    with open(args.out,'w') as f, concurrent.futures.ThreadPoolExecutor(args.workers) as pool:
        while tasks or futures:
            while len(futures)<args.workers:
                host=max((k for k in tasks if busy[k]<3),key=lambda k:len(tasks[k]),default=None)
                if not host:break
                futures[pool.submit(run,tasks[host].popleft())]=host
                busy[host]+=1
                if not tasks[host]:del tasks[host]
            for future in concurrent.futures.wait(futures,return_when=concurrent.futures.FIRST_COMPLETED).done:
                busy[futures.pop(future)]-=1
                row=future.result();count+=1
                print(json.dumps(row,ensure_ascii=False),file=f,flush=True)
                if count%30==0:print(count,flush=True)
if __name__=='__main__':main()
