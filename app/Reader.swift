// Manifest Reader: finds things in other apps for the board, when the person asks for it.
//
// It opens an app, goes to a page in it, searches, and tells the board which words the window shows, once or for as long as the board
// follows it. It does that in the background: the mouse does not move and no keys are pressed. It is made to look things up, not to do
// things: `mayPress` lets a button through only when its name is known to lead somewhere, refuses whatever sends, buys, changes or
// deletes, and it types only into search boxes. Password boxes, password managers and private browser windows are left out here, before
// anything reaches the board. It works only after the person turns it on: System Settings, Privacy & Security, Accessibility.
//
// It is its own small app so that the permission belongs to this file alone and stays valid when the board is updated.
// Change it only when you must: every new build has to be allowed again. What the words mean is worked out in server/screen.mjs.
import AppKit
import ApplicationServices
import IOKit

// MARK: What is never read

let neverApps = ["com.1password", "com.agilebits", "com.bitwarden", "com.lastpass", "com.dashlane", "com.apple.passwords", "com.apple.keychainaccess", "org.keepassxc", "com.keepassium", "com.markmcguill.strongbox", "me.proton.pass", "com.nordpass", "com.nordsec.nordpass", "com.callpod", "com.keepersecurity", "in.sinew.enpass", "com.sinew.enpass", "com.roboform", "com.siber.roboform", "com.authy", "com.twofas", "com.apple.securityagent", "com.apple.localauthentication", "local.manifest", "com.apple.screencontinuity", "com.apple.screensharing", "com.apple.remotedesktop", "com.teamviewer", "com.philandro.anydesk", "com.carriez.rustdesk"] // the last ones show another device
let neverSites = ["passwords.google.com", "bitwarden.com", "bitwarden.eu", "1password.com", "1password.ca", "1password.eu", "lastpass.com", "dashlane.com", "pass.proton.me", "keepersecurity.com", "keepersecurity.eu", "nordpass.com", "enpass.io", "roboform.com", "vault.zoho.com"]
let privateWindow = ["(incognito)", "(private)", "(inprivate)", "private browsing", "private window"]
/// Boxes that hold a secret, also when the page shows it in plain letters.
let secrets = setOf("password passwords passcode passphrase passkey passkeys cvv cvc otp secret secrets credential credentials")
let secretPhrases = ["security code", "verification code", "recovery code", "recovery codes", "card number", "account number", "routing number", "private key", "seed phrase", "api key", "api keys", "refresh token"]

func setOf(_ words: String) -> Set<String> { return Set(words.split(separator: " ").map(String.init)) }
func among(_ ids: [String], _ id: String?) -> Bool { let id = (id ?? "").lowercased(); return ids.contains { id == $0 || id.hasPrefix($0 + ".") || id.hasPrefix($0 + "-") } }
func isNever(app id: String?) -> Bool { return among(neverApps, id) }
/// A browser's own pages, such as its settings and saved passwords, and the pages of extensions. Apps made like a browser use other names.
func isBrowsersOwn(_ url: URL) -> Bool {
    if url.scheme == "about" { return !["about:blank", "about:srcdoc"].contains(url.absoluteString) }
    return ["chrome", "chrome-untrusted", "helium", "brave", "edge", "arc", "dia", "vivaldi", "opera", "orion", "chrome-extension", "moz-extension", "safari-web-extension", "extension", "devtools", "view-source"].contains(url.scheme ?? "")
}
func isNever(page url: URL) -> Bool { let host = (url.host ?? "").lowercased(); return neverSites.contains { host == $0 || host.hasSuffix("." + $0) } }

// MARK: What may be pressed

/// Apps where a press can change the Mac itself, run something, call somebody or pay. They are read when they are open, and never opened or pressed.
let neverPressed = ["com.apple.systempreferences", "com.apple.terminal", "com.googlecode.iterm2", "dev.warp", "com.mitchellh.ghostty", "net.kovidgoyal.kitty", "org.alacritty", "io.alacritty", "com.github.wez.wezterm", "co.zeit.hyper", "org.tabby", "com.apple.activitymonitor", "com.apple.diskutility", "com.apple.installer", "com.apple.migrateassistant", "com.apple.wallet", "com.apple.scripteditor2", "com.apple.automator", "com.apple.shortcuts", "com.apple.appstore", "com.apple.mobilephone", "com.apple.facetime", "com.apple.home", "com.parallels", "com.vmware", "com.utmapp", "com.ledger", "io.trezor"]
/// Words that do something, wherever they stand in the name of a button. With "un" or "re" before them they still do.
let acts = setOf("send submit publish buy purchase pay checkout preorder prepay subscribe donate tip gift give transfer withdraw deposit sell bid stake swap mint reserve rent hire apply enroll enrol register delete remove erase wipe purge clear trash archive discard empty reset restore export import print download install upgrade downgrade upload save keep confirm accept approve allow agree decline deny reject authorize authorise grant revoke enable disable activate deactivate turn block mute deafen join joins leave invite ban kick hang start stop pause resume retry generate interrupt cancel close quit exit end abort kill terminate destroy reboot shutdown logout signout logoff login signin signup connect disconnect push deploy create add compose write edit rename replace move copy paste cut duplicate sync react respond retweet quote upvote downvote dislike vote ok okay done proceed continue redeem claim renew extend eject mark snooze settle wake woke hide assign switch toggle try get take make choose select pick use using manage lock freeze arm increase decrease boost promote notify remind enter launch visit watch listen shuffle repeat poke wave clap kudos cheers endorse undo redo insert attach bold italic underline highlight bookmark place complete finish finalize verify validate resolve escalate acknowledge dispute appeal favorite favourite dial ring skip dismiss ignore void ship fulfill fulfil capture convert sweep migrate rotate reveal trigger execute configure cycle dark light lights always forget "
    // The same in the languages that pages most often have. In these a button also needs a word from `leads`.
    + "senden löschen entfernen kaufen bezahlen bestellen speichern abbrechen abmelden anmelden bestätigen akzeptieren ablehnen weiter beitreten verlassen hinzufügen anrufen teilen antworten envoyer supprimer acheter payer commander enregistrer annuler confirmer accepter refuser continuer rejoindre quitter ajouter appeler partager répondre valider enviar eliminar borrar comprar pagar pedir guardar cancelar confirmar aceptar rechazar continuar unirse salir añadir agregar llamar compartir responder invia elimina acquista paga ordina salva annulla conferma accetta rifiuta excluir apagar salvar aceitar recusar sair adicionar verzenden verwijderen kopen betalen bestellen opslaan annuleren bevestigen")
