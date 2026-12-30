using System.Drawing.Drawing2D;
using System.Drawing.Printing;
using System.Media;
using System.Text;

namespace Fidelopass.Connect;

internal sealed class SetupForm : Form
{
    private enum Page { Home, Connection, Test, Settings }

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
    private readonly TextBox simulation = new() { Width = 215, Text = "FID-DEADBEEF", MaxLength = ScanFramer.MaxCharacters, AccessibleName = "Identifiant à simuler" };
    private readonly TextBox apiAddress = new() { Width = 255, PlaceholderText = "https://api-test.exemple.fr", AccessibleName = "Adresse HTTPS de test" };
    private readonly TextBox apiToken = new() { Width = 165, PlaceholderText = "Jeton de scanner", UseSystemPasswordChar = true, AccessibleName = "Jeton de scanner", MaxLength = 160 };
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
    private readonly Panel content = new() { Dock = DockStyle.Fill };
    private readonly Dictionary<Page, Panel> pages = new();
    private readonly NotifyIcon tray;
    private readonly DemoCards demo = new();
    private readonly SemaphoreSlim scanLock = new(1, 1);
    private readonly CancellationTokenSource lifetime = new();
    private ScanSession session;
    private HttpClient? http;
    private ScannerApi? api;
    private CancellationTokenSource? serialCancellation;
    private Task? listener;
    private ScanSample? test;
    private Page page;
    private bool portOpen;
    private bool testPassed;
    private bool stopping;
    private bool exiting;

    public SetupForm(string? initialAddress, string? initialToken)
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
        menu.Items.Add("Quitter", null, (_, _) => Close());
        tray = new NotifyIcon { Icon = Icon, Text = Text, Visible = true, ContextMenuStrip = menu };
        tray.DoubleClick += (_, _) => RestoreSetup();

        connectButton = ActionButton("Connecter", StartListening, primary: true);
        verifyButton = ActionButton("Vérifier la scannette", OpenTest, primary: true);
        disconnectButton = AsyncButton("Déconnecter", DisconnectAsync);
        finishButton = ActionButton("Terminer", FinishTest, primary: true);
        demoButton = AsyncButton("Essayer un scan", () => SimulateAsync("FID-DEADBEEF"));

