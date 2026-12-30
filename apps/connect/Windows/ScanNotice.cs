namespace Fidelopass.Connect;

/// Message posé au-dessus de la caisse. Il ne prend jamais le clavier et laisse passer les clics.
internal sealed class ScanNotice : Form
{
    private const int NoActivate = 0x08000000, ToolWindow = 0x80, Transparent = 0x20, Layered = 0x80000, TopMostStyle = 0x8;

    private readonly Label title = new() { AutoEllipsis = true, ForeColor = Color.White, Font = new Font("Segoe UI", 15, FontStyle.Bold), Bounds = new Rectangle(24, 12, 350, 32) };
    private readonly Label detail = new() { AutoEllipsis = true, ForeColor = Color.FromArgb(230, 230, 240), Font = new Font("Segoe UI", 11), Bounds = new Rectangle(24, 46, 350, 40) };
    private readonly Panel band = new() { Dock = DockStyle.Left, Width = 10 };
    private readonly System.Windows.Forms.Timer timer = new() { Interval = 4000 };

    public ScanNotice()
    {
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(390, 96);
        BackColor = Color.FromArgb(40, 35, 91);
        Opacity = 0.97;
        Controls.AddRange([title, detail, band]);
        timer.Tick += (_, _) => { timer.Stop(); Hide(); };
    }

    protected override bool ShowWithoutActivation => true;

    protected override CreateParams CreateParams
    {
        get
        {
            var parameters = base.CreateParams;
            parameters.ExStyle |= NoActivate | ToolWindow | Transparent | Layered | TopMostStyle;
            return parameters;
        }
    }

    public void Display(string heading, string message, Color color)
    {
        title.Text = heading;
        detail.Text = message;
        band.BackColor = color;
        var area = Screen.PrimaryScreen!.WorkingArea;
        Location = new Point(area.Right - Width - 18, area.Top + 18);
        timer.Stop();
        timer.Start();
        if (!Visible) Show();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) timer.Dispose();
        base.Dispose(disposing);
    }
}