/// Words that name a thing as often as a deed: "Order" buys, "Your order" and "Order history" do not.
let both = setOf("order post reply comment share forward call answer play record book trade follow like love pin star tag flag report update change set run commit merge release return refund request stream message text email charge bill fund link test review schedule")
let records = setOf("order return refund call purchase transfer trade charge bill commit release test") // "Order details", "Call log"
let logs = setOf("run play watch edit update change merge report comment") // only "Watch history", because "Edit details" is a deed
let about = setOf("history details detail summary overview log settings info information activity status results")
let before = setOf("view see show open go to back jump your my our recent latest last past next previous each every per full track") // may stand before "order" when it is a thing
let firsts = setOf("no yes new log rsvp") // only when it comes first
let talk = setOf("thanks thank sounds sure great perfect got i we let lets please sorry congrats congratulations haha lol cool awesome nice good hi hey hello") // begins a ready-made answer
let phrases = ["log out", "log off", "log in", "log on", "sign out", "sign off", "sign in", "sign up", "sign on", "check out", "check in", "clock in", "clock out", "opt in", "opt out", "set up", "top up", "cash out", "shut down", "take over", "read aloud", "thumbs up", "thumbs down", "not interested", "show interest", "open in", "open on", "open with", "click to", "view on", "in browser", "on github", "open account", "open an", "full screen", "place your order", "get started"]
let calling = ["joins", "voice channel", "stage channel", "huddle", "audio call", "video call", "voice call", "voice chat", "go live", "meet now", "facetime"] // opening one of these can join it
/// A button is pressed only when its name begins with a word that leads somewhere. A word nobody put here, or in another language, is left alone.
let leads = setOf("view show see expand collapse sort filter search browse explore discover refresh more less older newer newest oldest latest recent earlier home inbox sent drafts spam messages chats threads channels mentions notifications activity feed timeline history library queue lyrics usage limits limit quota cost costs spend spending tokens credits billing invoices receipts payments transactions statements balance portfolio performance storage memory account accounts profile settings preferences options general appearance privacy security shortcuts plans people members friends contacts followers calendar agenda events links calls tests downloads updates reviews bills trades tags today tomorrow yesterday day days week weeks month months year years hour hours daily weekly monthly yearly orders returns purchases cart bag wishlist details info information about overview summary statistics stats metrics analytics insights results files folders documents photos tasks projects issues reports news replies comments posts menu navigation sidebar help")
let paired = setOf("open past last rate user main member friend keyboard direct pinned saved liked next previous prev total full advanced detailed pull api model my your our the other old version all jump archived shared") // need another of these words after them
let after: [String: [String]] = ["go": ["to", "back", "forward"], "return": ["to"], "read": ["more"], "learn": ["more"], "load": ["more", "older", "earlier"]]
let nouns = setOf("page pages list panel tab view present requests items songs videos channels period metric period date message order schedule")
let dates = setOf("january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec monday tuesday wednesday thursday friday saturday sunday mon tue wed thu fri sat sun")
let deeds = setOf("logout signout logoff delete remove unsubscribe subscribe deactivate confirm checkout buy purchase pay transfer send submit authorize oauth oauth2 approve accept reset revoke cancel follow unfollow vote upvote downvote unlike join leave invite add create compose intent donate redeem claim renew publish download export install uninstall enable disable activate restart rerun watch shorts embed") // in an address. The last ones start to play
let buttons: Set<String> = ["AXButton", "AXMenuButton", "AXPopUpButton", "AXMenuItem", "AXDisclosureTriangle"]
let english = (Locale.preferredLanguages.first ?? "en").lowercased().hasPrefix("en")
func wordsIn(_ text: String) -> [String] { return text.lowercased().split { !$0.isLetter && !$0.isNumber }.map(String.init) }
func isNumber(_ word: String) -> Bool { return word.first?.isNumber ?? false }
func holds(_ said: [String], _ list: [String]) -> Bool { let low = " " + said.joined(separator: " ") + " "; return list.contains { low.contains(" " + $0 + " ") } }

/// Whether a name says that something happens. Of a long link or row only the first `most` words count, because the rest is a title or a
/// subject that may hold any word, and a word from `both` counts only in a name of at most `short` words: "book-club" is a channel.
func does(_ said: [String], _ most: Int = 1000, _ short: Int = 1000) -> Bool {
    guard let first = said.first else { return true }; let start = Array(said.prefix(most))
    if firsts.contains(first) || holds(said, calling) || holds(start, phrases) || holds(start, secretPhrases) { return true }
    var thing = true // only words such as "your" so far
    for i in 0..<start.count {
        let word = start[i], next = i + 1 < said.count ? said[i + 1] : ""
        if (records.contains(word) && about.contains(next)) || (logs.contains(word) && ["history", "log"].contains(next)) || (word == "return" && next == "to") { continue }
        if acts.contains(word) || secrets.contains(word) { return true }
        if both.contains(word) { if said.count <= short && (i == 0 || !thing) { return true } }
        else if word.hasPrefix("un") || word.hasPrefix("re") { let rest = String(word.dropFirst(2)); if acts.contains(rest) || (both.contains(rest) && said.count <= short) { return true } }
        if !before.contains(word) && !isNumber(word) { thing = false }
    }
    return false
}
/// Whether the name of a button says that it leads somewhere. `loose` is for English web pages, where "Grades" and "December 26" do too.
func knows(_ said: [String], _ loose: Bool) -> Bool {
    guard let first = said.first, let last = said.last, !talk.contains(first) else { return false }
    let second = said.count > 1 ? said[1] : ""
    if first == "back" { return second.isEmpty || second == "to" } else if first == "page" { return isNumber(second) } // "Back this project" pays
    if let more = after[first] { return more.contains(second) }
    if leads.contains(first) || said == ["all"] || (said.count <= 4 && about.contains(last)) { return true }
    if (paired.contains(first) || isNumber(first)) && said.dropFirst().contains(where: { leads.contains($0) || nouns.contains($0) }) { return true }
    if !loose { return false }
    for i in 0..<said.count where dates.contains(said[i]) { if said.count == 1 || (i + 1 < said.count && isNumber(said[i + 1])) { return true } }
    // "Grades" and "Assignments", but not "Process" or "Deletes".
    if said.count > 4 || first.count < 5 || !first.hasSuffix("s") || ["ss", "us", "is"].contains(String(first.suffix(2))) { return false }
    return first.allSatisfy { $0.isASCII } && !does([String(first.dropLast())])
}
/// A name like "Fix the reader, working, school": a chat in a list, with how it stands. Chats that are done say so.
func isTitle(_ name: String) -> Bool {
    if !name.contains(", ") || name.contains(where: { $0.isLetter && !$0.isASCII }) { return false }
    let said = wordsIn(name.lowercased().replacingOccurrences(of: ", done", with: ""))
    return said.count >= 2 && !talk.contains(said[0]) && !does(said)
}

