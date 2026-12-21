'use strict';
const DECISIONS = new Set(['permitir','conversa','recusar']);
function createChatConfirm({send,timeoutMs=10*60*1000}){
  const pending=new Map();
  const key=(conversationId,requestId)=>JSON.stringify([conversationId,requestId]);
  function decide(conversationId,requestId,decision){
    if(!DECISIONS.has(decision))return false;
    const id=key(conversationId,requestId);
    const entry=pending.get(id);
    if(!entry)return false;
    pending.delete(id);clearTimeout(entry.timer);entry.resolve(decision);return true;
  }
  function confirm(req){
    return new Promise(resolve=>{
      const id=key(req.conversationId,req.requestId);
      if(pending.has(id)){resolve('recusar');return;}
      const timer=setTimeout(()=>decide(req.conversationId,req.requestId,'recusar'),timeoutMs);
      pending.set(id,{...req,timer,resolve});
      try{send({type:'conversa.ferramenta',conversationId:req.conversationId,card:{...req,status:'aguardando'}});}
      catch{decide(req.conversationId,req.requestId,'recusar');}
    });
  }
  function cancelAll(conversationId){
    for(const entry of pending.values())if(!conversationId||entry.conversationId===conversationId){
      decide(entry.conversationId,entry.requestId,'recusar');
      const {timer,resolve,...card}=entry;
      try{send({type:'conversa.ferramenta',conversationId:entry.conversationId,card:{...card,status:'recusada'}});}catch{}
    }
  }
  return {confirm,decide,cancelAll};
}
module.exports={createChatConfirm,DECISIONS};
