'use strict';
(function(){
  const telas=window.AidlcScreens=window.AidlcScreens||{};
  telas.conversa=function({root,api}){
    const h=window.UI.panel.h;
    const markdown=window.PacoMarkdown;
    let sequence=0, turnId=null, optionsId=null;
    const post=(command,args={})=>{const requestId=String(++sequence);if(command==='conversaEnviar')turnId=requestId;if(command==='conversaOpcoes')optionsId=requestId;api.postMessage({type:'host',command,requestId,...args});};
    const title=h('strong',{id:'conversa-titulo'},'Chat');
    const nova=h('button',{id:'conversa-nova',class:'btn ghost',type:'button'},'Nova');
    const rename=h('button',{class:'btn ghost',type:'button',title:'Renomear conversa'},'Renomear');
    const remove=h('button',{class:'btn ghost',type:'button',title:'Apagar conversa'},'Apagar');
    const history=h('select',{id:'conversa-historico','aria-label':'Histórico'});
    const list=h('div',{id:'conversa-lista','aria-live':'polite'});
    const notice=h('div',{id:'conversa-aviso',class:'ds-alert',hidden:true});
    const input=h('textarea',{id:'conversa-texto',placeholder:'Pergunte ao PACO…','aria-label':'Mensagem ao PACO',maxlength:8000});
    const send=h('button',{id:'conversa-enviar',type:'button',class:'btn primary','aria-label':'Enviar'},'Enviar');
    const mode=h('select',{id:'conversa-modo','aria-label':'Modo'},h('option',{value:'perguntar'},'Perguntar'),h('option',{value:'agente',disabled:true},'Agente'));
    const model=h('select',{id:'conversa-modelo','aria-label':'Modelo'},h('option',{value:''},'Automático'));
    const chips=h('div',{id:'conversa-fichas'});
    const hash=h('div',{id:'conversa-hash',role:'listbox',hidden:true});
    root.append(h('div',{class:'conversa-header'},title,nova,history,rename,remove),list,notice,h('div',{class:'conversa-compose'},hash,h('div',{class:'ds-composer'},chips,input,h('div',{class:'ds-composer-actions'},h('div',{class:'ds-composer-meta'},h('label',{class:'ds-pill-select'},mode),h('label',{class:'ds-pill-select'},model)),send))));
    const cards=new Map();
    let current=null, busy=false, requestDraft=null, stopPending=false, partial='', stream=null, options=[], selected=[], matches=[], focusIndex=0;
    function renderText(container,text){
      container.replaceChildren(markdown.renderMarkdown(markdown.parseMarkdown(text),h,{
        openExternal:url=>post('openExternal',{url}),
        copy:text=>navigator.clipboard.writeText(text).catch(()=>error('Não foi possível copiar.')),
        insert:text=>post('conversaInserir',{text}),
      }));
    }
    function error(message){
      notice.hidden=false;notice.replaceChildren(document.createTextNode(message+' '));
      if(/provedor/i.test(message)){
        const open=h('button',{class:'btn ghost',type:'button'},'Abrir configurações');
        open.onclick=()=>post('openPrefs');notice.append(open);
      }
    }
    function message(role,text){
      const node=h('div',{class:'conversa-msg '+role});
      if(role==='pessoa') node.textContent=text;
      else renderText(node,text);
      list.append(node);list.scrollTop=list.scrollHeight;return node;
    }
    function state(active){
      busy=active;if(!active)stopPending=false;send.textContent=active?'Parar':'Enviar';send.setAttribute('aria-label',send.textContent);
      nova.disabled=active;history.disabled=active;input.disabled=active;rename.disabled=active||!current;remove.disabled=active||!current;
    }
    function show(conversation){
      current=conversation?.id||null;title.textContent=conversation?.title||'Chat';list.replaceChildren();cards.clear();
      if(conversation) for(const m of conversation.messages||[]) message(m.role,m.content||m.tool?.result||'');
      else suggestions();
      if(current)history.value=current;
      rename.disabled=!current;remove.disabled=!current;
    }
    function suggestions(){
      if(current||busy||list.children.length)return;
      for(const text of ['Qual é o próximo passo?','Resuma a demanda em foco.','Quais artefatos estão disponíveis?']){
        const b=h('button',{class:'btn ghost conversa-sugestao',type:'button'},text);
        b.onclick=()=>{input.value=text;input.focus();};list.append(b);
      }
    }
    function sendQuestion(){
      if(busy){if(current)post('conversaParar',{conversationId:current});else stopPending=true;return;}
      const text=input.value.trim();if(!text)return;
      notice.hidden=true;
      if(!current)list.replaceChildren();
      const args={text,context:selected.map(({label,...item})=>item),mode:mode.value};
      if(current)args.conversationId=current;if(model.value)args.model=model.value;
      requestDraft={text,context:[...selected]};
      message('pessoa',text);stream=message('agente','Pensando…');stream.classList.add('streaming');
      partial='';input.value='';selected=[];renderChips();hash.hidden=true;state(true);post('conversaEnviar',args);
    }
    function renderChips(){
      chips.replaceChildren();
      selected.forEach((item,index)=>{
        const chip=h('button',{type:'button',class:'btn ghost'},item.label+' ×');
        chip.onclick=()=>{selected.splice(index,1);renderChips();};chips.append(chip);
      });
    }
    function pick(item){
      if(selected.length<10&&!selected.some(x=>x.kind===item.kind&&x.demandKey===item.demandKey&&x.phaseKey===item.phaseKey))selected.push(item);
      input.value=input.value.replace(/(^|\s)#[^\s]*$/,'$1');renderChips();hash.hidden=true;input.focus();
    }
    function renderHash(){
      hash.replaceChildren();
      matches.forEach((item,index)=>{
        const b=h('button',{type:'button',role:'option','aria-selected':String(index===focusIndex)},item.label);
        b.onclick=()=>pick(item);hash.append(b);
      });
      hash.hidden=!matches.length;
    }
    input.addEventListener('focus',()=>post('conversaOpcoes'));
    input.addEventListener('input',()=>{
      const match=input.value.match(/(?:^|\s)#([^\s]*)$/);
      if(!match){hash.hidden=true;return;}
      matches=options.filter(x=>x.label.toLowerCase().includes(match[1].toLowerCase())).slice(0,15);focusIndex=0;renderHash();
    });
    input.addEventListener('keydown',event=>{
      if(!hash.hidden){
        if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();focusIndex=(focusIndex+(event.key==='ArrowDown'?1:-1)+matches.length)%matches.length;renderHash();return;}
        if(event.key==='Enter'){event.preventDefault();pick(matches[focusIndex]);return;}
        if(event.key==='Escape'){event.preventDefault();hash.hidden=true;return;}
      }
      if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();sendQuestion();}
    });
    root.addEventListener('keydown',event=>{if(event.key==='Escape'&&busy)sendQuestion();});
    send.onclick=sendQuestion;
    nova.onclick=()=>post('conversaNova');
    rename.onclick=()=>{
      if(!current)return;
      const field=h('input',{value:title.textContent, maxlength:60,'aria-label':'Novo título'});
      const save=h('button',{type:'button',class:'btn'},'Salvar');
      const cancel=h('button',{type:'button',class:'btn ghost'},'Cancelar');
      notice.hidden=false;notice.replaceChildren(field,save,cancel);field.focus();
      save.onclick=()=>{if(field.value.trim()){post('conversaRenomear',{conversationId:current,title:field.value});notice.hidden=true;}};
      cancel.onclick=()=>{notice.hidden=true;};
    };
    remove.onclick=()=>{
      if(!current)return;
      const confirm=h('button',{type:'button',class:'btn'},'Apagar conversa');
      const cancel=h('button',{type:'button',class:'btn ghost'},'Cancelar');
      notice.hidden=false;notice.replaceChildren(document.createTextNode('Apagar esta conversa?'),confirm,cancel);
      confirm.onclick=()=>{post('conversaApagar',{conversationId:current});notice.hidden=true;};
      cancel.onclick=()=>{notice.hidden=true;};
    };
    history.onchange=()=>{if(history.value)post('conversaAbrir',{conversationId:history.value});};
    function toolCard(card){
      if(!card?.requestId)return;
      let node=cards.get(card.requestId);
      if(!node){node=h('div',{class:'ds-card conversa-card'});cards.set(card.requestId,node);list.append(node);}
      node.replaceChildren(h('span',{class:'ds-badge'},card.status),h('strong',{},card.summary||card.tool||'Ferramenta'));
      if(card.details?.workflow)node.append(h('p',{},'Workflow: '+card.details.workflow));
      if(card.details?.preview){
        const preview=h('details',{},h('summary',{},'Ver conteúdo ('+card.details.bytes+' bytes)'),h('pre',{},card.details.content||card.details.preview));
        node.append(preview);
      }
      if(card.result)node.append(h('p',{},card.result));
      if(card.status==='aguardando'){
        const controls=h('div',{class:'conversa-card-actions'});
        for(const [decision,label] of [['permitir','Permitir'],['conversa','Permitir nesta conversa'],['recusar','Recusar']]){
          const b=h('button',{type:'button',class:decision==='permitir'?'ds-btn ds-btn-primary':decision==='recusar'?'ds-btn ds-btn-subtle':'ds-btn'},label);
          b.onclick=()=>{for(const control of controls.querySelectorAll('button'))control.disabled=true;post('conversaDecidir',{conversationId:current,requestId:card.requestId,decision});};
          controls.append(b);
        }
        node.append(controls);controls.firstElementChild.focus();
      }
      list.scrollTop=list.scrollHeight;
    }
    api.onMessage(event=>{
      if(event.type==='conversa.opcoes'&&event.requestId!==optionsId)return;
      if(['conversa.delta','conversa.fim','conversa.aviso'].includes(event.type)&&event.requestId!==turnId)return;
      if(event.type==='conversa.erro'&&event.turn&&event.requestId!==turnId)return;
      if(event.type==='conversa.lista'){
        history.replaceChildren(h('option',{value:''},'Histórico'),...(event.items||[]).map(x=>h('option',{value:x.id},x.title)));history.value=current||'';
      }else if(event.type==='conversa.aberta'){
        if(busy&&!current&&event.conversation){current=event.conversation.id;title.textContent=event.conversation.title;if(stopPending)post('conversaParar',{conversationId:current});return;}
        if(!busy && !(event.requestId===turnId && cards.size))show(event.conversation);
      }else if(event.type==='conversa.ferramenta'&&event.conversationId===current){
        toolCard(event.card);
      }else if(event.type==='conversa.delta'&&event.conversationId===current){
        partial+=event.chunk;if(stream)renderText(stream,partial);
        list.scrollTop=list.scrollHeight;
      }else if(event.type==='conversa.fim'&&event.conversationId===current){
        state(false);requestDraft=null;stream?.classList.remove('streaming');stream=null;input.focus();
      }else if(event.type==='conversa.aviso'){
        error(event.message);
      }else if(event.type==='conversa.erro'){
        if(event.turn&&event.conversationId===current){
          state(false);stream?.remove();stream=null;
          if(requestDraft && event.stored===false){input.value=requestDraft.text;selected=requestDraft.context;renderChips();list.lastElementChild?.remove();}
          requestDraft=null;
        }
        error(event.message);
      }else if(event.type==='conversa.opcoes'){
        options=event.context||[];const previousModel=model.value;model.replaceChildren(h('option',{value:''},'Automático'),...(event.models||[]).map(x=>h('option',{value:x.id},x.name)));
        if([...model.options].some(o=>o.value===previousModel))model.value=previousModel;
        mode.options[1].disabled=!event.agent;
        mode.title=event.reason||'';
        if(!event.agent)mode.value='perguntar';
        if(event.reason&&!(event.models||[]).length)error(event.reason);
      }
    });
    rename.disabled=true;remove.disabled=true;suggestions();post('conversaReady');post('conversaOpcoes');
  };
})();
