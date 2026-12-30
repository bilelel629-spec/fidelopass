using System.Diagnostics;
using System.Drawing.Drawing2D;
using System.Drawing.Printing;
using System.Media;
using System.Text;

namespace Fidelopass.Connect;

internal sealed class SetupForm : Form
{
    private enum Page { Home, Link, Connection, Test, Settings }

    private static readonly Color Ink = Color.FromArgb(25, 30, 52);
    private static readonly Color Muted = Color.FromArgb(75, 85, 109);
    private static readonly Color Accent = Color.FromArgb(66, 65, 203);
    private static readonly Color Header = Color.FromArgb(40, 35, 91);
    private static readonly Color Canvas = Color.FromArgb(246, 247, 252);
    private static readonly Color Success = Color.FromArgb(20, 107, 71);

    private readonly ComboBox ports = new() { Width = 260, DropDownStyle = ComboBoxStyle.DropDownList, AccessibleName = "Scannette détectée" };
    private readonly NumericUpDown baud = new() { Minimum = 300, Maximum = 4_000_000, Value = 9600, Width = 95, AccessibleName = "Débit série" };
    private readonly ComboBox formats = new() { Width = 150, DropDownStyle = ComboBoxStyle.DropDownList, AccessibleName = "Format du code" };
    private readonly PictureBox example = new() { Dock = DockStyle.Fill, BackColor = Color.White, SizeMode = PictureBoxSizeMode.CenterImage, AccessibleName = "Code de test à scanner" };
    private readonly TextBox simulation = new() { Width = 215, PlaceholderText = "FID-…", MaxLength = ScanFramer.MaxCharacters, AccessibleName = "Code de la carte" };
    private readonly TextBox serverAddress = new() { Width = 320, PlaceholderText = ConnectApi.ProductionServer, AccessibleName = "Adresse du serveur" };
    private readonly TextBox pairingCode = new() { Width = 200, PlaceholderText = "ABCD-2345", MaxLength = 12, CharacterCasing = CharacterCasing.Upper, Font = new Font("Consolas", 18, FontStyle.Bold), AccessibleName = "Code d’association" };
    private readonly CheckBox startup = new() { Text = "Ouvrir Connect au démarrage de Windows", AutoSize = true, Margin = new Padding(0, 0, 0, 10) };
    private readonly CheckBox sound = new() { Text = "Sons", AutoSize = true, Margin = new Padding(0, 0, 0, 10) };
    private readonly Label shopTitle = Label("", 14, bold: true);
    private readonly Label shopDetail = Label("", muted: true);
    private readonly Label linkFeedback = Label("", bold: true);
    private readonly Label summary = Label("", muted: true);
    private readonly Label homeFeedback = Label("", bold: true);
    private readonly Label connection = Label("", muted: true);
    private readonly Label testFeedback = Label("", bold: true);
    private readonly Label settingsFeedback = Label("", bold: true);
    private readonly Button connectButton;
    private readonly Button verifyButton;
    private readonly Button disconnectButton;
    private readonly Button finishButton;
    private readonly Button demoButton;
    private readonly Button signInButton;
    private readonly Button linkButton;
    private readonly Button unlinkButton;
    private readonly ToolStripMenuItem pauseItem;
    private readonly ScanNotice notice = new();
    private readonly AppSettings settings = AppSettings.Load();
    private readonly System.Windows.Forms.Timer heartbeat = new() { Interval = 60_000 };
    private readonly Panel content = new() { Dock = DockStyle.Fill };
    private readonly Dictionary<Page, Panel> pages = new();
    private readonly NotifyIcon tray;
    private readonly DemoCards demo = new();
    private readonly SemaphoreSlim scanLock = new(1, 1);
    private readonly CancellationTokenSource lifetime = new();
    private CancellationTokenSource? signIn;
    private ScanSession session;
    private ConnectApi api = new(new Uri(ConnectApi.ProductionServer));
    private ConnectAccount? account;
    private bool reachable;
    private bool startHidden;
    private CancellationTokenSource? serialCancellation;
    private Task? listener;
    private ScanSample? test;
    private Page page;
    private bool portOpen;
    private bool testPassed;
    private bool stopping;
    private bool exiting;
    private bool quitting;

