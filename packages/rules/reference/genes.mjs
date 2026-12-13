// Turns a genes object into a rule object (shared by the search, tuning and validation scripts).
import { ruleV2 } from './core.mjs';
export function toRule(g, name = 'candidate') {
  return {
    ...ruleV2(), name,
    rounds: g.rounds, dieBits: g.dieBits, hitBase: g.hitBase, hpBase: g.hpBase, hpMul: g.hpMul,
    elem: g.elemArr || [2 * g.elemA, g.elemA, 0], arena: g.arena,
    surgeT: g.surgeT, surgeX: g.surgeX, roundT: g.roundT, roundX: g.roundX, spNum: g.spNum, endMode: g.endMode,
    affQ: g.affQ, affF: g.affF, armorMode: g.armorMode,
    armorNum: g.armorSub[0], armorShift: g.armorSub[1], armorK: g.armorK, armorSh: g.armorSh,
    apNum: g.apNum, apSh: g.apSh, armorC: g.armorC, ecP: g.ecP, ecX: g.ecX, egP: g.egP, egX: g.egX,
    cbX: g.cbX || 0, speedLin: g.speedLin || 0, speedCap: g.speedCap || 99,
    focusMode: !!g.focusMode, fB: g.fB || [0, 0, 0, 0], fPpts: !!g.fPpts, spOnce: g.spOnce || 0, spOnceBase: !!g.spOnceBase, affFit: !!g.affFit, hpKnee: g.hpKnee || 0, hpMul2: g.hpMul2 || 0, pwB: g.pwB ?? 10, pwF: g.pwF ?? 4,
  };
}
