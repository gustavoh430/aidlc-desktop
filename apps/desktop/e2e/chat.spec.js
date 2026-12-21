'use strict';
const { test, expect, _electron }=require('@playwright/test');
const { abrirBancada }=require('./bancada');
const { pastasDoSistema }=require('./pastas-do-sistema');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const cwd=path.resolve(__dirname,'..');
test('pergunta, streaming e histórico persistente',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'paco-chat-'));
  let app;
  async function launch(){
    const env={...process.env,AIDLC_USER_DATA:dir,...pastasDoSistema(dir),AIDLC_E2E_PROVIDER:'falso'};
    delete env.ELECTRON_RUN_AS_NODE;
    app=await _electron.launch({args:['.'],cwd,env});
    const b=await abrirBancada(app);
    if(!await b.page.locator('#area-chat').isVisible())await b.page.locator('[data-atividade="chat"]').click();
    return b.page;
  }
  try{
    let page=await launch();
    await page.locator('#conversa-texto').fill('Qual é o próximo passo?');
    await page.locator('#conversa-texto').press('Enter');
    await expect(page.locator('.conversa-msg.agente')).toContainText('Resposta simulada do chat.',{timeout:15000});
    await expect(page.locator('#conversa-enviar')).toHaveAttribute('aria-label','Enviar');
    await app.close();app=null;
    page=await launch();
    await expect(page.locator('#conversa-historico option')).toHaveCount(2);
    await page.locator('#conversa-historico').selectOption({label:'Qual é o próximo passo?'});
    await expect(page.locator('.conversa-msg.agente')).toContainText('Resposta simulada do chat.');
  }finally{
    if(app)await app.close().catch(()=>{});
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
test('contexto pelo # e cancelamento de streaming',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'paco-chat-context-'));
  let app;
  try{
    const {buildFixture,exampleSquad}=require('../../../packages/engine/src/core/fixture');
    const state=buildFixture();state.workspace={...state.workspace,...exampleSquad(),repo:'',setupCompletedAt:'2026-12-21T00:00:00Z'};
    fs.writeFileSync(path.join(dir,'state.json'),JSON.stringify(state));
    const env={...process.env,AIDLC_USER_DATA:dir,...pastasDoSistema(dir),AIDLC_E2E_PROVIDER:'falso',AIDLC_E2E_CHAT_LENTO:'1'};
    delete env.ELECTRON_RUN_AS_NODE;
    app=await _electron.launch({args:['.'],cwd,env});
    const {page}=await abrirBancada(app);
    if(!await page.locator('#area-chat').isVisible())await page.locator('[data-atividade="chat"]').click();
    await page.locator('#conversa-texto').focus();
    await expect.poll(()=>page.locator('#conversa-modelo option').count()).toBeGreaterThan(1);
    await page.locator('#conversa-texto').fill('#');
    await expect(page.locator('#conversa-hash')).toBeVisible();
    const option=page.locator('#conversa-hash [role=option]').filter({hasText:'Discovery'}).first();
    await option.click();
    await expect(page.locator('#conversa-fichas')).toContainText('Discovery');
    await page.locator('#conversa-texto').fill('Resuma a fase');
    await page.locator('#conversa-texto').press('Enter');
    await expect(page.locator('#conversa-enviar')).toHaveAttribute('aria-label','Parar');
    await page.locator('#conversa-enviar').click();
    await expect(page.locator('.conversa-msg.agente')).toContainText('(interrompida)');
  }finally{if(app)await app.close().catch(()=>{});fs.rmSync(dir,{recursive:true,force:true});}
});
test('provedor CLI inexistente mostra o aviso',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'paco-chat-no-provider-'));
  let app;
  try{
    fs.writeFileSync(path.join(dir,'config.json'),JSON.stringify({settings:{provider:'cli',cliCommand:'paco-cli-inexistente-12345'}}));
    const env={...process.env,AIDLC_USER_DATA:dir,...pastasDoSistema(dir)};
    delete env.ELECTRON_RUN_AS_NODE;delete env.AIDLC_E2E_PROVIDER;
    app=await _electron.launch({args:['.'],cwd,env});
    const {page}=await abrirBancada(app);
    if(!await page.locator('#area-chat').isVisible())await page.locator('[data-atividade="chat"]').click();
    await page.locator('#conversa-texto').fill('Olá');
    await page.locator('#conversa-texto').press('Enter');
    await expect(page.locator('#conversa-aviso')).toContainText('Configure um provedor');
  }finally{if(app)await app.close().catch(()=>{});fs.rmSync(dir,{recursive:true,force:true});}
});

for(const decision of ['Permitir','Recusar','Parar']){
 test('modo Agente: '+decision+' controla a execução',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'paco-agent-chat-'));
  let app;
  try{
    const {buildFixture,exampleSquad}=require('../../../packages/engine/src/core/fixture');
    const lc=require('../../../packages/engine/src/core/lifecycle');
    const state=buildFixture();state.workspace={...state.workspace,...exampleSquad(),repo:'',currentMemberId:'mb-ana',setupCompletedAt:'2026-12-21T00:00:00Z'};
    const demand=state.demands[0];demand.key='PIX-1';
    const phase=lc.context(state,demand).flat.find(x=>x.def.key==='discovery');
    const phaseId=phase.def.id;
    const instance=demand.phases.find(p=>p.phaseId===phaseId);instance.status='ready';instance.artifacts=[];instance.conversation={status:'complete',messages:[{role:'po',by:'Ana Lima',text:'Contexto fictício para executar a Discovery.'}]};
    state.locks=[];fs.writeFileSync(path.join(dir,'state.json'),JSON.stringify(state));
    const env={...process.env,AIDLC_USER_DATA:dir,...pastasDoSistema(dir),AIDLC_E2E_PROVIDER:'falso'};
    delete env.ELECTRON_RUN_AS_NODE;
    app=await _electron.launch({args:['.'],cwd,env});
    const {page}=await abrirBancada(app);
    if(!await page.locator('#area-chat').isVisible())await page.locator('[data-atividade="chat"]').click();
    await expect(page.locator('#conversa-modo option[value="agente"]')).toBeEnabled();
    await page.locator('#conversa-modo').selectOption('agente');
    await page.locator('#conversa-texto').fill('execute a fase discovery da PIX-1');
    await page.locator('#conversa-texto').press('Enter');
    const card=page.locator('.conversa-card').first();
    await expect(card).toContainText('Executar a fase');
    await expect(card.getByRole('button',{name:'Aprovar',exact:true})).toHaveCount(0);
    if(decision==='Parar')await page.locator('#conversa-enviar').click();
    else await card.getByRole('button',{name:decision,exact:true}).click();
    if(decision==='Permitir')await expect(card).toContainText('feita');
    else await expect(card).toContainText('recusada');
    const saved=JSON.parse(fs.readFileSync(path.join(dir,'state.json'),'utf8'));
    const after=saved.demands.find(d=>d.key==='PIX-1').phases.find(p=>p.phaseId===phaseId);
    if(decision!=='Permitir')expect(after.status).toBe('ready');
    else expect(['running','review','failed']).toContain(after.status);
  }finally{if(app)await app.close().catch(()=>{});fs.rmSync(dir,{recursive:true,force:true});}
 });
}
