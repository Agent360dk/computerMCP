// En tastefejl i CMCP_MODE giver et STOP, aldrig fuld styring.
//
// ⛔ HVORFOR DEN FINDES (review-team 19/11-2026, F2.1, MAALT mod policy.js@12a997f)
//    `CMCP_MODE="read-only"`, `"readonly "` (mellemrum) og `"ask "` blev alle til `allow`:
//    `MODES.has(m) ? m : 'allow'`, uden trim. En bruger der fulgte README («readonly: the
//    agent can look and cannot touch») og skrev `read-only`, fik alle skrivende vaerktoejer
//    vist og udfoert uden spoergsmaal - og intet sagde det. CMCP_BACKGROUND har altid gjort
//    det modsatte: en tastefejl slaar den ikke fra.
//
//    Nu: trim + smaa bogstaver; en ukendt vaerdi fejler LUKKET til `readonly`, og det staar
//    paa stderr, i computer_permissions og i serverens instruktioner til modellen.
// Intet startes, intet tager skaermen: attrap-hjaelper, ingen dialog.
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { spawn } from 'node:child_process';
import { writeFileSync, chmodSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lavFalskSpoerger } from './falsk-hjaelper.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + d : ''}`); if (!c) fails.push(l); };

// ---- 1. selve fortolkningen (policy.currentMode), ingen server
const pol = await import(join(ROOT, 'mcp-server', 'policy.js'));
const gemt = process.env.CMCP_MODE;
const tilstand = (v) => { if (v === undefined) delete process.env.CMCP_MODE; else process.env.CMCP_MODE = v; return pol.currentMode(); };
const tabel = [
  [undefined, 'allow'], ['', 'allow'], ['   ', 'allow'],
  ['allow', 'allow'], ['ask', 'ask'], ['readonly', 'readonly'],
  ['READONLY', 'readonly'], [' Ask', 'ask'], ['ask ', 'ask'], ['allow\n', 'allow'],
  ['readonly ', 'readonly'], ['read-only', 'readonly'], ['read_only', 'readonly'],
  ['ro', 'readonly'], ['allowed', 'readonly'], ['yes', 'readonly'], ['ask please', 'readonly']
];
for (const [v, forventet] of tabel) {
  const fik = tilstand(v);
  check(`1 CMCP_MODE=${JSON.stringify(v)} -> ${forventet}`, fik === forventet, `fik ${fik}`);
}
if (gemt === undefined) delete process.env.CMCP_MODE; else process.env.CMCP_MODE = gemt;

// ---- 2. serveren med en tastefejl: hvad modellen og mennesket faktisk ser
const D = mkdtempSync(join(tmpdir(), 'cmcp-tilstand-'));
const STUB = join(D, 'stub.sh');
writeFileSync(STUB, `#!/bin/sh
case "$1" in
  permissions) echo '{"ok":true,"accessibility":true,"screenRecording":true,"macos":"15.0"}' ;;
  apps) echo '{"ok":true,"apps":[{"bundleId":"com.apple.TextEdit","name":"TextEdit","pid":4242,"active":false}]}' ;;
  resolve-app) echo '{"ok":true,"bundleId":"com.apple.TextEdit","running":true}' ;;
  *) echo '{"ok":true}' ;;
esac
`);
chmodSync(STUB, 0o755);
// 25/11 (kernens proevesaet, claims 26): «ask» og en tastefejl, der fejler til readonly, naar aldrig en boks (baggrund
//    afviser foer spoergsmaalet), men en server uden attrap-spoerger ville vise en AEGTE boks, hvis en af dem gjorde.
const SPOERGER = lavFalskSpoerger('udloeb', 'cmcp-tilstand-sp').sti;

async function server(mode, { tryk: medTryk = false } = {}) {
  const env = { ...process.env, CMCP_HELPER: STUB, CMCP_STATUS_IKON: '0', CMCP_NO_PARENT_WATCH: '1',
                CMCP_STATE_DIR: join(D, 'state-' + Math.random().toString(36).slice(2)), CMCP_BACKGROUND: '1',
                CMCP_OSASCRIPT: SPOERGER };
  if (mode === undefined) delete env.CMCP_MODE; else env.CMCP_MODE = mode;
  const srv = spawn('node', [join(ROOT, 'mcp-server/index.js')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '', err = '', n = 0; const w = new Map();
  srv.stderr.on('data', d => { err += d; });
  srv.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); w.get(m.id)?.(m); } catch {} } });
  const rpc = (m, p) => new Promise(r => { const id = ++n; w.set(id, r); srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: m, params: p }) + '\n'); });
  const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'tilstand', version: '1' } });
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const liste = (await rpc('tools/list', {})).result?.tools || [];
  const perm = JSON.parse((await rpc('tools/call', { name: 'computer_permissions', arguments: {} })).result?.content?.[0]?.text || '{}');
  // 0.4.2 r2 (F9 R2): et skrivende kald, som en klient med en gammel liste kan sende alligevel - hvad siger afvisningen?
  //    Attrappen svarer `apps` og `resolve-app` (TextEdit koerer, ikke forrest), saa baggrundsvagten ikke venter.
  const tryk = medTryk ? (await rpc('tools/call', { name: 'computer_press', arguments: { app: 'com.apple.TextEdit', title: 'OK' } })).result?.content?.[0]?.text || '' : '';
  srv.kill();
  return { instr: init.result?.instructions || '', navne: liste.map(t => t.name), perm, err, tryk };
}