/// "shop.example.com" and "www.example.com" are one site; "co.uk" is not.
func site(_ host: String?) -> String { let parts = (host ?? "").lowercased().split(separator: "."); let short = parts.count > 2 && parts[parts.count - 1].count == 2 && parts[parts.count - 2].count <= 3; return parts.suffix(short ? 3 : 2).joined(separator: ".") }
/// An address that does something when it is opened, starts to play, or is a file to download.
func isDeed(_ link: URL) -> Bool {
    if ["zip", "dmg", "pkg", "exe", "msi", "iso", "csv", "ics", "xlsx", "docx"].contains(link.pathExtension.lowercased()) { return true }
    var parts = (link.path + "/" + (link.fragment ?? "")).split(separator: "/").map(String.init)
    let query = link.query ?? ""
    for pair in (query.removingPercentEncoding ?? query).split(separator: "&").map(String.init) { if !["q=", "k=", "query=", "search=", "keywords=", "utm_", "ref"].contains(where: { pair.hasPrefix($0) }) { parts.append(pair) } }
    return parts.contains { (part: String) -> Bool in let said = wordsIn(part); return said.count <= 4 && said.contains(where: { deeds.contains($0) }) }
}

/// Whether something in a window only leads to where information is shown. When in doubt it says no.
func mayPress(_ role: String, _ subrole: String, _ name: String, _ link: URL?, _ page: URL?) -> Bool {
    let said = wordsIn(name), most = said.count <= 3 ? 3 : 2
    if said.isEmpty || name.count > (role == "AXLink" || role == "AXRow" ? 300 : 160) { return false }
    switch role {
    case "AXLink":
        // Without an address, or with the one of this same page, it is a button that looks like a link.
        guard let link, (link.fragment ?? "") != "" || link.query != page?.query || plainAddress(link) != plainAddress(page) else { return !does(said) && knows(said, page != nil) }
        if does(said, most, 2) || isDeed(link) || said.contains("viewers") { return false } // a live stream would start to play
        guard ["http", "https"].contains(link.scheme ?? "") else { return link.scheme == page?.scheme }
        return page?.host != nil && site(link.host) == site(page?.host) // never off to another site
    case "AXRow": return page == nil ? !holds(said, calling) : !does(said, most, 0) // outside a web page a row is only selected
    case "AXRadioButton": return subrole == "AXTabButton" && !does(said, most, 2)
    default: return buttons.contains(role) && !does(said) && knows(said, page != nil)
    }
}
/// Names of the few ways to show one page, such as "Cost" beside "Limits". Only with these does a switch of views count as looking:
/// "Low" beside "High", or "Light" beside "Dark", would change a setting.
let views = setOf("day days week weeks month months quarter year years hour hours today yesterday hourly daily weekly monthly yearly d w m y h all overview limits usage cost costs tokens spend summary activity history recent latest newest oldest top list table chart graph grid details stats statistics unread mentions following followers live offline upcoming past completed active inbox channels videos posts threads orders returns files messages people photos events tasks favorites favourites model models provider providers project projects show by per view last this")
func isViewName(_ name: String) -> Bool {
    let said = wordsIn(name); guard !said.isEmpty, said.count <= 4, said.contains(where: { $0.count > 1 || views.contains($0) }) else { return false }
    return said.allSatisfy { views.contains($0) || (isNumber($0) && $0.count <= 4) || ($0.count == 1 && said.count > 1) }
}
let settingPages = setOf("settings preferences notifications checkout billing pricing plans subscribe") // where a choice is not a view
/// One of two to eight buttons side by side, all with such names, of which exactly one is on. "Daily" beside "Never" is a setting.
func isView(_ element: AXUIElement, _ role: String, _ subrole: String, _ name: String) -> Bool {
    let toggle = role == "AXCheckBox" && ["AXToggleButton", "AXToggle"].contains(subrole)
    guard toggle || (role == "AXRadioButton" && subrole != "AXTabButton"), isViewName(name), let over = value(element, kAXParentAttribute), CFGetTypeID(over) == AXUIElementGetTypeID() else { return false }
    let beside = (value(over as! AXUIElement, kAXChildrenAttribute) as? [AXUIElement] ?? []).filter { value($0, kAXRoleAttribute) as? String == role }
    guard (2...8).contains(beside.count), beside.allSatisfy({ isViewName(called($0)) }) else { return false }
    return beside.filter { (value($0, kAXValueAttribute) as? NSNumber)?.intValue == 1 }.count == 1
}
func called(_ element: AXUIElement) -> String { let title = value(element, kAXTitleAttribute) as? String ?? ""; let about = value(element, kAXDescriptionAttribute) as? String ?? ""; return title.isEmpty ? about : title }
/// The way back to what an app showed before the board went into it. The board asks for it by itself, never Claude, and only for
/// something that was marked as the current one then, such as a chat in a list. So the name of a chat may say anything.
func mayReturn(_ thing: Thing) -> Bool {
    let said = wordsIn(thing.name); if said.isEmpty || holds(said, calling) { return false }
    return (thing.listed && thing.name.contains(", ")) || !does(said) || (said.count > 3 && (thing.listed || !buttons.contains(thing.role)))
}
/// How much of two names is the same. A chat in a list may be called "Notes, working" first and "Notes, done" later.
func alike(_ a: String, _ b: String) -> Double { let x = Set(wordsIn(a)), y = Set(wordsIn(b)); return x.isEmpty || y.isEmpty ? 0 : Double(x.intersection(y).count) / Double(max(x.count, y.count)) }
let pressable = buttons.union(["AXLink", "AXRow", "AXRadioButton"])
/// Only a one-line search box. A box for messages, an address or a command is never typed in, whatever it is called.
let noSearch = setOf("address url website smart command commands ask run code replace add invite send message to recipient recipients amount reply comment post")
func mayType(_ role: String, _ subrole: String, _ name: String) -> Bool {
    let said = Set(wordsIn(name)); if !said.isDisjoint(with: noSearch) || !said.isDisjoint(with: secrets) { return false }
    return subrole == "AXSearchField" || (["AXTextField", "AXComboBox"].contains(role) && name.count <= 40 && !said.isDisjoint(with: ["search", "find", "filter"]))
}

// MARK: Reading a window

/// How many things of one kind and name came before, over all windows of the app.
final class Count { private var seen: [String: Int] = [:]; func next(_ role: String, _ name: String) -> Int { let key = role + " " + name; let n = seen[key] ?? 0; seen[key] = n + 1; return n } }
struct Thing { let role: String; let name: String; let nth: Int; let types: Bool; let element: AXUIElement; var now = false; var web = false; var listed = false }

let most = (nodes: 24_000, letters: 160_000, depth: 250)
let wanted = [kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute, kAXURLAttribute, kAXChildrenAttribute, "AXARIACurrent", kAXSelectedAttribute] as [String]
let skipped: Set<String> = ["AXMenuBar", "AXScrollBar", "AXColumn", "AXSecureTextField", "AXGrowArea", "AXSplitter", "AXRuler"]
let nowhere = URL(string: "about:blank")!
var quiet = false, inBrowser = false, webMade = false // an app where nothing is pressed; one that opens web pages; one that is made like that
var sawPrivate = false, sawBlocked = false, sawSlow = false // what the last look came across. `sawSlow`: there may be more than it says

