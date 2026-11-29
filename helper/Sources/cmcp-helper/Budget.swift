import Foundation

/// Et tidsbudget fra miljoeet, der ikke kan slaa en faldbag fra.
///
/// ⛔ 0.4.2 (GODKENDELSE-0.4.1 F8): `Double(env["CMCP_BUDGET_SEK"]) ?? 10` godtog alt
///    Double kunne parse. `Double("nan")` og `Double("inf")` parser - og `x > nan` er altid
///    falsk, saa sloeringens «naaede vi ikke igennem i tide, sloer hele vinduet» fyrede
///    aldrig. Et kaempetal goer det samme som nan, bare stille. Samme vagt som CMCP_REDACT_BUDGET_SEK (A6), plus et loft.
///
///    Kun et endeligt tal fra 0 til `loft` taeller; over loftet bliver det loftet, alt
///    andet bliver `standard`. 0 er gyldigt med vilje: saa svaertes hvert vindue helt
///    (den sikre retning), og proeverne bruger det. Serveren renser vaerdien foerst
///    (policy.js `rensBudget`) og siger det paa stderr; denne vagt er for den der
///    starter hjaelperen selv. Ren funktion - test/budget-graense.mjs kompilerer filen alene.
///
/// ⛔ 0.4.2 r2 (uafhaengigt review 20/11, F10, MAALT med egen sonde): hjaelperen tog `1e2` -> 30,
///    `0x10` -> 16, `0x1Ep0` -> 30, `+5` -> 5 og `-0` -> -0,0, mens serveren afviste alle fem.
///    CHANGELOG siger «the helper applies the same rule itself», saa nu er det SAMME regel, tegn for
///    tegn: trim de samme mellemrum som policy.js (`BUDGET_MELLEMRUM`), og derefter kun moensteret
///    `^(\d+(\.\d*)?|\.\d+)$` med ASCII-cifre. budget-graense 2b koerer de samme vaerdier gennem begge.
/// ⛔ 0.4.2 r2 (koordinatoren 21/11, MAALT i budget-graense 2b): `CharacterSet.whitespaces` tog ogsaa
///    U+200B med, saa «3<U+200B>» gav 3 her og standarden hos serveren. Nu en LISTE af tegn, skrevet ud
///    i begge sprog - ingen platforms egen definition af «mellemrum». Usynlige tegn (U+200B-200F,
///    U+FEFF, U+00AD, U+2060 …) staar ikke paa den, saa de goer vaerdien ugyldig: standarden, i begge.
enum Budget {
    /// De tegn der trimmes - de samme som policy.js `BUDGET_MELLEMRUM`: tab, LF, VT, FF, CR, mellemrum,
    /// U+00A0, U+1680, U+2000-200A, U+2028, U+2029, U+202F, U+205F og U+3000. Intet usynligt tegn.
    static let mellemrum: Set<Unicode.Scalar> = {
        var s = Set<Unicode.Scalar>("\u{9}\u{A}\u{B}\u{C}\u{D}\u{20}\u{A0}\u{1680}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}".unicodeScalars)
        for k in 0x2000...0x200A { s.insert(Unicode.Scalar(UInt32(k))!) }
        return s
    }()

    static func trim(_ s: String) -> String {
        var u = Array(s.unicodeScalars)
        while let f = u.first, mellemrum.contains(f) { u.removeFirst() }
        while let l = u.last, mellemrum.contains(l) { u.removeLast() }
        var ud = String.UnicodeScalarView()
        ud.append(contentsOf: u)
        return String(ud)
    }

    /// `^(\d+(\.\d*)?|\.\d+)$` med ASCII-cifre, skrevet ud: cifre, hoejst ét punktum, mindst ét ciffer.
    static func erDecimaltal(_ t: String) -> Bool {
        var cifre = 0, punktummer = 0
        for c in t.unicodeScalars {
            if c.value >= 0x30 && c.value <= 0x39 { cifre += 1 }
            else if c == "." { punktummer += 1 }
            else { return false }
        }
        return cifre > 0 && punktummer <= 1
    }

    static func sekunder(_ raa: String?, standard: Double, loft: Double) -> Double {
        guard let r = raa else { return standard }
        let t = trim(r)
        guard !t.isEmpty, erDecimaltal(t),
              let v = Double(t), v.isFinite, v >= 0 else { return standard }
        return min(v, loft)
    }

    /// Sloeringens vindues-frist: aldrig over 10 s, uanset budgettet.
    ///
    /// ⛔ 0.4.2 r2 (uafhaengigt review 20/11, F8, LAEST i 961cada og Accessibility.swift):
    ///    24/9 flyttede commit 589fac5 vinduets faldbag fra 10 til 30 s og kaldte det «strengt
    ///    MERE sloering». Det var falsk: vinduer naaet mellem 10 og 30 s - og paa en travl Mac tager
    ///    scanningen 13-21 - fik en praecis gennemgang i stedet for at blive svaertet helt, og den
    ///    gennemgang kan misse et felt i tavshed (et `children()` der timer ud giver [], alt under
    ///    dybde 40 naas aldrig). MAALT dengang: 0 hele vinduer mod 15. 961cada satte den tilbage
    ///    paa 10. 0.4.2 gjorde CMCP_BUDGET_SEK=30 lovligt, og sloeringen brugte budgettet direkte -
    ///    saa en variabel kunne genskabe netop den svaekkelse. Nu kan budgettet kun goere sloeringen
    ///    STRENGERE (0 svaerter hvert vindue helt), aldrig slappere end 24/9. Find og inspect beholder
    ///    hele budgettet op til 30 s, hvor mere tid er rimeligt (Finder: 39,5 s for 1.500 noder).
    static let sloeringVindueLoft: Double = 10

    static func sloeringVindueFrist(_ budget: Double) -> Double {
        guard budget.isFinite, budget >= 0 else { return sloeringVindueLoft }
        return min(budget, sloeringVindueLoft)
    }
}