        BuildLayout();
        SetApi(initialAddress, initialToken);
        ShowPage(api is null && settingsFeedback.Text.Length > 0 ? Page.Settings : Page.Home);
        Resize += (_, _) => { if (WindowState == FormWindowState.Minimized) HideSetup(); };
    }

    private ScanSession NewSession() => new((payload, operation, ct) =>
        api is null ? demo.HandleAsync(payload, operation, ct) : api.LookupAsync(payload, operation, ct));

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
            Card("Connecter une scannette", "Branchez votre lecteur et vérifiez qu’il lit les cartes de vos clients.",
                ActionButton("Commencer", OpenConnection, primary: true)),
            Card("Essayer sans scannette", "Ajoutez un tampon à une carte fictive pour voir ce qui se passe en caisse.", demoButton),
            summary, homeFeedback,
            Row(ActionButton("Commandes à imprimer", PrintCommands),
                ActionButton("Réglages techniques", () => ShowPage(Page.Settings)),
                ActionButton("Masquer la fenêtre", HideSetup)));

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
            Section("ENVIRONNEMENT DE TEST", "API Fidelopass", "Reconnaissance des cartes en consultation seule."),
            Row(apiAddress, apiToken, AsyncButton("Appliquer", ConfigureApiAsync)),
            Row(AsyncButton("Revenir en simulation", ResetApiAsync), ActionButton("Accueil", () => ShowPage(Page.Home))),
            Row(simulation, AsyncButton("Simuler cet identifiant", () => SimulateAsync(simulation.Text))),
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
        summary.Text = api is null ? "Mode démonstration" : "API de test · consultation seule";
        if (portOpen) summary.Text += testPassed ? "  ·  Scannette vérifiée" : "  ·  Port de la scannette ouvert";
        connectButton.Visible = !portOpen && serialCancellation is null && !stopping;
        connectButton.Enabled = ports.SelectedItem is string;
        verifyButton.Visible = portOpen;
        disconnectButton.Visible = serialCancellation is not null || stopping;
        finishButton.Enabled = portOpen && testPassed;
        demoButton.Enabled = api is null;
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

        serialCancellation = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        var token = serialCancellation.Token;
        testPassed = false;
        connection.Text = "Connexion en cours…";
        UpdateStatus();
        listener = SerialScanner.ListenAsync(port, (int)baud.Value,
            payload => InvokeAsync(async ct => await AcceptAsync(payload, simulated: false, ct), token),
            (connected, status) =>
            {
                if (!token.IsCancellationRequested)
                    _ = InvokeAsync(() => OnPortStatus(connected, status), token);
            },
            token);
    }

    private void OnPortStatus(bool connected, string detail)
    {
        portOpen = connected;
        if (!connected) testPassed = false;
        connection.Text = connected ? "Port ouvert. Vérifiez maintenant la lecture." :
            "Scannette indisponible. Vérifiez le câble ou le jumelage Bluetooth. Nouvelle tentative automatique.";
        if (!connected && page == Page.Test) testFeedback.Text = connection.Text;
        if (!connected && page == Page.Home) homeFeedback.Text = connection.Text;
        if (connected && page == Page.Test && test is { } sample) testFeedback.Text = $"Scannez le code {sample.Format}.";
        if (connected && page == Page.Home) homeFeedback.Text = connection.Text;
        var hint = detail.Length <= 63 ? detail : detail[..63];
        tray.Text = hint;
        UpdateStatus();
    }

    private async Task DisconnectAsync()
    {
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
        homeFeedback.Text = api is null ? "Scannette prête en mode démonstration." : "Scannette prête pour la consultation des cartes.";
        ShowPage(Page.Home);
    }

    private async Task SimulateAsync(string payload)
    {
        if (api is not null)
        {
            settingsFeedback.Text = "Revenez en simulation pour essayer une carte fictive.";
            return;
        }
        if (payload.Any(char.IsControl)) return;
        var scans = new List<string>();
        new ScanFramer().Read(Encoding.UTF8.GetBytes(payload + "\r\n"), scans.Add);
        foreach (var scan in scans) await AcceptAsync(scan, simulated: true, lifetime.Token);
    }

    private async Task AcceptAsync(string payload, bool simulated, CancellationToken cancellation)
    {
        await scanLock.WaitAsync(cancellation);
        try
        {
            if (simulated && api is not null) return;
            var expected = test;
            var result = await session.ProcessAsync(payload, expected, cancellation);
            if (exiting) return;
            bool error = result.Status is ScanStatus.Rejected or ScanStatus.Failed;
            var feedback = page switch { Page.Test => testFeedback, Page.Settings => settingsFeedback, _ => homeFeedback };
            feedback.ForeColor = error ? Ink : Success;
            feedback.Text = result.Message;
            if (result.Status == ScanStatus.TestPassed && !simulated && portOpen && expected == test && page == Page.Test)
            {
                testPassed = true;
                testFeedback.Text = "Lecture réussie. Vous pouvez terminer ou essayer un autre format.";
                UpdateStatus();
            }
            if (error) SystemSounds.Exclamation.Play();
            else SystemSounds.Asterisk.Play();
            if (!Visible)
                tray.ShowBalloonTip(2200, Text, result.Message, error ? ToolTipIcon.Warning : ToolTipIcon.Info);
        }
        finally { scanLock.Release(); }
    }

    private Task ConfigureApiAsync() => ChangeApiAsync(apiAddress.Text, apiToken.Text);
    private Task ResetApiAsync() => ChangeApiAsync(null, null);

    private async Task ChangeApiAsync(string? address, string? token)
    {
        await scanLock.WaitAsync(lifetime.Token);
        try
        {
            SetApi(address, token);
            apiToken.Clear();
            if (address is null) apiAddress.Clear();
            UpdateStatus();
        }
        finally { scanLock.Release(); }
    }

    private void SetApi(string? address, string? token)
    {
        if (string.IsNullOrWhiteSpace(address) && string.IsNullOrWhiteSpace(token))
        {
            bool configured = api is not null;
            api = null;
            http?.Dispose();
            http = null;
            session = NewSession();
            settingsFeedback.Text = configured ? "Mode démonstration." : "";
            return;
        }

        string? key = token?.Trim();
        if (!Uri.TryCreate(address?.Trim(), UriKind.Absolute, out var uri) || uri.Scheme != "https" ||
            uri.AbsolutePath != "/" || uri.UserInfo.Length != 0 || uri.Query.Length != 0 || uri.Fragment.Length != 0 ||
            key is not { Length: >= 16 and <= 160 } || key.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('-' or '_' or '.')))
        {
            settingsFeedback.Text = "Indiquez une origine HTTPS et un jeton de scanner de test valides.";
            return;
        }

        http?.Dispose();
        http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false })
        {
            BaseAddress = uri, Timeout = TimeSpan.FromSeconds(5),
        };
        api = new ScannerApi(http, key);
        apiAddress.Text = uri.GetLeftPart(UriPartial.Authority);
        session = NewSession();
        settingsFeedback.Text = "API de test configurée · consultation seule.";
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
        if (!exiting)
        {
            e.Cancel = true;
            exiting = true;
            lifetime.Cancel();
            await StopListeningAsync();
            tray.Dispose();
            http?.Dispose();
            example.Image?.Dispose();
            // Post the close after the current FormClosing has returned.
            BeginInvoke(Close);
        }
        base.OnFormClosing(e);
    }
}