final class Walk {
    var nodes = 0, letters = 0, inner = 0, cut = false, loading = false, blocked = false // `inner` counts what a web page says
    var address: URL? // of the first page in the window
    var latest = "" // the name of the last thing that can be pressed
    var things: [Thing] = [], places: [Thing] = [] // what the board may press, and everything with a name that could be a way back
    private var area: URL? // the page that is being read. Outside it are a browser's own buttons, or an ordinary Mac app
    private var foreign = !english // a language it does not read
    private var setup: Bool // settings, where a choice is not a view
    private var lists = 0, asks = 0, alerts = 0, choices = 0, slow = 0 // how many lists, dialogs and so on this is inside of
    let until: Date, count: Count
    init(until: Date, count: Count, setup: Bool = false) { self.until = until; self.count = count; self.setup = setup }

    private func words(_ value: Any?, _ limit: Int) -> String? {
        let text: String
        if let s = value as? String { text = s } else if let a = value as? NSAttributedString { text = a.string } else if let n = value as? NSNumber { text = n.stringValue } else { return nil }
        let short = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return short.isEmpty ? nil : String(short.prefix(limit))
    }

    private func inside(_ node: [String: Any]) -> String {
        var out: [String] = []
        for kid in node["k"] as? [[String: Any]] ?? [] { if out.count > 12 { break }; if let text = (kid["v"] ?? kid["t"] ?? kid["d"]) as? String { out.append(text) } else { let more = inside(kid); if !more.isEmpty { out.append(more) } } }
        return out.joined(separator: " ")
    }
    /// One thing in a window with everything inside it. Nil when it holds no words.
    func take(_ element: AXUIElement, _ depth: Int = 0) -> [String: Any]? {
        if slow > 2 || Date() > until { sawSlow = true; cut = true; return nil }
        if nodes >= most.nodes || letters >= most.letters || depth > most.depth { cut = true; return nil }
        nodes += 1; var found: CFArray?
        let got = AXUIElementCopyMultipleAttributeValues(element, wanted as CFArray, AXCopyMultipleAttributeOptions(), &found)
        if got == .cannotComplete { slow += 1; sawSlow = true } // an app that hangs is not asked again and again
        guard got == .success, let all = found as? [AnyObject], all.count == wanted.count else { return nil }
        let role = all[0] as? String ?? "", subrole = all[1] as? String ?? ""
        if skipped.contains(role) || skipped.contains(subrole) || (role == "AXMenu" && area == nil) { return nil }
        let link = all[5] as? URL
        if ["AXTextField", "AXTextArea", "AXComboBox"].contains(role) { let said = wordsIn((words(all[2], 200) ?? "") + " " + (words(all[3], 200) ?? "")); if !secrets.isDisjoint(with: said) || holds(said, secretPhrases) { return nil } }
        let outer = area, tongue = foreign, chosen = setup
        if role == "AXWebArea" {
            if let link, isBrowsersOwn(link) { return nil }
            if let link, isNever(page: link) { blocked = true; return nil }
            if address == nil { address = link }
            if area == nil {
                let language = (value(element, "AXLanguage") as? String ?? "").lowercased(); foreign = !english || !(language.isEmpty || language.hasPrefix("en"))
                area = link ?? nowhere; if !settingPages.isDisjoint(with: wordsIn((link?.path ?? "") + " " + (link?.fragment ?? ""))) { setup = true }
            }
            var loaded: CFTypeRef?
            if AXUIElementCopyAttributeValue(element, "AXLoaded" as CFString, &loaded) == .success, let done = loaded as? Bool, !done { loading = true }
        }
        let page = area
        var node: [String: Any] = ["r": role.hasPrefix("AX") ? String(role.dropFirst(2)) : role]
        if subrole.hasPrefix("AXLandmark") { node["s"] = String(subrole.dropFirst(2)) }
        for (key, at, limit) in [("t", 2, 600), ("d", 3, 600), ("v", 4, 20_000)] { if let text = words(all[at], limit) { node[key] = text; letters += text.count; if page != nil { inner += text.count } } }
        // Where a link goes, without the part that may hold a key to somebody's account.
        if role == "AXLink", let link, var parts = URLComponents(url: link, resolvingAgainstBaseURL: true), ["http", "https"].contains(parts.scheme ?? "") { parts.query = nil; parts.fragment = nil; parts.user = nil; parts.password = nil; if let text = parts.string { node["u"] = String(text.prefix(200)) } }
        else if role == "AXLink", let link, let page, link.scheme == page.scheme, link.path.count > 1 { node["u"] = String(link.path.prefix(200)) } // inside an app made like a browser
        let isAlert = role == "AXSheet" || ["AXSystemDialog", "AXApplicationAlert", "AXApplicationAlertDialog"].contains(subrole)
        let isAsk = subrole == "AXDialog" || subrole == "AXApplicationDialog", isChoice = role == "AXPopUpButton"
        let isList = ["AXList", "AXOutline", "AXTable"].contains(role) || subrole == "AXLandmarkNavigation"
        if isAlert { alerts += 1 }; if isAsk { asks += 1 }; if isList { lists += 1 }; if isChoice { choices += 1 }
        let kids = (all[6] as? [AXUIElement] ?? []).compactMap { take($0, depth + 1) }; if !kids.isEmpty { node["k"] = kids }
        if isAlert { alerts -= 1 }; if isAsk { asks -= 1 }; if isList { lists -= 1 }; if isChoice { choices -= 1 }
        // What can be pressed or searched gets the name the board will ask for it by.
        let own = (node["t"] as? String) ?? (node["d"] as? String) ?? ""
        let isMenu = role == "AXPopUpButton" || role == "AXMenuButton"
        // Never in a message that waits for an answer, and of a browser itself only its tabs and the way back. A choice from a list is a setting, and the menu of a Mac app would stay open on the screen.
        var shut = quiet || alerts > 0 || (role == "AXMenuItem" && choices > 0) || (isChoice && node["v"] != nil)
        if page == nil && !["back", "go back"].contains(own.lowercased()) && (isMenu || (inBrowser && subrole != "AXTabButton")) { shut = true }
        let types = !shut && mayType(role, subrole, own)
        let named = types || pressable.contains(role) || role == "AXCheckBox"
        let name = !named ? "" : String((own.isEmpty && !types ? inside(node) : own).split(whereSeparator: \.isWhitespace).joined(separator: " ").prefix(300))
        let said = wordsIn(name); if named { latest = name }
        // In a dialog, and in a language it does not read, a button needs a word that is known for sure.
        if buttons.contains(role) && !isMenu && (asks > 0 || foreign) && !knows(said, false) { shut = true }
        if role == "AXMenuItem" && all[4] is NSNumber && !isViewName(name) { shut = true } // one that is ticked or not
        if foreign && name.contains("(") { shut = true } // "Allgemein (Sprachkanal)" joins a call
        if pressable.contains(role) && !name.isEmpty && !quiet && alerts == 0 {
            let current = all[7] as? String
            let now = (current != nil && !["", "false"].contains(current!)) || (role == "AXRow" && all[8] as? Bool == true) || (subrole == "AXTabButton" && (all[4] as? NSNumber)?.intValue == 1)
            places.append(Thing(role: role, name: name, nth: 0, types: false, element: element, now: now, web: page != nil, listed: lists > 0)); if now { node["c"] = name }
        }
        let isShown = named && !types && !shut && !setup && asks == 0 && isView(element, role, subrole, name); if isShown { node["g"] = "view" }
        // On a web page a menu only opens, whoever it is named after, and a chat in a list only shows.
        let opens = page != nil && ((isMenu && !does(said)) || (role == "AXButton" && lists > 0 && asks == 0 && !foreign && !setup && isTitle(name)))
        let shows = isShown || opens
        if !shut { if types || shows || mayPress(role, subrole, name, link, page) {
            let nth = count.next(role, name)
            things.append(Thing(role: role, name: name, nth: nth, types: types, element: element, web: page != nil))
            node["p"] = name; node["n"] = nth; if types { node["a"] = "type" }
        } }
        area = outer; foreign = tongue; setup = chosen
        let speaks = node["t"] != nil || node["d"] != nil || node["v"] != nil || types
        if !speaks && kids.isEmpty { return nil }; if !speaks && kids.count == 1 && role == "AXGroup" && node["s"] == nil { return kids[0] }
        return node
    }
}

