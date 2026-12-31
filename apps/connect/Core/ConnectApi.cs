using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Fidelopass.Connect;

public record ConnectAccount(
    [property: JsonPropertyName("commerce_nom")] string Commerce,
    [property: JsonPropertyName("point_vente_nom")] string Shop,
    [property: JsonPropertyName("terminal_nom")] string Terminal);

/// Résultat d'une association ou d'une vérification. Unlinked: le serveur ne reconnaît plus cette caisse.
public record LinkResult(ConnectAccount? Account, string? Token, string Message, bool Unlinked = false);

public sealed class ConnectApi : IDisposable
{
    public const string ProductionServer = "https://api.fidelopass.com";
    public const string Version = "0.3.1";

    private readonly HttpClient http;
    private readonly TimeSpan retryDelay;
    private string? token;

    public ConnectApi(Uri server, HttpMessageHandler? handler = null, TimeSpan? retryDelay = null)
    {
        // Le jeton de la caisse ne doit pas suivre une redirection vers un autre site.
        Server = server;
        http = new HttpClient(handler ?? new HttpClientHandler { AllowAutoRedirect = false })
        {
            BaseAddress = server,
            Timeout = TimeSpan.FromSeconds(8),
        };
        this.retryDelay = retryDelay ?? TimeSpan.FromMilliseconds(700);
    }

    public Uri Server { get; }

    public bool IsLinked => token is not null;

    /// HTTPS obligatoire, sauf vers l'ordinateur lui-même pour les essais.
    public static bool TryParseServer(string? value, out Uri server)
    {
        server = new Uri(ProductionServer);
        if (string.IsNullOrWhiteSpace(value)) return true;
        if (!Uri.TryCreate(value.Trim(), UriKind.Absolute, out var parsed)
            || !(parsed.Scheme == "https" || parsed.Scheme == "http" && parsed.IsLoopback)
            || parsed.AbsolutePath != "/" || parsed.UserInfo.Length > 0 || parsed.Query.Length > 0 || parsed.Fragment.Length > 0)
            return false;
        server = parsed;
        return true;
    }

    public async Task<LinkResult> ClaimAsync(string code, string name, string platform, CancellationToken cancellation)
    {
        try
        {
            using var response = await http.PostAsJsonAsync("api/connect/claim",
                new { code, nom = name, platform, version = Version }, cancellation);
            var body = await ReadAsync<ClaimData>(response, cancellation);
            if (!response.IsSuccessStatusCode || body?.Data?.Token is not { Length: > 0 } issued)
                return new(null, null, body?.Error ?? "Association impossible pour le moment.");
            token = issued;
            var check = await CheckAsync(cancellation);
            return check with { Token = issued };
        }
        catch (Exception error) when (IsNetworkFailure(error, cancellation))
        {
            return new(null, null, "Connexion Internet indisponible.");
        }
    }

    public Task<LinkResult> LinkAsync(string savedToken, CancellationToken cancellation)
    {
        token = savedToken;
        return CheckAsync(cancellation);
    }

    public void Unlink() => token = null;

    public async Task<LinkResult> CheckAsync(CancellationToken cancellation)
    {
        try
        {
            using var request = Authorized(HttpMethod.Get, "api/connect/me");
            using var response = await http.SendAsync(request, cancellation);
            var body = await ReadAsync<ConnectAccount>(response, cancellation);
            if (response.IsSuccessStatusCode && body?.Data is { } account) return new(account, null, "Caisse associée.");
            return new(null, null, body?.Error ?? "Fidelopass est indisponible pour le moment.",
                response.StatusCode == HttpStatusCode.Unauthorized);
        }
        catch (Exception error) when (IsNetworkFailure(error, cancellation))
        {
            return new(null, null, "Connexion Internet indisponible.");
        }
    }

