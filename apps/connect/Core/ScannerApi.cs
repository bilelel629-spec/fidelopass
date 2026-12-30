using System.Net;
using System.Net.Http.Json;

namespace Fidelopass.Connect;

public sealed class ScannerApi(HttpClient http, string token)
{
    public async Task<ScanResult> LookupAsync(string payload, ScanMode mode, CancellationToken cancellation)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "api/scanners/connect/lookup");
        request.Headers.Add("x-scanner-token", token);
        request.Content = JsonContent.Create(new { code = payload });
        try
        {
            using var response = await http.SendAsync(request, cancellation);
            if (response.IsSuccessStatusCode)
                return new(ScanStatus.Card, mode == ScanMode.Redeem
                    ? "Carte reconnue · utilisation de récompense disponible en simulation."
                    : "Carte reconnue · consultation seule.");
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.PaymentRequired)
                return new(ScanStatus.Rejected, "Accès du terminal indisponible.");
            if (response.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.Forbidden)
                return new(ScanStatus.Rejected, "Carte inconnue ou hors de cet établissement.");
            return new(ScanStatus.Failed, "L’API a refusé la lecture.");
        }
        catch (HttpRequestException)
        {
            return new(ScanStatus.Failed, "Connexion à l’API indisponible.");
        }
        catch (OperationCanceledException) when (!cancellation.IsCancellationRequested)
        {
            return new(ScanStatus.Failed, "L’API n’a pas répondu à temps.");
        }
    }
}