struct Window { let title: String; let page: URL?; let tree: [String: Any]; let letters: Int; let inner: Int; let cut: Bool; let loading: Bool; let things: [Thing]; let places: [Thing] }
/// Where a page is, without the part that may hold a key to somebody's account. Only which video it is stays, as in "/watch?v=...".
func spot(_ w: Window) -> String {
    guard let p = w.page, var parts = URLComponents(url: p, resolvingAgainstBaseURL: true) else { return "" }
    var video: [URLQueryItem] = []
    if parts.path == "/watch" { for item in parts.queryItems ?? [] { if item.name == "v" && video.isEmpty { video.append(item) } } }
    parts.query = nil; parts.fragment = nil; parts.user = nil; parts.password = nil
    if !video.isEmpty { parts.queryItems = video }
    return String((parts.string ?? "").prefix(300))
}

func value(_ element: AXUIElement, _ name: String) -> CFTypeRef? { var v: CFTypeRef?; let got = AXUIElementCopyAttributeValue(element, name as CFString, &v); if got == .cannotComplete { sawSlow = true }; return got == .success ? v : nil }
/// A page in a window that is covered no longer says what changed on it, until something asks it a question it has to work out. So it is
/// asked what is in the middle of the window. That only reads, and the answer does not matter: the next look sees what is new.
func nudge(_ app: AXUIElement, _ window: AXUIElement) {
    var corner = CGPoint.zero, size = CGSize.zero, hit: AXUIElement?
    guard let a = value(window, kAXPositionAttribute), let b = value(window, kAXSizeAttribute), CFGetTypeID(a) == AXValueGetTypeID(), CFGetTypeID(b) == AXValueGetTypeID() else { return }
    AXValueGetValue(a as! AXValue, .cgPoint, &corner); AXValueGetValue(b as! AXValue, .cgSize, &size)
    AXUIElementCopyElementAtPosition(app, Float(corner.x + size.width / 2), Float(corner.y + size.height / 2), &hit)
}
var known: [AXUIElement] = [] // the windows of the last look. An app on another desktop does not list them, but they still answer

/// The window in front first, then the others. At most five.
func windows(of app: AXUIElement, until: Date) -> [Window] {
    var list: [AXUIElement] = []
    for name in [kAXFocusedWindowAttribute, kAXMainWindowAttribute] { if let w = value(app, name), CFGetTypeID(w) == AXUIElementGetTypeID() { list.append(w as! AXUIElement) } }
    list += value(app, kAXWindowsAttribute) as? [AXUIElement] ?? []
    if list.isEmpty { list = known }
    var seen: [AXUIElement] = []
    for w in list where !seen.contains(where: { CFEqual($0, w) }) { seen.append(w) }
    let count = Count(); known = Array(seen.prefix(5))
    return known.compactMap { w in
        let title = value(w, kAXTitleAttribute) as? String ?? ""
        if privateWindow.contains(where: { title.lowercased().contains($0) }) { sawPrivate = true; return nil }
        let walk = Walk(until: until, count: count, setup: wordsIn(title).contains(where: { ["settings", "preferences"].contains($0) }))
        let found = walk.take(w); if walk.blocked { sawBlocked = true }; if webMade { nudge(app, w) }
        guard let tree = found else { return nil }
        return Window(title: String(title.prefix(300)), page: walk.address, tree: tree, letters: walk.letters, inner: walk.inner, cut: walk.cut, loading: walk.loading, things: walk.things, places: walk.places)
    }
}

// MARK: The small label that says a read is going on