    /// Un scan garde le même identifiant à chaque renvoi: le serveur ne crédite qu'une fois.
    public async Task<ScanResult> ScanAsync(string payload, ScanMode mode, CancellationToken cancellation)
    {
        var requestId = Guid.NewGuid();
        for (int attempt = 1; ; attempt++)
        {
            try
            {
                using var request = Authorized(HttpMethod.Post, "api/connect/scan");
                request.Content = JsonContent.Create(new { request_id = requestId, code = payload, mode = mode.ToString().ToLowerInvariant() });
                using var response = await http.SendAsync(request, cancellation);
                if ((int)response.StatusCode < 500 || attempt == 3)
                    return Describe(response.StatusCode, await ReadAsync<ScanData>(response, cancellation));
            }
            catch (Exception error) when (IsNetworkFailure(error, cancellation))
            {
                if (attempt == 3)
                    return new(ScanStatus.Failed, "Rien n’est confirmé. Vérifiez Internet, puis scannez à nouveau.", "Connexion indisponible");
            }
            await Task.Delay(retryDelay * attempt, cancellation);
        }
    }

    public void Dispose() => http.Dispose();

    private static ScanResult Describe(HttpStatusCode status, Envelope<ScanData>? body)
    {
        if (body is { Success: true, Data: { } data })
        {
            var card = data.Client;
            string unit = card.Type == "points" ? "points" : "tampons";
            string balance = $"{card.Name} · {card.Score}/{card.Goal} {unit}";
            string rewards = card.Rewards > 0 ? $" · {card.Rewards} récompense{(card.Rewards > 1 ? "s" : "")}" : "";
            return data.Status switch
            {
                "stamped" when data.RewardEarned => new(ScanStatus.Card, $"{card.Name} · {card.Reward}", "Récompense gagnée"),
                "stamped" => new(ScanStatus.Card, balance + rewards, "Tampon ajouté"),
                "redeemed" => new(ScanStatus.Card, $"{card.Name} · {card.Reward}", "Récompense utilisée"),
                "duplicate" => new(ScanStatus.Duplicate, balance + rewards, "Passage déjà ajouté"),
                _ => new(ScanStatus.Card, balance + rewards, "Carte reconnue"),
            };
        }
        string message = body?.Error ?? "Fidelopass est indisponible. Scannez à nouveau.";
        return status switch
        {
            _ when body is null => new(ScanStatus.Failed, message, "Service indisponible"),
            HttpStatusCode.Unauthorized => new(ScanStatus.Unlinked, message, "Caisse non associée"),
            HttpStatusCode.NotFound => new(ScanStatus.Rejected, "Ce code n’est pas une carte de ce commerce.", "Carte inconnue"),
            >= HttpStatusCode.InternalServerError => new(ScanStatus.Failed, message, "Service indisponible"),
            _ => new(ScanStatus.Rejected, message, "Scan refusé"),
        };
    }

    private HttpRequestMessage Authorized(HttpMethod method, string path)
    {
        var request = new HttpRequestMessage(method, path);
        request.Headers.Add("x-connect-token", token ?? "");
        return request;
    }

    private static async Task<Envelope<T>?> ReadAsync<T>(HttpResponseMessage response, CancellationToken cancellation)
    {
        try { return await response.Content.ReadFromJsonAsync<Envelope<T>>(cancellation); }
        catch (JsonException) { return null; }
    }

    private static bool IsNetworkFailure(Exception error, CancellationToken cancellation) =>
        error is HttpRequestException or IOException || error is OperationCanceledException && !cancellation.IsCancellationRequested;

    private record Envelope<T>(
        [property: JsonPropertyName("success")] bool Success,
        [property: JsonPropertyName("data")] T? Data,
        [property: JsonPropertyName("error")] string? Error);
    private record ClaimData([property: JsonPropertyName("token")] string? Token);
    private record ScanData(
        [property: JsonPropertyName("status")] string Status,
        [property: JsonPropertyName("reward_earned")] bool RewardEarned,
        [property: JsonPropertyName("client")] CardData Client);
    private record CardData(
        [property: JsonPropertyName("nom")] string Name,
        [property: JsonPropertyName("type")] string Type,
        [property: JsonPropertyName("solde")] int Score,
        [property: JsonPropertyName("objectif")] int Goal,
        [property: JsonPropertyName("recompenses")] int Rewards,
        [property: JsonPropertyName("recompense")] string Reward);
}
