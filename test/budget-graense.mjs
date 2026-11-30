// CMCP_BUDGET_SEK: kun et endeligt tal fra 0 til loftet taeller; alt andet giver standarden og en linje paa stderr.
//
// ⛔ HVORFOR DEN FINDES (GODKENDELSE-0.4.1 F8, 0.4.2)
//    Hjaelperen laeste `Double(env["CMCP_BUDGET_SEK"]) ?? 10` uden at se paa tallet.
//    `Double("nan")` og `Double("inf")` parser, og `x > nan` er altid falsk: vinduets
//    faldbag i sloeringen («naaede vi ikke igennem i tide, sloerer vi hele vinduet») fyrede
//    aldrig. Et kaempetal goer det samme som nan, bare stille. Soester-loftet CMCP_REDACT_BUDGET_SEK havde allerede
//    vagten (A6); dette havde den ikke.
//
//    To lag, saa intet kaldested kan glemme det:
//    - serveren renser vaerdien ved start (policy.rensBudget) og siger det paa stderr, og
//      alle hjaelperkald arver den rensede vaerdi;
//    - hjaelperen selv (Budget.swift) godtager kun endelige tal fra 0 til loftet.
//    0 er gyldigt med vilje: stille-vej.mjs og skriv-ankommer.mjs bruger det til at
//    svaerte HVERT vindue helt - den sikre retning.
// Intet tager skaermen: attrap-hjaelper; Budget.swift kompileres for sig.
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync, chmodSync, mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lavFalskSpoerger } from './falsk-hjaelper.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + d : ''}`); if (!c) fails.push(l); };
const D = mkdtempSync(join(tmpdir(), 'cmcp-budget-'));
// 25/11 (kernens proevesaet, claims 26): serveren her spoerger aldrig nogen (allow), men en server uden attrap-spoerger
//    ville vise en AEGTE boks, hvis den gjorde. Attrappen svarer som et udloeb, saa det aldrig afhaenger af tilstanden.
const SPOERGER = lavFalskSpoerger('udloeb', 'cmcp-budget-sp').sti;
const MAALT = join(D, 'budget.txt'), STUB = join(D, 'stub.sh');
// Attrappen skriver den vaerdi, hjaelperen faktisk FIK, ved hvert kald.
writeFileSync(STUB, `#!/bin/sh
printf '%s|%s\\n' "\${CMCP_BUDGET_SEK-UNSET}" "$1" >> ${MAALT}
echo '{"ok":true,"accessibility":true,"screenRecording":true,"macos":"15.0"}'
`);
chmodSync(STUB, 0o755);

async function server(vaerdi) {
  writeFileSync(MAALT, '');
  const env = { ...process.env, CMCP_HELPER: STUB, CMCP_STATUS_IKON: '0', CMCP_NO_PARENT_WATCH: '1',
                CMCP_STATE_DIR: join(D, 'state-' + Math.random().toString(36).slice(2)), CMCP_MODE: 'allow', CMCP_OSASCRIPT: SPOERGER };
  if (vaerdi === undefined) delete env.CMCP_BUDGET_SEK; else env.CMCP_BUDGET_SEK = vaerdi;
  const srv = spawn('node', [join(ROOT, 'mcp-server/index.js')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '', err = '', n = 0; const w = new Map();
  srv.stderr.on('data', d => { err += d; });
  srv.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); w.get(m.id)?.(m); } catch {} } });
  const rpc = (m, p) => new Promise(r => { const id = ++n; w.set(id, r); srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: m, params: p }) + '\n'); });
  await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'budget', version: '1' } });
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  await rpc('tools/call', { name: 'computer_permissions', arguments: {} });
  srv.kill();
  const linje = readFileSync(MAALT, 'utf8').split('\n').find(l => l.endsWith('|permissions')) || '';
  return { fik: linje.split('|')[0], advarsler: err.split('\n').filter(l => /CMCP_BUDGET_SEK/.test(l)) };
}

