'use strict';
const commands = new Set(['conversaReady','conversaEnviar','conversaParar','conversaNova','conversaAbrir','conversaRenomear','conversaApagar','conversaOpcoes','openExternal','openPrefs','conversaInserir','conversaDecidir']);
const str = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const invalid = () => ({ok:false});
function contextItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  if (item.kind === 'selecao') return str(item.text, 61440) && str(item.fileName, 255);
  if (!str(item.demandKey,64)) return false;
  return item.kind === 'demanda' || (['fase','artefato'].includes(item.kind) && str(item.phaseKey,64));
}
function validarConversa(msg) {
  if (!msg || msg.type !== 'host' || 'action' in msg || !commands.has(msg.command)) return invalid();
  const cmd = msg.command;
  const args = {};
  if (msg.requestId !== undefined) { if (!str(msg.requestId,64)) return invalid(); args.requestId = msg.requestId; }
  if (cmd === 'conversaEnviar') {
    if (!str(msg.text,8000) || !['perguntar','agente'].includes(msg.mode) || !Array.isArray(msg.context) || msg.context.length > 10 || !msg.context.every(contextItem)) return invalid();
    if (msg.conversationId !== undefined && !str(msg.conversationId,64)) return invalid();
    if (msg.model !== undefined && !str(msg.model,120)) return invalid();
    Object.assign(args,{conversationId:msg.conversationId,text:msg.text,context:msg.context,mode:msg.mode,model:msg.model});
  } else if (['conversaParar','conversaAbrir','conversaRenomear','conversaApagar'].includes(cmd)) {
    if (!str(msg.conversationId,64)) return invalid();
    args.conversationId=msg.conversationId;
    if (cmd === 'conversaRenomear') {
      if (!str(msg.title,60)) return invalid();
      args.title=msg.title;
    }
  } else if (cmd === 'conversaDecidir') {
    if(!str(msg.conversationId,64)||!str(msg.requestId,64)||!['permitir','conversa','recusar'].includes(msg.decision))return invalid();
    Object.assign(args,{conversationId:msg.conversationId,requestId:msg.requestId,decision:msg.decision});
  } else if (cmd === 'conversaInserir') {
    if (!str(msg.text, 61440)) return invalid();
    args.text = msg.text;
  } else if (cmd === 'openExternal') {
    if (!str(msg.url,2048)) return invalid();
    try { const url=new URL(msg.url); if(!['https:','http:'].includes(url.protocol)||url.username||url.password) return invalid(); args.url=url.href; } catch { return invalid(); }
  }
  return {ok:true,cmd,args};
}
module.exports={validarConversa,commands};
