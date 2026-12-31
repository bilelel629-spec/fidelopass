import AppKit
import ServiceManagement

struct EngineEvent: Decodable {
    let kind: String
    let formats: [String]?
    let ports: [String]?
    let message: String?
    let status: String?
    let artwork: String?
    let format: String?
    let connected: Bool?
    let simulated: Bool?
    let title: String?
    let linked: Bool?
    let unlinked: Bool?
    let token: String?
    let commerce: String?
    let shop: String?
    let ok: Bool?
    let server: String?
}

/// Jeton de la caisse, gardé dans le trousseau du Mac.
enum TokenStore {
    private static func query(_ server: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "com.fidelopass.connect",
         kSecAttrAccount as String: server]
    }

    static func read(_ server: String) -> String? {
        var search = query(server)
        search[kSecReturnData as String] = true
        // Au démarrage de la caisse, mieux vaut redemander l'association qu'ouvrir une fenêtre du système.
        SecKeychainSetUserInteractionAllowed(false)
        defer { SecKeychainSetUserInteractionAllowed(true) }
        var item: CFTypeRef?
        guard SecItemCopyMatching(search as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func save(_ token: String?, for server: String) -> Bool {
        SecItemDelete(query(server) as CFDictionary)
        guard let token else { return true }
        var item = query(server)
        item[kSecValueData as String] = Data(token.utf8)
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }
}

/// Message posé au-dessus de la caisse, même en plein écran, sans jamais prendre le clavier ni la souris.
final class ScanNotice {
    private let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 380, height: 92),
                                styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    private let icon = NSImageView()
    private let title = NSTextField(labelWithString: "")
    private let detail = NSTextField(wrappingLabelWithString: "")
    private var hideTimer: Timer?

    init() {
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        panel.ignoresMouseEvents = true
        panel.hidesOnDeactivate = false
        panel.canHide = false
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true

        let surface = NSView()
        surface.wantsLayer = true
        surface.layer?.backgroundColor = NSColor(srgbRed: 0.15, green: 0.14, blue: 0.37, alpha: 1).cgColor
        surface.layer?.cornerRadius = 18
        title.font = .systemFont(ofSize: 19, weight: .bold)
        title.textColor = .white
        detail.font = .systemFont(ofSize: 14, weight: .medium)
        detail.textColor = NSColor(white: 0.9, alpha: 1)
        detail.maximumNumberOfLines = 2
        let text = NSStackView(views: [title, detail])
        text.orientation = .vertical
        text.alignment = .leading
        text.spacing = 3
        let content = NSStackView(views: [icon, text])
        content.spacing = 14
        content.edgeInsets = NSEdgeInsets(top: 14, left: 18, bottom: 14, right: 18)
        content.translatesAutoresizingMaskIntoConstraints = false
        surface.addSubview(content)
        icon.setContentHuggingPriority(.required, for: .horizontal)
        NSLayoutConstraint.activate([
            content.leadingAnchor.constraint(equalTo: surface.leadingAnchor),
            content.trailingAnchor.constraint(equalTo: surface.trailingAnchor),
            content.topAnchor.constraint(equalTo: surface.topAnchor),
            content.bottomAnchor.constraint(equalTo: surface.bottomAnchor),
            icon.widthAnchor.constraint(equalToConstant: 34),
        ])
        panel.contentView = surface
    }

    func show(_ heading: String, _ message: String, symbol: String, color: NSColor) {
        title.stringValue = heading
        detail.stringValue = message
        icon.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
            .withSymbolConfiguration(.init(pointSize: 30, weight: .bold))
        icon.contentTintColor = color
        // L'écran de la fenêtre active, donc celui de la caisse.
        if let area = (NSScreen.main ?? NSScreen.screens.first)?.visibleFrame {
            panel.setFrameOrigin(NSPoint(x: area.maxX - panel.frame.width - 18, y: area.maxY - panel.frame.height - 18))
        }
        panel.orderFrontRegardless()
        hideTimer?.invalidate()
        hideTimer = Timer.scheduledTimer(withTimeInterval: 4, repeats: false) { [weak self] _ in self?.panel.orderOut(nil) }
    }
}

