using System.Text;
using System.Text.Json;
using Fidelopass.Connect;

// Moteur de l'application Mac: une ligne JSON par demande (entrée) et par événement (sortie).
if (!OperatingSystem.IsMacOS()) return;

using var gate = new SemaphoreSlim(1);
using var shutdown = new CancellationTokenSource();
var demo = new DemoCards();
var api = new ConnectApi(new Uri(ConnectApi.ProductionServer));
var session = NewSession();
var outputLock = new object();
var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
ScanSample? test = null;
Task? listener = null;
CancellationTokenSource? listening = null;
CancellationTokenSource? login = null;

Send(new { kind = "ready", formats = ScanSession.Samples.Select(item => item.Format) });
var heartbeat = HeartbeatAsync(shutdown.Token);
try
{
    while (await Console.In.ReadLineAsync() is { } line)
    {
        Request? request;
        try { request = JsonSerializer.Deserialize<Request>(line, options); }
        catch (JsonException) { continue; }
        if (request is null) continue;
        switch (request.Action)
        {
            case "portList":
                Send(new { kind = "ports", ports = SerialScanner.GetPorts().Order() });
                break;
            // Une scannette mémorisée peut être branchée après l'ouverture: l'écoute réessaie toute seule.
            case "listen" when request.Port is { } port && (port.StartsWith("/dev/cu.") || SerialScanner.GetPorts().Contains(port)):
                await StopListeningAsync();
                listening = CancellationTokenSource.CreateLinkedTokenSource(shutdown.Token);
                var token = listening.Token;
                listener = SerialScanner.ListenAsync(port, request.Baud is >= 300 and <= 1_000_000 ? request.Baud : 9600,
                    payload => AcceptAsync(payload, false, token), (connected, message) => Send(new { kind = "port", connected, message }), token);
                break;
            case "listen":
                Send(new { kind = "port", connected = false, message = "Port série introuvable. Actualisez la liste." });
                break;
            case "stop":
                await StopListeningAsync();
                Send(new { kind = "port", connected = false, message = "Écoute arrêtée." });
                break;
            case "test" when ScanSession.Samples.FirstOrDefault(item => item.Format == request.Format) is { } sample:
                await ExclusiveAsync(() => test = sample);
                Send(new { kind = "message", message = $"Scannez l’exemple {sample.Format}." });
                Send(new { kind = "artwork", artwork = RenderBitmap(sample), format = sample.Format });
                break;
            case "endTest":
                await ExclusiveAsync(() => test = null);
                break;
            case "simulate" when request.Payload is { Length: > 0 and <= ScanFramer.MaxCharacters } payload && !payload.Any(char.IsControl):
                // Même découpage et même traitement que les octets reçus d'une scannette.
                var simulated = new List<string>();
                new ScanFramer().Read(Encoding.UTF8.GetBytes(payload + "\r"), simulated.Add);
                foreach (var scan in simulated) await AcceptAsync(scan, true, shutdown.Token);
                break;
            case "server":
                if (!ConnectApi.TryParseServer(request.Url, out var server))
                {
                    Send(new { kind = "server", ok = false, message = "Indiquez une adresse HTTPS valide." });
                    break;
                }
                login?.Cancel();
                await ExclusiveAsync(() =>
                {
                    api.Dispose();
                    api = new ConnectApi(server);
                    session = NewSession();
                });
                Send(new { kind = "server", ok = true, server = server.GetLeftPart(UriPartial.Authority) });
                break;
            // Le commerçant peut prendre son temps dans le navigateur: les autres demandes continuent.
            case "login":
                login?.Cancel();
                login = CancellationTokenSource.CreateLinkedTokenSource(shutdown.Token);
                _ = LoginAsync(api, request.Name ?? "Mac", login.Token);
                break;
            case "claim":
                login?.Cancel();
                SendAccount(await api.ClaimAsync(request.Code ?? "", request.Name ?? "Mac", "macOS", shutdown.Token));
                break;
            case "link" when request.Token is { Length: > 0 } saved:
                SendAccount(await api.LinkAsync(saved, shutdown.Token));
                break;
            case "unlink":
                await ExclusiveAsync(() => { api.Unlink(); session = NewSession(); });
                break;
        }
    }
}
finally
{
    shutdown.Cancel();
    await StopListeningAsync();
    try { await heartbeat; }
    catch (OperationCanceledException) { }
    api.Dispose();
}