// 1. Serveren: hvad hjaelperen faar, og hvad mennesket faar at vide.
//    [vaerdi, hvad hjaelperen skal faa, skal der staa en linje paa stderr]
const tabel = [
  [undefined, 'UNSET', false], ['5', '5', false], ['0', '0', false], ['0.05', '0.05', false], [' 7 ', '7', false],
  ['30', '30', false],
  ['nan', 'UNSET', true], ['NaN', 'UNSET', true], ['inf', 'UNSET', true], ['Infinity', 'UNSET', true],
  ['-1', 'UNSET', true], ['abc', 'UNSET', true], ['1e999', 'UNSET', true], ['0x10', 'UNSET', true], ['', 'UNSET', false],
  ['45', '30', true], ['100000', '30', true],
  // 0.4.2 r2 (F10): de former revieweren saa hjaelperen tage, og et lille tal der ikke maa blive til «1e-7».
  ['1e2', 'UNSET', true], ['+5', 'UNSET', true], ['-0', 'UNSET', true], ['0.0000001', '0.0000001', false],
  // 21/11: et usynligt tegn goer vaerdien ugyldig (den strenge side) - ogsaa U+FEFF, som JavaScripts trim() tog.
  ['\uFEFF5', 'UNSET', true], ['3\u200B', 'UNSET', true], ['\u00A06\u3000', '6', false]
];
for (const [v, forventet, advar] of tabel) {
  const r = await server(v);
  const ok = r.fik === forventet && (advar ? r.advarsler.length === 1 && r.advarsler[0].includes(JSON.stringify(v)) : r.advarsler.length === 0);
  check(`1 CMCP_BUDGET_SEK=${JSON.stringify(v)} -> hjaelperen faar ${forventet}${advar ? ', én linje paa stderr' : ''}`, ok,
        `fik ${r.fik} · ${r.advarsler.length} linje(r)${r.advarsler[0] ? ': ' + r.advarsler[0].slice(0, 120) : ''}`);
}

const pol = await import(join(ROOT, 'mcp-server', 'policy.js'));