func label(_ text: String) -> NSPanel {
    let words = NSTextField(labelWithString: text); words.font = .systemFont(ofSize: 13, weight: .medium); words.sizeToFit()
    let size = NSSize(width: words.frame.width + 32, height: 34)
    let panel = NSPanel(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    let back = NSVisualEffectView(frame: NSRect(origin: .zero, size: size))
    back.material = .hudWindow; back.state = .active; back.wantsLayer = true; back.layer?.cornerRadius = 17; back.layer?.masksToBounds = true; words.frame.origin = NSPoint(x: 16, y: (size.height - words.frame.height) / 2); back.addSubview(words)
    panel.contentView = back; panel.isOpaque = false; panel.backgroundColor = .clear; panel.hasShadow = true; panel.level = .statusBar; panel.ignoresMouseEvents = true; panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
    if let screen = NSScreen.main { panel.setFrameOrigin(NSPoint(x: screen.visibleFrame.midX - size.width / 2, y: screen.visibleFrame.maxY - size.height - 8)) }
    panel.orderFrontRegardless(); return panel
}

// MARK: Pressing, searching, scrolling

func actions(_ element: AXUIElement) -> [String] { var names: CFArray?; return AXUIElementCopyActionNames(element, &names) == .success ? names as? [String] ?? [] : [] }
/// Asks the app to do what a click on this would do. No mouse, no keys, and the window stays where it is.
func press(_ thing: Thing) -> Bool {
    // Apps use one place for different things as a list moves on. It is pressed only while it still has the name it was chosen by.
    let again = Walk(until: Date().addingTimeInterval(2), count: Count()); _ = again.take(thing.element)
    if again.latest != thing.name { return false }
    let can = actions(thing.element).contains("AXPress")
    if thing.role == "AXRow" && !(thing.web && can) { return AXUIElementSetAttributeValue(thing.element, kAXSelectedAttribute as CFString, kCFBooleanTrue) == .success } // in the Finder or in Mail: selected, never opened
    guard can else { return false }
    let result = AXUIElementPerformAction(thing.element, "AXPress" as CFString)
    return result == .success || result == .cannotComplete // it may answer late
}
func type(_ text: String, into thing: Thing) -> Bool {
    guard thing.types else { return false }
    AXUIElementSetAttributeValue(thing.element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    guard AXUIElementSetAttributeValue(thing.element, kAXValueAttribute as CFString, text as CFString) == .success else { return false }
    if actions(thing.element).contains("AXConfirm") { AXUIElementPerformAction(thing.element, "AXConfirm" as CFString) }
    return true
}
func changed(_ before: [Window], _ after: [Window]) -> Bool {
    let names = { (all: [Window]) in Set(all.flatMap { $0.things.map { $0.name } }) }; let size = { (all: [Window]) in all.reduce(0) { $0 + $1.letters } }
    return names(before).symmetricDifference(names(after)).count > 1 || abs(size(before) - size(after)) > max(20, size(before) / 50) || before.first?.title != after.first?.title
}
func reveal(_ thing: Thing) -> Bool { AXUIElementPerformAction(thing.element, "AXScrollToVisible" as CFString) == .success }

/// How long nobody has touched the mouse or the keyboard, in seconds. macOS keeps the time; what was pressed is not known here.
func untouched() -> Double {
    let system = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("IOHIDSystem")); if system == 0 { return 999 }
    let time = IORegistryEntryCreateCFProperty(system, "HIDIdleTime" as CFString, kCFAllocatorDefault, 0); IOObjectRelease(system)
    guard let number = time?.takeRetainedValue() as? NSNumber else { return 999 }; return number.doubleValue / 1_000_000_000
}

// MARK: Which apps are open

let anyPage = URL(string: "https://example.com")!
func openApps() -> [NSRunningApplication] { NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && !isNever(app: $0.bundleIdentifier) } }
/// Apps on this Mac that are not open, so that one can be opened when it is asked for.
func otherApps(than open: Set<String>) -> [[String: Any]] {
    let files = FileManager.default; let home = files.homeDirectoryForCurrentUser
    let places = [URL(fileURLWithPath: "/Applications"), URL(fileURLWithPath: "/Applications/Utilities"), URL(fileURLWithPath: "/System/Applications"), home.appendingPathComponent("Applications")]
    return places.flatMap { (try? files.contentsOfDirectory(at: $0, includingPropertiesForKeys: nil)) ?? [] }.filter { $0.pathExtension == "app" }.compactMap { at in
        guard let id = Bundle(url: at)?.bundleIdentifier, !open.contains(id), !isNever(app: id) else { return nil }
        return ["name": at.deletingPathExtension().lastPathComponent, "id": id]
    }
}
/// Browsers, and apps made like one, describe their page only a few seconds after something that reads asks for it.
func isWebMade(_ app: URL) -> Bool {
    let main = Bundle(url: app)?.object(forInfoDictionaryKey: "NSPrincipalClass") as? String ?? ""
    let engine = app.appendingPathComponent("Contents/Frameworks/Chromium Embedded Framework.framework").path
    return main == "AtomApplication" || main == "BrowserCrApplication" || FileManager.default.fileExists(atPath: engine)
}
func browsers() -> Set<String> { Set(NSWorkspace.shared.urlsForApplications(toOpen: anyPage).compactMap { Bundle(url: $0)?.bundleIdentifier }) }

// MARK: Doing it

let given = CommandLine.arguments
let command = given.count > 1 ? given[1] : ""
func option(_ name: String) -> String? { guard let at = given.firstIndex(of: name), at + 1 < given.count else { return nil }; return given[at + 1] }

let once = NSLock() // the first answer counts
var leave: () -> Void = {} // puts everything back as it was found, whichever way this ends
/// The answer goes to a file the board made for it, which nobody else can open, or to the terminal.
func answer(_ result: [String: Any]) -> Never {
    once.lock(); leave(); if command == "watch" { if let path = option("--out") { _ = put(result, path) }; exit(0) }
    let data = (try? JSONSerialization.data(withJSONObject: result)) ?? Data("{}".utf8)
    guard let path = option("--out") else { FileHandle.standardOutput.write(data); exit(0) }
    let file = Darwin.open(path, O_WRONLY | O_TRUNC | O_NOFOLLOW); guard file >= 0 else { exit(2) }
    var about = stat()
    guard fstat(file, &about) == 0, about.st_uid == getuid(), about.st_mode & 0o077 == 0 else { exit(2) }
    FileHandle(fileDescriptor: file).write(data); close(file); exit(0)
}
/// While it follows an app, each answer is written to a new file that only this person can open, and then takes the place of the last one.
/// So the board never reads half of one.
func put(_ result: [String: Any], _ path: String) -> Bool {
    guard let data = try? JSONSerialization.data(withJSONObject: result) else { return false }
    let fresh = path + ".new"; unlink(fresh)
    let file = Darwin.open(fresh, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600); if file < 0 { return false }
    var whole = true
    do { try FileHandle(fileDescriptor: file).write(contentsOf: data) } catch { whole = false }
    close(file)
    return whole && rename(fresh, path) == 0
}
func problem(_ code: String, _ more: [String: Any] = [:]) -> Never { answer(["ok": false, "problem": code].merging(more) { a, _ in a }) }

/// The page that was asked for, wherever its address says "www." or carries more than was asked.
func isSame(_ shown: URL?, _ asked: URL) -> Bool { plainAddress(shown) == plainAddress(asked) && (asked.query == nil || shown?.query == asked.query) }
/// Or a part of it that the site went to by itself, as from "following" to "following/live".
func isWithin(_ shown: URL?, _ asked: URL) -> Bool { isSame(shown, asked) || (asked.path.count > 1 && plainAddress(shown).hasPrefix(plainAddress(asked) + "/")) }
func plainAddress(_ url: URL?) -> String { guard let url else { return "" }; let host = (url.host ?? "").replacingOccurrences(of: "www.", with: ""); return host + (url.path == "/" ? "" : url.path) }

/// Opens an app, or a page in it. It stays behind the others unless `front` says otherwise.
func open(_ app: URL, _ page: URL? = nil, front: Bool = false, wait: Double) {
    let how = NSWorkspace.OpenConfiguration(); how.activates = front; how.addsToRecentItems = false; let done = DispatchSemaphore(value: 0)
    if let page { NSWorkspace.shared.open([page], withApplicationAt: app, configuration: how) { _, _ in done.signal() } }
    else { NSWorkspace.shared.openApplication(at: app, configuration: how) { _, _ in done.signal() } }
    _ = done.wait(timeout: .now() + wait)
}