    public SetupForm(bool background)
    {
        session = NewSession();
        Text = "Fidelopass Connect";
        ClientSize = new Size(704, 615);
        MinimumSize = new Size(660, 540);
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        Font = new Font("Segoe UI", 10);
        BackColor = Canvas;
        ForeColor = Ink;
        StartPosition = FormStartPosition.CenterScreen;
        Icon = SystemIcons.Application;

        var menu = new ContextMenuStrip();
        menu.Items.Add("Ouvrir Fidelopass Connect", null, (_, _) => RestoreSetup());
        pauseItem = new ToolStripMenuItem("Mettre les scans en pause", null, async (_, _) => await TogglePauseAsync());
        menu.Items.Add(pauseItem);
        menu.Items.Add("Quitter", null, (_, _) => { quitting = true; Close(); });
        tray = new NotifyIcon { Icon = Icon, Text = Text, Visible = true, ContextMenuStrip = menu };
        tray.DoubleClick += (_, _) => RestoreSetup();

        connectButton = ActionButton("Connecter", StartListening, primary: true);
        verifyButton = ActionButton("Vérifier la scannette", OpenTest, primary: true);
        disconnectButton = AsyncButton("Déconnecter", DisconnectAsync);
        finishButton = ActionButton("Terminer", FinishTest, primary: true);
        demoButton = AsyncButton("Essayer un scan fictif", () => SimulateAsync("FID-DEADBEEF"));
        linkButton = ActionButton("Utiliser un code", OpenLink);
        signInButton = ActionButton("Se connecter", () => _ = GuardAsync(SignInAsync), primary: true);
        unlinkButton = AsyncButton("Dissocier cet ordinateur", ConfirmUnlinkAsync);

        baud.Value = Math.Clamp(settings.Baud, (int)baud.Minimum, (int)baud.Maximum);
        serverAddress.Text = settings.Server ?? "";
        startup.Checked = AppSettings.StartsWithWindows;
        startup.CheckedChanged += (_, _) => AppSettings.StartsWithWindows = startup.Checked;
        sound.Checked = settings.Sound;
        sound.CheckedChanged += (_, _) => { settings.Sound = sound.Checked; settings.Save(); };
        heartbeat.Tick += async (_, _) => { if (api.IsLinked) await GuardAsync(async () => Receive(await api.CheckAsync(lifetime.Token))); };

        if (ConnectApi.TryParseServer(settings.Server, out var server)) UseServer(server);
        // Sans association, la fenêtre doit se voir: sinon les scans resteraient en démonstration.
        startHidden = background && settings.Port is not null && settings.ReadToken() is not null;

        BuildLayout();
        ShowPage(Page.Home);
        Resize += (_, _) => { if (WindowState == FormWindowState.Minimized) HideSetup(); };
    }

    private ScanSession NewSession() => new((payload, mode, ct) =>
        api.IsLinked ? api.ScanAsync(payload, mode, ct) : demo.HandleAsync(payload, mode, ct));

    protected override void SetVisibleCore(bool value)
    {
        if (startHidden && value)
        {
            // La boucle de messages a besoin de la fenêtre, même cachée.
            startHidden = false;
            CreateHandle();
            base.SetVisibleCore(false);
            _ = GuardAsync(ResumeAsync);
            return;
        }
        base.SetVisibleCore(value);
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        if (!heartbeat.Enabled) await GuardAsync(ResumeAsync);
    }

    private async Task ResumeAsync()
    {
        heartbeat.Start();
        if (settings.Port is { } port) StartListening(port);
        if (settings.ReadToken() is { } token) Receive(await api.LinkAsync(token, lifetime.Token));
        UpdateStatus();
    }

    private static async Task GuardAsync(Func<Task> work)
    {
        try { await work(); }
        catch (OperationCanceledException) { }
        catch (ObjectDisposedException) { }
    }