// 2. Hjaelperen selv: Budget.swift kompileret alene mod de samme vaerdier.
const KILDE = join(ROOT, 'helper/Sources/cmcp-helper/Budget.swift');
if (!existsSync(KILDE)) {
  check('2 hjaelperens egen vagt (Budget.swift) findes', false, 'filen mangler');
} else {
  const MAIN = join(D, 'main.swift'), BIN = join(D, 'budget-proeve');
  // argv[1] = «sekunder»: hver streng gennem Budget.sekunder. «frist»: hvert tal gennem Budget.sloeringVindueFrist.
  // ⛔ 21/11 (MAALT i porten-koerslen paa d7c8573): «<U+FEFF>5» naaede frem som «5» - JSON-laeseren paa vejen ind i
  //    proeven tabte det foerste tegn, ikke Budget.sekunder. Strengene sendes derfor som KODEPUNKTER (tal), og «env»
  //    laeser vaerdien den vej hjaelperen selv goer (ProcessInfo), saa den rigtige vej ogsaa er maalt.
  writeFileSync(MAIN, `import Foundation
let input = FileHandle.standardInput.readDataToEndOfFile()
let tilstand = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "sekunder"
var ud: [String] = []
if tilstand == "env" {
  ud.append(String(Budget.sekunder(ProcessInfo.processInfo.environment["CMCP_BUDGET_SEK"], standard: 10, loft: 30)))
} else if tilstand == "frist" {
  let vaerdier = (try? JSONSerialization.jsonObject(with: input)) as? [String] ?? []
  for v in vaerdier { ud.append(String(Budget.sloeringVindueFrist(Double(v) ?? .nan))) }
} else {
  let vaerdier = (try? JSONSerialization.jsonObject(with: input)) as? [Any] ?? []
  for v in vaerdier {
    guard let k = v as? [Int] else { ud.append(String(Budget.sekunder(nil, standard: 10, loft: 30))); continue }
    var s = String.UnicodeScalarView()
    for c in k { s.append(Unicode.Scalar(UInt32(c))!) }
    ud.append(String(Budget.sekunder(String(s), standard: 10, loft: 30)))
  }
}
print(ud.joined(separator: "|"))
`);
  execFileSync('swiftc', [KILDE, MAIN, '-o', BIN], { stdio: 'pipe', timeout: 300000 });
  const somTal = (v) => v === '<nil>' ? null : [...v].map((c) => c.codePointAt(0));
  const swift = (tilstand, ind) => execFileSync(BIN, [tilstand], {
    input: JSON.stringify(tilstand === 'frist' ? ind : ind.map(somTal)), encoding: 'utf8' }).trim().split('|');
  const swiftEnv = (v) => execFileSync(BIN, ['env'], { input: '', encoding: 'utf8', env: { ...process.env, CMCP_BUDGET_SEK: v } }).trim();
  // 0.4.2 r2: 400 nitaller passerer moensteret, men er ikke et endeligt tal - saa er det isFinite der skal stoppe dem.
  const MANGE_NI = '9'.repeat(400);
  const ind = ['<nil>', '', '5', '0', '0.05', ' 7 ', '30', 'nan', 'NaN', 'inf', '-inf', '-1', 'abc', '1e999', '45', '100000', MANGE_NI];
  const forv = ['10.0', '10.0', '5.0', '0.0', '0.05', '7.0', '30.0', '10.0', '10.0', '10.0', '10.0', '10.0', '10.0', '10.0', '30.0', '30.0', '10.0'];
  const fik = swift('sekunder', ind);
  const afvig = ind.map((v, i) => [v, forv[i], fik[i]]).filter(([, a, b]) => a !== b);
  check('2 hjaelperens egen vagt: kun endelige tal fra 0 til loftet', afvig.length === 0,
        afvig.length ? afvig.map(([v, a, b]) => `${JSON.stringify(v)}: ventet ${a}, fik ${b}`).join(' · ') : `${ind.length}/${ind.length}`);

  // 2b. ⛔ 0.4.2 r2 (uafhaengigt review 20/11, F10, MAALT med egen sonde): hjaelperen tog `1e2` -> 30, `0x10` -> 16,
  //     `0x1Ep0` -> 30, `+5` -> 5 og `-0` -> -0,0, som serveren afviste. CHANGELOG lover samme regel i begge lag.
  //     Hver vaerdi gennem BEGGE: serverens rensBudget (det hjaelperen saa faar, eller standarden) og Budget.sekunder.
  //     Og det rensede gennem hjaelperen igen: serverens udgave maa aldrig blive til noget andet hos hjaelperen.
  const begge = ['1e2', '0x10', '0x1Ep0', '+5', '-0', '-0.0', '1_0', '٣', '１０', '0b11', '0o7', '1.', '.5', '.', '..5', '5.5.5',
                 '0.0000001', '007', ' 7 ', '\t8\n', '\uFEFF5', '\u00A06', '\u30009', '\u20283', '5\u0085', '\u00855', '3\u200B',
                 '30.0', '30.5', '29.999', '0', '0.', MANGE_NI, '9'.repeat(300), 'Infinity', '1e-7', '',
                 // 21/11 (koordinatoren, MAALT: «3<U+200B>» gav server 10, hjaelper 3): hvert tegn der KAN vaere et mellemrum
                 // eller usynligt, foran og bagved et tal. Saa er det de to TRIM-saet der sammenlignes, tegn for tegn.
                 ...[0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x1C, 0x1F, 0x20, 0x85, 0xA0, 0xAD, 0x034F, 0x061C, 0x115F, 0x1680, 0x180E,
                     ...Array.from({ length: 0x10 }, (_, i) => 0x2000 + i), 0x2028, 0x2029, 0x202A, 0x202F, 0x205F, 0x2060,
                     0x2061, 0x2064, 0x206F, 0x3000, 0x3164, 0xFE00, 0xFE0F, 0xFEFF, 0xFFA0]
                   .flatMap((k) => [String.fromCodePoint(k) + '5', '5' + String.fromCodePoint(k)])];
  const serverSiger = begge.map((v) => { const e = { CMCP_BUDGET_SEK: v }; pol.rensBudget(e); return e.CMCP_BUDGET_SEK; });
  const serverSek = serverSiger.map((v) => v === undefined ? pol.BUDGET_STANDARD_SEK : Number(v));
  const hjaelperDirekte = swift('sekunder', begge).map(Number);
  const hjaelperEfterServer = swift('sekunder', serverSiger.map((v) => v === undefined ? '<nil>' : v)).map(Number);
  const uenige = begge.map((v, i) => [v, serverSek[i], hjaelperDirekte[i], hjaelperEfterServer[i]])
    .filter(([, a, b, c]) => !(Object.is(a, b) && Object.is(a, c)));
  check('2b server og hjaelper godtager praecis det samme (samme sekunder for hver vaerdi)', uenige.length === 0,
        uenige.length ? uenige.map(([v, a, b, c]) => `${JSON.stringify(v).slice(0, 14)}: server ${a}, hjaelper ${b}, hjaelper efter server ${c}`).join(' · ')
                      : `${begge.length}/${begge.length}`);
  // 2d. Den strenge side, ikke kun enighed: et usynligt tegn (Default_Ignorable_Code_Point) et hvilket som helst sted
  //     giver standarden i BEGGE lag - aldrig et tal, som om tegnet ikke var der.
  const usynlige = begge.map((v, i) => [v, serverSek[i], hjaelperDirekte[i]]).filter(([v]) => /\p{Default_Ignorable_Code_Point}/u.test(v));
  const slapUsynligt = usynlige.filter(([, a, b]) => a !== pol.BUDGET_STANDARD_SEK || b !== pol.BUDGET_STANDARD_SEK);
  check('2d et usynligt tegn giver standarden i server og hjaelper', usynlige.length >= 40 && slapUsynligt.length === 0,
        slapUsynligt.length ? slapUsynligt.map(([v, a, b]) => `${JSON.stringify(v)}: server ${a}, hjaelper ${b}`).join(' · ')
                            : `${usynlige.length} vaerdier med et usynligt tegn`);
  // 2e. Den vej hjaelperen selv laeser vaerdien (miljoeet gennem ProcessInfo), for de tegn der kan ligge i en kant:
  //     usynlige foran og bagved, faste mellemrum og et almindeligt tal. Kalibreret: «5» skal give 5, ikke standarden.
  const envInd = ['5', ' 7 ', '\u00A06\u3000', '\uFEFF5', '5\uFEFF', '\u200B5', '3\u200B', '\u00AD5', '5\u2060'];
  const envAfvig = envInd.map((v) => { const e = { CMCP_BUDGET_SEK: v }; pol.rensBudget(e);
    const server = e.CMCP_BUDGET_SEK === undefined ? pol.BUDGET_STANDARD_SEK : Number(e.CMCP_BUDGET_SEK);
    return [v, server, Number(swiftEnv(v))]; }).filter(([, a, b]) => !Object.is(a, b));
  check('2e hjaelperen laest gennem miljoeet giver det samme som serveren', envAfvig.length === 0 && Number(swiftEnv('5')) === 5,
        envAfvig.length ? envAfvig.map(([v, a, b]) => `${JSON.stringify(v)}: server ${a}, hjaelper ${b}`).join(' · ') : `${envInd.length}/${envInd.length}`);

  // 2c. ⛔ 0.4.2 r2 (F8): sloeringens vindues-frist er hoejst 10 s - budgettet kan kun goere den kortere.
  const fristInd = ['0', '0.05', '5', '10', '10.5', '30', 'nan', 'inf', '-1'];
  const fristForv = ['0.0', '0.05', '5.0', '10.0', '10.0', '10.0', '10.0', '10.0', '10.0'];
  const fristFik = swift('frist', fristInd);
  const fristAfvig = fristInd.map((v, i) => [v, fristForv[i], fristFik[i]]).filter(([, a, b]) => a !== b);
  check('2c sloeringens vindues-frist er aldrig over 10 s', fristAfvig.length === 0,
        fristAfvig.length ? fristAfvig.map(([v, a, b]) => `${v}: ventet ${a}, fik ${b}`).join(' · ') : `${fristInd.length}/${fristInd.length}`);
}