ScanSession NewSession() => new((payload, mode, ct) =>
    api.IsLinked ? api.ScanAsync(payload, mode, ct) : demo.HandleAsync(payload, mode, ct));

async Task ExclusiveAsync(Action change)
{
    await gate.WaitAsync();
    try { change(); }
    finally { gate.Release(); }
}

async Task LoginAsync(ConnectApi target, string name, CancellationToken cancellation)
{
    try
    {
        using var browser = new BrowserLogin(target.Server);
        Send(new { kind = "browser", server = browser.Address.AbsoluteUri });
        SendAccount(await browser.RunAsync((code, ct) => target.ClaimAsync(code, name, "macOS", ct), cancellation));
    }
    catch (OperationCanceledException) { }
    catch (System.Net.Sockets.SocketException)
    {
        SendAccount(new(null, null, "Connexion impossible sur cet ordinateur. Utilisez un code."));
    }
}

async Task HeartbeatAsync(CancellationToken cancellation)
{
    using var timer = new PeriodicTimer(TimeSpan.FromSeconds(60));
    while (await timer.WaitForNextTickAsync(cancellation))
        if (api.IsLinked) SendAccount(await api.CheckAsync(cancellation));
}

async Task StopListeningAsync()
{
    if (listening is null) return;
    listening.Cancel();
    try { await listener!; }
    catch (OperationCanceledException) { }
    finally { listening.Dispose(); listening = null; }
}

async Task AcceptAsync(string payload, bool simulated, CancellationToken cancellation)
{
    await gate.WaitAsync(cancellation);
    try
    {
        var result = await session.ProcessAsync(payload, test, cancellation);
        Send(new { kind = "scan", status = result.Status.ToString(), simulated, title = result.Title, message = result.Message });
        // L'état affiché suit aussitôt, sans attendre la vérification de chaque minute.
        if (result.Status is ScanStatus.Failed or ScanStatus.Unlinked)
            SendAccount(new(null, null, result.Message, result.Status == ScanStatus.Unlinked));
    }
    finally { gate.Release(); }
}

void SendAccount(LinkResult result) => Send(new
{
    kind = "account",
    linked = result.Account is not null,
    unlinked = result.Unlinked,
    token = result.Token,
    commerce = result.Account?.Commerce,
    shop = result.Account?.Shop,
    terminal = result.Account?.Terminal,
    message = result.Message,
});

void Send(object message)
{
    lock (outputLock) Console.WriteLine(JsonSerializer.Serialize(message, options));
}

static string RenderBitmap(ScanSample sample)
{
    var pixels = CodeSymbols.Render(sample.Payload, sample.Format);
    using var stream = new MemoryStream();
    using var writer = new BinaryWriter(stream);
    // A top-down, uncompressed BGRA bitmap is directly readable by AppKit.
    writer.Write((ushort)0x4D42);
    writer.Write(54 + pixels.Pixels.Length);
    writer.Write(0);
    writer.Write(54);
    writer.Write(40);
    writer.Write(pixels.Width);
    writer.Write(-pixels.Height);
    writer.Write((ushort)1);
    writer.Write((ushort)32);
    writer.Write(new byte[24]);
    writer.Write(pixels.Pixels);
    return Convert.ToBase64String(stream.ToArray());
}

record Request(string Action, string? Port, int Baud, string? Payload, string? Format, string? Url, string? Token, string? Code, string? Name);
