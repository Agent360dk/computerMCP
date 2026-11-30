// Programlisterne: hvert id paa dem er slaaet op i en kilde, og de to lister der skal sige det samme, goer det.
//
// ⛔ HVORFOR DEN FINDES (review-team 19/11-2026, F2.3)
//    `io.alacritty` stod paa «spoerg én gang»-listen; Alacritty hedder `org.alacritty` i sin
//    egen Info.plist - saa Alacritty spurgte aldrig. IntelliJ/PyCharm Community og VSCodium
//    (alle med indbygget terminal) gik i `allow` uden spoergsmaal, og KeePassXC, Enpass og
//    Proton Pass som skrivebordsprogrammer stod ikke paa «spoerg hver gang».
//    Kun id'er der kan citeres fra leverandoerens egen kilde, er tilfoejet (se KILDER).
// Ren kildekontrol: intet startes.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + d : ''}`); if (!c) fails.push(l); };
const { ALWAYS_ASK_APPS, SPOERG_PR_SESSION } = await import(join(ROOT, 'mcp-server', 'policy.js'));

// Hvert id med den kilde det er laest i (19/11-2026).
const KILDER = {
  spoergPrSession: {
    'org.alacritty': 'github.com/alacritty/alacritty extra/osx/Alacritty.app/Contents/Info.plist (CFBundleIdentifier)',
    'com.jetbrains.intellij.ce': 'github.com/JetBrains/intellij-community build/src/org/jetbrains/intellij/build/IdeaCommunityProperties.kt (bundleIdentifier)',
    'com.jetbrains.pycharm.ce': 'github.com/JetBrains/intellij-community python/build/src/org/jetbrains/intellij/build/pycharm/PyCharmCommunityProperties.kt (bundleIdentifier)',
    'com.vscodium': 'github.com/VSCodium/vscodium prepare_vscode.sh (darwinBundleIdentifier)',
    'com.vscodium.VSCodiumInsiders': 'github.com/VSCodium/vscodium prepare_vscode.sh (darwinBundleIdentifier, insider)'
  },
  altidSpoerg: {
    'org.keepassxc.keepassxc': 'github.com/keepassxreboot/keepassxc src/CMakeLists.txt (MACOSX_BUNDLE_IDENTIFIER)',
    'me.proton.pass.electron': 'github.com/ProtonMail/WebClients applications/pass-desktop/forge.config.ts (appBundleId)',
    'in.sinew.Enpass-Desktop.App': 'help.enpass.io/business/latest/microsoft-365/deploying-enpass-on-macos («App bundle ID»)',
    // 0.4.2 r2 (uafhaengigt review 20/11, F5): butiksudgaven. LAEST 20/11-2026: en Enpass-medarbejder
    // («Enpass team», 19/8-2022) lægger dens data i ~/Library/Containers/in.sinew.Enpass-Desktop - en sandkasses mappe
    // hedder programmets id - og Does It ARM viser CFBundleIdentifier = in.sinew.Enpass-Desktop med ForAppStore: true.
    'in.sinew.Enpass-Desktop': 'discussion.enpass.io/topic/28610-how-to-remove-enpass-folder-in-documents (Enpass-medarbejder: ~/Library/Containers/in.sinew.Enpass-Desktop) + doesitarm.com/app/enpass (CFBundleIdentifier, ForAppStore: true)'
  }
};
const mangler1 = Object.keys(KILDER.spoergPrSession).filter(b => !SPOERG_PR_SESSION.has(b));
check('1 terminaler og editorer med kilde spoerger én gang pr. session', mangler1.length === 0, mangler1.join(', ') || `${Object.keys(KILDER.spoergPrSession).length} id'er`);
const mangler2 = Object.keys(KILDER.altidSpoerg).filter(b => !ALWAYS_ASK_APPS.has(b));
check('2 adgangskode-programmer med kilde spoerger hver gang', mangler2.length === 0, mangler2.join(', ') || `${Object.keys(KILDER.altidSpoerg).length} id'er`);

// 3. Samme vagt som claims.mjs paastand 41, her uden skaerm: hvert program der spoerger
//    hver gang, bliver ogsaa sloeret i hjaelperen.
const sw = readFileSync(join(ROOT, 'helper/Sources/cmcp-helper/Accessibility.swift'), 'utf8');
const blok = (sw.match(/defaultDenyBundles: Set<String> = \[([\s\S]*?)\]/) || [])[1] || '';
const sloeret = (blok.match(/"[^"]+"/g) || []).map(x => x.replace(/"/g, ''));
const kunSpurgt = [...ALWAYS_ASK_APPS].filter(b => !sloeret.includes(b));
check('3 hvert program der spoerger hver gang, sloeres ogsaa (claims 41)', kunSpurgt.length === 0, kunSpurgt.join(', ') || `${sloeret.length} paa begge`);

// 4. Samme taelling som claims.mjs paastand 42b: README's «1Password and N others».
//    Et produkt med flere id'er taeller én gang: 1Password (tre udgaver) og Enpass (enpass.io og App Store).
const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
const ORD = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];
const PRODUKT_GRUPPER = [[/^com\.agilebits\.onepassword\d*$|^com\.1password\.1password$/, '1Password'],
                         [/^in\.sinew\.Enpass-Desktop(\.App)?$/, 'Enpass']];
const distinkte = new Set([...ALWAYS_ASK_APPS].map(b => PRODUKT_GRUPPER.find(([re]) => re.test(b))?.[1] || b)).size;
check('4 README taeller adgangskode-programmerne rigtigt (claims 42b)', readme.includes(`1Password and ${ORD[distinkte - 2]} others`),
      `${distinkte} distinkte - teksten skal sige «${ORD[distinkte - 2]} others»`);
// 4b. ⛔ 0.4.2 r2 (uafhaengigt review 20/11, F9 R3, MAALT): forsidens tal var ubevogtet. Revieweren satte det
//     tilbage til «five other password managers», og baade denne proeve og claims-offline forblev groenne.
const forside = readFileSync(join(ROOT, 'docs/index.html'), 'utf8');
const forsideTal = [...forside.matchAll(/1Password and (\w+) other password managers/g)].map(m => m[1]);
check('4b forsiden taeller adgangskode-programmerne rigtigt', forsideTal.length > 0 && forsideTal.every(t => t === ORD[distinkte - 2]),
      `forsiden siger ${forsideTal.map(t => `«${t}»`).join(', ') || 'intet tal'} - listen giver «${ORD[distinkte - 2]}»`);
// 4c. Kalibrering: Enpass' to id'er (enpass.io og App Store) taeller som ét produkt, saa tallet stadig er ti.
const enpass = [...ALWAYS_ASK_APPS].filter(b => /^in\.sinew\./.test(b));
check('4c Enpass taeller som ét produkt, ikke to', enpass.length === 2 && enpass.every(b => PRODUKT_GRUPPER[1][0].test(b)),
      `${enpass.join(', ')} · ${distinkte} distinkte af ${ALWAYS_ASK_APPS.size} id'er`);

console.log(fails.length ? `DUMPET: ${fails.length} tjek` : 'Alle tjek bestået.');
process.exit(fails.length ? 1 : 0);
