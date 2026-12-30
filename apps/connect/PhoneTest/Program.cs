using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using Fidelopass.Connect;
using Microsoft.Extensions.FileProviders;

const int port = 8765;
if (args.Length != 1 || !IPAddress.TryParse(args[0], out var wifi) ||
    wifi.AddressFamily != AddressFamily.InterNetwork || IPAddress.IsLoopback(wifi) ||
    !IsPrivate(wifi.GetAddressBytes()))
{
    Console.Error.WriteLine("Indiquez l’adresse IPv4 privée de l’ordinateur sur le Wi-Fi.");
    return 1;
}

var builder = WebApplication.CreateBuilder(new WebApplicationOptions
{
    Args = [],
    WebRootPath = Path.Combine(AppContext.BaseDirectory, "wwwroot"),
});
builder.WebHost.ConfigureKestrel(options =>
{
    options.Listen(IPAddress.Loopback, port);
    options.Listen(wifi, port);
    options.Limits.MaxRequestBodySize = 16_384;
});
var app = builder.Build();
var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(18));
var authorized = Encoding.ASCII.GetBytes("Bearer " + token);
var phoneUrl = $"http://{wifi}:{port}/phone.html#{token}";
var localUrl = $"http://127.0.0.1:{port}";
var session = new ScanSession(new DemoCards().HandleAsync);
using var expiration = new CancellationTokenSource(TimeSpan.FromHours(1));
using var queue = new SemaphoreSlim(1);
ScanEvent? last = null;
int count = 0;

app.Use(async (context, next) =>
{
    context.Response.Headers.CacheControl = "no-store";
    context.Response.Headers["Referrer-Policy"] = "no-referrer";
    context.Response.Headers["X-Content-Type-Options"] = "nosniff";
    await next();
});
app.UseStaticFiles(new StaticFileOptions
{
    FileProvider = new PhysicalFileProvider(builder.Environment.WebRootPath),
});

app.MapGet("/", (HttpContext context) => IsLocal(context) ? Results.Content("""
    <!doctype html>
    <html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Fidelopass Connect · Test iPhone</title><link rel="stylesheet" href="/test.css"></head>
    <body><main>
      <header><span>Fidelopass Connect</span><h1>Test avec ton iPhone</h1>
      <p>Relie les deux appareils au même Wi-Fi. Ce test utilise une carte fictive.</p></header>
      <section><h2>1. Connecte ton iPhone</h2>
      <p>Scanne ce QR avec l’app Appareil photo, puis ouvre la page dans Safari.</p>
      <img class="qr" src="/pair.svg" width="216" height="216" alt="Lien de connexion pour l’iPhone"></section>
      <section><h2>2. Essaie un scan</h2>
      <p>Sur l’iPhone, touche « Photographier un code », puis photographie cette carte de test.</p>
      <img class="qr" src="/demo.svg" width="180" height="180" alt="QR de la carte fictive FID-DEADBEEF">
      <p>Tu peux aussi essayer le <a href="/demo-code128.svg" target="_blank" rel="noopener">Code 128 de la même carte</a>.</p></section>
      <section><h2>Dernière réception sur cet ordinateur</h2>
      <p id="received" role="status">En attente d’un scan…</p>
      <button id="sound" type="button">Activer le son de test</button></section>
    </main><script src="/monitor.js" defer></script></body></html>
    """, "text/html; charset=utf-8") : Results.NotFound());

app.MapGet("/pair.svg", (HttpContext context) => IsLocal(context) ? Symbol(phoneUrl, "QR Code") : Results.NotFound());
app.MapGet("/demo.svg", (HttpContext context) => IsLocal(context) ? Symbol("FID-DEADBEEF", "QR Code") : Results.NotFound());
app.MapGet("/demo-code128.svg", (HttpContext context) => IsLocal(context) ? Symbol("FID-DEADBEEF", "Code 128") : Results.NotFound());
app.MapGet("/status", (HttpContext context) => IsLocal(context) ? Results.Json(new { last = Volatile.Read(ref last) }) : Results.NotFound());

app.MapPost("/scan", async (HttpContext context) =>
{
    var cancellation = context.RequestAborted;
    if (!CryptographicOperations.FixedTimeEquals(
            Encoding.ASCII.GetBytes(context.Request.Headers.Authorization.ToString()), authorized))
        return Results.Unauthorized();
    if (!context.Request.HasJsonContentType())
        return Results.StatusCode(StatusCodes.Status415UnsupportedMediaType);

    PhoneScan? scan;
    try { scan = await context.Request.ReadFromJsonAsync<PhoneScan>(cancellation); }
    catch (System.Text.Json.JsonException) { return Results.BadRequest(); }
    if (scan?.Code is not { Length: > 0 and <= ScanFramer.MaxCharacters } payload ||
        payload.Any(char.IsControl))
        return Results.BadRequest();

    string? framed = null;
    new ScanFramer().Read(Encoding.UTF8.GetBytes(payload + "\r\n"), text => framed = text);
    if (framed is null) return Results.BadRequest();

    await queue.WaitAsync(cancellation);
    try
    {
        var result = await session.ProcessAsync(framed, null, cancellation);
        var received = new ScanEvent(++count, result.Status.ToString(), result.Message);
        Volatile.Write(ref last, received);
        return Results.Json(received);
    }
    finally { queue.Release(); }
});

app.Lifetime.ApplicationStarted.Register(() =>
    Console.WriteLine($"Test prêt sur {localUrl}. La session expire au bout d’une heure."));
await app.RunAsync(expiration.Token);
return 0;

static bool IsPrivate(byte[] bytes) =>
    bytes[0] == 10 || bytes[0] == 172 && bytes[1] is >= 16 and <= 31 || bytes[0] == 192 && bytes[1] == 168;

static bool IsLocal(HttpContext context) =>
    context.Connection.RemoteIpAddress is { } address && IPAddress.IsLoopback(address);

static IResult Symbol(string text, string format)
{
    var code = CodeSymbols.Render(text, format);
    var paths = new StringBuilder();
    for (int y = 0; y < code.Height; y++)
    {
        int x = 0;
        while (x < code.Width)
        {
            if (code.Pixels[(y * code.Width + x) * 4] != 0)
            {
                x++;
                continue;
            }

            int start = x;
            while (x < code.Width && code.Pixels[(y * code.Width + x) * 4] == 0) x++;
            paths.Append($"M{start} {y}h{x - start}v1H{start}z");
        }
    }

    var svg = $"""
        <svg xmlns="http://www.w3.org/2000/svg" width="{code.Width}" height="{code.Height}" viewBox="0 0 {code.Width} {code.Height}" shape-rendering="crispEdges">
        <rect width="100%" height="100%" fill="white"/><path d="{paths}"/></svg>
        """;
    return Results.Text(svg, "image/svg+xml");
}

record PhoneScan(string? Code);
record ScanEvent(int Number, string Status, string Message);