    private void BuildLayout()
    {
        var shell = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 2, Margin = Padding.Empty };
        shell.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        shell.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        shell.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        Controls.Add(shell);
        var banner = Stack(new Padding(30, 20, 30, 20));
        banner.BackColor = Header;
        var brand = Label("FIDELOPASS CONNECT", bold: true);
        brand.ForeColor = Color.FromArgb(221, 217, 255);
        var title = Label("Votre fidélité en caisse", size: 25, bold: true);
        title.ForeColor = Color.White;
        Add(banner, brand);
        Add(banner, title);
        shell.Controls.Add(banner, 0, 0);
        shell.Controls.Add(content, 0, 1);

        AddPage(Page.Home,
            ShopCard(),
            Card("Connecter une scannette", "Branchez votre lecteur et vérifiez qu’il lit les cartes de vos clients.",
                ActionButton("Commencer", OpenConnection, primary: true)),
            summary, homeFeedback, Row(startup, sound),
            Row(ActionButton("Masquer la fenêtre", HideSetup, primary: true),
                ActionButton("Commandes à imprimer", PrintCommands),
                ActionButton("Réglages techniques", () => ShowPage(Page.Settings)), demoButton));

        AddPage(Page.Link,
            Section("ASSOCIATION", "Saisissez votre code",
                "Connectez-vous sur www.fidelopass.com/dashboard/connect, puis cliquez sur Créer un code."),
            Row(pairingCode, AsyncButton("Associer", ClaimAsync)), linkFeedback,
            Row(ActionButton("Accueil", () => ShowPage(Page.Home))));

        ports.SelectedIndexChanged += (_, _) => UpdateStatus();
        AddPage(Page.Connection,
            Section("Étape 1 sur 2", "Connectez votre scannette",
                "Branchez votre scannette USB ou jumelez-la en Bluetooth dans les paramètres Windows."),
            Row(ports, ActionButton("Rechercher", RefreshPorts)),
            connection,
            Row(connectButton, verifyButton, disconnectButton, ActionButton("Accueil", () => ShowPage(Page.Home))),
            Label("La scannette doit être en mode série. Consultez la notice de votre modèle pour l’activer.", muted: true));

        formats.Items.AddRange(ScanSession.Samples.Select(item => item.Format).ToArray<object>());
        formats.SelectedIndex = 0;
        formats.SelectedIndexChanged += (_, _) => { if (page == Page.Test) ShowSample(); };
        var artwork = new Panel { Dock = DockStyle.Top, Height = 190, BackColor = Color.White, Margin = new Padding(0, 0, 0, 12) };
        artwork.Controls.Add(example);
        AddPage(Page.Test,
            Section("Étape 2 sur 2", "Scannez ce code",
                "Choisissez le format de vos cartes. Avec un lecteur laser, imprimez le Code 128."),
            Row(formats, ActionButton("Imprimer ce code", PrintSample)),
            artwork, testFeedback,
            Row(finishButton, ActionButton("Retour", OpenConnection)));

