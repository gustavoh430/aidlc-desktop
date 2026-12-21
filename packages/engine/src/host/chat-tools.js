'use strict';
const {randomUUID}=require('node:crypto');
const READ_TOOLS = ['ler_status', 'ler_proximo_passo', 'ler_artefato', 'listar_demandas'];
const methods = ['status', 'nextStep', 'readArtifact', 'status'];
const ACT_TOOLS = Object.freeze({
  executar_fase: { action:'phase.run', params:['demanda','fase'],summary:'Executar a fase {fase} da {demanda}' },
  cancelar_execucao: { action:'phase.cancel', params:['demanda','fase'],summary:'Cancelar a execução de {fase} da {demanda}' },
  salvar_rascunho_artefato: { action:'artifact.saveVersion',params:['demanda','fase','conteudo'],summary:'Salvar nova versão do artefato de {fase} da {demanda}' },
  entregar_artefato: { action:'phase.deliver',params:['demanda','fase','conteudo'],summary:'Entregar o artefato de {fase} da {demanda} para revisão' },
  criar_demanda:{ action:'demand.create',params:['titulo','workflow'],summary:'Criar a demanda "{titulo}"' },
});
const NAV_TOOLS=['abrir_demanda'];
const FORBIDDEN=['phase.approve','phase.reject','phase.reopen','demand.cancel','draft.publish',/^settings\./,/^member\./,/^role\./,/^marketplace\./];
const refused='A pessoa recusou esta ação.';
const format=r=>r?.ok?'Ação concluída.':`${r?.code||r?.error?.code||'ERRO'}: ${r?.message||r?.error?.message||'Não foi possível concluir a ação.'}`;
function definition(name,params,description){
  return {name,description,inputSchema:{type:'object',properties:Object.fromEntries(params.map(p=>[p,{type:'string'}])),required:params}};
}
async function decisionFor(confirm,req,signal){
  if(signal?.aborted)return 'recusar';
  let cancel;
  try{
    const stop=new Promise(resolve=>{cancel=()=>resolve('recusar');signal?.addEventListener('abort',cancel,{once:true});});
    return await Promise.race([Promise.resolve(confirm(req)),stop]);
  }catch{return 'recusar';}
  finally{signal?.removeEventListener('abort',cancel);}
}

function toolsFor({mode, providerKind, integration, member, conversationId, permissions=new Set(), confirm, dispatchAs, signal, log, onCard }) {
  if (providerKind === 'cli') return null;
  const defs = READ_TOOLS.map(name => ({
    name, description: name.replaceAll('_', ' '),
    inputSchema: { type: 'object', properties: { demanda: { type: 'string' }, fase: { type: 'string' } } },
  }));
  const agent=mode==='agente' && typeof confirm==='function' && typeof dispatchAs==='function';
  if(agent){
    for(const [name,entry] of Object.entries(ACT_TOOLS)) defs.push(definition(name,entry.params,entry.summary));
    defs.push(definition('abrir_demanda',['demanda'],'Abrir uma demanda'));
  }
  const say=(name,status)=>log?.(`chat: ${name} ${status}`);
  return { defs, async invoke(name, args = {}) {
    const index=READ_TOOLS.indexOf(name);
    if(index>=0){
      if(signal?.aborted)return refused;
      const result=await integration[methods[index]]({demanda:args.demanda,fase:args.fase});
      return JSON.stringify(result);
    }
    if(!agent||signal?.aborted)return signal?.aborted?refused:'Ferramenta indisponível.';
    if(name==='abrir_demanda'){
      if(typeof args.demanda!=='string'||args.demanda.length>64)return 'Demanda inválida.';
      return format(await integration.open({demanda:args.demanda}));
    }
    if(!Object.hasOwn(ACT_TOOLS,name))return 'Ferramenta indisponível.';
    const entry=ACT_TOOLS[name];
    if(entry.params.some(p=>typeof args[p]!=='string'||!args[p].trim()))return 'Parâmetros inválidos.';
    if(args.conteudo&&Buffer.byteLength(args.conteudo)>200*1024)return 'Artefato maior que 200 KB.';
    if(entry.params.some(p=>p!=='conteudo'&&args[p].length>120)) return 'Parâmetros inválidos.';
    const input=Object.fromEntries(entry.params.map(p=>[p,args[p]]));
    const req={conversationId,requestId:randomUUID(),tool:name,summary:entry.summary.replace(/\{(\w+)\}/g,(_,p)=>input[p]||''),details:{demanda:input.demanda,fase:input.fase,workflow:input.workflow,...(input.conteudo?{preview:input.conteudo.slice(0,600),content:input.conteudo,bytes:Buffer.byteLength(input.conteudo)}:{})}};
    let decision=permissions.has(name)?'conversa':await decisionFor(confirm,req,signal);
    if(signal?.aborted||!['permitir','conversa'].includes(decision)){
      say(name,'recusada');onCard?.({...req,status:'recusada',result:refused});return refused;
    }
    if(decision==='conversa')permissions.add(name);
    say(name,'autorizada');onCard?.({...req,status:'executando'});
    let result;
    try{
      if(name==='salvar_rascunho_artefato'){
        const target={demanda:input.demanda,fase:input.fase};
        const lock=await dispatchAs(member,'artifact.lock',target,signal);
        if(!lock.ok)result=lock;
        else{
          const lockedTarget={demanda:lock.result?.lock?.demandId||target.demanda,fase:lock.result?.lock?.phaseId||target.fase};
          try{
            result=signal?.aborted?{ok:false,code:'CANCELED',message:'Operação cancelada.'}:await dispatchAs(member,entry.action,{...input,...lockedTarget,baseVersion:lock.result?.lock?.baseVersion,lockId:lock.result?.lock?.id},signal);
          }finally{if(!result?.ok){const unlocked=await dispatchAs(member,'artifact.unlock',{...lockedTarget,lockId:lock.result?.lock?.id});if(!unlocked.ok)result={ok:false,code:unlocked.code||'LOCKED',message:'Não foi possível liberar a trava do chat. Confira o artefato.'};}}
        }
      }else result=await dispatchAs(member,entry.action,input,signal);
    }catch{result={ok:false,code:'INTERNAL',message:'Falha ao executar a ação.'};}
    const text=result?.ok&&name==='executar_fase'?'Execução iniciada…':format(result);
    say(name,result?.ok?'feita':'erro '+(result?.code||result?.error?.code||'INTERNAL'));
    onCard?.({...req,status:result?.ok?'feita':'erro',result:text});
    return text;
  }};
}
module.exports = { READ_TOOLS, ACT_TOOLS, NAV_TOOLS, FORBIDDEN, toolsFor };
