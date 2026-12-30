using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;

namespace Fidelopass.Connect;

/// « Se connecter »: le commerçant autorise cet ordinateur dans son navigateur. Le site renvoie ici un code
/// à usage unique, sur une adresse que seul cet ordinateur peut joindre. Connect ne voit jamais le mot de passe.
public sealed class BrowserLogin : IDisposable
{
    public static readonly TimeSpan Timeout = TimeSpan.FromMinutes(10);
    private const int MaxRequestBytes = 8192;

    private readonly TcpListener listener = new(IPAddress.Loopback, 0);
    private readonly SemaphoreSlim gate = new(1);
    private readonly TaskCompletionSource<LinkResult> finished = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly string state = Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
    private readonly Uri server;

    public BrowserLogin(Uri server)
    {
        this.server = server;
        listener.Start();
        Address = new Uri(server, $"api/connect/open?port={((IPEndPoint)listener.LocalEndpoint).Port}&state={state}");
    }

    /// Adresse à ouvrir dans le navigateur.
    public Uri Address { get; }

    /// Attend l'autorisation, associe l'ordinateur, puis renvoie le navigateur vers le site.
    public async Task<LinkResult> RunAsync(Func<string, CancellationToken, Task<LinkResult>> claim, CancellationToken cancellation,
        TimeSpan? timeout = null)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
        limit.CancelAfter(timeout ?? Timeout);
        var accepting = AcceptAsync(claim, limit.Token);
        try { return await finished.Task.WaitAsync(limit.Token); }
        catch (OperationCanceledException) when (!cancellation.IsCancellationRequested)
        {
            return new(null, null, "Connexion non terminée. Cliquez à nouveau sur Se connecter.");
        }
        finally
        {
            limit.Cancel();
            listener.Stop();
            await accepting;
        }
    }

    public void Dispose() => listener.Dispose();

    private async Task AcceptAsync(Func<string, CancellationToken, Task<LinkResult>> claim, CancellationToken cancellation)
    {
        try
        {
            // Les navigateurs ouvrent aussi des connexions inutilisées: aucune ne doit bloquer les autres.
            while (true) _ = AnswerAsync(await listener.AcceptTcpClientAsync(cancellation), claim, cancellation);
        }
        catch (Exception error) when (error is OperationCanceledException or SocketException or ObjectDisposedException or InvalidOperationException) { }
    }

    private async Task AnswerAsync(TcpClient client, Func<string, CancellationToken, Task<LinkResult>> claim, CancellationToken cancellation)
    {
        using var _ = client;
        try
        {
            var stream = client.GetStream();
            if (ReadCode(await ReadRequestAsync(stream, cancellation)) is not { } code)
            {
                await WriteAsync(stream, "404 Not Found");
                return;
            }
            await gate.WaitAsync(cancellation);
            try
            {
                // Page rechargée: le code a déjà servi.
                if (finished.Task.IsCompleted) return;
                var result = await claim(code, cancellation);
                // L'association compte même si le navigateur a été fermé entre-temps.
                try { await WriteAsync(stream, "302 Found", new Uri(server, $"api/connect/open?associe={(result.Token is null ? 0 : 1)}")); }
                finally { finished.TrySetResult(result); }
            }
            finally { gate.Release(); }
        }
        catch (Exception error) when (error is IOException or SocketException or OperationCanceledException or ObjectDisposedException) { }
    }

    private static async Task<string> ReadRequestAsync(NetworkStream stream, CancellationToken cancellation)
    {
        var buffer = new byte[MaxRequestBytes];
        int length = 0;
        while (length < buffer.Length)
        {
            int read = await stream.ReadAsync(buffer.AsMemory(length), cancellation);
            if (read == 0) break;
            length += read;
            if (buffer.AsSpan(0, length).IndexOf("\r\n\r\n"u8) >= 0) break;
        }
        return Encoding.ASCII.GetString(buffer, 0, length);
    }

    /// Le code n'est accepté que dans la réponse à la demande partie de cette application.
    private string? ReadCode(string request)
    {
        var line = request.Split("\r\n", 2)[0].Split(' ');
        if (line.Length != 3 || line[0] != "GET" || !line[1].StartsWith("/?")) return null;
        var values = line[1][2..].Split('&').Select(pair => pair.Split('=', 2)).Where(pair => pair.Length == 2)
            .GroupBy(pair => pair[0]).ToDictionary(group => group.Key, group => Uri.UnescapeDataString(group.First()[1]));
        if (!values.TryGetValue("state", out var received) || !values.TryGetValue("code", out var code)) return null;
        return CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(received), Encoding.UTF8.GetBytes(state))
            && code.Length is > 0 and <= 40 ? code : null;
    }

    private static async Task WriteAsync(NetworkStream stream, string status, Uri? location = null)
    {
        var head = $"HTTP/1.1 {status}\r\n{(location is null ? "" : $"Location: {location}\r\n")}"
            + "Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        await stream.WriteAsync(Encoding.ASCII.GetBytes(head));
    }
}
