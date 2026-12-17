(function(){
 'use strict';
 if(window.efirSargeRyz)return;
 var src='https://raw.githubusercontent.com/SargeRyz/iptv/main/';
 var schedule={};
 function clean(s){return String(s||'').replace(/[<>&]/g,' ')}
 function programmes(){
  $.getJSON(src+'guide.json').done(function(data){schedule=data||{}});
 }
 function now(row){
  var time=Date.now()/1000, items=schedule[row.guideId]||[];
  for(var i=0;i<items.length;i++){
   if(items[i][0]<=time&&time<items[i][1]){
    var d=new Date(items[i][0]*1000);
    return ('0'+d.getHours()).slice(-2)+':'+('0'+d.getMinutes()).slice(-2)+' · '+clean(items[i][2]);
   }
  }
  return '';
 }
 function parse(s){
  var rows=[],lines=s.split(/\r?\n/);
  lines.forEach(function(line,i){
   if(line.indexOf('#EXTINF:')!==0||!/^https?:\/\/[^"\s]+$/i.test(lines[i+1]||''))return;
   var size=line.match(/x-resolution="(\d+x(\d+))"/);
   if(!size||Number(size[2])<720||parseInt(size[1],10)<1280)return;
   var group=(line.match(/group-title="([^"]+)"/)||[])[1]||'Другие';
   var name=line.slice(line.indexOf(',')+1).replace(/[<>&]/g,' ').trim();
   var id=(line.match(/tvg-id="([^"]+)"/)||[])[1];
   rows.push({resolution:size[1].replace('x','×'),guideId:id,title:name,url:lines[i+1],group:group.replace(/[<>&]/g,' '),source:'Эфир',live:true});
  });
  return rows;
 }
 function start(){
  if(!window.Lampa||!window.$||!$('.menu .menu__list').length){if(tries++<20)setTimeout(start,500);return}
  if($('#efir-sargeryz').length)return;
  var button=$('<li class="menu__item selector" id="efir-sargeryz"><div class="menu__ico"><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="6" width="28" height="19" rx="3"/><path d="M10 29h12M13 11l8 5-8 5z"/></svg></div><div class="menu__text">Эфир ТВ</div></li>');
  $('.menu .menu__list').first().append(button);
  var busy=false;
  programmes();
  function back(){Lampa.Controller.toggle('menu')}
  function load(backup){
   if(busy)return;
   busy=true;programmes();
   $.ajax({url:src+(backup?'backup.m3u':'playlist.m3u'),dataType:'text',timeout:15000})
    .done(function(s){
     var rows=parse(s);
     if(!rows.length){Lampa.Noty.show('Список пока пуст');back();return}
     function groups(){
      var names=[];
      rows.forEach(function(r){if(names.indexOf(r.group)<0)names.push(r.group)});
      var first=['Основные','Природа и наука','Природа и наука • EN'];
      names=first.filter(function(g){return names.indexOf(g)>=0}).concat(names.filter(function(g){return first.indexOf(g)<0}));
      var menu=names.map(function(g){return {title:g}});
      if(!backup)menu.push({title:'Резервные источники',reserve:true});
      Lampa.Select.show({title:backup?'Резерв':'Эфир ТВ',items:menu,
       onBack:backup?function(){load(false)}:back,
       onSelect:function(item){
        if(item.reserve){load(true);return}
        var channels=rows.filter(function(r){return r.group===item.title});
        channels.forEach(function(row){row.subtitle=[row.resolution,now(row)].filter(Boolean).join(' · ')});
        Lampa.Select.show({title:item.title,items:channels,onBack:groups,onSelect:function(channel){
         Lampa.Player.play(channel);
         if(channels.length>1)Lampa.Player.playlist(channels);
        }});
       }});
     }
     groups();
    }).fail(function(){Lampa.Noty.show('Не удалось получить плейлист');back()})
    .always(function(){busy=false});
  }
  button.on('hover:enter',function(){load(false)});
 }
 var tries=0;window.efirSargeRyz=true;
 if(window.appready)start();
 else Lampa.Listener.follow('app',function(e){if(e.type==='ready')start()});
})();
