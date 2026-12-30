namespace Fidelopass.Connect;

public sealed class DemoCards
{
    private string? lastMutation;
    private long lastMutationAt;
    private int stamps = 8;
    private int rewards = 1;

    public Task<ScanResult> HandleAsync(string payload, ScanMode mode, CancellationToken cancellation)
    {
        cancellation.ThrowIfCancellationRequested();
        return Task.FromResult(Apply(payload, mode));
    }

    private ScanResult Apply(string payload, ScanMode mode)
    {
        if (payload == "FID-CAFEBABE")
            return new(ScanStatus.Rejected, "Démonstration · carte d’un autre commerce.", "Scan refusé");
        if (payload is not ("FID-DEADBEEF" or "00000000-0000-4000-8000-000000000001"))
            return new(ScanStatus.Rejected, "Démonstration · ce code n’est pas une carte de ce commerce.", "Carte inconnue");
        if (mode == ScanMode.Inspect)
            return new(ScanStatus.Card, $"Démonstration · {stamps}/10 tampons, {rewards} récompense(s)", "Carte reconnue");
        if (mode == ScanMode.Redeem && rewards == 0)
            return new(ScanStatus.Rejected, "Démonstration · aucune récompense disponible.", "Scan refusé");

        var operation = mode.ToString();
        if (operation == lastMutation && TimeProvider.System.GetElapsedTime(lastMutationAt) < TimeSpan.FromSeconds(2))
            return new(ScanStatus.Duplicate, $"Démonstration · {stamps}/10 tampons", "Passage déjà ajouté");

        lastMutation = operation;
        lastMutationAt = TimeProvider.System.GetTimestamp();
        if (mode == ScanMode.Redeem)
        {
            rewards--;
            return new(ScanStatus.Card, "Démonstration · Café offert", "Récompense utilisée");
        }

        stamps++;
        if (stamps == 10)
        {
            stamps = 0;
            rewards++;
        }
        return new(ScanStatus.Card, $"Démonstration · {stamps}/10 tampons", "Tampon ajouté");
    }
}
