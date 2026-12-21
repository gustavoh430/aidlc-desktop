'use strict';
(function(root,factory){
  if(typeof module==='object' && module.exports) module.exports=factory();
  else root.PacoMarkdown=factory();
})(typeof globalThis==='object'?globalThis:this,function(){
  function inline(text){
    const out=[];
    const pattern=/\[([^\]\n]+)\]\(([^)\n]+)\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|`([^`\n]+)`/g;
    let match,start=0;
    while((match=pattern.exec(text))){
      if(match.index>start) out.push({t:'text',text:text.slice(start,match.index)});
      if(match[1]){
        let valid=false;
        try{const url=new URL(match[2]);valid=match[2].length<=2048&&['http:','https:'].includes(url.protocol)&&!url.username&&!url.password;}catch{}
        out.push(valid?{t:'link',text:match[1],href:match[2]}:{t:'text',text:match[0]});
      }else if(match[3]) out.push({t:'strong',text:match[3]});
      else if(match[4]) out.push({t:'em',text:match[4]});
      else out.push({t:'code',text:match[5]});
      start=pattern.lastIndex;
    }
    if(start<text.length) out.push({t:'text',text:text.slice(start)});
    return out;
  }
  function parseMarkdown(text){
    const lines=String(text||'').split(/\r?\n/),blocks=[];
    for(let i=0;i<lines.length;){
      const line=lines[i++];
      if(!line.trim()) continue;
      const fence=line.match(/^\s*```([^\s]*)/);
      if(fence){
        const content=[];
        while(i<lines.length&&!/^\s*```/.test(lines[i])) content.push(lines[i++]);
        if(i<lines.length)i++;
        blocks.push({t:'code',lang:fence[1],text:content.join('\n')});
        continue;
      }
      const heading=line.match(/^(#{1,6})\s+(.*)/);
      if(heading){blocks.push({t:'h',level:heading[1].length,inl:inline(heading[2])});continue;}
      const list=line.match(/^(\s*[-*+]\s+|\s*\d+\.\s+)(.*)/);
      if(list){
        const t=/\d+\./.test(list[1])?'ol':'ul',items=[inline(list[2])];
        const re=t==='ol'?/^\s*\d+\.\s+(.*)/:/^\s*[-*+]\s+(.*)/;
        while(i<lines.length&&re.test(lines[i]))items.push(inline(lines[i++].match(re)[1]));
        blocks.push({t,items});continue;
      }
      if(/^>\s?/.test(line)){blocks.push({t:'quote',inl:inline(line.replace(/^>\s?/,''))});continue;}
      blocks.push({t:'p',inl:inline(line)});
    }
    return blocks;
  }
  function renderMarkdown(blocks,h,actions={}){
    const fragment=document.createDocumentFragment();
    const inlines=items=>items.map(x=>{
      if(x.t==='text')return document.createTextNode(x.text);
      if(x.t==='link'){
        const a=h('button',{type:'button',class:'conversa-link'},x.text);
        a.addEventListener('click',()=>actions.openExternal?.(x.href));return a;
      }
      return h(x.t,{},x.text);
    });
    for(const b of blocks){
      if(b.t==='code'){
        const copy=h('button',{type:'button',class:'btn ghost'},'Copiar');
        const insert=h('button',{type:'button',class:'btn ghost'},'Inserir no artefato');
        copy.addEventListener('click',()=>actions.copy?.(b.text));
        insert.addEventListener('click',()=>actions.insert?.(b.text));
        fragment.append(h('div',{class:'conversa-code'},h('div',{class:'conversa-code-actions'},b.lang,copy,insert),h('pre',{},h('code',{},b.text))));
      }else if(b.t==='ul'||b.t==='ol') fragment.append(h(b.t,{},...b.items.map(x=>h('li',{},...inlines(x)))));
      else fragment.append(h(b.t==='h'?'h'+b.level:b.t==='quote'?'blockquote':'p',{},...inlines(b.inl)));
    }
    return fragment;
  }
  return {parseMarkdown,renderMarkdown};
});