const { TOOLS, } = await import(join(ROOT, 'mcp-server', 'tools.js'));
const laese = TOOLS.filter(t => t.tier === pol.TIER.READ).map(t => t.name);
const skrive = TOOLS.filter(t => t.tier !== pol.TIER.READ).map(t => t.name);

const fejl = await server('read-only', { tryk: true });
const skriveVist = fejl.navne.filter(n => skrive.includes(n));
check('2a «read-only»: ingen skrivende vaerktoejer listet', fejl.navne.length > 0 && skriveVist.length === 0,
      `${fejl.navne.length} listet, heraf skrivende: ${skriveVist.join(', ') || 'ingen'}`);
check('2b «read-only»: computer_permissions siger readonly', fejl.perm.mode === 'readonly', `mode=${fejl.perm.mode}`);
check('2c «read-only»: computer_permissions navngiver den forkerte vaerdi og de gyldige',
      /"read-only"/.test(fejl.perm.modeWarning || '') && /readonly, ask, allow/.test(fejl.perm.modeWarning || ''), String(fejl.perm.modeWarning));
const advLinjer = fejl.err.split('\n').filter(l => /CMCP_MODE/.test(l) && /"read-only"/.test(l));
check('2d «read-only»: én stderr-linje med vaerdien og de gyldige', advLinjer.length === 1 && /readonly, ask, allow/.test(advLinjer[0] || ''),
      advLinjer[0] || fejl.err.slice(0, 200));
check('2e «read-only»: serverens startlinje siger mode=readonly', /mode=readonly/.test(fejl.err), (fejl.err.match(/mode=\S+/) || ['ingen'])[0]);
check('2f «read-only»: instruktionerne fortaeller modellen det', /"read-only"/.test(fejl.instr) && /readonly, ask, allow/.test(fejl.instr));
// 2g. ⛔ 0.4.2 r2 (uafhaengigt review 20/11, F9 R2, MAALT): revieweren fjernede tilstandAdvarsel() fra afvisningens grund
//     i decide(), og proeven forblev groen - CHANGELOG's «checks all of it» passede ikke. Nu kaldes et skrivende vaerktoej.
check('2g «read-only»: afvisningen af et skrivende kald navngiver den forkerte vaerdi og de gyldige',
      /CMCP_MODE="read-only" is not a mode/.test(fejl.tryk) && /readonly, ask, allow/.test(fejl.tryk), fejl.tryk.slice(0, 160));

const ask = await server('ask ');
check('3a «ask »: skrivende vaerktoejer listes (ask, ikke readonly)', skrive.some(n => ask.navne.includes(n)) && ask.perm.mode === 'ask', `mode=${ask.perm.mode}`);
check('3b «ask »: ingen advarsel nogen steder', !ask.perm.modeWarning && !/is not a mode/.test(ask.err) && !/is not a mode/.test(ask.instr));

const tom = await server(undefined);
check('4 ikke sat: standarden er stadig allow, uden advarsel', tom.perm.mode === 'allow' && !tom.perm.modeWarning && !/is not a mode/.test(tom.err), `mode=${tom.perm.mode}`);
// Kalibrering af 2g: en RIGTIG readonly afviser med den gamle grund, uden at tale om en tastefejl.
const ren = await server('readonly', { tryk: true });
check('6 kalibrering: CMCP_MODE=readonly afviser med readonly-grunden, uden «is not a mode»',
      /CMCP_MODE=readonly: only read tools are allowed/.test(ren.tryk) && !/is not a mode/.test(ren.tryk), ren.tryk.slice(0, 120));
check('5 kalibrering: alle laesevaerktoejer listes ogsaa ved en tastefejl', laese.length > 0 && laese.every(n => fejl.navne.includes(n)),
      `${laese.filter(n => fejl.navne.includes(n)).length}/${laese.length}`);

console.log(fails.length ? `DUMPET: ${fails.length} tjek` : 'Alle tjek bestået.');
process.exit(fails.length ? 1 : 0);
