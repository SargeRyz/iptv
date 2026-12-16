"""Publish only programme titles and timing for matched channels."""
import json, sys, time, datetime as dt, xml.etree.ElementTree as ET
from pathlib import Path
from functools import lru_cache

@lru_cache(maxsize=30000)
def stamp(s):
    return int(dt.datetime.strptime(s, '%Y%m%d%H%M%S %z').timestamp())

now=int(time.time())
wanted=set(json.load(sys.stdin))
schedule={}
for _,el in ET.iterparse('.guide.xml'):
    if el.tag!='programme':
        continue
    cid=el.get('channel')
    if cid in wanted:
        try:
            a,b=stamp(el.get('start')),stamp(el.get('stop'))
            title=(el.findtext('title') or '').strip()
            if now-3600<b and a<now+48*3600 and a<b and title:
                schedule.setdefault(cid,[]).append([a,b,title[:180]])
        except (ValueError,TypeError):
            pass
    el.clear()
if len(schedule)>10:
    Path('guide.json').write_text(json.dumps({k:sorted(v) for k,v in schedule.items()},ensure_ascii=False,separators=(',',':'))+'\n')
print(len(schedule))
