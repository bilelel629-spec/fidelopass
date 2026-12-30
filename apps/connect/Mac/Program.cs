using System.Text;
using System.Text.Json;
using Fidelopass.Connect;

if (!OperatingSystem.IsMacOS()) return;

HttpClient? http = null;
using var serialLock = new SemaphoreSlim(1);
using var shutdown = new CancellationTokenSource();
var demo = new DemoCards();
ScannerApi? api = null;
CardHandler handler = (payload, mode, ct) => api is null
    ? demo.HandleAsync(payload, mode, ct)
    : api.LookupAsync(payload, mode, ct);
var session = new ScanSession(handler);
var outputLock = new object();
ScanSample? test = null;
Task? listener = null;
CancellationTokenSource? listening = null;
var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
Send(new { kind = "ready", formats = ScanSession.Samples.Select(item => item.Format) });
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
            case "listen" when request.Port is { } port && SerialScanner.GetPorts().Contains(port):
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
            case "sample":
            case "test":
                var sample = ScanSession.Samples.FirstOrDefault(item => item.Format == request.Format);
                if (sample is null) break;
                if (request.Action == "test")
                {
                    await serialLock.WaitAsync();
                    try { test = sample; }
                    finally { serialLock.Release(); }
                    Send(new { kind = "message", message = $"Scannez l’exemple {sample.Format}." });
                }
                Send(new { kind = "artwork", artwork = RenderBitmap(sample), payload = sample.Payload, format = sample.Format });
                break;
            case "endTest":
                await serialLock.WaitAsync();
                try { test = null; }
                finally { serialLock.Release(); }
                Send(new { kind = "message", message = "Test terminé." });
                break;
            case "simulate" when request.Payload is { Length: > 0 and <= ScanFramer.MaxCharacters } payload:
                var simulated = new List<string>();
                if (!payload.Any(char.IsControl))
                    new ScanFramer().Read(Encoding.UTF8.GetBytes(payload + "\r"), simulated.Add);
                foreach (var scan in simulated) await AcceptAsync(scan, true, shutdown.Token);
                break;
            case "configure":
                await serialLock.WaitAsync();
                try
                {
                    var url = request.Url?.Trim();
                    var key = request.Token?.Trim();
                    if (string.IsNullOrEmpty(url) && string.IsNullOrEmpty(key))
                    {
                        http?.Dispose();
                        http = null;
                        api = null;
                        session = new ScanSession(handler);
                        Send(new { kind = "mode", online = false, message = "Mode simulation." });
                    }
                    else if (Uri.TryCreate(url, UriKind.Absolute, out var address) && address.Scheme == "https"
                        && address.AbsolutePath == "/" && address.UserInfo.Length == 0
                        && address.Query.Length == 0 && address.Fragment.Length == 0 &&
                        key is { Length: >= 16 and <= 160 } && key.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.'))
                    {
                        // Each origin owns its HttpClient. Redirects cannot forward the scanner token.
                        http?.Dispose();
                        http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false })
                        {
                            BaseAddress = address,
                            Timeout = TimeSpan.FromSeconds(5),
                        };
                        api = new ScannerApi(http, key);
                        session = new ScanSession(handler);
                        Send(new { kind = "mode", online = true, message = "API de test configurée · consultation seule." });
                    }
                    else Send(new { kind = "message", message = "Indiquez une origine HTTPS et un jeton de scanner de test valides." });
                }
                finally { serialLock.Release(); }
                break;
        }
    }
}
finally
{
    shutdown.Cancel();
    await StopListeningAsync();
    http?.Dispose();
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
    await serialLock.WaitAsync(cancellation);
    try
    {
        if (simulated && api is not null) return;
        var result = await session.ProcessAsync(payload, test, cancellation);
        Send(new { kind = "scan", status = result.Status.ToString(), simulated, message = result.Message });
    }
    finally { serialLock.Release(); }
}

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

record Request(string Action, string? Port, int Baud, string? Payload, string? Format, string? Url, string? Token);