final class ConnectApp: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 680, height: 650),
                                  styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
    private let process = Process()
    private let input = Pipe()
    private let output = Pipe()
    private let ports = NSPopUpButton()
    private let formats = NSPopUpButton()
    private let baud = NSTextField(string: "9600")
    private let simulation = NSTextField(string: "")
    private let url = NSTextField()
    private let pairing = NSTextField()
    private let settings = UserDefaults.standard
    private let notice = ScanNotice()
    private let code = NSImageView()
    private enum Page { case home, link, connect, test, settings }
    private var page: Page = .home
    private let stage = NSStackView()
    private let feedback = NSTextField(wrappingLabelWithString: "")
    private let connection = NSTextField(wrappingLabelWithString: "")
    private let summary = NSTextField(labelWithString: "")
    private let accent = NSColor(srgbRed: 0.26, green: 0.27, blue: 0.84, alpha: 1)
    private let tray = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private var testing = false
    private var server = "https://api.fidelopass.com"
    private var linked = false
    private var reachable = false
    private var shop = ""
    private var paused = false
    private var connected = false
    private var verified = false
    private var requestedConnection = false
    private var signingIn = false
    private var latestScan = ""
    private lazy var connectButton = primary("Connecter", #selector(connectScanner))
    private lazy var disconnectButton = button("Déconnecter", #selector(stop))
    private lazy var testButton = primary("Vérifier la scannette", #selector(openTest))
    private lazy var finishButton = primary("Terminer", #selector(finishTest))
    private lazy var claimButton = primary("Associer", #selector(claim))
    private lazy var loginToggle = NSButton(checkboxWithTitle: "Ouvrir Connect au démarrage du Mac", target: self, action: #selector(toggleLogin))
    private lazy var pauseItem = NSMenuItem(title: "Mettre les scans en pause", action: #selector(togglePause), keyEquivalent: "")
    private lazy var soundItem = NSMenuItem(title: "Sons", action: #selector(toggleSound), keyEquivalent: "")
    private let statusItem = NSMenuItem(title: "", action: nil, keyEquivalent: "")

    func applicationDidFinishLaunching(_ notification: Notification) {
        settings.register(defaults: ["sound": true, "baud": 9600])
        baud.stringValue = String(settings.integer(forKey: "baud"))
        url.stringValue = settings.string(forKey: "server") ?? ""
        // Ouvert avec la session: Connect reste discret près de l'horloge.
        let event = NSAppleEventManager.shared().currentAppleEvent
        let atLogin = event?.eventID == kAEOpenApplication
            && event?.paramDescriptor(forKeyword: keyAEPropData)?.enumCodeValue == keyAELaunchedAsLogInItem
        buildWindow()
        buildMenus()
        // Sans association, la fenêtre doit se voir: sinon les scans resteraient en démonstration.
        let ready = settings.string(forKey: "port") != nil && TokenStore.read(url.stringValue.isEmpty ? server : url.stringValue) != nil
        if atLogin && ready { hideWindow() } else { showWindow() }
        startEngine()
    }

    private func buildWindow() {
        window.title = "Fidelopass Connect"
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.center()
        let root = column(spacing: 0)
        root.alignment = .leading
        root.translatesAutoresizingMaskIntoConstraints = false
        let content = window.contentView!
        content.addSubview(root)
        NSLayoutConstraint.activate([
            root.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            root.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            root.topAnchor.constraint(equalTo: content.topAnchor),
            root.bottomAnchor.constraint(lessThanOrEqualTo: content.bottomAnchor),
        ])

        let hero = NSView()
        hero.wantsLayer = true
        hero.layer?.backgroundColor = NSColor(srgbRed: 0.15, green: 0.14, blue: 0.37, alpha: 1).cgColor
        let heroText = column(
            label("FIDELOPASS CONNECT", size: 12, weight: .semibold, color: NSColor(white: 0.86, alpha: 1)),
            label("Votre fidélité en caisse", size: 30, weight: .bold, color: .white),
            spacing: 7
        )
        let icon = symbol("barcode.viewfinder", size: 43, color: .white)
        let header = row(icon, heroText, spacing: 19)
        pin(header, to: hero, inset: 28)
        root.addArrangedSubview(hero)
        stage.orientation = .vertical
        stage.alignment = .leading
        stage.spacing = 16
        stage.edgeInsets = NSEdgeInsets(top: 24, left: 28, bottom: 20, right: 28)
        root.addArrangedSubview(stage)
        hero.widthAnchor.constraint(equalTo: root.widthAnchor).isActive = true
        stage.widthAnchor.constraint(equalTo: root.widthAnchor).isActive = true

        ports.widthAnchor.constraint(equalToConstant: 275).isActive = true
        baud.widthAnchor.constraint(equalToConstant: 85).isActive = true
        simulation.widthAnchor.constraint(equalToConstant: 215).isActive = true
        url.widthAnchor.constraint(equalToConstant: 330).isActive = true
        pairing.widthAnchor.constraint(equalToConstant: 230).isActive = true
        pairing.font = .monospacedSystemFont(ofSize: 24, weight: .bold)
        pairing.alignment = .center
        pairing.placeholderString = "ABCD-2345"
        pairing.target = self
        pairing.action = #selector(claim)
        url.placeholderString = server
        simulation.placeholderString = "FID-…"
        baud.setAccessibilityLabel("Débit série")
        ports.setAccessibilityLabel("Scannette détectée")
        formats.setAccessibilityLabel("Format du code")
        simulation.setAccessibilityLabel("Code de la carte")
        url.setAccessibilityLabel("Adresse du serveur")
        pairing.setAccessibilityLabel("Code d’association")
        code.setAccessibilityLabel("Code de test à scanner")
        code.imageScaling = .scaleNone
        formats.target = self
        formats.action = #selector(selectFormat)
        feedback.font = .systemFont(ofSize: 13, weight: .semibold)
        feedback.maximumNumberOfLines = 2
        show(.home)
    }

    private func show(_ destination: Page) {
        page = destination
        window.makeFirstResponder(nil)
        for view in stage.arrangedSubviews {
            stage.removeArrangedSubview(view)
            view.removeFromSuperview()
        }
        let items: [NSView]
        switch destination {
        case .home:
            let shopCard = linked
                ? card(icon: "checkmark.seal.fill", title: shop,
                       detail: "Cet ordinateur ajoute les passages dans ce commerce.",
                       action: button("Dissocier cet ordinateur", #selector(unlink)))
                : card(icon: "link", title: "Associer cet ordinateur",
                       detail: "Connectez-vous à Fidelopass dans votre navigateur, puis autorisez cet ordinateur.",
                       action: row(primary("Se connecter", #selector(signIn)), button("Utiliser un code", #selector(openLink))))
            let scannerCard = card(icon: "barcode.viewfinder", title: connected ? "Scannette connectée" : "Connecter une scannette",
                                   detail: connected ? "Vous pouvez masquer cette fenêtre et utiliser votre caisse."
                                       : "Branchez votre lecteur et vérifiez qu’il lit les cartes de vos clients.",
                                   action: connected ? button("Gérer ma scannette", #selector(openConnection))
                                       : primary("Commencer", #selector(openConnection)))
            items = [shopCard, scannerCard, summary, feedback, loginToggle,
                     row(primary("Masquer la fenêtre", #selector(hideWindow)),
                         button("Commandes à imprimer", #selector(openPDF)),
                         button("Réglages techniques", #selector(openSettings)))]
                + (linked ? [] : [button("Essayer un scan fictif", #selector(tryDemo))])
        case .link:
            items = [
                section("ASSOCIATION", "Saisissez votre code",
                        "Connectez-vous sur www.fidelopass.com/dashboard/connect, puis cliquez sur Créer un code."),
                row(pairing, claimButton), feedback, button("Accueil", #selector(goHome)),
            ]
        case .connect:
            items = [
                section("Étape 1 sur 2", "Connectez votre scannette",
                        "Branchez votre scannette USB ou jumellez-la en Bluetooth dans les réglages du Mac."),
                row(ports, button("Rechercher", #selector(refreshPorts))),
                connection, feedback,
                row(connectButton, testButton, disconnectButton, button("Accueil", #selector(goHome))),
                label("La scannette doit être en mode série. Consultez la notice de votre modèle pour l’activer.",
                      color: .secondaryLabelColor),
            ]
        case .test:
            let panel = NSView()
            panel.wantsLayer = true
            panel.layer?.backgroundColor = NSColor.white.cgColor
            panel.layer?.cornerRadius = 13
            panel.heightAnchor.constraint(equalToConstant: 195).isActive = true
            pin(code, to: panel, inset: 4)
            items = [
                section("Étape 2 sur 2", "Scannez ce code",
                        "Choisissez le format de vos cartes. Avec un lecteur laser, imprimez le Code 128."),
                row(formats, button("Imprimer ce code", #selector(printSample))), panel,
                feedback,
                row(finishButton, button("Retour", #selector(openConnection))),
            ]
        case .settings:
            items = [
                section("Réglages techniques", "Connexion et tests", "Ces options servent à la configuration et au dépannage."),
                row(label("Débit série"), baud, label("8N1 · fin de scan CR ou LF", color: .secondaryLabelColor)),
                section("SERVEUR", "Adresse Fidelopass", "Laissez vide, sauf pour un essai sur un autre serveur."),
                row(url, button("Appliquer", #selector(applyServer))),
                section("SANS SCANNETTE", "Saisir le code d’une carte", "Même effet qu’un vrai scan : le passage est ajouté."),
                row(simulation, button("Envoyer", #selector(simulate)), button("Accueil", #selector(goHome))),
                feedback,
            ]
        }
        for item in items {
            stage.addArrangedSubview(item)
            if item is NSBox || item is NSTextField || (destination == .test && item === code.superview) {
                item.widthAnchor.constraint(equalTo: stage.widthAnchor, constant: -56).isActive = true
            }
        }
        updateStatus()
    }

    private func updateStatus() {
        let state: String
        let color: NSColor
        if !linked { (state, color) = ("Mode démonstration : aucun passage réel n’est ajouté", .systemOrange) }
        else if !reachable { (state, color) = ("Connexion à Fidelopass indisponible", .systemRed) }
        else if paused { (state, color) = ("Scans en pause", .systemOrange) }
        else if !connected { (state, color) = ("Scannette non connectée", .systemOrange) }
        else { (state, color) = ("Prêt : vous pouvez utiliser votre caisse", .systemGreen) }
        summary.stringValue = state
        statusItem.title = state
        tray.button?.toolTip = state
        tray.button?.contentTintColor = color
        pauseItem.title = paused ? "Reprendre les scans" : "Mettre les scans en pause"
        pauseItem.isEnabled = settings.string(forKey: "port") != nil
        soundItem.state = settings.bool(forKey: "sound") ? .on : .off
        loginToggle.state = SMAppService.mainApp.status == .enabled ? .on : .off
        summary.textColor = .secondaryLabelColor
        connectButton.isHidden = connected
        connectButton.isEnabled = ports.selectedItem?.representedObject is String
        disconnectButton.isHidden = !connected && !requestedConnection
        testButton.isHidden = !connected
        finishButton.isEnabled = verified
    }

    private func card(icon: String, title: String, detail: String, action: NSView) -> NSView {
        let surface = NSBox()
        surface.boxType = .custom
        surface.borderColor = .separatorColor
        surface.borderWidth = 1
        surface.cornerRadius = 14
        surface.fillColor = .controlBackgroundColor
        surface.contentViewMargins = NSSize(width: 0, height: 0)
        let copy = column(label(title, size: 17, weight: .semibold),
                          label(detail, color: .secondaryLabelColor), action, spacing: 8)
        let content = row(symbol(icon, size: 26, color: .controlAccentColor), copy, spacing: 15)
        content.alignment = .top
        pin(content, to: surface.contentView!, inset: 18)
        return surface
    }

    private func section(_ step: String, _ title: String, _ detail: String) -> NSStackView {
        column(label(step, size: 12, weight: .semibold, color: .controlAccentColor),
               label(title, size: 24, weight: .semibold),
               label(detail, color: .secondaryLabelColor), spacing: 7)
    }

    private func label(_ text: String, size: CGFloat = 13, weight: NSFont.Weight = .regular,
                       color: NSColor = .labelColor) -> NSTextField {
        let view = NSTextField(wrappingLabelWithString: text)
        view.font = .systemFont(ofSize: size, weight: weight)
        view.textColor = color
        return view
    }

    private func symbol(_ name: String, size: CGFloat, color: NSColor) -> NSImageView {
        let view = NSImageView()
        view.image = NSImage(systemSymbolName: name, accessibilityDescription: nil)?
            .withSymbolConfiguration(.init(pointSize: size, weight: .medium))
        view.contentTintColor = color
        return view
    }

    private func pin(_ child: NSView, to parent: NSView, inset: CGFloat) {
        child.translatesAutoresizingMaskIntoConstraints = false
        parent.addSubview(child)
        NSLayoutConstraint.activate([
            child.leadingAnchor.constraint(equalTo: parent.leadingAnchor, constant: inset),
            child.trailingAnchor.constraint(equalTo: parent.trailingAnchor, constant: -inset),
            child.topAnchor.constraint(equalTo: parent.topAnchor, constant: inset),
            child.bottomAnchor.constraint(equalTo: parent.bottomAnchor, constant: -inset),
        ])
    }

    private func column(_ controls: NSView..., spacing: CGFloat) -> NSStackView {
        let stack = NSStackView(views: controls)
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = spacing
        return stack
    }

    private func row(_ controls: NSView..., spacing: CGFloat = 9) -> NSStackView {
        let stack = NSStackView(views: controls)
        stack.spacing = spacing
        stack.alignment = .centerY
        return stack
    }

    private func button(_ title: String, _ action: Selector) -> NSButton {
        let result = NSButton(title: title, target: self, action: action)
        result.bezelStyle = .rounded
        result.controlSize = .large
        return result
    }

    private func primary(_ title: String, _ action: Selector) -> NSButton {
        let result = button(title, action)
        result.bezelColor = accent
        return result
    }

    private func buildMenus() {
        tray.button?.image = NSImage(systemSymbolName: "barcode.viewfinder", accessibilityDescription: "Fidelopass Connect")
        tray.button?.imagePosition = .imageLeading
        tray.button?.title = "Fidelopass"
        let statusMenu = NSMenu()
        statusMenu.autoenablesItems = false
        statusItem.isEnabled = false
        statusMenu.addItem(statusItem)
        statusMenu.addItem(.separator())
        let setup = NSMenuItem(title: "Ouvrir Fidelopass Connect", action: #selector(showWindow), keyEquivalent: "")
        setup.target = self
        statusMenu.addItem(setup)
        for item in [pauseItem, soundItem] {
            item.target = self
            statusMenu.addItem(item)
        }
        statusMenu.addItem(.separator())
        statusMenu.addItem(withTitle: "Quitter Fidelopass Connect", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "")
        tray.menu = statusMenu

        let main = NSMenu()
        let app = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Masquer Fidelopass Connect", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(withTitle: "Quitter Fidelopass Connect", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        app.submenu = appMenu
        main.addItem(app)
        let edit = NSMenuItem()
        let editMenu = NSMenu(title: "Édition")
        editMenu.addItem(withTitle: "Couper", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copier", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Coller", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Tout sélectionner", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        edit.submenu = editMenu
        main.addItem(edit)
        NSApp.mainMenu = main
    }

    private func startEngine() {
        #if arch(arm64)
        let worker = "ConnectScanner-arm64"
        #else
        let worker = "ConnectScanner-x64"
        #endif
        guard let executable = Bundle.main.url(forAuxiliaryExecutable: worker) else {
            feedback.stringValue = "Moteur de scan introuvable."
            return
        }
        process.executableURL = executable
        process.standardInput = input
        process.standardOutput = output
        do { try process.run() }
        catch {
            feedback.stringValue = "Le moteur de scan n’a pas pu démarrer."
            return
        }
        let handle = output.fileHandleForReading
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            var buffer = Data()
            let decoder = JSONDecoder()
            while true {
                let bytes = handle.availableData
                if bytes.isEmpty { break }
                buffer.append(bytes)
                while let newline = buffer.firstIndex(of: 10) {
                    let line = Data(buffer[..<newline])
                    buffer.removeSubrange(...newline)
                    if let event = try? decoder.decode(EngineEvent.self, from: line) {
                        DispatchQueue.main.async { self?.receive(event) }
                    }
                }
            }
            DispatchQueue.main.async { self?.engineStopped() }
        }
    }

    private func send(_ action: String, _ values: [String: Any] = [:]) {
        guard process.isRunning else { return }
        var body = values
        body["action"] = action
        do {
            var data = try JSONSerialization.data(withJSONObject: body)
            data.append(10)
            try input.fileHandleForWriting.write(contentsOf: data)
        } catch { feedback.stringValue = "Communication avec le moteur interrompue." }
    }

    private func receive(_ event: EngineEvent) {
        switch event.kind {
        case "ready":
            formats.addItems(withTitles: event.formats ?? [])
            send("server", ["url": url.stringValue])
            refreshPorts()
            if let port = settings.string(forKey: "port") { listen(to: port) }
        case "server":
            guard event.ok == true, let address = event.server else {
                show(event.message ?? "Adresse refusée.", success: false)
                break
            }
            server = address
            settings.set(url.stringValue, forKey: "server")
            linked = false
            if let saved = TokenStore.read(server) { send("link", ["token": saved]) }
            else if page == .settings { show("Serveur : \(address)", success: true) }
            updateStatus()
        case "browser":
            guard let address = event.server.flatMap(URL.init(string:)), ["https", "http"].contains(address.scheme) else { break }
            if !NSWorkspace.shared.open(address) { show("Aucun navigateur ne s’est ouvert. Utilisez un code.", success: false) }
        case "account":
            receiveAccount(event)
        case "ports":
            let previous = ports.selectedItem?.representedObject as? String
            ports.removeAllItems()
            let devices = (event.ports ?? []).filter {
                !["/dev/cu.Bluetooth-Incoming-Port", "/dev/cu.debug-console", "/dev/cu.wlan-debug"].contains($0)
            }
            for (index, device) in devices.enumerated() {
                let name = String(device.dropFirst("/dev/cu.".count))
                let display = name.lowercased().hasPrefix("usb") ? "Scannette USB · périphérique \(index + 1)" : name
                let item = NSMenuItem(title: display, action: nil, keyEquivalent: "")
                item.representedObject = device
                item.toolTip = device
                ports.menu?.addItem(item)
                if previous == device { ports.select(item) }
            }
            if devices.isEmpty { ports.addItem(withTitle: "Aucune scannette détectée") }
            else if ports.selectedItem == nil { ports.selectItem(at: 0) }
            if !requestedConnection {
                connection.stringValue = devices.isEmpty
                    ? "Après le branchement ou le jumelage, cliquez sur Rechercher."
                    : "Choisissez votre scannette, puis cliquez sur Connecter."
            }
            updateStatus()
        case "artwork":
            guard event.format == formats.titleOfSelectedItem,
                  let artwork = event.artwork, let data = Data(base64Encoded: artwork) else { return }
            code.image = NSImage(data: data)
        case "port":
            // La liste suit le branchement: elle ne doit pas annoncer une absence quand la scannette est reprise.
            if connected != (event.connected == true) { refreshPorts() }
            connected = event.connected == true
            if !connected { verified = false }
            connection.stringValue = connected ? "Scannette connectée. Vous pouvez vérifier la lecture."
                : requestedConnection ? "Scannette indisponible. Vérifiez le câble ou le jumelage Bluetooth."
                : "Scannette déconnectée."
            if page == .home { show(.home) } else { updateStatus() }
        case "scan":
            latestScan = [event.title, event.message].compactMap { $0 }.joined(separator: " · ")
            if page == .test && event.status == "TestPassed" && event.simulated == false && connected {
                verified = true
                feedback.stringValue = "Lecture réussie. Vous pouvez terminer ou essayer un autre format."
                updateStatus()
            }
            else if page != .test || event.status != "TestPassed" { show(latestScan, success: ["Card", "Command"].contains(event.status)) }
            announce(event)
            if linked && !reachable && ["Card", "Duplicate"].contains(event.status) {
                reachable = true
                updateStatus()
            }
        case "message":
            feedback.stringValue = event.message ?? ""
            feedback.textColor = .labelColor
        default: break
        }
    }

    private func show(_ message: String, success: Bool) {
        feedback.stringValue = message
        feedback.textColor = success ? .systemGreen : .labelColor
    }

    private func announce(_ event: EngineEvent) {
        let (symbol, color, sound): (String, NSColor, String) = switch event.status {
        case "Card", "TestPassed": ("checkmark.circle.fill", .systemGreen, "Glass")
        case "Command": ("arrow.triangle.2.circlepath.circle.fill", .systemTeal, "Pop")
        case "Duplicate": ("clock.badge.checkmark.fill", .systemYellow, "Tink")
        default: ("exclamationmark.triangle.fill", .systemOrange, "Basso")
        }
        if settings.bool(forKey: "sound") { NSSound(named: sound)?.play() }
        if event.status != "TestPassed" { notice.show(event.title ?? "", event.message ?? "", symbol: symbol, color: color) }
    }

    private func receiveAccount(_ event: EngineEvent) {
        claimButton.isEnabled = true
        let fromBrowser = signingIn
        signingIn = false
        reachable = event.linked == true
        if let token = event.token, !TokenStore.save(token, for: server) {
            show("Associé, mais le trousseau du Mac refuse de garder l’accès.", success: false)
        }
        if event.linked == true {
            let isNew = !linked
            let previousShop = shop
            linked = true
            shop = [event.commerce, event.shop].compactMap { $0 }.reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }
                .joined(separator: " · ")
            if page == .link || isNew && fromBrowser {
                pairing.stringValue = ""
                show(event.message ?? "", success: true)
            }
            // L'accès peut aussi revenir tout seul, après un refus ou une coupure.
            if page == .link || page == .home && (isNew || shop != previousShop) { show(.home) }
            // Le navigateur est devant: Connect revient montrer le commerce associé.
            if isNew && fromBrowser { showWindow() }
        } else if event.unlinked == true && linked || event.unlinked == true && page != .link {
            forget()
            show(event.message ?? "", success: false)
            notice.show("Caisse non associée", "Ouvrez Fidelopass Connect pour l’associer.", symbol: "exclamationmark.triangle.fill", color: .systemOrange)
        } else if page == .link || fromBrowser {
            show(event.message ?? "", success: false)
        } else if TokenStore.read(server) != nil {
            // Internet est coupé au démarrage: l'ordinateur reste associé.
            linked = true
            if shop.isEmpty { shop = "Votre commerce" }
        }
        updateStatus()
    }

    private func forget() {
        _ = TokenStore.save(nil, for: server)
        send("unlink")
        linked = false
        shop = ""
        if page == .home { show(.home) }
    }

    private func engineStopped() {
        connected = false
        reachable = false
        updateStatus()
        show("Le moteur de scan s’est arrêté. Quittez puis rouvrez Connect.", success: false)
        notice.show("Connect est arrêté", "Quittez puis rouvrez Fidelopass Connect.", symbol: "exclamationmark.triangle.fill", color: .systemRed)
    }

    @objc private func showWindow() {
        NSApp.setActivationPolicy(.regular)
        NSApp.unhide(nil)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    @objc private func hideWindow() {
        // Rend aussitôt le clavier à la caisse: fermer la fenêtre ne suffit pas, et macOS
        // ignore la demande si l'icône du Dock est retirée au même moment.
        NSApp.hide(nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [self] in
            guard NSApp.isHidden || !NSApp.isActive else { return }
            window.orderOut(nil)
            NSApp.setActivationPolicy(.accessory)
        }
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        hideWindow()
        return false
    }

    @objc private func openLink() {
        feedback.stringValue = ""
        show(.link)
        window.makeFirstResponder(pairing)
    }

    @objc private func signIn() {
        signingIn = true
        show("Terminez dans votre navigateur : connectez-vous, puis autorisez cet ordinateur.", success: true)
        send("login", ["name": Host.current().localizedName ?? "Mac"])
    }

    @objc private func claim() {
        guard !pairing.stringValue.trimmingCharacters(in: .whitespaces).isEmpty, claimButton.isEnabled else { return }
        claimButton.isEnabled = false
        signingIn = false
        show("Association en cours…", success: true)
        send("claim", ["code": pairing.stringValue, "name": Host.current().localizedName ?? "Mac"])
    }

    @objc private func unlink() {
        let alert = NSAlert()
        alert.messageText = "Dissocier cet ordinateur ?"
        alert.informativeText = "Il n’ajoutera plus de passage. Retirez-le aussi dans votre espace Fidelopass."
        alert.addButton(withTitle: "Dissocier")
        alert.addButton(withTitle: "Annuler")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        forget()
        show("Ordinateur dissocié.", success: true)
    }

    @objc private func togglePause() {
        paused.toggle()
        if paused { send("stop") } else if let port = settings.string(forKey: "port") { listen(to: port) }
        updateStatus()
    }

    @objc private func toggleSound() {
        settings.set(!settings.bool(forKey: "sound"), forKey: "sound")
        updateStatus()
    }

    @objc private func toggleLogin() {
        do {
            if loginToggle.state == .on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
        } catch {
            show("Placez Connect dans le dossier Applications, puis réessayez.", success: false)
        }
        updateStatus()
    }
    @objc private func refreshPorts() { send("portList") }

    @objc private func goHome() {
        endTest()
        show(.home)
        feedback.stringValue = latestScan
    }

    @objc private func openConnection() {
        endTest()
        feedback.stringValue = ""
        show(.connect)
        refreshPorts()
    }

    @objc private func openTest() {
        testing = true
        show(.test)
        selectFormat()
    }

    @objc private func finishTest() {
        latestScan = linked ? "Scannette prête. Vous pouvez masquer cette fenêtre." : "Scannette prête. Associez maintenant cet ordinateur."
        goHome()
    }

    @objc private func openSettings() {
        endTest()
        feedback.stringValue = ""
        show(.settings)
    }

    @objc private func connectScanner() {
        guard let port = ports.selectedItem?.representedObject as? String else {
            connection.stringValue = "Branchez ou jumelez votre scannette, puis cliquez sur Rechercher."
            return
        }
        guard let speed = Int(baud.stringValue), (300...1_000_000).contains(speed) else {
            connection.stringValue = "Vérifiez le débit dans les réglages techniques."
            return
        }
        settings.set(port, forKey: "port")
        settings.set(speed, forKey: "baud")
        listen(to: port)
    }

    private func listen(to port: String) {
        requestedConnection = true
        verified = false
        connected = false
        paused = false
        updateStatus()
        connection.stringValue = "Connexion en cours…"
        send("listen", ["port": port, "baud": settings.integer(forKey: "baud")])
    }

    @objc private func stop() {
        requestedConnection = false
        settings.removeObject(forKey: "port")
        send("stop")
    }

    @objc private func selectFormat() {
        guard testing, let format = formats.titleOfSelectedItem else { return }
        verified = false
        code.image = nil
        updateStatus()
        send("test", ["format": format])
    }

    private func endTest() {
        guard testing else { return }
        testing = false
        send("endTest")
    }

    @objc private func tryDemo() { send("simulate", ["payload": "FID-DEADBEEF"]) }
    @objc private func simulate() {
        let code = simulation.stringValue.trimmingCharacters(in: .whitespaces)
        if !code.isEmpty { send("simulate", ["payload": code]) }
    }

    @objc private func printSample() {
        guard let image = code.image, let format = formats.titleOfSelectedItem else { return }
        let sample = NSView(frame: NSRect(x: 0, y: 0, width: 440, height: 240))
        let title = NSTextField(labelWithString: "Fidelopass Connect · Test \(format)")
        title.frame = NSRect(x: 10, y: 210, width: 420, height: 23)
        sample.addSubview(title)
        let artwork = NSImageView(frame: NSRect(x: 10, y: 10, width: 420, height: 190))
        artwork.image = image
        artwork.imageScaling = .scaleNone
        sample.addSubview(artwork)
        NSPrintOperation(view: sample).runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
    }

    @objc private func openPDF() {
        if let file = Bundle.main.url(forResource: "commandes-fidelopass-connect", withExtension: "pdf") {
            NSWorkspace.shared.open(file)
        }
    }
    @objc private func applyServer() { send("server", ["url": url.stringValue]) }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showWindow()
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        try? input.fileHandleForWriting.close()
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = ConnectApp()
app.delegate = delegate
app.run()
