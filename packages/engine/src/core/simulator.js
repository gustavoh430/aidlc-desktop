'use strict';
// Simulação de progresso (RN-56, RN-57). Nada é processado: só o tempo passa.

/** Uma duração (2–4 s) por skill; se a fase não tiver skills, uma para o próprio agente. */
function makePlan(stepCount, rand) {
  const r = rand || Math.random;
  const n = Math.max(1, stepCount - 1);
  return Array.from({ length: n }, () => 2000 + Math.floor(r() * 2000));
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** Atualiza `run` (mutável) para o instante `elapsed` (ms). Devolve true quando chegou a 100%. */
function advance(run, plan, elapsed) {
  const [agent, ...skills] = run.steps;
  if (skills.length === 0) {
    const p = clamp01(elapsed / plan[0]);
    agent.progress = p >= 1 ? 100 : Math.floor(p * 100);
    agent.status = p >= 1 ? 'done' : 'running';
  } else {
    let acc = 0;
    skills.forEach((st, i) => {
      const p = clamp01((elapsed - acc) / plan[i]);
      st.progress = p >= 1 ? 100 : Math.floor(p * 100);
      st.status = p >= 1 ? 'done' : (elapsed > acc ? 'running' : 'queued');
      acc += plan[i];
    });
    const avg = skills.reduce((a, st) => a + st.progress, 0) / skills.length;
    agent.progress = skills.every((st) => st.status === 'done') ? 100 : Math.min(99, Math.floor(avg));
    agent.status = agent.progress >= 100 ? 'done' : 'running';
  }
  run.progress = agent.progress;
  return run.progress >= 100;
}

const totalMs = (plan) => plan.reduce((a, b) => a + b, 0);

module.exports = { makePlan, advance, totalMs };