/// Reads an app once, after a step in it if there is one. With "watch" it stays, and tells every change until the board has seen enough.
func read() -> Never {
    let born = Date(), follows = command == "watch" // that only looks: it opens, presses and brings forward nothing
    guard let id = option("--app") else { problem("no app") }
    if isNever(app: id) { problem("never") }
    let page: URL? = follows ? nil : option("--open").flatMap { URL(string: $0) }
    if let page, page.scheme != "https" || isNever(page: page) { problem("never") }
    guard AXIsProcessTrusted() else { problem("not allowed") }
    let find = { NSRunningApplication.runningApplications(withBundleIdentifier: id).first }
    guard let place = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) else { problem("not there") }
    let act: String? = follows ? nil : option("--do"); quiet = among(neverPressed, id); if act != nil && quiet { problem("not here") }
    // The board waits 75 seconds, and 30 for the way back. An app that hangs must not outlast that.
    let limit: Double = act == "back" ? 22 : 62
    if !follows { DispatchQueue.main.asyncAfter(deadline: .now() + limit) { problem("slow") } }
    let before = NSWorkspace.shared.frontmostApplication; var launched = false
    if find() == nil {
        if act != nil || quiet || follows { problem("not open") }
        launched = true; open(place, page, wait: 15)
        for _ in 0..<40 where find() == nil { usleep(250_000) }
        usleep(1_500_000)
    }
    guard let app = find() else { problem("not open") }
    let name = app.localizedName ?? id, target = option("--name") ?? ""; var shown: NSPanel?
    if follows { DispatchQueue.main.async { let sign = label("Manifest is following \(name)"); DispatchQueue.main.asyncAfter(deadline: .now() + 3) { sign.orderOut(nil) } } }
    else { DispatchQueue.main.sync { shown = label(act == nil ? "Manifest is reading \(name)" : act == "type" ? "Manifest is searching in \(name)" : act == "back" ? "Manifest is going back in \(name)" : "Manifest is opening \(target.count > 40 ? String(target.prefix(40)) + "…" : target) in \(name)") } }
    _ = shown

    AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 2.5) // for everything that is asked, not for one element only
    let element = AXUIElementCreateApplication(app.processIdentifier)
    inBrowser = browsers().contains(id); webMade = inBrowser || isWebMade(place); let web = webMade
    // Browsers, and apps made like one, describe their pages only when something that reads asks them to. Put back afterwards, unless it was on:
    // then something else reads this app too. When that one ends first, the pages go silent, and it is asked for once more.
    let asks = ["AXManualAccessibility", "AXEnhancedUserInterface"]
    let were = asks.contains(where: { value(element, $0) as? Bool ?? false }); var mine = !were, asked = Date.distantPast
    func listen() {
        if Date().timeIntervalSince(asked) < 5 { return } // asking again within two seconds starts their own wait again
        if asked != Date.distantPast { mine = true }
        asked = Date(); for a in asks { AXUIElementSetAttributeValue(element, a as CFString, kCFBooleanTrue) }
    }
    var fronted = false, away = launched || page != nil // it was brought forward; the person's own app may be behind it
    func giveBack() {
        guard away, let before, let front = NSWorkspace.shared.frontmostApplication, before.processIdentifier != app.processIdentifier else { return }
        let now = front.processIdentifier
        if now == app.processIdentifier || (fronted && now == before.processIdentifier) { away = false; if let its = before.bundleURL { open(its, front: true, wait: 5) } } // not when they went elsewhere
    }
    leave = { if mine { for a in asks { AXUIElementSetAttributeValue(element, a as CFString, kCFBooleanFalse) } }; giveBack() }
    listen()
    /// Never while somebody types or moves the mouse: what they type would land in this app.
    func comeForward() { if !fronted && untouched() > 3 { fronted = true; away = true; if let its = app.bundleURL { open(its, front: true, wait: 5) } } }

    let host = option("--site")
    let here = { (all: [Window]) -> [Window] in guard let host else { return all }; let mine = all.filter { site($0.page?.host) == site(host) }; return mine.isEmpty ? Array(all.prefix(1)) : mine }
    if follows { follow(app, element, id, name, host, here, listen) }

    let start = Date(); let gone = { Date().timeIntervalSince(start) }
    let room: Double = (page == nil ? 16 : 28) + (launched ? 12 : 0) + (act == nil ? 0 : 10)
    let end = min(start.addingTimeInterval(room), born.addingTimeInterval(54))
    if let page, !launched {
        var opened = false // the page may be on screen already. Then it is read where it is
        while gone() < 5 { let all = windows(of: element, until: Date().addingTimeInterval(1.5)); opened = all.contains { isSame($0.page, page) }; if opened || all.contains(where: { $0.inner > 0 }) { break }; usleep(400_000) }
        if !opened { open(place, page, wait: 10) }
    }
    // A step that was chosen from the last read: the same thing is looked up again by its name, and checked again here. And only while the
    // app still shows the page it was chosen on. When the person went elsewhere meanwhile, it stays there.
    let left = option("--still"); let there = { (all: [Window]) -> Bool in all.contains { left == ($0.page == nil ? $0.title : spot($0)) } }
    var stood: [Window]? // how it looked before the press
    if act == "back" {
        var all: [Window] = []
        while true { all = windows(of: element, until: Date().addingTimeInterval(6)); if !web || gone() > 8 || all.contains(where: { $0.inner > 0 }) { break }; listen(); usleep(400_000) }
        if !there(all) { answer(["ok": true, "app": name, "windows": [], "back": "moved on"]) }
        var match: Thing?; var much: Double = 0.59
        for t in all.flatMap({ $0.places }) where t.role == option("--role") && mayReturn(t) { let same: Double = t.name == target ? 2 : alike(t.name, target); if same > much { match = t; much = same } }
        guard let near = match else { problem("gone", ["app": name]) }
        let did = near.now || press(near); usleep(600_000)
        answer(["ok": did, "problem": "did not work", "app": name, "windows": [], "back": near.now ? "there already" : "pressed"])
    }
    if let act {
        let role = option("--role") ?? "", nth = Int(option("--nth") ?? "0") ?? 0
        var match: Thing?; var all: [Window] = []; var moved = false
        while match == nil && gone() < 9 {
            all = here(windows(of: element, until: Date().addingTimeInterval(6))); moved = left != nil && !there(all)
            if !moved { match = all.flatMap { $0.things }.first { $0.role == role && $0.name == target && $0.nth == nth } } // never another one of the same name
            if match == nil { if web && !all.contains(where: { $0.inner > 0 }) { listen() }; usleep(500_000) }
        }
        guard let thing = match else { problem(moved ? "moved on" : "gone", ["app": name]) }
        let text = (option("--text") ?? "").components(separatedBy: .newlines).joined(separator: " ")
        let did = act == "press" ? !thing.types && press(thing) : act == "type" ? type(String(text.prefix(80)), into: thing) : act == "scroll" ? reveal(thing) : false
        if !did { problem("did not work", ["app": name]) }
        if act == "press" { stood = all }; usleep(900_000)
    }

    let from = Date(); let waited = { Date().timeIntervalSince(from) }; var best: [Window] = []; var last = -1; var steady = 0
    while Date() < end {
        if fronted && away && untouched() < 1 { giveBack() } // they are back at the keyboard
        var now = windows(of: element, until: min(end, Date().addingTimeInterval(9)))
        if let page {
            let home = plainAddress(URL(string: "https://\(page.host ?? "")"))
            // Sites send people on to another address. It is taken as the answer only when the one that was asked for does not come:
            // first another page of the same site, then whatever is in front, such as a page to sign in.
            if let exact = now.first(where: { isWithin($0.page, page) }) { now = [exact] }
            else if waited() > 6, let near = now.first(where: { plainAddress($0.page).hasPrefix(home) }) { now = [near] }
            else { now = waited() > 9 ? Array(now.prefix(1)) : [] }
        }
        else { now = here(now) }
        let inner = now.reduce(0) { $0 + $1.inner }; let whole = now.reduce(0) { $0 + $1.letters }
        let letters = web && waited() < 7 ? inner : whole // the tabs of a browser are there long before its page
        if !now.isEmpty { best = now }; if web && inner == 0 { listen() }
        steady = last > 0 && abs(letters - last) <= last / 50 ? steady + 1 : 0; last = letters // counters and chats never stand quite still
        if sawBlocked && inner == 0 && waited() > 3 && page == nil { problem("never", ["app": name]) }
        // A window behind others may not draw what the press opened. If nothing seems to happen, it comes forward for a moment.
        let still = stood.map { !changed($0, now) } ?? false
        if still && waited() < 7 { if waited() > 3 { comeForward() }; usleep(600_000); continue }
        let enough = letters > (act == nil ? 300 : 60) && !now.contains { $0.loading }
        if enough && steady >= 1 && waited() > (page == nil ? 1.5 : 3) { break }
        // A window that is covered, or on another desktop, may not draw itself. It comes forward for a moment, and goes back.
        if waited() > (page == nil ? 5 : 9) && letters <= (act == nil ? 300 : 60) { comeForward() }
        if waited() > (page == nil ? 11 : 20) + (launched ? 10 : 0) { break }
        usleep(700_000)
    }
    if best.isEmpty { problem(sawBlocked ? "never" : sawPrivate ? "private" : "no window", ["app": name]) }
    answer(["ok": true, "app": name, "id": id, "windows": told(best)])
}
/// What the board gets of a window. Of one that is `hidden` only where it is.
func told(_ all: [Window], hidden: Bool = false) -> [[String: Any]] {
    return all.map { w -> [String: Any] in
        var out: [String: Any] = ["title": w.title, "tree": w.tree, "cut": w.cut]; if w.page != nil { out["page"] = spot(w) }
        if hidden { out["title"] = ""; out["tree"] = ["r": "Window"] }
        return out
    }
}

