import AppKit

struct EngineEvent: Decodable {
    let kind: String
    let formats: [String]?
    let ports: [String]?
    let message: String?
    let status: String?
    let artwork: String?
    let payload: String?
    let format: String?
    let online: Bool?
    let connected: Bool?
    let simulated: Bool?
}

final class ConnectApp: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 680, height: 620),
                                  styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
    private let process = Process()
    private let input = Pipe()
    private let output = Pipe()
    private let ports = NSPopUpButton()
    private let formats = NSPopUpButton()
    private let baud = NSTextField(string: "9600")
    private let simulation = NSTextField(string: "FID-DEADBEEF")
    private let url = NSTextField()
    private let token = NSSecureTextField()
    private let code = NSImageView()
    private enum Page { case home, connect, test, settings }
    private var page: Page = .home
    private let stage = NSStackView()
    private let feedback = NSTextField(wrappingLabelWithString: "")
    private let connection = NSTextField(wrappingLabelWithString: "")
    private let summary = NSTextField(labelWithString: "")
    private let accent = NSColor(srgbRed: 0.26, green: 0.27, blue: 0.84, alpha: 1)
    private let tray = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private var testing = false
    private var online = false
    private var connected = false
    private var verified = false
    private var requestedConnection = false
    private var latestScan = ""
    private lazy var connectButton = primary("Connecter", #selector(listen))
    private lazy var disconnectButton = button("Déconnecter", #selector(stop))
    private lazy var testButton = primary("Vérifier la scannette", #selector(openTest))
    private lazy var finishButton = primary("Terminer", #selector(finishTest))

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildWindow()
        buildMenus()
        showWindow()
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
        url.widthAnchor.constraint(equalToConstant: 265).isActive = true
        token.widthAnchor.constraint(equalToConstant: 175).isActive = true
        url.placeholderString = "https://api-test.exemple.fr"
        token.placeholderString = "Jeton de scanner"
        baud.setAccessibilityLabel("Débit série")
        ports.setAccessibilityLabel("Scannette détectée")
        formats.setAccessibilityLabel("Format du code")
        simulation.setAccessibilityLabel("Identifiant de démonstration")
        url.setAccessibilityLabel("Adresse de l’API de test")
        token.setAccessibilityLabel("Jeton de scanner")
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
            items = [
                card(icon: "barcode.viewfinder", title: "Connecter une scannette",
                     detail: "Branchez votre lecteur et vérifiez qu’il lit les cartes de vos clients.",
                     action: primary(connected ? "Gérer ma scannette" : "Commencer", #selector(openConnection))),
                card(icon: "play.circle", title: "Essayer sans scannette",
                     detail: "Ajoutez un tampon à une carte fictive pour voir ce qui se passe en caisse.",
                     action: button("Essayer un scan", #selector(tryDemo))),
                summary, feedback,
                row(button("Commandes à imprimer", #selector(openPDF)),
                    button("Réglages techniques", #selector(openSettings)),
                    button("Masquer la fenêtre", #selector(hideWindow))),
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
                section("ENVIRONNEMENT DE TEST", "API Fidelopass", "Reconnaissance des cartes en consultation seule."),
                row(url, token, button("Appliquer", #selector(configure))),
                row(button("Revenir en simulation", #selector(resetAPI)), button("Accueil", #selector(goHome))),
                row(simulation, button("Simuler cet identifiant", #selector(simulate))),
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
        summary.stringValue = online ? "API de test · consultation seule" : "Mode démonstration"
        if connected { summary.stringValue += "  ·  Scannette connectée" }
        summary.textColor = .secondaryLabelColor
        connectButton.isHidden = connected
        connectButton.isEnabled = ports.selectedItem?.representedObject is String
        disconnectButton.isHidden = !connected && !requestedConnection
        testButton.isHidden = !connected
        finishButton.isEnabled = verified
    }

    private func card(icon: String, title: String, detail: String, action: NSButton) -> NSView {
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
        tray.button?.title = "Fidelopass"
        let statusMenu = NSMenu()
        let setup = NSMenuItem(title: "Ouvrir Fidelopass Connect", action: #selector(showWindow), keyEquivalent: "")
        setup.target = self
        statusMenu.addItem(setup)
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
            DispatchQueue.main.async { self?.feedback.stringValue = "Le moteur de scan s’est arrêté." }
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
            refreshPorts()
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
            connected = event.connected == true
            if !connected { verified = false }
            connection.stringValue = connected ? "Scannette connectée. Vous pouvez vérifier la lecture."
                : requestedConnection ? "Scannette indisponible. Vérifiez le câble ou le jumelage Bluetooth."
                : "Scannette déconnectée."
            tray.button?.toolTip = event.message
            updateStatus()
        case "mode":
            online = event.online == true
            if online { simulation.stringValue = "FID-DEADBEEF" }
            feedback.stringValue = event.message ?? ""
            updateStatus()
        case "scan":
            latestScan = event.message ?? ""
            feedback.stringValue = latestScan
            tray.button?.toolTip = event.message
            if page == .test && event.status == "TestPassed" && event.simulated == false && connected {
                verified = true
                feedback.stringValue = "Lecture réussie. Vous pouvez terminer ou essayer un autre format."
                updateStatus()
            }
            let success = event.status != "Rejected" && event.status != "Failed"
            feedback.textColor = success ? .systemGreen : .labelColor
            if let sound = NSSound(named: success ? "Glass" : "Basso") { sound.play() }
        case "message":
            feedback.stringValue = event.message ?? ""
            feedback.textColor = .labelColor
        default: break
        }
    }

    @objc private func showWindow() {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    @objc private func hideWindow() { window.orderOut(nil) }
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
        latestScan = online ? "Scannette prête. Les cartes seront reconnues en consultation." :
            "Scannette prête en mode démonstration."
        goHome()
    }

    @objc private func openSettings() {
        endTest()
        feedback.stringValue = ""
        show(.settings)
    }

    @objc private func listen() {
        guard let port = ports.selectedItem?.representedObject as? String else {
            connection.stringValue = "Branchez ou jumelez votre scannette, puis cliquez sur Rechercher."
            return
        }
        guard let speed = Int(baud.stringValue), (300...1_000_000).contains(speed) else {
            connection.stringValue = "Vérifiez le débit dans les réglages techniques."
            return
        }
        requestedConnection = true
        verified = false
        connected = false
        updateStatus()
        connection.stringValue = "Connexion en cours…"
        send("listen", ["port": port, "baud": speed])
    }

    @objc private func stop() {
        requestedConnection = false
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

    @objc private func tryDemo() { simulatePayload("FID-DEADBEEF") }
    @objc private func simulate() { simulatePayload(simulation.stringValue) }

    private func simulatePayload(_ payload: String) {
        guard !online else {
            feedback.stringValue = "Activez la simulation dans les réglages techniques pour essayer une carte fictive."
            return
        }
        send("simulate", ["payload": payload])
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
    @objc private func configure() { send("configure", ["url": url.stringValue, "token": token.stringValue]); token.stringValue = "" }
    @objc private func resetAPI() { url.stringValue = ""; token.stringValue = ""; send("configure") }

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