// 3. Hjaelperen bruger vagten for CMCP_BUDGET_SEK, og de to lag deler tal.
const ax = readFileSync(join(ROOT, 'helper/Sources/cmcp-helper/Accessibility.swift'), 'utf8');
const brug = ax.match(/static let tidsgraense: Double = Budget\.sekunder\(ProcessInfo\.processInfo\.environment\["CMCP_BUDGET_SEK"\], standard: (\d+(?:\.\d+)?), loft: (\d+(?:\.\d+)?)\)/);
check('3a Accessibility.swift laeser CMCP_BUDGET_SEK gennem Budget.sekunder', !!brug, brug ? brug[0].slice(0, 60) : 'ikke fundet');
check('3b serverens standard og loft = hjaelperens', !!brug && Number(brug[1]) === pol.BUDGET_STANDARD_SEK && Number(brug[2]) === pol.BUDGET_LOFT_SEK,
      `server ${pol.BUDGET_STANDARD_SEK}/${pol.BUDGET_LOFT_SEK} · hjaelper ${brug ? brug[1] + '/' + brug[2] : '?'}`);

// 3c. ⛔ 0.4.2 r2 (uafhaengigt review 20/11, F8, LAEST): 24/9 rullede 961cada vinduets faldbag tilbage fra 30 til 10 s,
//     fordi vinduer naaet mellem 10 og 30 s fik en praecis gennemgang, der kan misse et felt i tavshed. 0.4.2 gjorde
//     CMCP_BUDGET_SEK=30 lovligt, og secureRects brugte budgettet direkte. Nu skal ALLE fire frister i secureRects
//     (vinduets faldbag, Chromes to web-frister og gennemgangen) gaa gennem Budget.sloeringVindueFrist.
//     Adfaerden paa en rigtig skaerm maales af stille-vej.mjs (CMCP_BUDGET_SEK=0 og 0.05); dette er kildens vagt.
const sr = (ax.match(/static func secureRects\([\s\S]*?\n    \/\/\/ Fristen for den gennemgang/) || [''])[0];
const kode = sr.split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n');   // kommentarer taeller ikke
const frist = (kode.match(/let vindueFrist = Budget\.sloeringVindueFrist\(tidsgraense\)/g) || []).length;
const brugt = (kode.match(/\bvindueFrist\b/g) || []).length - frist;
const raa = (kode.match(/\btidsgraense\b/g) || []).length - frist;
check('3c sloeringen bruger hoejst 10 s pr. vindue: alle fire frister gaar gennem Budget.sloeringVindueFrist', sr && frist === 1 && brugt === 4 && raa === 0,
      `${frist} vindueFrist-linje · ${brugt} brug · ${raa} raa tidsgraense i secureRects`);
const bud = readFileSync(join(ROOT, 'helper/Sources/cmcp-helper/Budget.swift'), 'utf8');
const vLoft = bud.match(/static let sloeringVindueLoft: Double = (\d+(?:\.\d+)?)/);
check('3d sloeringens vindues-loft er 24/9-vaerdien, 10 s (= standarden)', !!vLoft && Number(vLoft[1]) === 10 && pol.BUDGET_STANDARD_SEK === 10,
      vLoft ? vLoft[0] : 'ikke fundet');

console.log(fails.length ? `DUMPET: ${fails.length} tjek` : 'Alle tjek bestået.');
process.exit(fails.length ? 1 : 0);