        AddPage(Page.Settings,
            Section("Réglages techniques", "Connexion et tests", "Ces options servent à la configuration et au dépannage."),
            Row(Label("Débit série"), baud, Label("8N1 · fin de scan CR ou LF", muted: true)),
            Section("SERVEUR", "Adresse Fidelopass", "Laissez vide, sauf pour un essai sur un autre serveur."),
            Row(serverAddress, AsyncButton("Appliquer", ApplyServerAsync)),
            Section("SANS SCANNETTE", "Saisir le code d’une carte", "Même effet qu’un vrai scan : le passage est ajouté."),
            Row(simulation, AsyncButton("Envoyer", () => SimulateAsync(simulation.Text.Trim())), ActionButton("Accueil", () => ShowPage(Page.Home))),
            settingsFeedback);
    }

    private void AddPage(Page destination, params Control[] children)
    {
        var viewport = new Panel { Dock = DockStyle.Fill, AutoScroll = true, Visible = false, Padding = new Padding(0, 0, 0, 8) };
        var column = Stack(new Padding(28, 22, 28, 0));
        foreach (var child in children) Add(column, child);
        viewport.Controls.Add(column);
        content.Controls.Add(viewport);
        pages.Add(destination, viewport);
    }

    private static TableLayoutPanel Stack(Padding padding)
    {
        var layout = new TableLayoutPanel
        {
            AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Dock = DockStyle.Top,
            ColumnCount = 1, Padding = padding, Margin = Padding.Empty,
        };
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        return layout;
    }

    private static void Add(TableLayoutPanel layout, Control child)
    {
        child.Dock = DockStyle.Top;
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.Controls.Add(child, 0, layout.RowCount++);
    }

    private static Label Label(string value, int size = 10, bool bold = false, bool muted = false) => new()
    {
        Text = value, AutoSize = true, MaximumSize = new Size(545, 0),
        Font = new Font("Segoe UI", size, bold ? FontStyle.Bold : FontStyle.Regular),
        ForeColor = muted ? Muted : Ink, Margin = new Padding(0, 0, 0, 8),
    };

    private Control ShopCard()
    {
        var card = Stack(new Padding(18, 12, 18, 10));
        card.BackColor = Color.White;
        card.Margin = new Padding(0, 0, 0, 14);
        Add(card, shopTitle);
        Add(card, shopDetail);
        Add(card, Row(signInButton, linkButton, unlinkButton));
        return card;
    }

    private static Control Card(string title, string detail, Button action)
    {
        var card = Stack(new Padding(18, 12, 18, 10));
        card.BackColor = Color.White;
        card.Margin = new Padding(0, 0, 0, 14);
        Add(card, Label(title, 14, bold: true));
        Add(card, Label(detail, muted: true));
        Add(card, Row(action));
        return card;
    }

    private static Control Section(string step, string title, string detail)
    {
        var section = Stack(Padding.Empty);
        var marker = Label(step, 9, bold: true);
        marker.ForeColor = Accent;
        Add(section, marker);
        Add(section, Label(title, 20, bold: true));
        Add(section, Label(detail, muted: true));
        return section;
    }

    private static FlowLayoutPanel Row(params Control[] controls)
    {
        var row = new FlowLayoutPanel { AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, WrapContents = true, Margin = new Padding(0, 2, 0, 10) };
        row.Controls.AddRange(controls);
        return row;
    }

    private static Button Button(string label, bool primary = false)
    {
        var button = new Button
        {
            Text = label, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, FlatStyle = FlatStyle.Flat,
            BackColor = primary ? Accent : Color.White, ForeColor = primary ? Color.White : Ink,
            Padding = new Padding(9, 4, 9, 4), Margin = new Padding(0, 0, 8, 3),
        };
        button.FlatAppearance.BorderColor = primary ? Accent : Color.FromArgb(216, 221, 236);
        return button;
    }

    private static Button ActionButton(string label, Action click, bool primary = false)
    {
        var button = Button(label, primary);
        button.Click += (_, _) => click();
        return button;
    }

    private static Button AsyncButton(string label, Func<Task> click)
    {
        var button = Button(label);
        button.Click += async (_, _) =>
        {
            button.Enabled = false;
            try { await click(); }
            catch (OperationCanceledException) { }
            finally { if (!button.IsDisposed) button.Enabled = true; }
        };
        return button;
    }

    private void ShowPage(Page destination)
    {
        if (page == Page.Test && destination != Page.Test) test = null;
        page = destination;
        foreach (var (key, viewport) in pages) viewport.Visible = key == page;
        pages[page].BringToFront();
        UpdateStatus();
    }

    private void UpdateStatus()
    {
        bool linked = api.IsLinked;
        string state = !linked ? "Mode démonstration : aucun passage réel n’est ajouté"
            : !reachable ? "Connexion à Fidelopass indisponible"
            : portOpen ? "Prêt : vous pouvez utiliser votre caisse"
            : settings.Port is not null && serialCancellation is null ? "Scans en pause" : "Scannette non connectée";
        summary.Text = state;
        tray.Text = state;
        shopTitle.Text = linked ? ShopName() : "Associer cet ordinateur";
        shopDetail.Text = linked ? "Cet ordinateur ajoute les passages dans ce commerce." : "Connectez-vous à Fidelopass dans votre navigateur, puis autorisez cet ordinateur.";
        signInButton.Visible = linkButton.Visible = !linked;
        unlinkButton.Visible = linked;
        pauseItem.Enabled = settings.Port is not null;
        pauseItem.Text = serialCancellation is null ? "Reprendre les scans" : "Mettre les scans en pause";
        connectButton.Visible = !portOpen && serialCancellation is null && !stopping;
        connectButton.Enabled = ports.SelectedItem is string;
        verifyButton.Visible = portOpen;
        disconnectButton.Visible = serialCancellation is not null || stopping;
        finishButton.Enabled = portOpen && testPassed;
        demoButton.Visible = !linked;
    }

    private void OpenConnection()
    {
        ShowPage(Page.Connection);
        RefreshPorts();
    }

    private void RefreshPorts()
    {
        string? selected = ports.SelectedItem as string;
        ports.Items.Clear();
        ports.Items.AddRange(SerialScanner.GetPorts().Order().ToArray<object>());
        if (ports.Items.Contains(selected ?? "")) ports.SelectedItem = selected;
        else if (ports.Items.Count > 0) ports.SelectedIndex = 0;
        if (serialCancellation is null && !stopping)
            connection.Text = ports.Items.Count == 0
                ? "Aucune scannette détectée. Après le branchement ou le jumelage, cliquez sur Rechercher."
                : "Choisissez le port de votre scannette, puis cliquez sur Connecter.";
        UpdateStatus();
    }

    private void StartListening()
    {
        if (ports.SelectedItem is not string port || serialCancellation is not null || stopping || exiting) return;
        settings.Port = port;
        settings.Baud = (int)baud.Value;
        settings.Save();
        StartListening(port);
    }

    private void StartListening(string port)
    {
        if (serialCancellation is not null || stopping || exiting) return;

        serialCancellation = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        var token = serialCancellation.Token;
        testPassed = false;
        connection.Text = "Connexion en cours…";
        UpdateStatus();
        listener = SerialScanner.ListenAsync(port, (int)baud.Value,
            payload => InvokeAsync(async ct => await AcceptAsync(payload, simulated: false, ct), token),
            (connected, detail) =>
            {
                if (!token.IsCancellationRequested)
                    _ = InvokeAsync(() => OnPortStatus(connected), token);
            },
            token);
    }

    private void OnPortStatus(bool connected)
    {
        portOpen = connected;
        if (!connected) testPassed = false;
        connection.Text = connected ? "Port ouvert. Vérifiez maintenant la lecture." :
            "Scannette indisponible. Vérifiez le câble ou le jumelage Bluetooth. Nouvelle tentative automatique.";
        if (!connected && page == Page.Test) testFeedback.Text = connection.Text;
        if (!connected && page == Page.Home) homeFeedback.Text = connection.Text;
        if (connected && page == Page.Test && test is { } sample) testFeedback.Text = $"Scannez le code {sample.Format}.";
        if (connected && page == Page.Home) homeFeedback.Text = connection.Text;
        UpdateStatus();
    }

    private async Task DisconnectAsync()
    {
        settings.Port = null;
        settings.Save();
        await StopListeningAsync();
        if (!exiting)
        {
            UpdateStatus();
            connection.Text = "Scannette déconnectée.";
        }
    }

    private async Task StopListeningAsync()
    {
        if (serialCancellation is null) return;
        var source = serialCancellation;
        var previous = listener!;
        stopping = true;
        serialCancellation = null;
        portOpen = false;
        testPassed = false;
        UpdateStatus();
        source.Cancel();
        try { await previous; }
        catch (OperationCanceledException) { }
        finally { source.Dispose(); stopping = false; }
    }

    private void OpenTest()
    {
        if (!portOpen) return;
        ShowPage(Page.Test);
        ShowSample();
    }

    private void ShowSample()
    {
        var sample = ScanSession.Samples[formats.SelectedIndex];
        test = sample;
        testPassed = false;
        var previous = example.Image;
        example.Image = CodeArtwork.Render(sample.Payload, sample.Format);
        previous?.Dispose();
        testFeedback.ForeColor = Ink;
        testFeedback.Text = $"Scannez le code {sample.Format} affiché ou imprimé.";
        UpdateStatus();
    }

    private void FinishTest()
    {
        if (!portOpen || !testPassed) return;
        homeFeedback.ForeColor = Success;
        homeFeedback.Text = api.IsLinked ? "Scannette prête. Vous pouvez masquer cette fenêtre." : "Scannette prête. Associez maintenant cet ordinateur.";
        ShowPage(Page.Home);
    }

    private async Task SimulateAsync(string payload)
    {
        if (payload.Length == 0 || payload.Any(char.IsControl)) return;
        var scans = new List<string>();
        new ScanFramer().Read(Encoding.UTF8.GetBytes(payload + "\r\n"), scans.Add);
        foreach (var scan in scans) await AcceptAsync(scan, simulated: true, lifetime.Token);
    }

    private async Task AcceptAsync(string payload, bool simulated, CancellationToken cancellation)
    {
        await scanLock.WaitAsync(cancellation);
        try
        {
            var expected = test;
            var result = await session.ProcessAsync(payload, expected, cancellation);
            if (exiting) return;
            bool error = result.Status is ScanStatus.Rejected or ScanStatus.Failed or ScanStatus.Unlinked;
            var feedback = page switch { Page.Test => testFeedback, Page.Settings => settingsFeedback, _ => homeFeedback };
            feedback.ForeColor = error ? Ink : Success;
            feedback.Text = $"{result.Title} · {result.Message}";
            if (result.Status == ScanStatus.TestPassed && !simulated && portOpen && expected == test && page == Page.Test)
            {
                testPassed = true;
                testFeedback.Text = "Lecture réussie. Vous pouvez terminer ou essayer un autre format.";
                UpdateStatus();
            }
            if (settings.Sound)
            {
                if (error) SystemSounds.Exclamation.Play();
                else if (result.Status == ScanStatus.Duplicate) SystemSounds.Beep.Play();
                else SystemSounds.Asterisk.Play();
            }
            if (result.Status != ScanStatus.TestPassed) notice.Display(result.Title, result.Message, NoticeColor(result.Status));
            if (result.Status is ScanStatus.Failed or ScanStatus.Unlinked)
                Receive(new(null, null, result.Message, result.Status == ScanStatus.Unlinked));
            else if (!reachable && api.IsLinked && (result.Status is ScanStatus.Card or ScanStatus.Duplicate))
            {
                reachable = true;
                UpdateStatus();
            }
        }
        finally { scanLock.Release(); }
    }

    private static Color NoticeColor(ScanStatus status) => status switch
    {
        ScanStatus.Card => Color.FromArgb(52, 199, 89),
        ScanStatus.Command => Color.FromArgb(64, 200, 224),
        ScanStatus.Duplicate => Color.FromArgb(255, 204, 0),
        _ => Color.FromArgb(255, 149, 0),
    };

    private string ShopName() => account is null ? "Votre commerce"
        : account.Shop == account.Commerce ? account.Commerce : $"{account.Commerce} · {account.Shop}";

    private void OpenLink()
    {
        linkFeedback.Text = "";
        ShowPage(Page.Link);
        pairingCode.Focus();
    }

    private async Task SignInAsync()
    {
        signIn?.Cancel();
        using var attempt = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        signIn = attempt;
        try
        {
            using var browser = new BrowserLogin(api.Server);
            var target = api;
            homeFeedback.ForeColor = Ink;
            homeFeedback.Text = "Terminez dans votre navigateur : connectez-vous, puis autorisez cet ordinateur.";
            Process.Start(new ProcessStartInfo(browser.Address.AbsoluteUri) { UseShellExecute = true })?.Dispose();
            var result = await browser.RunAsync((code, ct) => target.ClaimAsync(code, Environment.MachineName, "Windows", ct), attempt.Token);
            homeFeedback.Text = result.Message;
            Complete(result);
            // Le navigateur est devant: Connect revient montrer le commerce associé.
            if (api.IsLinked) Activate();
        }
        catch (Exception error) when (error is System.ComponentModel.Win32Exception or System.Net.Sockets.SocketException)
        {
            homeFeedback.Text = "Aucun navigateur ne s’est ouvert. Utilisez un code.";
        }
        finally { if (signIn == attempt) signIn = null; }
    }

    private async Task ClaimAsync()
    {
        if (string.IsNullOrWhiteSpace(pairingCode.Text)) return;
        signIn?.Cancel();
        linkFeedback.Text = "Association en cours…";
        var result = await api.ClaimAsync(pairingCode.Text, Environment.MachineName, "Windows", lifetime.Token);
        linkFeedback.Text = result.Message;
        Complete(result);
    }

    private void Complete(LinkResult result)
    {
        bool kept = result.Token is null || settings.SaveToken(result.Token);
        Receive(result);
        if (!api.IsLinked) return;
        pairingCode.Clear();
        homeFeedback.ForeColor = Success;
        homeFeedback.Text = kept ? "Caisse associée." : "Associé, mais Windows refuse de garder l’accès.";
        ShowPage(Page.Home);
    }

    private void Receive(LinkResult result)
    {
        if (exiting) return;
        reachable = result.Account is not null;
        account = result.Account ?? account;
        if (result.Unlinked && api.IsLinked)
        {
            Forget();
            homeFeedback.ForeColor = Ink;
            homeFeedback.Text = result.Message;
            notice.Display("Caisse non associée", "Ouvrez Fidelopass Connect pour l’associer.", NoticeColor(ScanStatus.Failed));
        }
        UpdateStatus();
    }

    private void Forget()
    {
        api.Unlink();
        account = null;
        settings.SaveToken(null);
    }

    private async Task ConfirmUnlinkAsync()
    {
        if (MessageBox.Show(this, "Il n’ajoutera plus de passage. Retirez-le aussi dans votre espace Fidelopass.",
                "Dissocier cet ordinateur ?", MessageBoxButtons.OKCancel) != DialogResult.OK) return;
        await scanLock.WaitAsync(lifetime.Token);
        try { Forget(); }
        finally { scanLock.Release(); }
        homeFeedback.ForeColor = Success;
        homeFeedback.Text = "Ordinateur dissocié.";
        UpdateStatus();
    }

    private async Task ApplyServerAsync()
    {
        if (!ConnectApi.TryParseServer(serverAddress.Text, out var server))
        {
            settingsFeedback.Text = "Indiquez une adresse HTTPS valide.";
            return;
        }
        await scanLock.WaitAsync(lifetime.Token);
        try
        {
            signIn?.Cancel();
            UseServer(server);
            // Le jeton appartient à l'ancien serveur: il ne doit pas partir vers le nouveau.
            Forget();
            settings.Server = string.IsNullOrWhiteSpace(serverAddress.Text) ? null : serverAddress.Text.Trim();
            settings.Save();
        }
        finally { scanLock.Release(); }
        settingsFeedback.Text = $"Serveur : {server.GetLeftPart(UriPartial.Authority)}. Associez à nouveau cet ordinateur.";
        UpdateStatus();
    }

    private void UseServer(Uri server)
    {
        api.Dispose();
        api = new ConnectApi(server);
        session = NewSession();
    }

    private async Task TogglePauseAsync()
    {
        if (serialCancellation is not null) await StopListeningAsync();
        else if (settings.Port is { } port) StartListening(port);
        if (!exiting) UpdateStatus();
    }

    private void PrintSample()
    {
        if (test is not { } sample) return;
        using var image = CodeArtwork.Render(sample.Payload, sample.Format);
        using var document = new PrintDocument { DocumentName = $"Fidelopass Connect - Test {sample.Format}" };
        document.PrintPage += (_, args) =>
        {
            var graphics = args.Graphics!;
            graphics.InterpolationMode = InterpolationMode.NearestNeighbor;
            graphics.PixelOffsetMode = PixelOffsetMode.Half;
            var bounds = args.MarginBounds;
            graphics.DrawString(document.DocumentName, Font, Brushes.Black, bounds.Left, bounds.Top);
            float scale = Math.Min(1f, (float)bounds.Width / image.Width);
            graphics.DrawImage(image, bounds.Left, bounds.Top + 35, image.Width * scale, image.Height * scale);
        };
        using var dialog = new PrintDialog { Document = document, UseEXDialog = true };
        if (dialog.ShowDialog(this) == DialogResult.OK) document.Print();
    }

    private void PrintCommands()
    {
        using var document = new PrintDocument { DocumentName = "Fidelopass Connect - Codes de commande et de test" };
        int page = 0;
        document.BeginPrint += (_, _) => page = 0;
        document.PrintPage += (_, args) =>
        {
            var graphics = args.Graphics!;
            graphics.InterpolationMode = InterpolationMode.NearestNeighbor;
            graphics.PixelOffsetMode = PixelOffsetMode.Half;
            using var heading = new Font(Font.FontFamily, 17, FontStyle.Bold);
            int left = args.MarginBounds.Left;
            int top = args.MarginBounds.Top;
            int width = args.MarginBounds.Width;
            graphics.DrawString(page == 0 ? "Fidelopass Connect · Commandes" : "Fidelopass Connect · Tests",
                heading, Brushes.Black, left, top);
            int y = top + 44;
            if (page++ == 0)
            {
                foreach (var command in ScanSession.Commands)
                {
                    graphics.DrawString(command.Label, Font, Brushes.Black, left, y);
                    DrawSymbol(command.Payload, "Code 128", left, y + 22, Math.Min(270, width * 2 / 3), 62);
                    DrawSymbol(command.Payload, "QR Code", left + width * 3 / 4, y + 14, Math.Min(76, width / 4), 76);
                    y += 100;
                }
                args.HasMorePages = true;
            }
            else
            {
                foreach (var sample in ScanSession.Samples)
                {
                    graphics.DrawString(sample.Format, Font, Brushes.Black, left, y);
                    DrawSymbol(sample.Payload, sample.Format, left, y + 20, Math.Min(width, 270), 90);
                    y += 125;
                }
            }

            void DrawSymbol(string payload, string format, int x, int row, int maxWidth, int maxHeight)
            {
                using var symbol = CodeArtwork.Render(payload, format);
                float scale = Math.Min((float)maxWidth / symbol.Width, (float)maxHeight / symbol.Height);
                graphics.DrawImage(symbol, x, row, symbol.Width * scale, symbol.Height * scale);
            }
        };
        using var dialog = new PrintDialog { Document = document, UseEXDialog = true };
        if (dialog.ShowDialog(this) == DialogResult.OK) document.Print();
    }

    private void HideSetup()
    {
        // Leave the active serial connection running when the POS has focus.
        Hide();
        ShowInTaskbar = false;
    }

    private void RestoreSetup()
    {
        ShowInTaskbar = true;
        Show();
        WindowState = FormWindowState.Normal;
        Activate();
    }

    protected override async void OnFormClosing(FormClosingEventArgs e)
    {
        if (e.CloseReason is CloseReason.WindowsShutDown or CloseReason.TaskManagerClosing)
        {
            // Ne jamais retarder l'arrêt de l'ordinateur de caisse.
            lifetime.Cancel();
            tray.Dispose();
            return;
        }
        if (!quitting && e.CloseReason == CloseReason.UserClosing)
        {
            // La croix masque la fenêtre: les scans continuent. Quitter se trouve près de l'horloge.
            e.Cancel = true;
            HideSetup();
            return;
        }
        if (!exiting)
        {
            e.Cancel = true;
            exiting = true;
            lifetime.Cancel();
            await StopListeningAsync();
            tray.Dispose();
            heartbeat.Dispose();
            notice.Dispose();
            api.Dispose();
            example.Image?.Dispose();
            // Post the close after the current FormClosing has returned.
            BeginInvoke(Close);
        }
        base.OnFormClosing(e);
    }
}