// MARK: Following an app

func awake() -> Double { return ProcessInfo.processInfo.systemUptime } // in seconds. The time the Mac sleeps does not count
func isLocked() -> Bool { return (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool ?? false }
/// The board has seen enough. Nothing of what the app showed is left behind, also when the board is no longer there to tidy up.
func finish() -> Never { once.lock(); leave(); if let file = option("--out") { unlink(file); unlink(file + ".new") }; exit(0) }
var kept: [Any] = [] // must stay as long as the app runs

/// Looks at an app about once a second, for hours, and writes down what it shows when that has changed. A plain loop: which changes apps
/// tell about by themselves is different in every app.
func follow(_ app: NSRunningApplication, _ element: AXUIElement, _ id: String, _ name: String, _ host: String?, _ here: @escaping ([Window]) -> [Window], _ listen: @escaping () -> Void) -> Never {
    guard let file = option("--out") else { problem("no file") }
    let wish: Double = Double(option("--every") ?? "1000") ?? 1000
    let every: Double = max(500, wish) / 1000
    signal(SIGTERM, SIG_IGN); let asked = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main); asked.setEventHandler { finish() }; asked.resume()
    // Without this macOS slows down an app that has no window. The Mac may still go to sleep.
    kept = [asked, ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Following an app")]

    var beat = 0, heard = awake()
    /// The board touches a file every three seconds for as long as it wants to know.
    func isWanted() -> Bool {
        var about = stat()
        if lstat(file + ".on", &about) != 0 { return beat == 0 && awake() - heard < 12 }
        if about.st_mtimespec.tv_sec != beat { beat = about.st_mtimespec.tv_sec; heard = awake() }
        return awake() - heard < 12
    }
    var sent = Data(), n = 0, unsure = 0.0, took = 0.0
    func look() {
        if app.isTerminated { problem("not open", ["app": name]) }; if !AXIsProcessTrusted() { problem("not allowed", ["app": name]) }
        if isLocked() { return } // nobody is looking, and pages stand still
        let start = awake(); sawPrivate = false; sawBlocked = false; sawSlow = false
        let all = windows(of: element, until: Date().addingTimeInterval(9)); let now = here(all); took = awake() - start
        let inner = now.reduce(0) { $0 + $1.inner }; let blocked = sawBlocked && inner == 0; let blank = webMade && inner == 0 && !blocked && !sawPrivate
        // An app that hangs, or a page that is loading, shows less than there is. That is believed only when it stays so.
        if blank { listen() }; if !sawSlow && !blank && !now.contains(where: { $0.loading }) { unsure = 0 } else if unsure == 0 { unsure = awake() }
        if unsure > 0 && awake() - unsure < 10 { return }
        // Where the person goes meanwhile is theirs: of a page on another site the board only gets to know that it is another one.
        let elsewhere = host != nil && !now.contains { site($0.page?.host) == site(host) }
        let why = blocked ? "never" : sawPrivate ? "private" : sawSlow ? "slow" : "no window"
        var out: [String: Any] = ["ok": true, "app": name, "id": id, "windows": told(now, hidden: elsewhere)]
        if now.isEmpty || blocked { out = ["ok": false, "app": name, "problem": why] } // not the end: the window may come back
        out["front"] = NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier
        guard let data = try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), data != sent else { return }
        n += 1; out["n"] = n; out["at"] = Int(Date().timeIntervalSince1970 * 1000)
        once.lock(); if put(out, file) { sent = data }; once.unlock()
    }
    while true {
        autoreleasepool { look() } // or hours of looking would fill the memory
        // Never more than a third of the time, however big the window is.
        let next = awake() + max(every - took, took * 2)
        while awake() < next { if !isWanted() { finish() }; usleep(100_000) }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
switch command {
case "list":
    let web = browsers(); let usual = NSWorkspace.shared.urlForApplication(toOpen: anyPage).flatMap { Bundle(url: $0)?.bundleIdentifier }
    answer(["ok": true, "others": otherApps(than: Set(NSWorkspace.shared.runningApplications.compactMap { $0.bundleIdentifier })), "apps": openApps().map { a -> [String: Any] in ["name": a.localizedName ?? "", "id": a.bundleIdentifier ?? "", "browser": web.contains(a.bundleIdentifier ?? ""), "usual": a.bundleIdentifier == usual] }])
case "check":
    answer(["ok": true, "allowed": AXIsProcessTrusted()])
case "ask":
    // Shows macOS's own question, then waits a while for the person to turn it on.
    let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
    if AXIsProcessTrustedWithOptions(options) { answer(["ok": true, "allowed": true]) }
    let until = Date().addingTimeInterval(240)
    Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in if AXIsProcessTrusted() || Date() > until { answer(["ok": true, "allowed": AXIsProcessTrusted()]) } }
    app.run()
case "read", "watch":
    // Pages can be nested very deep, so this gets more room than a thread usually has.
    let work = Thread { read() }; work.stackSize = 32 << 20; work.qualityOfService = command == "watch" ? .utility : .userInitiated; work.start()
    app.run()
default:
    print("This small app belongs to Manifest. It reads other apps' windows when you ask the board to."); exit(0)
}
